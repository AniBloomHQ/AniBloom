import { ANILIST_CATALOG_GENRES, NUVIO_PAGE_SIZE } from "./catalog-config.js";

export const MAX_SMART_CATALOGS = 6;
export const SMART_CATALOG_ID = /^smart_[a-f0-9]{32}$/;
export const SMART_STATUSES = [
  ["", "Any status"], ["RELEASING", "Currently airing"], ["FINISHED", "Finished"], ["NOT_YET_RELEASED", "Upcoming"],
];
export const SMART_SORTS = [
  ["POPULARITY_DESC", "Most popular"], ["SCORE_DESC", "Highest rated"], ["START_DATE_DESC", "Newest releases"],
];

export function readSmartRules(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { type, genre = "", status = "", sort = "POPULARITY_DESC", releaseWindow = 0, minScore = 0 } = value;
  if (!["series", "movie"].includes(type) || typeof genre !== "string" || (genre && !ANILIST_CATALOG_GENRES.includes(genre))
    || !SMART_STATUSES.some(([key]) => key === status) || !SMART_SORTS.some(([key]) => key === sort)
    || ![0, 1, 3, 5, 10].includes(releaseWindow) || !Number.isInteger(minScore) || minScore < 0 || minScore > 100) return null;
  return { type, genre, status, sort, releaseWindow, minScore };
}

export function readSmartCatalogs(value) {
  try {
    const list = JSON.parse(value);
    if (!Array.isArray(list) || list.length > MAX_SMART_CATALOGS) return null;
    const seen = new Set();
    return list.map(entry => {
      const rules = readSmartRules(entry?.rules);
      const id = entry?.id;
      const name = typeof entry?.name === "string" ? entry.name.trim() : "";
      if (!rules || typeof id !== "string" || !SMART_CATALOG_ID.test(id) || seen.has(id)
        || !name || name.length > 80 || /\p{Cc}/u.test(name)) throw new Error("Invalid smart catalog");
      seen.add(id);
      return { id, name, rules };
    });
  } catch {
    return null;
  }
}

export function smartManifestCatalogs(catalogs = []) {
  const extra = [{ name: "search" }, { name: "skip" }];
  return catalogs.map(({ id, name, rules }) => ({ id, name, type: rules.type, pageSize: NUVIO_PAGE_SIZE, extra }));
}
