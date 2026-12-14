import { createHash, randomUUID } from "node:crypto";
import { canonicalizeCatalogPage, fetchCatalog } from "./catalog-source.js";
import catalogPreview from "./catalog-preview.js";
import { BASE_URL } from "./config.js";
import { buildManifest } from "./resolver-manifest.js";
import { catalogDefinitions, getSeasonInfo, NUVIO_PAGE_SIZE, parseCatalogExtraPath, usesSubSchedule } from "../lib/catalog-config.js";
import { getCatalogClientIdentifier, MAX_CATALOG_SKIP, normalizeCatalogRequestOptions } from "../lib/catalog-request-guard.js";
import { queryCatalogSeriesByIds, querySmartAnime } from "../lib/catalog-anilist.js";
import { acquireCatalogRequestPermit } from "../lib/catalog-request-rate-limiter.js";
import { projectCatalogPosters } from "../lib/catalog-poster-providers.js";
import { stripCatalogSearchHints, toMetaFromAniList } from "../lib/catalog-meta.js";
import { withCatalogDeadline } from "../lib/catalog-deadline.js";
import { collectGroupedCatalogRows, resolveCatalogSeriesRoots } from "../lib/catalog-series-groups.js";
import { normalizeTitlePreference, projectCatalogMetas, TITLE_PREFERENCES } from "../lib/title-preference.js";
import { MAX_SMART_CATALOGS, readSmartCatalogs, readSmartRules, smartManifestCatalogs, SMART_CATALOG_ID } from "../lib/smart-catalog.js";
import {
  checkProfilePassword, clearProfileCookies, createProfileCredentials, isSignedIn, makeHomeProfileCookie, makeProfileCookies,
  readHomeProfileCookie, readProfileSession, validNewPassword, verifyHomeProfileCookie,
} from "../lib/addon-profile-auth.js";
import {
  PROFILE_ANILIST_STEP, PROFILE_CATALOG_REQUIRED, PROFILE_REVIEW_STEP, PROFILE_SMART_STEP, renderProfilePage, renderTracker,
} from "../lib/addon-profile-page.js";
import { createHostedProfileStore, normalizeProfileId, trackerRetryDue } from "../lib/addon-profile-store.js";
import {
  ANILIST_CALLBACK, ANILIST_COMPLETED_LIST, ANILIST_DRAFT_SECONDS, ANILIST_LIST_ID, aniListCatalogRows, AniListProfileError, createAniListClient,
  MAX_ANILIST_LIST_ENTRIES, MAX_ANILIST_LISTS,
} from "../lib/anilist-profile.js";

import { describeTrackerActivity, hasCombinedInstall, matchTrackerPath, previewTracker, receiveTracker, syncTracker, trackerInstallUrl, trackerManifest, validTrackerInstall } from "../lib/nuvio-tracker.js";
import { createNuvioAccountClient, NuvioError } from "../lib/nuvio-account.js";
import { handleNuvioSync } from "../lib/nuvio-profile-sync.js";
import { withBatchDeadline } from "../lib/batch-deadline.js";
import { keepCatalogTaskAlive } from "../lib/catalog-runtime-cache.js";
import { loadTrackingMappings } from "../lib/anibridge-mapping.js";

const MAX_FORM_BYTES = 131_072;
const MAX_PROFILE_CATALOGS = 9 + MAX_SMART_CATALOGS + 2 * MAX_ANILIST_LISTS;
const MAX_SMART_SERIES_PAGES = 2 * Math.ceil((MAX_CATALOG_SKIP + NUVIO_PAGE_SIZE) / NUVIO_PAGE_SIZE);
const CATALOG_ID = /^[a-z0-9_]{1,64}$/;
const MAX_CATALOG_NAME_LENGTH = 80;
const PRIVATE_HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" };
const ADDON_HEADERS = {
  ...PRIVATE_HEADERS,
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export function matchProfileRoute(url, { allowInternal = false } = {}) {
  if (/^\/(?:(?:romaji|native|extended|ranked|betterposters|postersplus)\/)*configure\/?$/.test(url.pathname)) {
    return { mode: "setup" };
  }
  if (/^\/login\/?$/.test(url.pathname)) return { mode: "login" };
  if (url.pathname === ANILIST_CALLBACK) return { mode: "anilist-callback" };
  if (url.pathname.startsWith("/addon/")) return matchTrackerPath(url.pathname.slice("/addon/".length), true);
  if (url.pathname.startsWith("/tracker/")) return matchTrackerPath(url.pathname.slice("/tracker/".length));
  const parts = /^\/([^/]+)\/(configure\/?|manifest\.json|catalog\/(series|movie|anime)\/([a-z0-9_]+)(?:\.json|\/([^/]+)))$/.exec(url.pathname);
  const id = normalizeProfileId(parts?.[1]);
  if (id) {
    if (parts[3]) return { mode: "catalog", id, type: parts[3], catalogId: parts[4], extra: parts[5] };
    return { mode: parts[2] === "manifest.json" ? "manifest" : "configure", id };
  }
  if (!allowInternal || url.pathname !== "/api/addon-profile") return null;
  const mode = url.searchParams.get("mode");
  if (mode === "addon") return matchTrackerPath(url.searchParams.get("addonPath") ?? "", true);
  if (mode === "tracker") return matchTrackerPath(url.searchParams.get("trackerPath") ?? "");
  const profileId = normalizeProfileId(url.searchParams.get("profileId"));
  if (["setup", "login", "anilist-callback"].includes(mode)) return { mode };
  if (!profileId || !["configure", "manifest", "catalog"].includes(mode)) return null;
  if (mode !== "catalog") return { mode, id: profileId };
  const type = url.searchParams.get("type");
  const catalogId = url.searchParams.get("catalogId") || "";
  if (!["series", "movie", "anime"].includes(type) || !/^[a-z0-9_]+$/.test(catalogId)) return null;
  return { mode, id: profileId, type, catalogId, extra: url.searchParams.get("extra") };
}

function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { ...ADDON_HEADERS, ...headers } });
}

function retryAfterHeaders(error) {
  const seconds = Number(error?.retryAfterSeconds);
  return Number.isFinite(seconds) && seconds > 0 ? { "Retry-After": String(Math.min(60, Math.ceil(seconds))) } : {};
}

function redirect(path, cookie) {
  const headers = new Headers({ ...PRIVATE_HEADERS, Location: path });
  for (const value of [cookie].flat()) if (value) headers.append("Set-Cookie", value);
  return new Response(null, {
    status: 303,
    headers,
  });
}

function chooseAniListCatalogs(lists, chosen) {
  return lists.filter(list => chosen.includes(list.id)).map(describeAniList).filter(list => list.types.length)
    .map(({ id, name, types }) => ({ id, name, types }));
}

