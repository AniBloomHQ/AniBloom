import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { fetchProviderJson, fetchWithCatalogDeadline } from "./catalog-deadline.js";
import { normalizeProfileId } from "./addon-profile-store.js";
import { resolveVerifiedEpisode } from "./tracker-episode-mapping.js";
import { hasCachedBridgeMetadata, resolveTmdbEpisodeAlias, resolveMalEpisodeAlias } from "./tracker-metadata-bridge.js";

export const MAX_TRACKER_ITEMS = 100;
export const TRACKER_RETRY_INTERVAL = 60 * 60 * 1000;
const MAX_INTENT_HISTORY = 500;
const STALE_BATCH = Symbol("stale tracker batch");
const types = ["series", "movie"];
const seriesFormats = new Set(["TV", "TV_SHORT", "OVA", "ONA", "SPECIAL", "MUSIC"]);
const prefixes = ["anilist:", "tt", "tmdb:", "tvdb:", "kitsu:", "mal:"];
const mediaPattern = /^(tt\d{1,12}|(?:anilist|tmdb|tvdb|kitsu|mal):[1-9]\d{0,8})(?::(\d{1,3}):([1-9]\d{0,4}))?$/;

function watchIntent(item) {
  return ["watched", "unwatched", "libraryAdd", "libraryRemove"].includes(item.action)
    || (item.action === "stop" && !skipReason(item, true));
}

// Keep a bounded intent journal separately from the visible 100-item activity.
// A retry is retired before its newer protective history can be evicted.
function prepareRetryQueue(tracker) {
  tracker.pending = [...(tracker.pending ?? [])];
  tracker.journal = [...(tracker.journal ?? [])];
  tracker.sequence ??= 0;
  if (!tracker.retryVersion) {
    const events = [...new Map([...tracker.pending, ...tracker.items].filter(item => item.eventId && watchIntent(item))
      .map(item => [item.eventId, item])).values()].sort((a, b) => a.at - b.at);
    const sequences = new Map();
    for (const item of events) {
      const sequence = ++tracker.sequence;
      sequences.set(item.eventId, sequence);
      tracker.journal.push(intentRecord({ ...item, sequence }));
      if (item.result?.startsWith("Review required") && !tracker.pending.some(other => other.eventId === item.eventId)) {
        tracker.pending.push({ ...item, sequence, retryMapping: true });
      }
    }
    tracker.pending = tracker.pending.map(item => ({ ...item, sequence: sequences.get(item.eventId) ?? ++tracker.sequence }));
    tracker.retryVersion = 1;
  }
  tracker.journal = tracker.journal.slice(-MAX_INTENT_HISTORY);
  const oldest = tracker.journal[0]?.sequence ?? 0;
  const expired = new Set(tracker.pending.filter(item => item.sequence < oldest).map(item => item.eventId));
  tracker.pending = tracker.pending.filter(item => !expired.has(item.eventId));
  tracker.pending.sort((a, b) => a.sequence - b.sequence);
  tracker.items = tracker.items.map(item => expired.has(item.eventId)
    ? { ...item, result: "Automatic retry retired because its protective activity history expired." } : item);
}

function intentRecord({ eventId, sequence, media, type, action, at, targets }) {
  return { eventId, sequence, media, type, action, at, ...(targets && { targets }) };
}

function intentSupersedes(older, newer, oldTarget, newTarget) {
  if (newer.sequence <= older.sequence || newer.eventId === older.eventId) return false;
  const library = item => ["libraryAdd", "libraryRemove"].includes(item.action);
  if (library(older) || library(newer)) return library(older) && library(newer)
    && trackerMediaBase(older) === trackerMediaBase(newer);
  let oldEpisode, newEpisode;
  if (oldTarget && newTarget) {
    if (oldTarget.id !== newTarget.id) return false;
    oldEpisode = oldTarget.episode;
    newEpisode = newTarget.episode;
  } else {
    if (older.type !== newer.type || trackerMediaBase(older) !== trackerMediaBase(newer)) return false;
    const oldParts = mediaPattern.exec(older.media), newParts = mediaPattern.exec(newer.media);
    if (oldParts[2] && newParts[2] && oldParts[2] !== newParts[2]) return false;
    oldEpisode = oldParts[3] && Number(oldParts[3]);
    newEpisode = newParts[3] && Number(newParts[3]);
  }
  if (!oldEpisode || !newEpisode) return true;
  if (older.action === "unwatched") return newer.action === "unwatched" ? newEpisode <= oldEpisode : newEpisode >= oldEpisode;
  return newer.action === "unwatched" ? newEpisode <= oldEpisode : newEpisode === oldEpisode;
}

export function matchTrackerPath(path, combined = false) {
  const parts = path.split("/");
  const [profileId, token, resource, type, media, extra] = parts;
  const id = normalizeProfileId(profileId);
  if (!id || !/^[\w-]{43}$/.test(token ?? "")) return null;
  const base = { id, token, combined };
  if (parts.length === 3 && resource === "manifest.json") return { ...base, mode: combined ? "manifest" : "tracker" };
  if (combined && parts.length === 3 && resource === "configure") return { ...base, mode: "addon-configure" };
  if (combined && resource === "catalog" && ["series", "movie", "anime"].includes(type)) {
    const tail = parts.slice(4).join("/");
    const catalog = /^([a-z0-9_]{1,64})(?:\.json|\/([^/]+\.json))$/.exec(tail);
    return catalog ? { ...base, mode: "catalog", type, catalogId: catalog[1], extra: catalog[2] } : null;
  }
  if (parts.length !== 6 || !["player", "library"].includes(resource) || !types.includes(type)
    || extra.length > 8000 || !extra.endsWith(".json")) return null;
  try {
    return { ...base, mode: "tracker", resource, type, media: decodeURIComponent(media), extra: extra.slice(0, -5) };
  } catch { return null; }
}

