import { fetchProviderJson } from "./catalog-deadline.js";

const records = new Map();

export async function loadAnimeMapperEpisodeRecord(malId, { fetchImpl, now = Date.now }) {
  let record = records.get(malId);
  if (!record || record.expiresAt <= now()) {
    const bucket = String(Math.floor(malId / 1000)).padStart(3, "0");
    const data = await fetchProviderJson("https://cdn.jsdelivr.net/gh/subhajeetch-fl/anime-mapper@main/data/anime/"
      + bucket + "/" + malId + ".json", { fetchImpl, timeoutMs: 3000 }).catch(() => null);
    record = { data, expiresAt: now() + (data ? 60 * 60 * 1000 : 60000) };
    if (records.size >= 128) records.delete(records.keys().next().value);
    records.set(malId, record);
  }
  return record.data;
}

// Supplement a stale range only with an independently identified episode.
// A shared show ID or matching episode number by itself is insufficient.
export async function resolveVerifiedEpisode(metadata, video, season, mappings, { fetchImpl, now, mapEpisode }) {
  const descriptors = ["tmdb_show:" + metadata.tmdbId + ":s" + season,
    ...(metadata.tvdbId ? ["tvdb_show:" + metadata.tvdbId + ":s" + season] : [])];
  const candidates = new Set();
  for (const descriptor of descriptors) {
    const source = mappings[descriptor] ?? {};
    for (const [target, ranges] of Object.entries(source)) {
      if (/^anilist:[1-9]\d*$/.test(target) && Object.keys(ranges).length) candidates.add(target);
      if (/^(?:tmdb|tvdb)_show:/.test(target)) {
        for (const id of Object.keys(mappings[target] ?? {})) if (/^anilist:[1-9]\d*$/.test(id)) candidates.add(id);
      }
    }
  }
  // Some metadata providers split a single installment into many seasons while
  // the mapping dataset keeps one absolute season. Look across the same show
  // only when this season has no declared candidates; episode identity and
  // already-mapped anchors below must still agree.
  const expanded = !candidates.size;
  if (expanded) {
    if (descriptors.some(key => Object.keys(mappings[key] ?? {}).some(target => target.startsWith("anilist:")))) return null;
    for (const [descriptor, links] of Object.entries(mappings)) {
      if (!descriptor.startsWith("tmdb_show:" + metadata.tmdbId + ":s") || descriptor.endsWith(":s0")) continue;
      for (const [target, ranges] of Object.entries(links)) {
        if (/^anilist:[1-9]\d*$/.test(target) && Object.keys(ranges).length) candidates.add(target);
      }
    }
  }
  if (candidates.size !== 1) return null;
  const [target] = candidates;
  const malIds = Object.keys(mappings[target] ?? {}).filter(key => /^mal:[1-9]\d*$/.test(key));
  if (malIds.length !== 1) return null;
  const malId = Number(malIds[0].slice(4)), id = Number(target.slice(8));
  const data = await loadAnimeMapperEpisodeRecord(malId, { fetchImpl, now });
  if (Number(data?.mappings?.mal) !== malId || Number(data?.mappings?.anilist) !== id
    || Number(data.mappings.tmdb) !== metadata.tmdbId) return null;
  if (expanded && (!Number.isInteger(data.episodeCount) || data.episodeCount < 1)) return null;
  const sameEpisode = (video, episode) => {
    if (video.tvdbId && Number(episode.tvdbId) === video.tvdbId
      && Number(episode.tvdbShowId) === metadata.tvdbId) return true;
    const title = video.title?.normalize("NFKC").trim().toLowerCase();
    return title && video.airDate && episode.airDate === video.airDate
      && Object.values(episode.title ?? {}).some(value => typeof value === "string"
        && value.normalize("NFKC").trim().toLowerCase() === title);
  };
  const episodes = Object.entries(data.episodes ?? {}).filter(([key, episode]) => /^[1-9]\d*$/.test(key) && String(episode.episode) === key);
  // Check already-mapped overlap as well: some lists count specials or recaps
  // differently even though the show identity agrees across providers.
  let anchors = 0;
  for (const [key, episode] of episodes) {
    const known = (metadata.videos ?? []).filter(source => sameEpisode(source, episode));
    if (known.length !== 1) continue;
    const mapped = mapEpisode?.(known[0]);
    if (!mapped) continue;
    if (mapped.id !== id || mapped.episode !== Number(key)) return null;
    anchors++;
  }
  if (!anchors) return null;
  const matches = episodes.filter(([key, episode]) => {
    if (!/^[1-9]\d*$/.test(key) || String(episode.episode) !== key) return false;
    return (!expanded || Number(key) <= data.episodeCount) && sameEpisode(video, episode);
  });
  return matches.length === 1 ? { id, episode: Number(matches[0][0]) } : null;
}