async function readForm(request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/x-www-form-urlencoded"
    || Number(request.headers.get("content-length")) > MAX_FORM_BYTES || !request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_FORM_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return new URLSearchParams(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function readSettings(form, defaults) {
  const preferredStyle = form.get("titleStyle");
  const selectedIds = form.getAll("catalog");
  const catalogIds = [...new Set(selectedIds)].filter(id => defaults.catalogIds.includes(id));
  const settings = { titleStyle: normalizeTitlePreference(preferredStyle), catalogIds };
  if (form.has("scheduleMode")) {
    const mode = form.get("scheduleMode");
    if (!["broadcast", "sub"].includes(mode)) return { settings, errorStep: 3, errorMessage: "Choose an episode schedule." };
    settings.scheduleMode = mode;
  }
  const order = form.get("catalogOrder");
  if (!TITLE_PREFERENCES.includes(preferredStyle)) return { settings, errorStep: 2 };
  if (form.has("smartCatalogs")) {
    const catalogs = readSmartCatalogs(form.get("smartCatalogs"));
    if (!catalogs) return { settings, errorStep: PROFILE_SMART_STEP, errorMessage: "Check the name and rules for each smart catalog." };
    settings.smartCatalogs = catalogs;
  }
  if (catalogIds.length !== selectedIds.length) return { settings, errorStep: 3 };
  if (!catalogIds.length && !settings.smartCatalogs?.length) {
    return { settings, errorStep: PROFILE_SMART_STEP, errorMessage: PROFILE_CATALOG_REQUIRED };
  }
  if (form.has("discoverOnly")) {
    const ids = form.get("discoverOnly").split(",").filter(Boolean);
    if (ids.length > MAX_PROFILE_CATALOGS || new Set(ids).size !== ids.length || ids.some(id => !CATALOG_ID.test(id))) {
      return { settings, errorStep: PROFILE_REVIEW_STEP, errorMessage: "Review which catalogs are shown on Home." };
    }
    settings.discoverOnly = ids;
  }
  if (order) {
    const ids = order.split(",");
    if (ids.length > MAX_PROFILE_CATALOGS || new Set(ids).size !== ids.length || ids.some(id => !CATALOG_ID.test(id))) {
      return { settings, errorStep: PROFILE_REVIEW_STEP };
    }
    settings.catalogOrder = ids;
  }
  if (form.has("catalogNames")) {
    const names = readCatalogNames(form.get("catalogNames"));
    if (!names) return { settings, errorStep: PROFILE_REVIEW_STEP };
    settings.catalogNames = names;
  }
  return { settings, errorStep: null };
}

function readCatalogNames(value) {
  try {
    const entries = JSON.parse(value);
    if (!Array.isArray(entries) || entries.length > MAX_PROFILE_CATALOGS) return null;
    const names = new Map();
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2) return null;
      const [id, value] = entry;
      if (typeof id !== "string" || !CATALOG_ID.test(id) || names.has(id) || typeof value !== "string") return null;
      const name = value.trim();
      if (!name || name.length > MAX_CATALOG_NAME_LENGTH || /[\p{Cc}]/u.test(name)) return null;
      names.set(id, name);
    }
    return [...names];
  } catch {
    return null;
  }
}

function orderProfileCatalogs(catalogs, order) {
  if (!Array.isArray(order)) return catalogs;
  const remaining = new Map(catalogs.map(catalog => [catalog.id, catalog]));
  const sorted = [];
  for (const id of order) {
    if (remaining.has(id)) sorted.push(remaining.get(id));
    remaining.delete(id);
  }
  return [...sorted, ...remaining.values()];
}

function saveCatalogPresentation(settings, aniListSelections, previousProfile) {
  const builtIn = new Set(settings.catalogIds);
  settings.smartCatalogs ??= previousProfile?.smartCatalogs ?? [];
  const selected = [...settings.catalogIds.map(id => ({ id })), ...aniListSelections.flatMap(aniListCatalogRows), ...settings.smartCatalogs];
  const ids = new Set(selected.map(catalog => catalog.id));
  settings.catalogNames = (settings.catalogNames ?? previousProfile?.catalogNames ?? []).filter(([id]) => ids.has(id));
  settings.discoverOnly = (settings.discoverOnly ?? previousProfile?.discoverOnly ?? []).filter(id => ids.has(id));
  let order = settings.catalogOrder;
  if (!order && Array.isArray(previousProfile?.catalogOrder)) {
    // Clients that only send built-in catalog IDs can still change their relative order.
    const previousBuiltIn = new Set(previousProfile.catalogIds);
    const nextBuiltIn = settings.catalogIds.values();
    order = previousProfile.catalogOrder.map(id => previousBuiltIn.has(id) ? nextBuiltIn.next().value : id).filter(Boolean);
    order.push(...nextBuiltIn);
  }
  if (!Array.isArray(order)) return;
  settings.catalogOrder = orderProfileCatalogs(selected, order).map(catalog => catalog.id);
  settings.catalogIds = settings.catalogOrder.filter(id => builtIn.has(id));
}

function isActiveAniList(connection) {
  return Boolean(connection?.encryptedToken && connection.expiresAt > Date.now());
}

function saveCompletedFilter(settings, form, connection) {
  const revision = form.get("completedFilterRevision");
  if (revision === null) return !form.has("hideCompleted");
  if (!isActiveAniList(connection) || connection.revision !== revision) return false;
  settings.completedFilterRevision = form.has("hideCompleted") ? revision : null;
  return true;
}

function profileCatalog(request, route, profile, origin, serveCatalog, excludeAniListIds) {
  if (!profile.catalogIds.includes(route.catalogId)) return json({ metas: [] }, 404);
  const sourceUrl = new URL(request.url);
  const extras = parseCatalogExtraPath(route.extra);
  const catalogUrl = new URL(`/catalog/${route.type}/${route.catalogId}.json`, origin);
  for (const key of ["skip", "search", "genre"]) {
    const value = sourceUrl.searchParams.get(key) ?? extras[key];
    if (typeof value === "string") catalogUrl.searchParams.set(key, value);
  }
  return serveCatalog(new Request(catalogUrl, { headers: request.headers, signal: request.signal }),
    { titlePreference: normalizeTitlePreference(profile.titleStyle), ...(usesSubSchedule(route.catalogId, profile.scheduleMode) && { scheduleMode: "sub" }), ...(excludeAniListIds?.size && { excludeAniListIds }) }).then(response => {
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(PRIVATE_HEADERS)) headers.set(key, value);
    return new Response(response.body, { status: response.status, headers });
  });
}

function describeAniList(list) {
  const types = ["series", "movie"].filter(type => list[type].length);
  return { id: list.id, name: list.name, types, count: list.ids.length };
}

function summarizeAniList(list) {
  const summary = describeAniList(list);
  const fingerprint = createHash("sha256").update(JSON.stringify([list.ids, list.movie])).digest("hex").slice(0, 16);
  return { ...summary, catalogs: aniListCatalogRows(summary), fingerprint };
}

function aniListManifestCatalogs(lists) {
  return lists.flatMap(aniListCatalogRows).map(catalog => ({
    ...catalog,
    extra: [{ name: "skip", isRequired: false }], pageSize: NUVIO_PAGE_SIZE,
  }));
}

function aniListStep(id, action) {
  return `${id ? `/${id}` : ""}/configure?step=${PROFILE_ANILIST_STEP}${action ? `&anilist=${action}` : ""}`;
}

const ANILIST_NOTICES = {
  connected: "AniList connected. Choose which lists to include in your manifest.",
  cancelled: "AniList connection was cancelled or could not be completed.",
  disconnected: "AniList disconnected. Its catalogs were removed from your manifest.",
};