export function trackerToken(connection, combined = false) {
  return createHmac("sha256", connection.encryptedToken).update((combined ? "combined:" : "tracking:") + connection.tracker.key).digest("base64url");
}

export function hasCombinedInstall(connection) {
  return connection?.tracker?.combined === true || connection?.tracker?.sync === true;
}

export function validTrackerInstall(connection, route) {
  return Boolean(connection?.tracker && connection.encryptedToken && connection.expiresAt > Date.now()
    && (!route.combined || hasCombinedInstall(connection))
    && timingSafeEqual(Buffer.from(trackerToken(connection, route.combined)), Buffer.from(route.token)));
}

export function trackerInstallUrl(origin, id, connection) {
  const combined = hasCombinedInstall(connection);
  return origin + (combined ? "/addon/" : "/tracker/") + id + "/" + trackerToken(connection, combined) + "/manifest.json";
}

export function trackerManifest(sync) {
  return {
    id: "com.anibloom.tracker", version: "1.0.0", name: "AniBloom Tracker",
    description: sync ? "Automatically updates your AniList status and episode progress from Nuvio. Keeps the latest 100 activity items and pending updates until disabled or disconnected." : "Previews AniList progress from playback and library actions. Keeps the latest 100 items until disabled or disconnected.",
    types, resources: ["player", "library"].map(name => ({ name, types, idPrefixes: prefixes })), catalogs: [],
  };
}

function eventItems({ type, resource, media, extra }) {
  if (!mediaPattern.test(media)) return null;
  const params = new URLSearchParams(extra);
  const action = params.get("action");
  const keys = [...params.keys()];
  if (keys.length !== new Set(keys).size) return null;
  if (resource === "player") {
    if (!["start", "pause", "stop"].includes(action) || keys.some(key => !["action", "currentTime", "duration"].includes(key))) return null;
    const time = params.get("currentTime"), duration = params.get("duration");
    if (![time, duration].every(value => /^\d{1,12}$/.test(value ?? ""))) return null;
    return [{ type, media, action, time: Number(time), duration: Number(duration) }];
  }
  if (!["watched", "unwatched", "libraryAdd", "libraryRemove"].includes(action)
    || keys.some(key => !["action", "videoId"].includes(key)) || mediaPattern.exec(media)[2]) return null;
  if (!params.has("videoId")) return [{ type, action, media }];
  if (type !== "series" || !["watched", "unwatched"].includes(action)) return null;
  const ids = params.get("videoId").split(",");
  if (ids.length > 100 || ids.some(id => !mediaPattern.test(id) || !id.startsWith(media + ":"))) return null;
  return [...new Set(ids)].map(media => ({ type, action, media }));
}

export async function receiveTracker(route, store, json, scheduleSync) {
  const items = route.resource ? eventItems(route) : [];
  let limited = false;
  for (let attempt = 0; attempt < 8; attempt++) {
    const conn = await store.getAniList(route.id);
    if (!validTrackerInstall(conn, route)) return json({}, 404);
    if (!route.resource) {
      if (conn.tracker.sync) await scheduleSync(route.id, conn.tracker.key);
      return json(trackerManifest(conn.tracker.sync));
    }
    if (!items) return json({}, 400);
    if (route.combined && !conn.tracker.sync) return json({});
    if (!limited && await store.attempt("tracker:" + route.id, 600)) return json({}, 429);
    limited = true;
    const at = Date.now();
    const tracker = { ...conn.tracker, version: randomUUID() };
    if (tracker.sync) prepareRetryQueue(tracker);
    const received = items.map(item => ({ ...item, at }));
    if (tracker.sync) {
      const pending = tracker.pending.map(item => !item.retryMapping ? { ...item, nextAttemptAt: 0 } : item);
      for (const item of received) {
        item.eventId = randomUUID();
        item.sequence = ++tracker.sequence;
        if (watchIntent(item)) tracker.journal.push(intentRecord(item));
        item.result = skipReason(item, tracker.planning);
        if (item.result) continue;
        const queued = pending.findIndex(other => other.type === item.type && other.media === item.media
          && (other.action === "libraryAdd") === (item.action === "libraryAdd"));
        if (queued >= 0 && pending[queued].action === item.action && !pending[queued].retryMapping) {
          item.result = "Already queued.";
        } else {
          if (queued >= 0) {
            const previous = pending.splice(queued, 1)[0];
            tracker.items = tracker.items.map(other => other.eventId === previous.eventId
              ? { ...other, result: "Superseded by a later watch change." } : other);
          }
          pending.push(item);
        }
      }
      tracker.pending = pending;
      prepareRetryQueue(tracker);
      if (tracker.pending.length > 500) return json({}, 503);
    }
    tracker.items = [...tracker.items, ...received].slice(-MAX_TRACKER_ITEMS);
    if (await store.updateAniList(route.id, conn.revision, { ...conn, tracker }, conn.tracker.version)) {
      if (tracker.sync && tracker.pending.length && (!tracker.retryAt || tracker.retryAt <= at)) {
        await scheduleSync(route.id, tracker.key);
      }
      return json({});
    }
  }
  return json({}, 503);
}

