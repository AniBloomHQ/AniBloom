import { fetchProviderJson } from "./catalog-deadline.js";
import { loadAnimeMapperEpisodeRecord } from "./tracker-episode-mapping.js";

const metadata = new Map();
export function clearTrackerBridgeCache() { metadata.clear(); }
export const normalizedEpisodeTitle = value => typeof value === "string"
  ? value.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu, "").trim() : "";
const specificTitle = value => normalizedEpisodeTitle(value) && !/^(?:episode|ep|special)\s*\d+$/i.test(value.trim());
const date = value => /^\d{4}-\d{2}-\d{2}/.exec(value ?? "")?.[0];

export function hasCachedBridgeMetadata(tmdbId, now = Date.now) {
  return (metadata.get(Number(tmdbId))?.expiresAt ?? 0) > now();
}

// This public, keyless addon explicitly returns a TMDB root and its episode
// identifiers. Its episode identity must also agree with independent metadata.
export async function loadTmdbBridgeMetadata(tmdbId, { fetchImpl, now = Date.now }) {
  let cached = metadata.get(tmdbId);
  if (cached?.expiresAt > now()) return cached.value;
  const data = await fetchProviderJson("https://tmdb.elfhosted.com/meta/series/tmdb:" + tmdbId + ".json",
    { fetchImpl, timeoutMs: 3000 }).catch(() => null);
  const meta = data?.meta;
  const valid = meta?.id === "tmdb:" + tmdbId && meta.type === "series" && /^tt\d{1,12}$/.test(meta.imdb_id ?? "") && Array.isArray(meta.videos);
  const value = valid ? { imdbId: meta.imdb_id, tmdbId, videos: meta.videos.filter(row => row && typeof row === "object").map(row => ({
    id: row.id, season: Number(row.season), episode: Number(row.episode ?? row.number), title: row.name,
    airDate: date(row.released ?? row.firstAired),
  })).filter(row => Number.isInteger(row.season) && row.season >= 0 && Number.isInteger(row.episode) && row.episode > 0) } : null;
  if (metadata.size >= 512) metadata.delete(metadata.keys().next().value);
  metadata.set(tmdbId, { value, expiresAt: now() + (value ? 15 * 60 * 1000 : 60000) });
  return value;
}

export function verifiedEpisodeAlias(source, video, independent) {
  if (source.imdbId !== independent.imdbId || source.tmdbId !== independent.tmdbId
    || !specificTitle(video.title) || !video.airDate) return null;
  // A generated same-number ID alone is not a bridge: require the actual title
  // and date, and reject duplicate episode identities within either inventory.
  const title = normalizedEpisodeTitle(video.title);
  const same = row => specificTitle(row.title) && normalizedEpisodeTitle(row.title) === title && row.airDate === video.airDate;
  if (source.videos.filter(same).length !== 1) return null;
  const matches = independent.videos.filter(same);
  const canonical = matches.length === 1 ? matches[0] : null;
  return canonical && canonical.id === `${independent.imdbId}:${canonical.season}:${canonical.episode}` ? canonical : null;
}

export async function resolveTmdbEpisodeAlias(item, tmdbId, season, episode, { fetchImpl, now, loadImdb }) {
  const source = await loadTmdbBridgeMetadata(tmdbId, { fetchImpl, now });
  if (!source) return null;
  const matches = source.videos.filter(row => row.season === season && row.episode === episode);
  if (matches.length !== 1) return null;
  const video = matches[0];
  if (video.id !== `${source.imdbId}:${season}:${episode}` && video.id !== `tmdb:${tmdbId}:${season}:${episode}`) return null;
  const independent = await loadImdb(source.imdbId);
  if (!independent) return null;
  const canonical = verifiedEpisodeAlias(source, video, independent);
  return canonical ? { media: canonical.id, independent } : null;
}

export async function resolveMalEpisodeAlias(item, malId, season, episode, mappings, { fetchImpl, now, loadImdb }) {
  const record = await loadAnimeMapperEpisodeRecord(malId, { fetchImpl, now });
  const anilistId = Number(record?.mappings?.anilist), tmdbId = Number(record?.mappings?.tmdb);
  if (Number(record?.mappings?.mal) !== malId || !Number.isSafeInteger(tmdbId) || tmdbId <= 0
    || !mappings[`anilist:${anilistId}`]?.[`mal:${malId}`]) return null;
  const source = await loadTmdbBridgeMetadata(tmdbId, { fetchImpl, now });
  if (!source) return null;
  const independent = await loadImdb(source.imdbId);
  if (!independent || independent.tmdbId !== tmdbId
    || (record.mappings.tvdb && Number(record.mappings.tvdb) !== independent.tvdbId)) return null;
  const candidates = independent.videos.filter(row => row.season === season && row.episode === episode);
  if (candidates.length !== 1) return null;
  const canonical = candidates[0];
  // MAL can name one installment while Nuvio's grouped details span the whole
  // franchise. Never interpret the provider episode as the MAL episode number.
  const exact = Object.entries(record.episodes ?? {}).filter(([number, row]) => /^[1-9]\d*$/.test(number) && String(row.episode) === number
    && Number(row.seasonNumber) === season && Number(row.episodeNumber) === episode
    && Number(row.tvdbShowId) === independent.tvdbId && Number(row.tvdbId) === canonical.tvdbId);
  const own = exact.length === 1 && Number.isInteger(record.episodeCount) && record.episodeCount > 0
    && Number(exact[0][0]) <= record.episodeCount;
  const historyTitle = specificTitle(item.title) && normalizedEpisodeTitle(item.title) === normalizedEpisodeTitle(canonical.title);
  if (!own && !historyTitle) return null;
  const counterparts = source.videos.filter(video => video.airDate === canonical.airDate
    && normalizedEpisodeTitle(video.title) === normalizedEpisodeTitle(canonical.title));
  if (counterparts.length !== 1 || verifiedEpisodeAlias(source, counterparts[0], independent)?.id !== canonical.id) return null;
  return { media: canonical.id, independent,
    ...(own && { own: { id: anilistId, episode: Number(exact[0][0]) } }) };
}