export function createAddonProfileHandler({
  store, origin = BASE_URL, serveCatalog = fetchCatalog, servePreview = catalogPreview.fetch,
  aniList = createAniListClient({ origin }), acquirePermit = acquireCatalogRequestPermit,
  nuvio = createNuvioAccountClient(),
  fetchSmartPage = querySmartAnime, loadSeriesMedia = queryCatalogSeriesByIds,
  deferTracking = keepCatalogTaskAlive,
  trackingMappings = () => withCatalogDeadline(loadTrackingMappings, 8_000),
  resolveAniListCatalog = rows => withCatalogDeadline(() => canonicalizeCatalogPage(rows, {
    allowProductionIdentityCache: true, enableKitsuFallback: true,
  })),
} = {}) {
  const secure = origin.startsWith("https://");
  const aniListAvailable = Boolean(aniList && store?.getAniList && store?.updateAniList);
  const aniListSetupAvailable = Boolean(aniListAvailable && store.createWithAniListDraft);
  const listMediaPages = new WeakMap();
  const scheduleSync = (id, key, options) => deferTracking(syncTracker(id, key, store, aniList, trackingMappings, options));

  function listMediaPage(list, field, page) {
    if (!listMediaPages.has(list)) listMediaPages.set(list, new Map());
    const pages = listMediaPages.get(list);
    const key = `${field}:${page}`;
    if (!pages.has(key)) {
      const start = (page - 1) * NUVIO_PAGE_SIZE;
      const ids = list[field].slice(start, start + NUVIO_PAGE_SIZE);
      const pending = aniList.loadMedia(ids).catch(error => {
        if (pages.get(key) === pending) pages.delete(key);
        throw error;
      });
      pages.set(key, pending);
      if (pages.size > 64) pages.delete(pages.keys().next().value);
    }
    return pages.get(key);
  }

  function groupedListItems(list, field, skip, limit) {
    return withCatalogDeadline(() => collectGroupedCatalogRows(async page => {
      const rows = await listMediaPage(list, field, page);
      return { rows: field === "series" ? rows.filter(row => row.format !== "MOVIE") : rows };
    }, { skip, limit, maxPages: Math.ceil(list[field].length / NUVIO_PAGE_SIZE) }));
  }

  function groupedSmartSeries(rules, skip, limit, search = "") {
    return withCatalogDeadline(() => collectGroupedCatalogRows(async page => {
      const rows = await fetchSmartPage(rules, page, search);
      return { rows, last: rows.length < NUVIO_PAGE_SIZE };
    }, { skip, limit, maxPages: MAX_SMART_SERIES_PAGES }));
  }

  async function displaySeriesCards(rows, metas, titleStyle) {
    const sourceId = meta => Number(meta.extra?.anilistId ?? /^anilist:(\d+)$/.exec(meta.id)?.[1]);
    const mappedRoots = new Map();
    for (const meta of metas) {
      const id = sourceId(meta);
      const rootId = Number(meta.extra?.identityCanonicalSeriesAnilistId);
      if (meta.extra?.identityCanonicalSeries && Number.isSafeInteger(rootId) && rootId > 0 && rootId !== id) {
        mappedRoots.set(id, rootId);
      }
    }
    let roots;
    try {
      roots = await withCatalogDeadline(() => resolveCatalogSeriesRoots(rows, loadSeriesMedia, mappedRoots), 6_000);
    } catch {
      return metas;
    }
    return metas.map(meta => {
      const root = roots.get(sourceId(meta));
      if (!root || !Object.values(root.title ?? {}).some(Boolean)) return meta;
      const [card] = projectCatalogMetas([toMetaFromAniList(root.id, root)], titleStyle);
      return { ...meta, name: card.name, ...(card.poster && { poster: card.poster }) };
    });
  }

  function displayCatalogMetas(metas, titleStyle) {
    return projectCatalogPosters(projectCatalogMetas(stripCatalogSearchHints(metas), titleStyle), "",
      { titlePreference: "english" });
  }

  return async function handleProfile(request) {
    const url = new URL(request.url);
    const route = matchProfileRoute(url, { allowInternal: true });
    if (!route) return json({ error: "Not found" }, 404);
    const { mode, id } = route;
    if (mode === "anilist-callback") {
      if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...PRIVATE_HEADERS, Allow: "GET" } });
      const result = aniListAvailable ? aniList.callback(request, url.searchParams) : null;
      if (!result || !normalizeProfileId(result.id)) {
        return new Response("This AniList connection request is invalid or has expired. Start again from Configure.",
          { status: 400, headers: PRIVATE_HEADERS });
      }
      return redirect(aniListStep(result.setup ? null : result.id, result.finish ? "finish" : "cancelled"), result.cookie);
    }
    const standaloneLogin = mode === "login";
    const addonRequest = mode === "manifest" || mode === "catalog" || mode === "tracker" || mode === "addon-configure";
    const configurationRequest = mode === "setup" || mode === "configure";
    const smartPreview = configurationRequest && request.method === "GET" && url.searchParams.has("smartPreview");
    const previewRequest = configurationRequest && request.method === "GET" && (url.searchParams.has("preview") || smartPreview);
    const aniListPreview = configurationRequest && request.method === "GET" && url.searchParams.has("anilistPreview");
    const aniListLists = configurationRequest && request.method === "GET" && url.searchParams.has("anilistLists");
    const aniListRefresh = configurationRequest && request.method === "POST" && url.searchParams.has("anilistRefresh");
    const aniListRequest = aniListPreview || aniListLists || aniListRefresh;
    const previewError = (error, status, headers) => Response.json({ error }, { status, headers: { ...PRIVATE_HEADERS, ...headers } });
    if (addonRequest && request.method === "OPTIONS") return new Response(null, { status: 204, headers: ADDON_HEADERS });
    const allow = addonRequest ? "GET, OPTIONS" : "GET, POST";
    if (request.method !== "GET" && !(request.method === "POST" && !addonRequest)) {
      return json({ error: "Method not allowed" }, 405, { Allow: allow });
    }
    const now = getSeasonInfo(new Date());
    const definitions = catalogDefinitions(now);
    const defaults = { titleStyle: "english", catalogIds: definitions.map(catalog => catalog.id) };
    const stepParam = url.searchParams.get("step");
    const requestedStep = /^[1-9]$/.test(stepParam) && Number(stepParam) <= PROFILE_REVIEW_STEP + 1 ? Number(stepParam) : null;
    let homeCookie;
    let setupPending = false;
    const page = (pageMode, { settings = defaults, message, status = 200, retryAfter, loginId, step, integration,
      aniListCatalogCount = 0, authorizeUrl, savedReview, resumeAvailable, dashboard, tracker, catalogCount, cookies = [] } = {}) => {
      const response = new Response(
        renderProfilePage({ mode: pageMode, setupPending, seasonInfo: now, definitions, settings, id, origin, loginId, message,
          error: status >= 400, step, integration, subScheduleAvailable: Boolean(process.env.ANIMESCHEDULE_API_TOKEN),
          aniListAvailable: mode === "setup" ? aniListSetupAvailable : aniListAvailable,
          aniListCatalogCount, authorizeUrl, savedReview, resumeAvailable, dashboard, tracker, catalogCount }),
        { status, headers: {
          ...PRIVATE_HEADERS,
          // Browsers suppress the Origin header on form posts from no-referrer pages.
          "Referrer-Policy": "same-origin",
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
            + (["create", "edit", "dashboard"].includes(pageMode) ? "; img-src 'self' https:" : ""),
          "X-Content-Type-Options": "nosniff",
          ...(retryAfter ? { "Retry-After": String(retryAfter) } : {}),
        } },
      );
      for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
      if (homeCookie) response.headers.append("Set-Cookie", homeCookie);
      return response;
    };
    function selectedAniList(profile, connection) {
      return aniListAvailable && isActiveAniList(connection)
        && profile.aniListSelection?.revision === connection.revision && Array.isArray(profile.aniListSelection.lists)
        ? profile.aniListSelection.lists : [];
    }
    function profileManifest(profile, connection) {
      const manifest = buildManifest(now, { catalogIds: profile.catalogIds, titleStyle: normalizeTitlePreference(profile.titleStyle), origin });
      manifest.catalogs.push(...aniListManifestCatalogs(selectedAniList(profile, connection)), ...smartManifestCatalogs(profile.smartCatalogs));
      const names = new Map(profile.catalogNames);
      const discoverOnly = new Set(profile.discoverOnly);
      manifest.catalogs = orderProfileCatalogs(manifest.catalogs, profile.catalogOrder)
        .map(catalog => ({ ...catalog, name: names.get(catalog.id) ?? catalog.name,
          ...(discoverOnly.has(catalog.id) && { showInHome: false }) }));
      return manifest;
    }
    function savedReviewFor(profile, connection) {
      return {
        catalogs: profileManifest(profile, connection).catalogs
          .map(({ id, name, showInHome }) => ({ id, name, discoverOnly: showInHome === false })),
        names: profile.catalogNames ?? [],
        smartCatalogs: profile.smartCatalogs ?? [],
        titleStyle: normalizeTitlePreference(profile.titleStyle),
        scheduleMode: profile.scheduleMode ?? "broadcast",
        hideCompleted: isActiveAniList(connection) && profile.completedFilterRevision === connection.revision,
      };
    }
    function integrationView(profile, connection, lists, chosen) {
      if (!connection?.encryptedToken) return null;
      const savedLists = selectedAniList(profile, connection);
      return { name: connection.name, expired: connection.expiresAt <= Date.now(), revision: connection.revision,
        tracking: { sync: !!connection.tracker?.sync, installation: connection.tracker?.key, planning: connection.tracker?.planning },
        lists: lists?.map(summarizeAniList), syncedAt: lists && aniList.getListSyncTime?.(lists),
        chosen: chosen ?? savedLists.map(list => list.id), savedCatalogs: savedLists.flatMap(aniListCatalogRows) };
    }
    async function completedIds(ownerId, connection) {
      const lists = await aniList.loadLists(ownerId, connection);
      return aniList.getCompletedIds?.(lists) ?? new Set(lists.find(list => list.id === ANILIST_COMPLETED_LIST)?.ids ?? []);
    }
    async function handleAniListRequest() {
      if (aniListRefresh && request.headers.get("origin") !== origin) return previewError("Forbidden", 403);
      const draft = mode === "setup" && aniListSetupAvailable ? aniList.readSetup(request) : null;
      const profile = mode === "configure" && aniListAvailable ? await store.get(id) : null;
      if (!draft && (!profile || !isSignedIn(request, id, profile.sessionKey))) {
        return previewError("Open your connected AniList profile again to continue.", 401);
      }
      const ownerId = draft?.id ?? id;
      const connection = draft ? await store.getAniListDraft(ownerId) : await store.getAniList(ownerId);
      if (!connection?.encryptedToken || connection.expiresAt <= Date.now()) {
        return previewError("Reconnect AniList to view your lists.", 409);
      }
      const previewId = url.searchParams.get("anilistPreview");
      const format = previewId?.match(/_(series|movie)$/)?.[1];
      const listId = format ? previewId.slice(0, -format.length - 1) : previewId;
      const titleStyle = url.searchParams.get("titleStyle") ?? normalizeTitlePreference((draft?.settings ?? profile).titleStyle);
      if (aniListPreview && !ANILIST_LIST_ID.test(listId)) return previewError("Unknown AniList list.", 404);
      if (aniListPreview && !TITLE_PREFERENCES.includes(titleStyle)) return previewError("Unknown title style.", 400);
      const operation = aniListRefresh ? "refresh" : aniListPreview ? "preview" : "lists";
      const wait = await store.attempt(`anilist-${operation}:${ownerId}`, aniListRefresh ? 15 : 45);
      if (wait > 0) return previewError("Too many requests. Try again later.", 429, { "Retry-After": String(wait) });
      const lists = await aniList.loadLists(ownerId, connection, { refresh: aniListRefresh });
      if (!aniListPreview) {
        const { revision, lists: summaries, chosen, syncedAt } = integrationView(profile ?? {}, connection, lists);
        return Response.json({ revision, lists: summaries, chosen, syncedAt }, { headers: PRIVATE_HEADERS });
      }
      const list = lists.find(item => item.id === listId);
      // A list can disappear between rendering the checkbox and opening its preview.
      if (!list) return previewError("This list changed. Refresh your AniList lists and try again.", 404);
      const rows = format === "movie" ? await aniList.loadMedia(list.movie.slice(0, 12))
        : await groupedListItems(list, format ?? "ids", 0, 12);
      const matching = rows.map(row => toMetaFromAniList(row.id, row)).filter(meta => !format || meta.type === format);
      const metas = (await displaySeriesCards(rows, projectCatalogMetas(matching, titleStyle), titleStyle))
        .map(({ name, poster, releaseInfo }) => ({ name, poster, releaseInfo }));
      return Response.json({ metas, artworkSource: "anilist" }, { headers: PRIVATE_HEADERS });
    }
    async function handleSetup() {
      if (request.method === "POST" && request.headers.get("origin") !== origin) {
        return new Response("Forbidden", { status: 403, headers: PRIVATE_HEADERS });
      }
      if (request.method === "GET" && url.searchParams.has("profile")) {
        const lookupId = normalizeProfileId(url.searchParams.get("profile")?.trim());
        return lookupId ? redirect(`/${lookupId}/configure`)
          : page("protect", { status: 400, message: "Enter a valid profile UUID." });
      }
      const draft = aniListSetupAvailable ? aniList.readSetup(request) : null;
      const connected = draft ? await store.getAniListDraft(draft.id) : null;
      const action = url.searchParams.get("anilist");
      if (request.method === "GET" && action === "finish") {
        const ticket = draft ? aniList.finishSetup(request, draft) : null;
        let outcome = "cancelled";
        if (ticket && !connected && !(await store.get(draft.id))) {
          try {
            const connection = await aniList.connect(draft.id, ticket.code);
            const remaining = Math.ceil((draft.expiresAt - Date.now()) / 1000);
            if (remaining > 0 && (await store.putAniListDraft(draft.id, { ...connection, revision: randomUUID() },
              Math.min(remaining, ANILIST_DRAFT_SECONDS)))) outcome = "connected";
          } catch {
            // Keep OAuth codes, tokens and AniList errors out of the redirect.
          }
        }
        return redirect(aniListStep(null, outcome), aniList?.clearFlowCookie());
      }

      if (request.method === "GET" && !draft) return page("protect");
      let settings = draft ? { titleStyle: normalizeTitlePreference(draft.settings.titleStyle),
        catalogIds: draft.settings.catalogIds.filter(catalogId => defaults.catalogIds.includes(catalogId)),
        catalogOrder: draft.settings.catalogOrder, scheduleMode: draft.settings.scheduleMode } : defaults;
      let lists;
      let chosen = [];
      const createPage = (options = {}) => page("create", { settings, step: PROFILE_ANILIST_STEP,
        integration: integrationView({}, connected, lists, chosen), ...options });
      if (request.method === "GET") {
        const step = Object.hasOwn(ANILIST_NOTICES, action) ? PROFILE_ANILIST_STEP : requestedStep ?? 1;
        if (connected?.expiresAt > Date.now()) {
          try { lists = await aniList.loadLists(draft.id, connected); }
          catch {
            return createPage({ step, status: 503, message: "AniList could not load your lists. Try again or continue without selecting lists." });
          }
        }
        const message = action === "connected" && connected ? "AniList connected. Choose which lists to include when you save."
          : action === "cancelled" ? ANILIST_NOTICES.cancelled : undefined;
        return createPage({ step, message, resumeAvailable: !requestedStep && !action });
      }

      if (!store) throw new Error("Profile storage unavailable");
      const form = await readForm(request);
      if (form?.get("action") === "protect") {
        const retryAfter = await store.attempt(`create:${getCatalogClientIdentifier(request)}`, 5);
        if (retryAfter > 0) return page("protect", { status: 429, retryAfter, message: "Too many attempts. Try again later." });
        const password = form.get("password");
        if (!validNewPassword(password) || password !== form.get("confirmation")) {
          return page("protect", { status: 400, message: "Use matching passwords with at least 12 characters and at most 256 bytes." });
        }
        const newId = randomUUID();
        const credentials = await createProfileCredentials(password);
        if (!(await store.put(newId, { ...defaults, ...credentials, setupPending: true }, { create: true }))) {
          throw new Error("Profile creation failed");
        }
        return redirect(`/${newId}/configure?step=2`, makeProfileCookies(newId, credentials.sessionKey, secure));
      }
      if (!form || form.get("action") !== "create") return page("protect", { status: 400, message: "Invalid form submission." });
      const operation = form.get("setupAniList");
      const submitted = readSettings(form, defaults);
      settings = submitted.settings;
      const client = getCatalogClientIdentifier(request);
      if (operation === "start-fresh") {
        if (draft) {
          await store.removeAniListDraft(draft.id);
          aniList.dropCache(draft.id);
        }
        return redirect("/configure", aniListSetupAvailable ? [aniList.clearFlowCookie(), aniList.clearSetupCookie()] : []);
      }
      if (operation === "connect" || operation === "disconnect") {
        // Only an existing pre-profile OAuth draft can continue the older flow.
        if (!draft) return page("protect", { status: 401, message: "Create your profile before connecting AniList." });
        if (!aniListSetupAvailable) return createPage({ status: 503, message: "AniList sign-in is unavailable on this instance." });
        if (operation === "disconnect") {
          if (draft) {
            await store.removeAniListDraft(draft.id);
            aniList.dropCache(draft.id);
          }
          return createPage({ integration: null, message: "AniList disconnected.",
            cookies: [aniList.clearFlowCookie(), aniList.clearSetupCookie()] });
        }
        if (submitted.errorStep) return createPage({ status: 400, step: submitted.errorStep,
          message: submitted.errorMessage ?? "Choose a title language and at least one catalog." });
        const wait = await store.attempt(`anilist-connect:${client}`, 10);
        if (wait > 0) return createPage({ status: 429, retryAfter: wait, message: "Too many attempts. Try again later." });
        if (connected) {
          await store.removeAniListDraft(draft.id);
          aniList.dropCache(draft.id);
        }
        const { titleStyle, catalogIds, catalogOrder } = settings;
        const order = catalogOrder?.filter(catalogId => catalogIds.includes(catalogId));
        const ordered = orderProfileCatalogs(catalogIds.map(id => ({ id })), order).map(catalog => catalog.id);
        const flow = aniList.startSetup(randomUUID(), { titleStyle, scheduleMode: settings.scheduleMode, catalogIds: ordered, catalogOrder: order ? ordered : undefined });
        return page("authorize-anilist", { authorizeUrl: flow.location, cookies: [flow.cookie, flow.draftCookie] });
      }
      if (operation !== null) return createPage({ status: 400, message: "Invalid form submission." });
      const retryAfter = await store.attempt(`create:${client}`, 5);
      if (retryAfter > 0) return createPage({ status: 429, retryAfter, step: submitted.errorStep ?? PROFILE_REVIEW_STEP,
        message: "Too many attempts. Try again later." });
      const password = form.get("password");
      const validPassword = validNewPassword(password) && password === form.get("confirmation");
      const revision = form.get("anilistRevision");
      chosen = [...new Set(form.getAll("anilistCatalog"))];
      if (!saveCompletedFilter(settings, form, connected)) {
        return createPage({ status: 409, message: "Your AniList connection changed. Reconnect or turn off the completed-title filter." });
      }
      if (chosen.length > MAX_ANILIST_LISTS || chosen.some(listId => !ANILIST_LIST_ID.test(listId))) {
        return createPage({ status: 400, message: "Choose lists from your connected AniList account." });
      }
      if ((revision !== null || chosen.length) && (!connected || revision !== connected.revision)) {
        return createPage({ status: 409, message: "Your AniList setup expired or changed. Connect again before saving lists." });
      }
      if (chosen.length || (connected && (submitted.errorStep || !validPassword))) {
        try { lists = await aniList.loadLists(draft.id, connected); }
        catch {
          if (chosen.length) return createPage({ status: 503,
            message: "AniList could not confirm your selections. Reload your lists and try again." });
        }
      }
      const selected = chooseAniListCatalogs(lists ?? [], chosen);
      if (selected.length !== chosen.length) return createPage({ status: 400,
        message: "One or more AniList lists have changed. Review your selection and save again." });
      if (submitted.errorStep) return createPage({ status: 400, step: submitted.errorStep,
        message: submitted.errorMessage ?? "Choose a title language and at least one catalog." });
      if (!validPassword) return createPage({ status: 400, step: 1,
        message: "Use matching passwords with at least 12 characters and at most 256 bytes." });
      if (draft && !connected && await store.get(draft.id)) {
        return createPage({ status: 409, message: "This setup was already saved. Open your saved profile to make more changes." });
      }

      const newId = connected ? draft.id : randomUUID();
      saveCatalogPresentation(settings, selected);
      const credentials = await createProfileCredentials(password);
      const profile = { ...settings, ...credentials };
      if (connected) {
        profile.aniListSelection = { revision: connected.revision, lists: selected };
        if (!(await store.createWithAniListDraft(newId, profile, connected.revision))) {
          return createPage({ status: 409, integration: null, message: "This setup changed or was already saved. Reload and try again." });
        }
      } else if (!(await store.put(newId, profile, { create: true }))) {
        throw new Error("Profile creation failed");
      }
      const cookies = makeProfileCookies(newId, credentials.sessionKey, secure);
      if (draft) cookies.push(aniList.clearSetupCookie(), aniList.clearFlowCookie());
      return redirect(`/${newId}/configure?saved=1`, cookies);
    }
    async function servePrivateList(route, profile) {
      const type = route.type === "anime" ? "series" : route.type;
      const suffix = `_${type}`;
      // The earlier combined catalog used the bare list ID. Keep it routable at its original type.
      const bareId = ANILIST_LIST_ID.test(route.catalogId);
      const listId = route.catalogId.endsWith(suffix) ? route.catalogId.slice(0, -suffix.length) : route.catalogId;
      if (!aniListAvailable || !ANILIST_LIST_ID.test(listId) || !profile.aniListSelection) {
        return json({ metas: [] }, 404);
      }
      const connection = await store.getAniList(id);
      const selected = selectedAniList(profile, connection).find(list => list.id === listId);
      if (!selected?.types.includes(type) || (bareId && type === "movie" && selected.types.includes("series"))) {
        return json({ metas: [] }, 404);
      }
      const skip = url.searchParams.get("skip") ?? parseCatalogExtraPath(route.extra).skip ?? "0";
      if (!/^\d{1,5}$/.test(skip) || Number(skip) > MAX_ANILIST_LIST_ENTRIES) return json({ error: "Invalid catalog offset" }, 400);
      const permit = await acquirePermit(request);
      if (!permit.allowed) return json({ error: "Too many requests" }, 429,
        { "Retry-After": String(Math.max(1, Math.ceil(permit.retryAfterMs / 1000))) });
      try {
        const lists = await aniList.loadLists(id, connection);
        const list = lists.find(list => list.id === listId);
        if (!list || Number(skip) >= list[type].length) return json({ metas: [] });
        const rows = type === "series" ? await groupedListItems(list, type, Number(skip), NUVIO_PAGE_SIZE)
          : await aniList.loadMedia(list.movie.slice(Number(skip), Number(skip) + NUVIO_PAGE_SIZE));
        if (!rows.length) return json({ metas: [] });
        // AniList can update a title's format between the membership and media lookups.
        const matching = rows.filter(row => (row.format === "MOVIE") === (type === "movie"));
        const metas = await resolveAniListCatalog(matching);
        const language = normalizeTitlePreference(profile.titleStyle);
        const display = displayCatalogMetas(metas, language);
        return json({ metas: type === "series" ? await displaySeriesCards(matching, display, language) : display });
      } catch {
        return json({ error: "AniList catalog temporarily unavailable", metas: [] }, 503);
      }
    }

    async function smartSample(rules, titleStyle) {
      const rows = rules.type === "series" ? await groupedSmartSeries(rules, 0, 12) : (await fetchSmartPage(rules, 1)).slice(0, 12);
      const matched = projectCatalogMetas(rows.map(row => toMetaFromAniList(row.id, row)), titleStyle);
      const metas = rules.type === "series" ? await displaySeriesCards(rows, matched, titleStyle) : matched;
      return Response.json({
        metas: metas.map(({ name, poster, releaseInfo }) => ({ name, ...(poster && { poster }), ...(releaseInfo && { releaseInfo }) })),
        artworkSource: "anilist",
      }, { headers: PRIVATE_HEADERS });
    }

    async function serveSmartCatalog(route, profile) {
      const catalog = profile.smartCatalogs?.find(entry => entry.id === route.catalogId);
      const type = route.type === "anime" ? "series" : route.type;
      if (!catalog || type !== catalog.rules.type) return json({ metas: [] }, 404);
      const options = normalizeCatalogRequestOptions({ ...parseCatalogExtraPath(route.extra), ...Object.fromEntries(url.searchParams) });
      if (!options.ok) return json({ error: options.error }, 400);
      const permit = await acquirePermit(request);
      if (!permit.allowed) return json({ error: "Too many requests" }, 429,
        { "Retry-After": String(Math.max(1, Math.ceil(permit.retryAfterMs / 1000))) });
      try {
        const { skip, search } = options;
        const language = normalizeTitlePreference(profile.titleStyle);
        if (type === "series") {
          const { rows, metas } = await withCatalogDeadline(async () => {
            const rows = await groupedSmartSeries(catalog.rules, skip, NUVIO_PAGE_SIZE, search);
            return { rows, metas: await resolveAniListCatalog(rows) };
          });
          return json({ metas: await displaySeriesCards(rows, displayCatalogMetas(metas, language), language) });
        }
        const page = Math.floor(skip / NUVIO_PAGE_SIZE) + 1;
        const offset = skip % NUVIO_PAGE_SIZE;
        const metas = await withCatalogDeadline(async () => {
          const first = await fetchSmartPage(catalog.rules, page, search);
          if (!offset || first.length < NUVIO_PAGE_SIZE) return resolveAniListCatalog(first.slice(offset));
          const second = await fetchSmartPage(catalog.rules, page + 1, search);
          return resolveAniListCatalog([...first.slice(offset), ...second.slice(0, offset)]);
        });
        return json({ metas: displayCatalogMetas(metas, language) });
      } catch (error) {
        return json({ error: "Smart catalog temporarily unavailable", metas: [] }, 503, retryAfterHeaders(error));
      }
    }

    try {
      if (mode === "tracker") return aniListAvailable ? await receiveTracker(route, store, json, scheduleSync) : json({}, 404);
      const installConnection = route.combined && aniListAvailable ? await store.getAniList(id) : null;
      if (route.combined && !validTrackerInstall(installConnection, route)) return json({}, 404);
      if (mode === "addon-configure") return redirect(`/${id}/configure`);
      if (aniListRequest) return await handleAniListRequest();
      if (previewRequest) {
        let savedStyle = defaults.titleStyle;
        let savedSchedule = "broadcast";
        if (mode === "configure") {
          if (!store) throw new Error("Profile storage unavailable");
          const profile = await store.get(id);
          if (!profile || !isSignedIn(request, id, profile.sessionKey)) return previewError("Sign in to preview catalogs.", 401);
          savedStyle = normalizeTitlePreference(profile.titleStyle);
          savedSchedule = profile.scheduleMode ?? "broadcast";
        }
        const titlePreference = url.searchParams.get("titleStyle") ?? savedStyle;
        if (!TITLE_PREFERENCES.includes(titlePreference)) return previewError("Unknown title style", 400);
        if (smartPreview) {
          const rawRules = url.searchParams.get("smartPreview");
          let rules;
          try { if (rawRules.length <= 400) rules = readSmartRules(JSON.parse(rawRules)); } catch { /* Invalid rules. */ }
          if (!rules) return previewError("Check your smart catalog rules.", 400);
          const permit = await acquirePermit(request);
          if (!permit.allowed) return previewError("Too many requests", 429,
            { "Retry-After": String(Math.max(1, Math.ceil(permit.retryAfterMs / 1000))) });
          return await smartSample(rules, titlePreference);
        }
        const definition = definitions.find(catalog => catalog.id === url.searchParams.get("preview"));
        if (!definition) return previewError("Unknown catalog", 404);
        let excludeAniListIds;
        if (url.searchParams.get("hideCompleted") === "1") {
          const draft = mode === "setup" && aniListSetupAvailable ? aniList.readSetup(request) : null;
          const connection = draft ? await store.getAniListDraft(draft.id) : id && aniListAvailable ? await store.getAniList(id) : null;
          if (!isActiveAniList(connection)) return previewError("Connect AniList to preview with the completed-title filter.", 409);
          excludeAniListIds = await completedIds(draft?.id ?? id, connection);
        }
        const scheduleMode = url.searchParams.get("scheduleMode") ?? savedSchedule;
        if (!["broadcast", "sub"].includes(scheduleMode)) return previewError("Unknown episode schedule", 400);
        const target = new URL("/api/catalog-preview", origin);
        target.search = new URLSearchParams({ id: definition.id, type: definition.type });
        const response = await servePreview(new Request(target, { headers: request.headers, signal: request.signal }),
          { titlePreference, ...(usesSubSchedule(definition.id, scheduleMode) && { scheduleMode }), ...(excludeAniListIds?.size && { excludeAniListIds }) });
        const headers = new Headers(PRIVATE_HEADERS);
        headers.set("Content-Type", "application/json; charset=utf-8");
        const retryAfter = response.headers.get("Retry-After");
        if (retryAfter) headers.set("Retry-After", retryAfter);
        return new Response(response.body, { status: response.status, headers });
      }
      if (mode === "setup") return await handleSetup();
      if (standaloneLogin && request.method === "GET") return page("login");
      if (!store) throw new Error("Profile storage unavailable");
      if (mode === "configure" && url.searchParams.has("nuvio")) {
        const profile = await store.get(id);
        const session = profile && readProfileSession(request, id, profile.sessionKey);
        if (!session) return previewError("Sign in to manage Nuvio.", 401);
        if (request.method === "POST" && request.headers.get("origin") !== origin) return previewError("Forbidden", 403);
        const form = request.method === "POST" ? await readForm(request) : null;
        if (request.method === "POST" && !form) return previewError("Invalid form submission.", 400);
        const action = request.method === "GET" ? "status" : form.get("action");
        const wait = await store.attempt(`nuvio:${id}`, action === "preview" ? 200 : 1000);
        if (wait) return previewError("Too many Nuvio requests. Try again later.", 429);
        try {
          const result = await withBatchDeadline(() => handleNuvioSync({ id, sessionSignature: session.signature, action, form,
            store, client: nuvio, aniList, loadMappings: trackingMappings }));
          return Response.json(result, { headers: PRIVATE_HEADERS });
        } catch (error) {
          const known = error instanceof NuvioError || error instanceof AniListProfileError;
          const message = known ? error.message + (error.retryAfter ? ` Try again in ${error.retryAfter} seconds.` : "")
            : "Nuvio sync could not finish. Create a fresh preview before applying again.";
          return previewError(message, known ? error.status : 503,
            retryAfterHeaders({ retryAfterSeconds: error.retryAfter ?? error.retryAfterSeconds }));
        } finally {
          if (action === "apply") {
            const current = await store.getAniList(id).catch(() => null);
            if (current?.tracker?.sync && current.tracker.pending?.length) scheduleSync(id, current.tracker.key);
          }
        }
      }
      if (request.method === "POST") {
        if (request.headers.get("origin") !== origin) return new Response("Forbidden", { status: 403, headers: PRIVATE_HEADERS });
        const form = await readForm(request);
        if (!form) return page("login", { status: 400, message: "Invalid form submission." });
        const submittedAction = form.get("action");
        const action = submittedAction === "tracker-settings"
          ? form.has("automaticTracking") ? "tracker-sync" : "tracker-disable" : submittedAction;
        if (!((standaloneLogin && action === "login")
          || (id && ["login", "save", "logout", "anilist-disconnect", "tracker-enable", "tracker-sync", "tracker-retry", "tracker-disable"].includes(action)))) {
          return new Response("Invalid action", { status: 400, headers: PRIVATE_HEADERS });
        }
        if (action === "logout") return redirect(`/${id}/configure`,
          [...clearProfileCookies(id, request, secure), aniList?.clearFlowCookie()]);
        const submitted = action === "save" ? readSettings(form, defaults) : null;
        const client = getCatalogClientIdentifier(request);
        const retryAfter = await store.attempt(`edit:${client}`, 20);
        if (retryAfter > 0) return page("login",
          { status: 429, retryAfter, settings: submitted?.settings, step: submitted?.errorStep ?? PROFILE_REVIEW_STEP, message: "Too many attempts. Try again later." });
        const password = form.get("password");
        const targetId = standaloneLogin ? normalizeProfileId(form.get("profileId")?.trim()) : id;
        const profile = targetId ? await store.get(targetId) : null;
        if (!profile && !standaloneLogin) return page("unavailable", { status: 404, message: "This profile could not be found." });
        setupPending = profile?.setupPending === true;
        if (["save", "anilist-disconnect", "tracker-enable", "tracker-sync", "tracker-retry", "tracker-disable"].includes(action) && !isSignedIn(request, id, profile.sessionKey)) {
          return page("login", { status: 401, message: "Sign in before editing this profile." });
        }
        if (action.startsWith("tracker-")) {
          const trackerError = message => request.headers.get("accept") === "application/json"
            ? previewError(message, 409) : page("unavailable", { status: 409, message });
          const conn = await store.getAniList?.(id);
          if (!conn || conn.revision !== form.get("revision") || (action !== "tracker-disable" && (!aniListAvailable || !isActiveAniList(conn)))) {
            return trackerError("Your AniList connection changed. Reopen the tracker from your profile.");
          }
          const stepFive = form.get("returnTo") === "anilist";
          const trackerPage = `/${id}/configure?tracker=1`;
          const success = (current = conn) => stepFive && request.headers.get("accept") === "application/json"
            ? Response.json({ enabled: !!current.tracker?.sync, planning: !!current.tracker?.planning,
              installation: current.tracker?.key ?? "" }, { headers: PRIVATE_HEADERS })
            : redirect(stepFive ? aniListStep(id) : trackerPage);
          if (action === "tracker-retry" && conn.tracker?.sync && conn.tracker.key === form.get("installation")) {
            if (form.get("confirmedPending") !== "yes" || form.get("pendingVersion") !== conn.tracker.version) {
              return trackerError("Pending activity changed or was not reviewed. Open Review pending updates before confirming.");
            }
            await scheduleSync(id, conn.tracker.key, { force: true });
            return redirect(`/${id}/configure?tracker=1`);
          }
          const updated = { ...conn };
          if (action === "tracker-sync" && !conn.tracker?.sync && (conn.tracker?.key ?? "") === (form.get("installation") ?? "")) {
            updated.tracker = { sync: true, combined: true, key: hasCombinedInstall(conn) ? conn.tracker.key : randomUUID(), version: randomUUID(), planning: form.has("planning"),
              items: [], pending: [] };
          } else if (action === "tracker-sync" && conn.tracker?.sync && conn.tracker.key === form.get("installation")
            && conn.tracker.planning !== form.has("planning")) {
            updated.tracker = { ...conn.tracker, planning: form.has("planning"), version: randomUUID() };
          } else if (action === "tracker-enable" && !conn.tracker) {
            updated.tracker = { key: randomUUID(), version: randomUUID(), planning: form.has("planning"), items: [] };
          } else if (action === "tracker-disable" && conn.tracker?.key === form.get("installation")) {
            if (hasCombinedInstall(conn)) {
              updated.tracker = { sync: false, combined: true, key: conn.tracker.key, version: randomUUID(),
                planning: false, items: [], pending: [] };
            } else {
              delete updated.tracker;
            }
          } else {
            if (stepFive && action === "tracker-sync" && !conn.tracker?.sync) return previewError("Tracking changed. Reload Step 5 and try again.", 409);
            return success();
          }
          if (!await store.updateAniList(id, conn.revision, updated, conn.tracker?.version ?? "")) {
            return trackerError("Tracker activity changed. Refresh activity and try again.");
          }
          return success(updated);
        }
        if (action === "anilist-disconnect") {
          const connection = await store.getAniList?.(id);
          if (connection && !(await store.updateAniList(id, connection.revision, { revision: randomUUID() }))) {
            return page("edit", { settings: profile, step: PROFILE_ANILIST_STEP, status: 409,
              message: "The AniList connection changed. Reload and try again." });
          }
          aniList?.dropCache(id);
          return redirect(aniListStep(id, "disconnected"), aniList?.clearFlowCookie());
        }
        if (action === "login") {
          if (!profile || !(await checkProfilePassword(password, profile))) {
            return page("login", { status: 401, loginId: standaloneLogin ? targetId : undefined,
              message: standaloneLogin ? "The profile UUID or password is incorrect." : "The profile password is incorrect." });
          }
          return redirect(`/${targetId}/configure?${setupPending ? "step=2" : "dashboard=1"}`, makeProfileCookies(targetId, profile.sessionKey, secure));
        }
        const { settings, errorStep } = submitted;
        const connection = await store.getAniList?.(id);
        const revision = form.get("anilistRevision");
        const chosen = [...new Set(form.getAll("anilistCatalog"))];
        let lists;
        const canSelect = aniListAvailable && isActiveAniList(connection) && revision === connection.revision;
        const filterValid = saveCompletedFilter(settings, form, aniListAvailable ? connection : null);
        const editError = (step, status, message) => page("edit", {
          settings: { scheduleMode: profile.scheduleMode, catalogNames: profile.catalogNames, smartCatalogs: profile.smartCatalogs, discoverOnly: profile.discoverOnly, ...settings },
          step, status, message,
          savedReview: savedReviewFor(profile, connection),
          integration: integrationView(profile, connection, lists, revision ? chosen : undefined) });
        if (!(await checkProfilePassword(password, profile))) {
          if (canSelect) lists = await aniList.loadLists(id, connection).catch(() => undefined);
          return editError(PROFILE_REVIEW_STEP, 401, "The profile password is incorrect.");
        }
        if (!filterValid) return editError(PROFILE_ANILIST_STEP, 409, "Your AniList connection changed. Reconnect or turn off the completed-title filter.");
        if (revision !== null) {
          if (!canSelect) {
            return editError(PROFILE_ANILIST_STEP, 409, "The AniList connection changed. Open your lists again before saving.");
          }
          if (chosen.length > MAX_ANILIST_LISTS || chosen.some(listId => !ANILIST_LIST_ID.test(listId))) {
            return editError(PROFILE_ANILIST_STEP, 400, "Choose lists from your connected AniList account.");
          }
          try {
            if (chosen.length || errorStep) lists = await aniList.loadLists(id, connection);
          } catch (error) {
            return editError(PROFILE_ANILIST_STEP, error instanceof AniListProfileError ? error.status : 503,
              error instanceof AniListProfileError ? error.message : "AniList is temporarily unavailable.");
          }
          const selections = chooseAniListCatalogs(lists ?? [], chosen);
          if (selections.length !== chosen.length) {
            return editError(PROFILE_ANILIST_STEP, 400, "One or more AniList lists have changed. Review your selection and save again.");
          }
          settings.aniListSelection = { revision, lists: selections };
        } else if (chosen.length) {
          return editError(PROFILE_ANILIST_STEP, 400, "Open your AniList lists before selecting catalogs.");
        }
        if (errorStep) return editError(errorStep, 400, submitted.errorMessage ?? "Choose a title language and at least one catalog.");
        const { anilistUsername: _oldUsername, hideListedAnime: _oldFilter, ...record } = profile;
        delete record.setupPending;
        if (profile.aniListSelection?.revision !== connection?.revision) delete record.aniListSelection;
        if (profile.completedFilterRevision !== connection?.revision) delete record.completedFilterRevision;
        saveCatalogPresentation(settings, settings.aniListSelection?.lists ?? selectedAniList(profile, connection), profile);
        if (!(await store.put(id, { ...record, ...settings }))) throw new Error("Profile update failed");
        return redirect(`/${id}/configure?saved=1`);
      }
      const profile = await store.get(id);
      if (!profile) return addonRequest ? json({ error: "Profile not found" }, 404)
        : page("unavailable", { status: 404, message: "This profile could not be found." });
      const settings = { catalogIds: profile.catalogIds, titleStyle: normalizeTitlePreference(profile.titleStyle),
        scheduleMode: profile.scheduleMode, catalogOrder: profile.catalogOrder, catalogNames: profile.catalogNames, completedFilterRevision: profile.completedFilterRevision,
        smartCatalogs: profile.smartCatalogs, discoverOnly: profile.discoverOnly };
      if (mode === "manifest") {
        const connection = installConnection ?? (aniListAvailable && profile.aniListSelection?.lists?.length ? await store.getAniList(id) : null);
        const manifest = profileManifest(profile, connection);
        if (route.combined) {
          const tracking = trackerManifest(true);
          manifest.resources.push(...tracking.resources);
          manifest.description += " " + tracking.description;
        }
        return json(manifest);
      }
      if (mode === "catalog") {
        if (route.catalogId.startsWith("anilist_")) return await servePrivateList(route, profile);
        if (SMART_CATALOG_ID.test(route.catalogId)) return await serveSmartCatalog(route, profile);
        let excludeAniListIds;
        if (aniListAvailable && profile.completedFilterRevision && profile.catalogIds.includes(route.catalogId)) {
          const connection = await store.getAniList(id);
          if (isActiveAniList(connection) && connection.revision === profile.completedFilterRevision) {
            excludeAniListIds = await completedIds(id, connection);
          }
        }
        return await profileCatalog(request, route, profile, origin, serveCatalog, excludeAniListIds);
      }
      const session = readProfileSession(request, id, profile.sessionKey);
      if (!session) return page("login");
      setupPending = profile.setupPending === true;
      const home = readHomeProfileCookie(request.headers.get("cookie"));
      if (home?.id !== id || home.expires !== session.expires || !verifyHomeProfileCookie(home, profile.sessionKey)) {
        homeCookie = makeHomeProfileCookie(id, profile.sessionKey, session.expires, secure);
      }
      const connection = await store.getAniList?.(id);
      const due = trackerRetryDue(connection);
      if (url.searchParams.get("tracker") !== "pending" && aniListAvailable && due !== null && due <= Date.now()) await scheduleSync(id, connection.tracker.key);
      function dashboardPage(options = {}) {
        return page("dashboard", { settings, ...options, dashboard: {
          catalogs: profileManifest(profile, connection).catalogs,
          section: url.searchParams.get("section") === "nuvio" ? "nuvio" : undefined,
          hideCompleted: aniListAvailable && isActiveAniList(connection) && profile.completedFilterRevision === connection.revision,
        },
          integration: integrationView(profile, connection) });
      }
      if (url.searchParams.has("tracker")) {
        const active = aniListAvailable && isActiveAniList(connection);
        const enabled = connection?.tracker;
        const view = { active, revision: connection?.revision, installation: enabled?.key,
          count: enabled?.items.length, planning: enabled?.planning, sync: enabled?.sync, combined: hasCombinedInstall(connection), pending: enabled?.pending?.length, syncError: enabled?.error };
        const trackerResponse = (status = 200, message = "", retryAfter) => {
          if (request.headers.get("accept") === "application/json") {
            return Response.json({ html: renderTracker(`/${id}/configure`, view), message,
              sync: !!view.sync, installation: view.installation ?? "", planning: !!view.planning, revision: view.revision },
            { status, headers: { ...PRIVATE_HEADERS, ...(retryAfter ? { "Retry-After": String(retryAfter) } : {}) } });
          }
          const options = { tracker: view, status, message, retryAfter };
          return setupPending ? page("edit", { settings, step: PROFILE_ANILIST_STEP,
            integration: integrationView(profile, connection), ...options }) : dashboardPage(options);
        };
        if (active && enabled?.sync && url.searchParams.get("tracker") === "pending") {
          view.reviewPending = true; view.pendingVersion = enabled.version;
          const wait = await store.attempt("tracker-pending-review:" + id, 30);
          if (wait) { view.reviewError = "Too many reviews. Try again later."; return trackerResponse(429, view.reviewError, wait); }
          try {
            view.rows = await withCatalogDeadline(async () => describeTrackerActivity(await previewTracker({ ...enabled, items: enabled.pending ?? [] },
              trackingMappings, ids => aniList.trackingMedia(id, connection, ids)),
            ids => aniList.trackingMedia(id, connection, ids), { loadMappings: trackingMappings }), 8000);
          } catch { view.reviewError = "Could not load the pending preview. Refresh it before confirming."; }
          return trackerResponse(view.reviewError ? 503 : 200, view.reviewError ?? "");
        }
        if (active && enabled) {
          if (!enabled.sync && !view.combined) view.manifest = trackerInstallUrl(origin, id, connection);
          if (enabled.sync || view.combined) {
            view.rows = [...enabled.items].reverse();
          } else if (url.searchParams.get("tracker") === "preview") {
            const wait = await store.attempt("tracker-preview:" + id, 30);
            if (wait) return trackerResponse(429, "Too many previews. Try again later.", wait);
            try {
              view.rows = await previewTracker(enabled, trackingMappings, ids => aniList.trackingMedia(id, connection, ids));
            } catch {
              return trackerResponse(503, "Episode mappings or AniList progress are unavailable. Your received events are saved. Try previewing again.");
            }
          }
        }
        if (view.rows?.length) view.rows = await withCatalogDeadline(() => describeTrackerActivity(view.rows,
          ids => aniList.trackingMedia(id, connection, ids), { loadMappings: trackingMappings }), 8000).catch(() => view.rows);
        return trackerResponse();
      }
      const aniListAction = url.searchParams.get("anilist");
      const aniListError = (status, message) => page("edit", { settings, status, message, step: PROFILE_ANILIST_STEP,
        integration: integrationView(profile, connection), savedReview: savedReviewFor(profile, connection) });
      if (aniListAction === "connect" || aniListAction === "finish") {
        if (!aniListAvailable) return aniListError(503, "AniList connection is unavailable on this AniBloom instance.");
        if (aniListAction === "connect") {
          if (request.headers.get("sec-fetch-site") === "cross-site") return aniListError(403, "Start the connection from Configure.");
          const wait = await store.attempt(`anilist-connect:${getCatalogClientIdentifier(request)}`, 10);
          if (wait > 0) return aniListError(429, "Too many attempts. Try again later.");
          const flow = aniList.start(id, session.signature, connection?.revision ?? null);
          return redirect(flow.location, flow.cookie);
        }
        const ticket = aniList.finish(request, id, session.signature);
        const revision = connection?.revision ?? null;
        if (!ticket || ticket.revision !== revision) {
          return redirect(aniListStep(id, "cancelled"), aniList.clearFlowCookie());
        }
        try {
          const linked = await aniList.connect(id, ticket.code);
          const savedLink = await store.updateAniList(id, revision, { ...linked, revision: randomUUID() });
          if (savedLink) {
            aniList.dropCache(id);
            return redirect(aniListStep(id, "connected"), aniList.clearFlowCookie());
          }
        } catch {
          // Keep upstream error bodies, authorization codes and account tokens out of the response.
        }
        return redirect(aniListStep(id, "cancelled"), aniList.clearFlowCookie());
      }
      const saved = url.searchParams.get("saved") === "1";
      if (saved || url.searchParams.get("install") === "1") {
        return page("install", { settings, integration: integrationView(profile, connection), catalogCount: profileManifest(profile, connection).catalogs.length, message: saved ? "Profile saved." : "",
          aniListCatalogCount: selectedAniList(profile, connection).length,
          tracker: isActiveAniList(connection) && hasCombinedInstall(connection) ? { manifest: trackerInstallUrl(origin, id, connection) } : undefined });
      }
      if (!setupPending && url.searchParams.get("dashboard") === "1") return dashboardPage();
      const allowedStep = requestedStep === PROFILE_REVIEW_STEP + 1 && !(aniListAvailable && isActiveAniList(connection)) ? null : requestedStep;
      const nextStep = Object.hasOwn(ANILIST_NOTICES, aniListAction) ? PROFILE_ANILIST_STEP : allowedStep ?? 2;
      const step = nextStep >= PROFILE_REVIEW_STEP && !settings.catalogIds.length && !settings.smartCatalogs?.length
        ? PROFILE_SMART_STEP : nextStep;
      let lists;
      if (aniListAvailable && connection?.encryptedToken && connection.expiresAt > Date.now()
        && (step === PROFILE_ANILIST_STEP || aniListAction === "import")) {
        const wait = await store.attempt(`anilist-import:${getCatalogClientIdentifier(request)}`, 30);
        if (wait > 0) return aniListError(429, "Too many attempts. Try again later.");
        try { lists = await aniList.loadLists(id, connection); }
        catch (error) {
          return aniListError(error instanceof AniListProfileError ? error.status : 503,
            error instanceof AniListProfileError ? error.message : "AniList is temporarily unavailable.");
        }
      }
      return page("edit", { settings, step, resumeAvailable: setupPending && !aniListAction, integration: integrationView(profile, connection, lists), savedReview: savedReviewFor(profile, connection),
        message: Object.hasOwn(ANILIST_NOTICES, aniListAction) ? ANILIST_NOTICES[aniListAction] : undefined });
    } catch (error) {
      if (aniListRequest) return error instanceof AniListProfileError
        ? previewError(error.message, error.status) : previewError("AniList lists are temporarily unavailable.", 503);
      if (smartPreview) return previewError("Smart catalog preview temporarily unavailable.", 503, retryAfterHeaders(error));
      if (previewRequest) return previewError("Preview temporarily unavailable", 503);
      return addonRequest ? json({ error: "Profile temporarily unavailable" }, 503)
        : page("unavailable", { status: 503, message: "Profile storage is temporarily unavailable. Please try again later." });
    }
  };
}

const hostedHandler = createAddonProfileHandler({ store: createHostedProfileStore() });
export default { fetch: hostedHandler };