function parseRange(value) {
  const match = /^([1-9]\d*)(?:-([1-9]\d*)?)?$/.exec(value);
  if (!match) return null;
  const start = Number(match[1]);
  const end = value.endsWith("-") ? Infinity : Number(match[2] ?? match[1]);
  return end >= start ? { start, end } : null;
}

// Use the provider-to-AniList direction. A catalog's series identity cannot establish episode order.
export function mapTrackerItem({ media, type, action }, mappings) {
  const [, title, seasonText, episodeText] = mediaPattern.exec(media);
  const movie = type === "movie";
  const planning = action === "libraryAdd";
  if ((movie && episodeText) || (!movie && !episodeText && !planning)) return null;
  const episode = Number(episodeText ?? 1);
  const season = Number(seasonText ?? 1);
  if (title.startsWith("anilist:")) {
    return season === 1 ? { id: Number(title.slice(8)), episode } : null;
  }
  if (title.startsWith("kitsu:")) return null;
  if (title.startsWith("mal:")) {
    if (!movie) return null;
    const targets = Object.keys(mappings[title] ?? {}).filter(key => /^anilist:[1-9]\d*$/.test(key));
    return targets.length === 1 ? { id: Number(targets[0].slice(8)), episode: 1 } : null;
  }
  const [provider, id] = title.startsWith("tt") ? ["imdb", title] : title.split(":");
  const descriptor = movie ? provider + "_movie:" + id : provider + "_show:" + id + ":s" + season;
  return mapProviderEpisode(descriptor, episode, movie, mappings);
}

function mapProviderEpisode(descriptor, episode, movie, mappings, bridge = true) {
  const sourceMapping = mappings[descriptor] ?? {};
  const matches = [];
  for (const [target, ranges] of Object.entries(sourceMapping)) {
    if (!/^anilist:[1-9]\d{0,8}$/.test(target)) continue;
    const mediaId = Number(target.slice(8));
    if (movie) { matches.push({ id: mediaId, episode: 1 }); continue; }
    if (!Object.keys(ranges).length) return null;
    for (const [source, destination] of Object.entries(ranges)) {
      const from = parseRange(source);
      if (!from) return null;
      if (episode < from.start || episode > from.end) continue;
      const to = parseRange(destination);
      if (!to || from.end - from.start !== to.end - to.start) return null;
      matches.push({ id: mediaId, episode: to.start + episode - from.start });
    }
  }
  // Follow one explicit provider episode range when the source has no AniList
  // link. Never replace an existing but incomplete or ambiguous AniList range.
  if (!movie && bridge && !Object.keys(sourceMapping).some(key => /^anilist:/.test(key))) {
    for (const [target, ranges] of Object.entries(sourceMapping)) {
      if (!/^(?:tmdb|tvdb)_show:[1-9]\d*:s\d+$/.test(target) || !Object.keys(ranges).length) continue;
      for (const [source, destination] of Object.entries(ranges)) {
        const from = parseRange(source), to = parseRange(destination);
        if (!from || !to || from.end - from.start !== to.end - to.start) return null;
        if (episode < from.start || episode > from.end) continue;
        const mapped = mapProviderEpisode(target, to.start + episode - from.start, false, mappings, false);
        if (!mapped) return null;
        matches.push(mapped);
      }
    }
  }
  return matches.length === 1 ? matches[0] : null;
}

const imdbMetadataCache = new Map();

export function hasCachedTrackerMetadata(item, now = Date.now) {
  const base = mediaPattern.exec(item.media)?.[1];
  return base?.startsWith("tt") ? (imdbMetadataCache.get((item.type || "series") + ":" + base)?.expiresAt ?? 0) > now()
    : base?.startsWith("tmdb:") ? hasCachedBridgeMetadata(Number(base.slice(5)), now) : false;
}

function declaredEpisode(item, mappings) {
  const match = /^(tmdb|tvdb):([1-9]\d*):(\d+):(\d+)$/.exec(item.media);
  const source = match && mappings[`${match[1]}_show:${match[2]}:s${Number(match[3])}`];
  for (const [target, ranges] of Object.entries(source ?? {})) {
    if (!target.startsWith("anilist:")) continue;
    if (!Object.keys(ranges).length) return true;
    for (const key of Object.keys(ranges)) {
      const range = parseRange(key);
      if (!range || (Number(match[4]) >= range.start && Number(match[4]) <= range.end)) return true;
    }
  }
  return false;
}

