import { ANILIST_PAGE_SIZE, FETCH_TIMEOUT_MS } from "./catalog-config.js";
import { queryScheduleMediaByIds } from "./catalog-anilist.js";
import { fetchWithCatalogDeadline } from "./catalog-deadline.js";
import { getCatalogRuntimeCache, setCatalogRuntimeCache } from "./catalog-runtime-cache.js";

const pending = new Map();
let retryAt = 0;

function weekQuery(timestamp) {
  // ISO weeks belong to the year containing their Thursday.
  const thursday = new Date(timestamp);
  thursday.setUTCHours(0, 0, 0, 0);
  thursday.setUTCDate(thursday.getUTCDate() + 3 - (thursday.getUTCDay() + 6) % 7);
  const year = thursday.getUTCFullYear();
  const week = 1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / 604800000);
  return new URLSearchParams({ year, week, tz: "UTC" }).toString();
}

async function cached(key, ttl, load) {
  const found = await getCatalogRuntimeCache(key);
  if (found !== null) return found;
  if (!pending.has(key)) {
    const promise = load().then(async value => {
      await setCatalogRuntimeCache(key, value, ttl);
      return value;
    }).finally(() => pending.delete(key));
    pending.set(key, promise);
  }
  return pending.get(key);
}

async function request(path, allowMissing = false) {
  const token = process.env.ANIMESCHEDULE_API_TOKEN;
  if (!token) throw new Error("AnimeSchedule is unavailable");
  retryAt = Math.max(retryAt, Number(await getCatalogRuntimeCache("animeschedule:retry-at")) || 0);
  if (retryAt > Date.now()) throw Object.assign(new Error("AnimeSchedule rate limited"), {
    retryAfterSeconds: Math.ceil((retryAt - Date.now()) / 1000),
  });
  const response = await fetchWithCatalogDeadline("https://animeschedule.net/api/v3/" + path, {
    headers: { Authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.text();
    if (allowMissing && response.status === 404) return null;
    const error = new Error("AnimeSchedule request failed (" + response.status + ")");
    if (response.status === 429) {
      const reset = Number(response.headers.get("X-RateLimit-Reset")) * 1000;
      const seconds = Number(response.headers.get("Retry-After")) || Math.ceil((reset - Date.now()) / 1000);
      error.retryAfterSeconds = seconds > 0 ? seconds : 60;
      retryAt = Date.now() + error.retryAfterSeconds * 1000;
      await setCatalogRuntimeCache("animeschedule:retry-at", retryAt, error.retryAfterSeconds);
    }
    throw error;
  }
  return response.json();
}

function timetable(query) {
  return cached("animeschedule:sub-week:" + query, 300, async () => {
    const rows = await request("timetables/sub?" + query);
    if (!Array.isArray(rows)) throw new Error("Invalid AnimeSchedule timetable");
    return rows.filter(row => row?.airType === "sub" && row.airingStatus !== "delayed-air"
      && row.status !== "Delayed" && typeof row.route === "string" && /^[a-z0-9_-]+$/i.test(row.route)
      && Number.isFinite(row.episodeNumber) && row.episodeNumber > 0 && Number.isFinite(Date.parse(row.episodeDate)))
      .map(row => ({ route: row.route, episode: row.episodeNumber, airingAt: Date.parse(row.episodeDate) / 1000 }));
  });
}

function aniListId(route) {
  return cached("animeschedule:anilist-id:" + route, 86400, async () => {
    const show = await request("anime/" + encodeURIComponent(route), true);
    const link = show?.websites?.aniList;
    const id = /^(?:https?:\/\/)?(?:www\.)?anilist\.co\/anime\/(\d+)(?:[/?#]|$)/i.exec(link)?.[1];
    return show?.route === route && id ? Number(id) : 0;
  });
}

export async function querySubSchedulePage(start, end, future, page) {
  const weeks = [...new Set([weekQuery(start), weekQuery(end - 1)])];
  const weeksRows = await Promise.all(weeks.map(timetable));
  const all = weeksRows.flat().filter(row => row.airingAt * 1000 > start && row.airingAt * 1000 < end);
  all.sort((a, b) => (future ? a.airingAt - b.airingAt : b.airingAt - a.airingAt) || a.route.localeCompare(b.route));
  const unique = new Map();
  for (const row of all) {
    const key = row.route + ":" + row.episode;
    if (!unique.has(key)) unique.set(key, row);
  }
  const rows = [...unique.values()].slice((page - 1) * ANILIST_PAGE_SIZE, page * ANILIST_PAGE_SIZE);
  const routes = [...new Set(rows.map(row => row.route))];
  const ids = new Map();
  for (let i = 0; i < routes.length; i += 5) {
    await Promise.all(routes.slice(i, i + 5).map(async route => ids.set(route, await aniListId(route))));
  }
  const mediaIds = [...new Set(ids.values())].filter(Boolean);
  const media = mediaIds.length ? await queryScheduleMediaByIds(mediaIds) : [];
  const byId = new Map(media.map(entry => [entry.id, entry]));
  // Preserve source page length so unmapped rows cannot truncate later pages.
  return rows.map(({ route, episode, airingAt }) => ({ episode, airingAt, media: byId.get(ids.get(route)) }));
}
