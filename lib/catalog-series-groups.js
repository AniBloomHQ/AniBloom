import { checkCatalogDeadline } from "./catalog-deadline.js";

const SERIES_FORMATS = new Set(["TV", "TV_SHORT", "ONA", "OVA"]);
const BONUS_FORMATS = new Set(["OVA", "SPECIAL", "ONA", "TV_SHORT"]);
const CONTINUITY = new Set(["PREQUEL", "SEQUEL"]);
const MAX_SERIES_PREQUELS = 8;
const INSTALLMENT_SUFFIX = /(?:\s*[:–—-]\s*|\s+)(?:(?:season|part|cour)\s+(?:\d+|[ivxlcdm]+)|\d+(?:st|nd|rd|th)\s+(?:season|part|cour)|(?:the\s+)?final\s+season)$/i;
const JAPANESE_SUFFIX = /\s*第[0-9一二三四五六七八九十]+(?:期|クール)$/u;
const NUMBERED_SEASON = /(?:\s+|(?<=[!?]))[1-9]\d?$/u;
const BONUS_SUFFIX = /[\s:–—-]+bonus\s+(?:stage|episodes?)[\s–—-]*$/i;
const SUBTITLED_INSTALLMENT = /^(.+:.+?)\s+[-–—]\s+\S/u;

function titleKeys(title = {}, { bonus = false, stripInstallment = true } = {}) {
  return ["english", "romaji", "native"].flatMap(language => {
    const value = title?.[language];
    const original = typeof value === "string" && value.normalize("NFKC").trim();
    if (!original) return [];
    let base = bonus ? original.replace(BONUS_SUFFIX, "") : original;
    if (stripInstallment) {
      let previous;
      do {
        previous = base;
        base = base.replace(INSTALLMENT_SUFFIX, "").replace(JAPANESE_SUFFIX, "").trim();
      } while (base !== previous);
      base = base.replace(NUMBERED_SEASON, "");
      if (language === "romaji") base = base.replace(/\s+[IVX]{1,4}(?=\s*:)/, "");
      if (language === "native") base = base.replace(/(?<=\p{Script=Han})[IVX]{1,4}(?=\s*[~〜])/u, "");
    }
    const subtitled = stripInstallment ? base.match(SUBTITLED_INSTALLMENT)?.[1] : undefined;
    return [base, subtitled].filter(Boolean).flatMap(value => {
      const key = value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      return key ? [{ key: `${language}:${key}`, installment: value !== original }] : [];
    });
  });
}

function bonusParent(row) {
  if (!BONUS_FORMATS.has(row.format)) return null;
  const keys = titleKeys(row.title, { bonus: true });
  if (!Object.values(row.title ?? {}).some(title => typeof title === "string" && BONUS_SUFFIX.test(title.trim()))) return null;
  const parents = (row.relations?.edges ?? [])
    .filter(({ relationType, node }) => relationType === "PARENT" && Number.isInteger(node?.id) && continuityKeys(keys, node).length);
  return parents.length === 1 ? { node: parents[0].node, keys } : null;
}

function bridgeKeys(ownKeys, node) {
  if (node?.format !== "MOVIE") return [];
  const movieKeys = titleKeys(node.title, { stripInstallment: false });
  return ownKeys.filter(({ key, installment }) => installment && key.length >= 12
    && movieKeys.some(movie => movie.key.startsWith(key + " "))).map(({ key }) => key);
}

function groupingKeys(row) {
  const bonus = bonusParent(row);
  if (bonus) return [...continuityKeys(bonus.keys, bonus.node), `anilist:${bonus.node.id}`];
  if (!SERIES_FORMATS.has(row.format)) return [];
  const ownKeys = titleKeys(row.title);
  const keys = new Set();
  for (const { relationType, node } of row.relations?.edges ?? []) {
    if (!CONTINUITY.has(relationType)) continue;
    const matching = continuityKeys(ownKeys, node);
    if (matching.length && Number.isInteger(node.id)) keys.add(`anilist:${node.id}`);
    for (const key of [...matching, ...bridgeKeys(ownKeys, node)]) keys.add(key);
  }
  return [...keys];
}