// Cinemeta supplies Nuvio's IMDb episode IDs. Verify the episode record before
// using its explicit provider IDs to bridge a missing AniBridge key.
export async function resolveTrackerItem(item, mappings, {
  fetchImpl = fetchWithCatalogDeadline, cache = imdbMetadataCache, now = Date.now,
} = {}) {
  const direct = mapTrackerItem(item, mappings);
  if (direct) return direct;
  if (item.type === "movie") {
    if (!/^tt\d{1,12}$/.test(item.media) || mappings["imdb_movie:" + item.media]) return null;
    const metadata = await loadImdbTrackingMetadata(item.media, { fetchImpl, cache, now }, "movie");
    return metadata ? mapTrackerItem({ ...item, media: "tmdb:" + metadata.tmdbId }, mappings) : null;
  }
  if (item.type !== "series") return null;
  const providerEpisode = /^(tmdb|mal):([1-9]\d{0,8}):(\d{1,3}):([1-9]\d{0,4})$/.exec(item.media);
  if (providerEpisode) {
    if (declaredEpisode(item, mappings)) return null;
    const [, provider, id, season, episode] = providerEpisode;
    const bridgeOptions = { fetchImpl, now, loadImdb: imdb => loadImdbTrackingMetadata(imdb, { fetchImpl, cache, now }) };
    const alias = provider === "tmdb"
      ? await resolveTmdbEpisodeAlias(item, Number(id), Number(season), Number(episode), bridgeOptions)
      : await resolveMalEpisodeAlias(item, Number(id), Number(season), Number(episode), mappings, bridgeOptions);
    if (!alias) return null;
    const resolved = await resolveTrackerItem({ ...item, media: alias.media, title: undefined }, mappings, { fetchImpl, cache, now });
    const sourceTargets = Object.keys(mappings[`tmdb_show:${id}:s${Number(season)}`] ?? {}).filter(key => key.startsWith("anilist:"));
    if (provider === "tmdb" && sourceTargets.length && resolved && !sourceTargets.includes("anilist:" + resolved.id)) return null;
    if (resolved) return alias.own && (alias.own.id !== resolved.id || alias.own.episode !== resolved.episode) ? null : resolved;
    const canonical = alias.independent.videos.find(video => video.id === alias.media);
    if (canonical && alias.independent.tvdbId && declaredEpisode({ media: `tvdb:${alias.independent.tvdbId}:${canonical.season}:${canonical.episode}` }, mappings)) return null;
    return alias.own ?? null;
  }
  if (item.action === "libraryAdd" && /^tt\d{1,12}$/.test(item.media)) {
    return resolveTrackerItem({ ...item, media: item.media + ":1:1" }, mappings, { fetchImpl, cache, now });
  }
  const match = /^(tt\d{1,12}):([1-9]\d{0,2}):([1-9]\d{0,4})$/.exec(item.media);
  if (!match) return null;
  const [, imdbId, season, episode] = match;
  // An existing provider entry that is ambiguous or incomplete needs review.
  if (mappings["imdb_show:" + imdbId + ":s" + Number(season)]) return null;
  const metadata = await loadImdbTrackingMetadata(imdbId, { fetchImpl, cache, now });
  if (!metadata) return null;
  const verified = metadata.videos.some(video => video.id === item.media
    && Number(video.season) === Number(season) && Number(video.episode ?? video.number) === Number(episode));
  if (!verified) {
    const alias = await resolveTmdbEpisodeAlias(item, metadata.tmdbId, Number(season), Number(episode), {
      fetchImpl, now, loadImdb: async () => metadata,
    });
    return alias && alias.media !== item.media
      ? resolveTrackerItem({ ...item, media: alias.media, title: undefined }, mappings, { fetchImpl, cache, now }) : null;
  }
  const tmdb = mapTrackerItem({ ...item, media: "tmdb:" + metadata.tmdbId + ":" + season + ":" + episode }, mappings);
  const tmdbMapping = mappings["tmdb_show:" + metadata.tmdbId + ":s" + Number(season)];
  if (tmdb) return tmdb;
  // Cinemeta's TVDB episode record retains its own season/episode numbering.
  // Do not infer TVDB order from a TMDB series identity alone.
  const video = metadata.videos.find(video => video.id === item.media);
  const tvdb = !Object.keys(tmdbMapping ?? {}).some(key => /^anilist:/.test(key)) && metadata.tvdbId && video.tvdbId
    ? mapTrackerItem({ ...item, media: "tvdb:" + metadata.tvdbId + ":" + season + ":" + episode }, mappings) : null;
  return tvdb || await resolveVerifiedEpisode(metadata, video, Number(season), mappings, { fetchImpl, now,
    mapEpisode: source => mapTrackerItem({ ...item, media: "tmdb:" + metadata.tmdbId + ":" + source.season + ":" + source.episode }, mappings)
      || (metadata.tvdbId && source.tvdbId ? mapTrackerItem({ ...item,
        media: "tvdb:" + metadata.tvdbId + ":" + source.season + ":" + source.episode }, mappings) : null),
  });
}

async function loadImdbTrackingMetadata(imdbId, { fetchImpl, cache, now }, type = "series") {
  const cacheKey = type + ":" + imdbId;
  let metadata = cache.get(cacheKey);
  if (metadata && metadata.expiresAt > now()) return metadata.unavailable ? null : metadata;
  const remember = value => {
    if (cache.size >= 512 && !cache.has(cacheKey)) cache.delete(cache.keys().next().value);
    cache.set(cacheKey, value);
  };
  let response;
  try {
    response = await fetchProviderJson("https://v3-cinemeta.strem.io/meta/" + type + "/" + imdbId + ".json",
      { fetchImpl, timeoutMs: 3000 });
  } catch (error) { remember({ unavailable: true, expiresAt: now() + 60000 }); throw error; }
  const meta = response?.meta;
  if (meta?.id !== imdbId || meta.imdb_id !== imdbId || meta.type !== type
    || !Number.isSafeInteger(Number(meta.moviedb_id)) || Number(meta.moviedb_id) <= 0 || (type === "series" && !Array.isArray(meta.videos))) {
    remember({ unavailable: true, expiresAt: now() + 60000 }); return null;
  }
  metadata = { imdbId, title: typeof meta.name === "string" ? meta.name : undefined, tmdbId: Number(meta.moviedb_id),
    tvdbId: Number.isSafeInteger(Number(meta.tvdb_id)) && Number(meta.tvdb_id) > 0 ? Number(meta.tvdb_id) : undefined,
    videos: (meta.videos ?? []).filter(video => video && typeof video === "object").map(video => ({ id: video.id, season: Number(video.season), episode: Number(video.episode ?? video.number),
      title: typeof video.name === "string" ? video.name : undefined,
      airDate: /^\d{4}-\d{2}-\d{2}/.exec(video.released ?? video.firstAired ?? "")?.[0],
      tvdbId: Number.isSafeInteger(Number(video.tvdb_id)) && Number(video.tvdb_id) > 0 ? Number(video.tvdb_id) : undefined })),
    expiresAt: now() + 15 * 60 * 1000 };
  remember(metadata);
  return metadata;
}

