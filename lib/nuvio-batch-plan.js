import { createHash } from "node:crypto";
import { mapTrackerItem, resolveTrackerItem, resolveTrackerSeries, hasCachedTrackerMetadata } from "./nuvio-tracker.js";
import { watchedKey } from "./nuvio-account.js";
import { checkBatchDeadline, remainingBatchTime } from "./batch-deadline.js";

export const fingerprint = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const mediaState = media => ({ id: media?.id, episodes: media?.episodes, format: media?.format, status: media?.status,
  entry: media?.mediaListEntry ?? null });
const supported = media => media && (media.format === "MOVIE" || ["TV", "TV_SHORT", "ONA", "OVA", "SPECIAL", "MUSIC"].includes(media.format));
const sourceItem = row => ({ media: row.content_id + (row.episode != null ? `:${row.season}:${row.episode}` : ""),
  type: row.content_type, action: "watched", title: row.title });
function range(value) {
  const match = /^(\d+)(?:-(\d*))?$/.exec(value);
  if (!match) return null;
  return { start: Number(match[1]), end: match[2] === "" ? Infinity : Number(match[2] ?? match[1]) };
}
function provider(descriptor) {
  const match = /^(imdb|tmdb|tvdb)_(show|movie):(tt\d+|\d+)(?::s(\d+))?$/.exec(descriptor);
  if (!match || (match[1] === "imdb") !== match[3].startsWith("tt") || (match[2] === "show" && !match[4])) return null;
  return { content_id: match[1] === "imdb" ? match[3] : `${match[1]}:${match[3]}`,
    content_type: match[2] === "movie" ? "movie" : "series", season: match[2] === "movie" ? null : Number(match[4]) };
}

// Invert only provider-to-AniList ranges, then round-trip every episode. Catalog
// identity links alone never establish an inverse episode order.
export function inverseEpisodes(media, mappings, history = [], descriptors = Object.entries(mappings)) {
  if (!supported(media) || !Number.isInteger(media.episodes) || media.episodes < 1 || media.episodes > 5000) return null;
  const byContent = new Map();
  function add(row, episode) {
    const choices = byContent.get(row.content_id) ?? new Map();
    const previous = choices.get(episode) ?? [];
    if (!previous.some(other => watchedKey(other) === watchedKey(row))) previous.push(row);
    choices.set(episode, previous); byContent.set(row.content_id, choices);
  }
  for (const [descriptor, links] of descriptors) {
    const base = provider(descriptor), ranges = links[`anilist:${media.id}`];
    if (!base || !ranges || (base.content_type === "movie") !== (media.format === "MOVIE")) continue;
    if (base.content_type === "movie") {
      const row = { ...base, episode: null };
      if (mapTrackerItem(sourceItem(row), mappings)?.id === media.id) add(row, 1);
      continue;
    }
    for (const [fromText, toText] of Object.entries(ranges)) {
      const from = range(fromText), to = range(toText);
      if (!from || !to || from.end - from.start !== to.end - to.start) continue;
      for (let episode = Math.max(1, to.start); episode <= Math.min(media.episodes, to.end); episode++) {
        const row = { ...base, episode: from.start + episode - to.start };
        const match = mapTrackerItem(sourceItem(row), mappings);
        if (match?.id === media.id && match.episode === episode) add(row, episode);
      }
    }
  }
  const existing = new Set(history.map(row => row.content_id));
  const candidates = [...byContent].filter(([, episodes]) => episodes.size === media.episodes
    && [...episodes.values()].every(rows => rows.length === 1));
  for (const accept of [id => existing.has(id), id => id.startsWith("tt"), id => id.startsWith("tmdb:"), () => true]) {
    const selected = candidates.filter(([id]) => accept(id));
    if (!selected.length) continue;
    if (selected.length !== 1) return null;
    return Array.from({ length: media.episodes }, (_, index) => ({ ...selected[0][1].get(index + 1)[0], anilistEpisode: index + 1 }));
  }
  return null;
}