function continuityKeys(ownKeys, node) {
  if (!SERIES_FORMATS.has(node?.format)) return [];
  return titleKeys(node.title)
    .filter(related => ownKeys.some(own => own.key === related.key && (own.installment || related.installment)))
    .map(related => related.key);
}

function seriesPrequel(row, seriesKeys) {
  const parent = bonusParent(row);
  if (parent) return parent.node.id;
  const keys = titleKeys(row.title);
  const candidates = (row.relations?.edges ?? [])
    .filter(({ relationType, node }) => relationType === "PREQUEL" && Number.isInteger(node?.id));
  const prequels = new Set(candidates.filter(({ node }) => row.format === "MOVIE"
    ? continuityKeys(seriesKeys, node).length : continuityKeys(keys, node).length || bridgeKeys(keys, node).length).map(({ node }) => node.id));
  // Multiple equally plausible predecessors leave the root ambiguous.
  return prequels.size > 1 ? null : prequels.values().next().value;
}

export async function resolveCatalogSeriesRoots(rows, loadMedia, mappedRoots = new Map()) {
  const media = new Map(rows.map(row => [row.id, row]));
  const pending = rows.filter(row => (SERIES_FORMATS.has(row.format) && mappedRoots.has(row.id)) || groupingKeys(row).length)
    .map(row => ({
      id: row.id, current: row, visited: new Set([row.id]), mapped: mappedRoots.get(row.id),
      seriesKeys: titleKeys(row.title, { bonus: Boolean(bonusParent(row)) }),
    }));
  const roots = new Map();
  for (let depth = 0; depth <= MAX_SERIES_PREQUELS && pending.length; depth++) {
    checkCatalogDeadline();
    const nextIds = new Map();
    for (const entry of pending) {
      const next = entry.mapped ?? seriesPrequel(entry.current, entry.seriesKeys);
      if (next === undefined && SERIES_FORMATS.has(entry.current.format)) roots.set(entry.id, entry.current);
      else if (next && !entry.visited.has(next) && depth < MAX_SERIES_PREQUELS) nextIds.set(entry, next);
    }
    const missing = [...new Set(nextIds.values())].filter(id => !media.has(id));
    if (missing.length) {
      let result;
      try { result = await loadMedia(missing); }
      catch { break; } // Keep the installment card if public root metadata is unavailable.
      const fetched = new Map(result.map(row => [row.id, row]));
      for (const id of missing) media.set(id, fetched.get(id));
    }
    pending.length = 0;
    for (const [entry, next] of nextIds) {
      const row = media.get(next);
      if (entry.mapped) {
        if (SERIES_FORMATS.has(row?.format)) roots.set(entry.id, row);
      } else if (SERIES_FORMATS.has(row?.format) || row?.format === "MOVIE") {
        entry.visited.add(next);
        entry.current = row;
        pending.push(entry);
      }
    }
  }
  return roots;
}

// Apply the offset after grouping so adjacent Nuvio pages cannot repeat seasons.
export async function collectGroupedCatalogRows(fetchPage, { skip = 0, limit, maxPages }) {
  const seen = new Set();
  const rows = [];
  for (let page = 1; page <= maxPages; page++) {
    checkCatalogDeadline();
    const { rows: batch, last } = await fetchPage(page);
    for (const row of batch) {
      const keys = [`anilist:${row.id}`, ...groupingKeys(row)];
      const duplicate = keys.some(key => seen.has(key));
      for (const key of keys) seen.add(key);
      if (duplicate) continue;
      rows.push(row);
      if (rows.length === skip + limit) return rows.slice(skip);
    }
    if (last) break;
  }
  return rows.slice(skip, skip + limit);
}