function isWholeSeriesWatchChange(item) {
  return item.type === "series" && ["watched", "unwatched"].includes(item.action) && !mediaPattern.exec(item.media)?.[2];
}

export async function resolveTrackerSeries(item, mappings, {
  fetchImpl = fetchWithCatalogDeadline, cache = imdbMetadataCache, now = Date.now,
} = {}) {
  if (!isWholeSeriesWatchChange(item)) return null;
  const direct = /^anilist:([1-9]\d{0,8})$/.exec(item.media);
  if (direct) return { targets: [{ id: Number(direct[1]), direct: true }] };
  const provider = /^(tmdb|tvdb):([1-9]\d{0,8})$/.exec(item.media);
  let prefix = provider ? provider[1] + "_show:" + provider[2] + ":s" : "imdb_show:" + item.media + ":s";
  let episodeCount;
  if (/^tt\d{1,12}$/.test(item.media) && !Object.keys(mappings).some(key => key.startsWith(prefix))) {
    const metadata = await loadImdbTrackingMetadata(item.media, { fetchImpl, cache, now });
    if (!metadata) return null;
    const tvdbPrefix = "tvdb_show:" + metadata.tvdbId + ":s";
    prefix = metadata.tvdbId && Object.keys(mappings).some(key => key.startsWith(tvdbPrefix))
      ? tvdbPrefix : "tmdb_show:" + metadata.tmdbId + ":s";
    const episodes = metadata.videos;
    if (episodes.every(video => Number.isInteger(video.season) && Number.isInteger(video.episode) && video.episode > 0
      && video.id === item.media + ":" + video.season + ":" + video.episode)) {
      // Unrelated films and extras often share season zero in IMDb metadata.
      // Only regular episodes can establish the series total; specials require
      // explicit coverage of an already identified AniList entry below.
      episodeCount = new Set(episodes.filter(video => video.season > 0).map(video => video.id)).size;
    }
  }
  if (!provider && !/^tt\d{1,12}$/.test(item.media)) return null;
  const targets = new Map();
  for (const [descriptor, mapping] of Object.entries(mappings)) {
    if (!descriptor.startsWith(prefix) || !/^[1-9]\d{0,2}$/.test(descriptor.slice(prefix.length))) continue;
    const sources = [];
    for (const [target, ranges] of Object.entries(mapping)) {
      if (!/^anilist:[1-9]\d{0,8}$/.test(target)) continue;
      if (!Object.keys(ranges).length) return null;
      const id = Number(target.slice(8));
      const coverage = targets.get(id) ?? [];
      for (const [source, destination] of Object.entries(ranges)) {
        const from = parseRange(source), to = parseRange(destination);
        if (!from || !to || from.end - from.start !== to.end - to.start
          || sources.some(other => from.start <= other.end && other.start <= from.end)) return null;
        sources.push(from);
        coverage.push(to);
      }
      targets.set(id, coverage);
    }
  }
  // Specials can be part of the same AniList entry. Fill their explicit ranges
  // only for entries already identified by regular seasons.
  for (const [target, ranges] of Object.entries(mappings[prefix + "0"] ?? {})) {
    const coverage = targets.get(Number(target.replace(/^anilist:/, "")));
    if (!target.startsWith("anilist:") || !coverage) continue;
    for (const [source, destination] of Object.entries(ranges)) {
      const from = parseRange(source), to = parseRange(destination);
      if (from && to && from.end - from.start === to.end - to.start) coverage.push(to);
    }
  }
  return targets.size ? { targets: [...targets].map(([id, coverage]) => ({ id, coverage })), episodeCount } : null;
}

function coversSeriesTarget(target, media, series) {
  if (!media || !seriesFormats.has(media.format) || media.status !== "FINISHED"
    || !Number.isInteger(media.episodes) || media.episodes <= 0) return false;
  if (target.direct) return true;
  let covered = 0;
  for (const range of [...target.coverage].sort((left, right) => left.start - right.start)) {
    if (range.start > covered + 1) break;
    covered = Math.max(covered, range.end);
  }
  return covered >= media.episodes || (series.targets.length === 1 && series.episodeCount === media.episodes);
}

function trackerMediaBase(row) {
  return mediaPattern.exec(row.media)?.[1] ?? row.media;
}