export async function buildBatchPlan({ direction, reductions, history, library, mappings, loadMedia,
  resolveItem = resolveTrackerItem, resolveSeries = resolveTrackerSeries, metadataCached = hasCachedTrackerMetadata }) {
  const media = new Map(library.map(row => [row.id, row]));
  const descriptors = new Map();
  for (const [descriptor, links] of Object.entries(mappings)) {
    if (!provider(descriptor)) continue;
    for (const target of Object.keys(links)) {
      if (!/^anilist:\d+$/.test(target)) continue;
      const id = Number(target.slice(8)), entries = descriptors.get(id) ?? [];
      entries.push([descriptor, links]); descriptors.set(id, entries);
    }
  }
  const watched = new Map(), roots = [], skipped = [];
  const fallbackTitles = new Set();
  function allowFallback(row) {
    const key = row.content_type + ":" + row.content_id;
    if (fallbackTitles.has(key) || metadataCached(sourceItem(row))) return true;
    if (fallbackTitles.size >= 32 || remainingBatchTime() < 18000) return false;
    fallbackTitles.add(key); return true;
  }
  for (const row of history) {
    checkBatchDeadline();
    if (row.content_type === "series" && row.episode == null) {
      if (row.season == null) roots.push(row);
      else skipped.push({ title: row.title, reason: "A season summary cannot establish a whole-series watched state." });
      continue;
    }
    if (!/^(tt\d{1,12}|(?:tmdb|tvdb|anilist|mal):[1-9]\d{0,8})$/.test(row.content_id)) {
      skipped.push({ title: row.title, reason: "Unsupported provider identifier." }); continue;
    }
    const input = sourceItem(row);
    if (!/^(tt\d{1,12}|(?:anilist|tmdb|tvdb|mal):[1-9]\d{0,8})(?::\d{1,3}:[1-9]\d{0,4})?$/.test(input.media)) {
      skipped.push({ title: row.title, reason: "Episode season or number requires review." }); continue;
    }
    let match = mapTrackerItem(input, mappings);
    if (!match && !allowFallback(row)) {
      skipped.push({ title: row.title, reason: "Preview metadata lookup limit reached; this title's episode mapping has not been checked." }); continue;
    }
    if (!match) {
      try { match = await resolveItem(input, mappings); }
      catch { skipped.push({ title: row.title, reason: "Episode metadata is temporarily unavailable. Try a fresh preview later." }); continue; }
    }
    if (!match) { skipped.push({ title: row.title, reason: "Waiting for a verified episode mapping." }); continue; }
    const episodes = watched.get(match.id) ?? new Set(); episodes.add(match.episode); watched.set(match.id, episodes);
  }
  const series = [];
  for (const row of roots.slice(0, 50)) {
    checkBatchDeadline();
    if (/^tt/.test(row.content_id) && !Object.keys(mappings).some(key => key.startsWith("imdb_show:" + row.content_id + ":s"))
      && !allowFallback(row)) {
      skipped.push({ title: row.title, reason: "Additional metadata lookup required. No verified whole-series mapping yet." }); continue;
    }
    const match = await resolveSeries(sourceItem(row), mappings);
    if (match) series.push({ row, match });
    else skipped.push({ title: row.title, reason: "Whole-series mapping requires review." });
  }
  for (const row of roots.slice(50)) skipped.push({ title: row.title, reason: "Whole-series lookup limit reached for this preview." });
  const missing = [...new Set([...watched.keys(), ...series.flatMap(row => row.match.targets.map(target => target.id))])].filter(id => !media.has(id));
  for (const item of missing.length ? await loadMedia(missing) : []) media.set(item.id, item);
  for (const { match } of series) {
    for (const target of match.targets) {
      const item = media.get(target.id);
      if (!supported(item) || item.status !== "FINISHED" || !Number.isInteger(item.episodes) || item.episodes > 5000) continue;
      let covered = 0;
      for (const part of [...(target.coverage ?? [])].sort((a, b) => a.start - b.start)) {
        if (part.start > covered + 1) break;
        covered = Math.max(covered, part.end);
      }
      if (!watched.has(item.id) && (target.direct || covered >= item.episodes || (match.targets.length === 1 && match.episodeCount === item.episodes))) {
        watched.set(item.id, new Set(Array.from({ length: item.episodes }, (_, index) => index + 1)));
      }
    }
  }
  const rows = [];
  const plannedNuvioKeys = new Set();
  const historyByKey = new Map(history.map(row => [watchedKey(row), row]));
  for (const item of media.values()) {
    checkBatchDeadline();
    const entry = item.mediaListEntry;
    const title = item.title?.userPreferred || "Anime";
    if (!supported(item) || ["PAUSED", "DROPPED", "REPEATING"].includes(entry?.status)) {
      if (watched.has(item.id) || entry?.progress) skipped.push({ title, reason: "Preserved paused, dropped, rewatching, or unsupported entry." });
      continue;
    }
    const inverse = inverseEpisodes(item, mappings, history, descriptors.get(item.id) ?? []);
    let progress = 0;
    const episodes = watched.get(item.id) ?? new Set();
    if (direction === "nuvio-to-anilist") {
      if (!episodes.size && !reductions) continue;
      if (reductions && !episodes.size) {
        if (entry?.progress) skipped.push({ title, reason: "No verified Nuvio watched evidence. Snapshot absence alone cannot confirm an unwatch." });
        continue;
      }
      while (episodes.has(progress + 1)) progress++;
      // Snapshot absence can only reduce progress after explicit selection and
      // complete inverse episode coverage, never from an unmapped partial list.
      if (reductions && !inverse) {
        if (entry?.progress > progress) skipped.push({ title, reason: "Reduction needs complete verified episode coverage." });
        progress = Math.max(progress, entry?.progress ?? 0);
      }
      if (!reductions) progress = Math.max(progress, entry?.progress ?? 0);
      if (!Number.isInteger(item.episodes) || item.episodes < progress) {
        if (progress) skipped.push({ title, reason: "Known episode total required." }); continue;
      }
      const status = progress === item.episodes && item.status === "FINISHED" ? "COMPLETED" : progress ? "CURRENT" : "PLANNING";
      if ((!entry && !progress) || (progress === (entry?.progress ?? 0)
        && (status === entry?.status || (!reductions && status !== "COMPLETED")))) continue;
      rows.push({ mediaId: item.id, title, before: mediaState(item), change: { mediaId: item.id,
        ...(entry?.id && { id: entry.id }), progress, status }, description: `${entry?.progress ?? 0} → ${progress} episodes · ${status === "COMPLETED" ? "Completed" : status === "CURRENT" ? "Watching" : "Plan to Watch"}` });
    } else {
      if (!entry) continue;
      if (!inverse || entry.progress > item.episodes) {
        if (entry.progress) skipped.push({ title, reason: "No complete, unambiguous inverse episode mapping." }); continue;
      }
      const push = [], remove = [];
      for (const episode of inverse) {
        const { anilistEpisode, ...target } = episode;
        const current = historyByKey.get(watchedKey(target));
        if (anilistEpisode <= entry.progress && !current) push.push({ ...target, title, watched_at: Date.now() });
        else if (anilistEpisode > entry.progress && current && reductions) remove.push(current);
      }
      // Root badges cannot substitute for per-episode marks. Remove an existing
      // summary when reducing any installment; Nuvio rebuilds it from episodes
      // when details refresh confirms all regular episodes are watched.
      const contentIds = new Set(inverse.map(row => row.content_id));
      if (reductions && entry.progress < item.episodes) {
        for (const root of roots.filter(row => contentIds.has(row.content_id))) remove.push(root);
      }
      const changes = [...remove.map(row => ({ operation: "remove", row })), ...push.map(row => ({ operation: "push", row }))]
        .filter(change => {
          const key = change.operation + watchedKey(change.row);
          if (plannedNuvioKeys.has(key)) return false;
          plannedNuvioKeys.add(key); return true;
        });
      for (const operation of ["remove", "push"]) {
        const group = changes.filter(change => change.operation === operation);
        for (let start = 0; start < group.length; start += 100) {
          const part = group.slice(start, start + 100);
          rows.push({ mediaId: item.id, title, before: mediaState(item),
            push: part.filter(row => row.operation === "push").map(row => row.row),
            remove: part.filter(row => row.operation === "remove").map(row => row.row),
            description: `${part.filter(row => row.operation === "push").length} watched marks to add · ${part.filter(row => row.operation === "remove").length} marks to remove` });
        }
      }
    }
  }
  if (rows.length > 1000) throw new Error("This batch exceeds 1,000 changes. No changes applied.");
  return { rows, skipped: skipped.slice(0, 200), skippedCount: skipped.length };
}