export async function describeTrackerActivity(rows, loadMedia, {
  fetchImpl = fetchWithCatalogDeadline, cache = imdbMetadataCache, now = Date.now, loadMappings = async () => ({}),
} = {}) {
  const scope = row => trackerMediaBase(row) + (mediaPattern.exec(row.media)?.[2] ? ":s" + mediaPattern.exec(row.media)[2] : "");
  const known = new Map(rows.filter(row => row.title).map(row => [scope(row), row.title]));
  const titles = new Map(rows.filter(row => row.title || known.has(scope(row))).map(row => [row.media, row.title || known.get(scope(row))]));
  const targets = new Map();
  for (const row of rows) {
    if (!titles.has(row.media) && row.media.startsWith("anilist:")) targets.set(row.media, [Number(row.media.split(":")[1])]);
  }
  const providers = rows.filter(row => !titles.has(row.media) && /^(tmdb|tvdb):/.test(row.media));
  if (providers.length) {
    try {
      const mappings = await loadMappings();
      for (const row of providers) {
        const match = mapTrackerItem(row, mappings);
        const series = match ? null : await resolveTrackerSeries({ ...row, action: "watched", media: trackerMediaBase(row) }, mappings);
        targets.set(row.media, match ? [match.id] : series?.targets.map(target => target.id) ?? []);
      }
    } catch { /* Titles remain available from stored results when mapping data is unavailable. */ }
  }
  const ids = [...new Set([...targets.values()].flat())];
  if (ids.length) {
    try {
      const media = new Map((await loadMedia(ids)).map(item => [item.id, item.title?.userPreferred]));
      for (const [key, ids] of targets) {
        const names = ids.map(id => media.get(id)).filter(Boolean);
        if (names.length) titles.set(key, [...new Set(names)].join(", "));
      }
    } catch { /* Activity display is still usable if AniList cannot supply a title. */ }
  }
  const imdb = new Map(rows.filter(row => !titles.has(row.media) && row.media.startsWith("tt"))
    .map(row => [trackerMediaBase(row), row.type]));
  const imdbTitles = new Map();
  const lookups = [...imdb];
  let next = 0;
  const deadline = now() + 6000;
  await Promise.all(Array.from({ length: Math.min(4, lookups.length) }, async () => {
    while (next < lookups.length && now() < deadline) {
      const [id, type] = lookups[next++];
      const metadata = await loadImdbTrackingMetadata(id, { fetchImpl, cache, now }, type).catch(() => null);
      if (metadata?.title) imdbTitles.set(id, metadata.title);
    }
  }));
  return rows.map(row => ({ ...row, title: row.title || titles.get(row.media) || imdbTitles.get(trackerMediaBase(row)) }));
}

function skipReason(item, planning) {
  if (item.action === "libraryAdd") return planning ? null : "Saved-title tracking is off.";
  if (item.action === "start" || item.action === "pause") return "Playback only.";
  if (item.action === "libraryRemove") return "Keep the AniList entry and progress.";
  if (item.action === "stop" && (!item.duration || item.time > item.duration)) return "Playback duration or position is unavailable.";
  if (item.action === "stop" && item.time / item.duration < 0.9) return "Below 90% completion.";
  return null;
}

function supersedeHeldEpisodes(rows, id, episode) {
  for (const row of rows) {
    if (row.held && row.match?.id === id && row.match.episode >= episode) {
      row.held = false;
      row.result = "Superseded by a later unwatch change.";
    }
  }
}

export async function previewTracker(tracker, loadMappings, loadMedia, resolveItem = resolveTrackerItem, resolveSeries = resolveTrackerSeries) {
  const rows = tracker.items.map(item => ({ ...item, wasMappingRetry: item.retryMapping === true,
    retryMapping: false, result: skipReason(item, tracker.planning) }));
  const candidates = rows.filter(row => !row.result);
  let mappings = {};
  if (candidates.some(row => /^(?:tt|tmdb:|tvdb:)/.test(row.media))) mappings = await loadMappings();
  for (const row of candidates) {
    if (isWholeSeriesWatchChange(row)) row.series = await resolveSeries(row, mappings);
    else row.match = await resolveItem(row, mappings);
    if (!row.match && !row.series) {
      row.retryMapping = true;
      row.result = "Waiting for a verified episode mapping. AniBloom will retry automatically.";
    }
  }
  const targets = row => row.series?.targets.map(({ id }) => ({ id })) ?? (row.match ? [row.match] : []);
  const history = [];
  const retrySequence = Math.min(...candidates.filter(row => row.wasMappingRetry).map(row => row.sequence));
  for (const intent of tracker.journal ?? []) {
    if (intent.targets?.length || intent.sequence <= retrySequence || candidates.some(row => row.eventId === intent.eventId)
      || ["libraryAdd", "libraryRemove"].includes(intent.action)) { history.push(intent); continue; }
    const series = isWholeSeriesWatchChange(intent) ? await resolveSeries(intent, mappings) : null;
    const match = series ? null : await resolveItem(intent, mappings);
    history.push({ ...intent, targets: targets({ series, match }) });
  }
  const journal = [...history, ...candidates.map(row => ({ ...intentRecord(row), targets: targets(row) }))];
  for (const row of candidates.filter(row => row.retryMapping || row.wasMappingRetry
    || journal.some(intent => intent.batch && intent.sequence > row.sequence))) {
    const newer = journal.some(intent => intentSupersedes(row, intent)
      || targets(row).some(target => intent.targets?.some(next => intentSupersedes(row, intent, target, next))));
    if (newer) {
      row.result = "Superseded by a newer watch or library change.";
      row.retryMapping = false;
      delete row.match;
      delete row.series;
    }
  }
  const ids = [...new Set(candidates.flatMap(row => row.series ? row.series.targets.map(target => target.id) : row.match ? [row.match.id] : []))];
  const media = new Map((ids.length ? await loadMedia(ids) : []).map(item => [item.id, item]));
  const states = new Map();
  for (const row of candidates.filter(row => row.match || row.series)) {
    if (row.series) {
      const reset = row.action === "unwatched";
      if (!row.series.targets.every(target => reset
        ? seriesFormats.has(media.get(target.id)?.format)
        : coversSeriesTarget(target, media.get(target.id), row.series))) {
        row.result = "Review required — the series must map to complete, finished AniList entries with known episode totals.";
        row.retryMapping = true;
        continue;
      }
      row.writes = [];
      const titles = [];
      for (const target of row.series.targets) {
        const item = media.get(target.id);
        const state = states.get(target.id) ?? { progress: item.mediaListEntry?.progress ?? 0, status: item.mediaListEntry?.status };
        titles.push(item.title?.userPreferred ?? String(item.id));
        if (reset) supersedeHeldEpisodes(candidates, target.id, 1);
        const status = reset ? "PLANNING" : "COMPLETED";
        const progress = reset ? 0 : item.episodes;
        if ((state.status || !reset) && (state.status !== status || state.progress !== progress)) {
          row.writes.push({ mediaId: item.id, status, progress,
            ...(item.mediaListEntry?.id && { id: item.mediaListEntry.id }) });
        }
        states.set(target.id, { progress, status: state.status || !reset ? status : undefined, pending: new Set() });
      }
      row.title = titles.join(", ");
      row.syncResult = (reset ? "Synced Plan to Watch · 0 episodes · " : "Synced Completed · ") + titles.join(", ") + ".";
      row.result = row.writes.length ? "Would " + (reset ? "reset to Plan to Watch" : "mark Completed") + " · " + titles.join(", ") + "."
        : reset ? "Already unwatched on AniList." : "Already completed on AniList.";
      continue;
    }
    const { id, episode } = row.match;
    const item = media.get(id);
    if (!item || (row.type === "movie" ? item.format !== "MOVIE" : !seriesFormats.has(item.format))) {
      row.result = "Review required — AniList could not confirm the media type.";
      row.retryMapping = true;
      continue;
    }
    row.title = item.title?.userPreferred;
    const state = states.get(id) ?? { progress: item.mediaListEntry?.progress ?? 0, status: item.mediaListEntry?.status,
      pending: new Set() };
    states.set(id, state);
    if (row.action === "libraryAdd") {
      row.result = state.status ? "Already on your AniList." : "Would add to Planning.";
      if (!state.status) row.write = { mediaId: id, status: "PLANNING" };
      state.status ??= "PLANNING";
    } else if (row.action === "unwatched") {
      supersedeHeldEpisodes(candidates, id, episode);
      state.pending = new Set([...state.pending].filter(value => value < episode));
      if (episode > state.progress || !state.status) {
        row.result = "Already unwatched on AniList.";
      } else {
        state.progress = episode - 1;
        state.status = state.progress ? "CURRENT" : "PLANNING";
        row.write = { mediaId: id, status: state.status, progress: state.progress,
          ...(item.mediaListEntry?.id && { id: item.mediaListEntry.id }) };
        row.result = "Would roll back to episode " + state.progress + ".";
      }
    } else if (state.status && !["CURRENT", "PLANNING"].includes(state.status)) {
      row.result = "Keep existing AniList status (" + state.status + ").";
    } else if (item.episodes && episode > item.episodes) {
      row.result = "Review required — episode exceeds the AniList total.";
      row.retryMapping = true;
    } else if (episode <= state.progress || state.pending.has(episode)) {
      row.result = "Already counted.";
    } else {
      state.pending.add(episode);
      const before = state.progress;
      while (state.pending.delete(state.progress + 1)) state.progress++;
      if (state.progress === before) {
        row.held = true;
        row.result = "Held for missing episode " + (before + 1) + ".";
      } else {
        const complete = item.status === "FINISHED" && state.progress === item.episodes;
        state.status = complete ? "COMPLETED" : "CURRENT";
        row.write = { mediaId: id, status: state.status, progress: state.progress,
          ...(item.mediaListEntry?.id && { id: item.mediaListEntry.id }) };
        row.result = "Would set " + (complete ? "Completed" : "Watching") + " · " + before + " → " + state.progress
          + (item.episodes ? "/" + item.episodes : "") + ".";
      }
    }
  }
  return rows.reverse();
}

// The version check spans the file store and Redis. A second device can append events
// while a worker holds the lease, without replacing the queue it is processing.
async function editLiveTracker(store, id, key, edit) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const conn = await store.getAniList(id);
    if (!conn?.tracker?.sync || conn.tracker.authBlocked || conn.tracker.key !== key || conn.expiresAt <= Date.now()) return null;
    const tracker = { ...conn.tracker };
    const next = { ...conn, tracker };
    if (!edit(tracker, next)) return null;
    tracker.version = randomUUID();
    if (await store.updateAniList(id, conn.revision, next, conn.tracker.version)) return next;
  }
  throw new Error("Concurrent tracker update");
}

function recordOutcomes(tracker, outcomes) {
  tracker.items = tracker.items.map(item => {
    const outcome = outcomes.get(item.eventId);
    return outcome ? { ...item, result: outcome.result, title: outcome.title } : item;
  });
  tracker.journal = (tracker.journal ?? []).map(item => outcomes.get(item.eventId)?.targets?.length
    ? { ...item, targets: outcomes.get(item.eventId).targets } : item);
  tracker.pending = tracker.pending.flatMap(item => {
    const outcome = outcomes.get(item.eventId);
    if (!outcome) return [item];
    if (outcome.retryMapping) return [{ ...item, retryMapping: true, nextAttemptAt: Date.now() + TRACKER_RETRY_INTERVAL }];
    return outcome.held ? [{ ...item, retryMapping: false, nextAttemptAt: Date.now() + TRACKER_RETRY_INTERVAL }] : [];
  });
  if (!tracker.pending.length) tracker.journal = [];
}

async function syncBatch(id, conn, stillOwner, aniList, loadMappings) {
  const rows = (await previewTracker({ ...conn.tracker, items: conn.tracker.pending.filter(item => !item.nextAttemptAt || item.nextAttemptAt <= Date.now()) },
    loadMappings, ids => aniList.trackingMedia(id, conn, ids))).reverse();
  // Make one write per installment even when Nuvio marks a whole season at once.
  const changes = new Map();
  for (const row of rows) {
    for (const write of row.writes ?? (row.write ? [row.write] : [])) changes.set(write.mediaId, write);
  }
  const outcomes = new Map();
  for (const row of rows) {
    let result = row.result;
    let held = row.held === true;
    if (held && row.match && changes.get(row.match.id)?.progress >= row.match.episode) {
      result = "Synced with the missing episodes.";
      held = false;
    }
    if (row.write) {
      const final = changes.get(row.match.id);
      result = final.status === "PLANNING" ? final.progress === 0 ? "Synced Plan to Watch · 0 episodes." : "Added to Planning."
        : "Synced " + (final.status === "COMPLETED" ? "Completed" : "Watching") + " · episode " + final.progress + ".";
    }
    if (row.writes?.length) {
      const unchanged = row.writes.every(write => changes.get(write.mediaId)?.status === write.status
        && changes.get(write.mediaId)?.progress === write.progress);
      result = unchanged ? row.syncResult : "Synced the latest watch changes.";
    }
    outcomes.set(row.eventId, { held, result, title: row.title, mediaId: row.match?.id,
      mediaIds: row.writes?.map(write => write.mediaId), retryMapping: row.retryMapping === true && !row.write && !row.writes?.length,
      targets: row.series?.targets.map(({ id }) => ({ id })) ?? (row.match ? [row.match] : []) });

  }
  const confirmedIds = new Set();
  for (const change of changes.values()) {
    const current = await stillOwner();
    if (!current) return null;
    if (current.tracker.sequence !== conn.tracker.sequence) return STALE_BATCH;
    await aniList.saveTrackingEntry(id, current, change);
    confirmedIds.add(change.mediaId);
    const confirmed = new Map([...outcomes].filter(([, row]) => row.mediaIds?.length
      ? row.mediaIds.every(id => confirmedIds.has(id)) : row.mediaId === change.mediaId));
    if (!await stillOwner((tracker, next) => {
      recordOutcomes(tracker, confirmed);
      next.listCacheRevision = randomUUID();
    })) return null;
  }
  return outcomes;
}

export async function syncTracker(id, key, store, aniList, loadMappings, {
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  force = false,
} = {}) {
  const owner = randomUUID();
  const edit = callback => editLiveTracker(store, id, key, callback);
  const leaseMs = 60000;
  let retries = 0;
  while (true) {
    let claimed = false;
    const conn = await edit(tracker => {
      claimed = false;
      if (tracker.retryAt > Date.now() || tracker.lease?.until > Date.now()) return false;
      const previousLength = tracker.pending?.length ?? 0;
      prepareRetryQueue(tracker);
      if (force) {
        tracker.pending = tracker.pending.map(item => ({ ...item, nextAttemptAt: 0 }));
      }
      if (!tracker.pending.some(item => !item.nextAttemptAt || item.nextAttemptAt <= Date.now())) {
        return previousLength !== tracker.pending.length;
      }
      tracker.lease = { owner, until: Date.now() + leaseMs };
      claimed = true;
      return true;
    });
    if (!conn || !claimed) return;
    force = false;
    const renew = checkpoint => edit((tracker, next) => {
      if (tracker.lease?.owner !== owner || tracker.lease.until <= Date.now()) return false;
      tracker.lease = { owner, until: Date.now() + leaseMs };
      checkpoint?.(tracker, next);
      return true;
    });
    let outcomes;
    try {
      outcomes = await syncBatch(id, conn, renew, aniList, loadMappings);
    } catch (error) {
      const delay = error.retryAfter ? Math.max(1000, error.retryAfter * 1000) : retries ? 30000 : 1000;
      const failed = await edit(tracker => {
        if (tracker.lease?.owner !== owner) return false;
        delete tracker.lease;
        tracker.retryAt = Date.now() + delay;
        tracker.error = error.status === 409 ? "Reconnect AniList to resume sync." : "Update pending. AniBloom will retry.";
        if (error.status === 409) tracker.authBlocked = true;
        return true;
      });
      if (!failed || retries++ || delay > 60000 || error.status === 409) return;
      await sleep(delay);
      continue;
    }
    if (!outcomes) return;
    if (outcomes === STALE_BATCH) {
      await edit(tracker => {
        if (tracker.lease?.owner !== owner) return false;
        delete tracker.lease;
        return true;
      });
      continue;
    }
    const saved = await edit(tracker => {
      if (tracker.lease?.owner !== owner) return false;
      delete tracker.lease;
      delete tracker.retryAt;
      delete tracker.error;
      recordOutcomes(tracker, outcomes);
      return true;
    });
    if (!saved?.tracker.pending.some(item => !outcomes.has(item.eventId) && (!item.nextAttemptAt || item.nextAttemptAt <= Date.now()))) return;
  }
}
