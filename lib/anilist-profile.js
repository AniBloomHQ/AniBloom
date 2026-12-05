import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { CATALOG_MEDIA_FIELDS } from "./catalog-anilist.js";
import { NUVIO_PAGE_SIZE } from "./catalog-config.js";

export const ANILIST_CALLBACK = "/anilist/callback";
const OAUTH_URL = "https://anilist.co/api/v2/oauth";
const GRAPHQL_URL = "https://graphql.anilist.co";
const FLOW_COOKIE = "anibloom_anilist_flow";
const FLOW_SECONDS = 600;
const DRAFT_COOKIE = "anibloom_anilist_draft";
export const ANILIST_DRAFT_SECONDS = 30 * 60;
const LIST_TTL_MS = 5 * 60 * 1000;
const MAX_CACHED_LISTS = 32;
export const MAX_ANILIST_LIST_ENTRIES = 11_000;
export const MAX_ANILIST_LISTS = 48;
export const ANILIST_COMPLETED_LIST = "anilist_status_completed";
export const ANILIST_LIST_ID = /^anilist_(?:status_(?:current|planning|completed|dropped|paused|repeating)|custom_[0-9a-f]{32})$/;
const CODE_PATTERN = /^[A-Za-z0-9._~+\/=\-]{1,2300}$/;

const STATUS_NAMES = {
  CURRENT: "Watching", PLANNING: "Planning", COMPLETED: "Completed", DROPPED: "Dropped",
  PAUSED: "Paused", REPEATING: "Rewatching",
};
const VIEWER_QUERY = "query AniBloomViewer { Viewer { id name } }";
const LIST_QUERY = `query AniBloomPrivateAnimeLists($userId: Int!) {
  MediaListCollection(userId: $userId, type: ANIME, forceSingleCompletedList: true) {
    user { id }
    lists {
      name status isCustomList
      entries { mediaId status media { type format } }
    }
  }
}`;
const MEDIA_QUERY = `query AniBloomListMedia($ids: [Int!]!) {
  Page(page: 1, perPage: ${NUVIO_PAGE_SIZE}) {
    media(id_in: $ids, type: ANIME) { ${CATALOG_MEDIA_FIELDS} idMal type }
  }
}`;

export function aniListCatalogRows(list) {
  return list.types.map(type => ({
    id: `${list.id}_${type}`, type,
    name: list.types.length === 1 ? list.name : `${list.name} (${type === "movie" ? "Movies" : "Series"})`,
  }));
}

export class AniListProfileError extends Error {
  constructor(message, status = 503) {
    super(message);
    this.status = status;
  }
}

function seal(key, purpose, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(purpose));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

function unseal(key, purpose, value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const bytes = Buffer.from(value, "base64url");
    const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(purpose));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]));
  } catch {
    return null;
  }
}

function matchesState(expected, actual) {
  return typeof actual === "string" && /^[A-Za-z0-9_-]{43}$/.test(actual)
    && timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

async function requestJson(fetchImpl, url, body, token) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new AniListProfileError("AniList is temporarily unavailable.");
  }
  if (token && [401, 403].includes(response.status)) {
    throw new AniListProfileError("Reconnect AniList to view your private list.", 409);
  }
  if (!response.ok) throw new AniListProfileError("AniList could not complete the request.");
  try {
    const result = await response.json();
    if (result?.errors?.length) {
      if (token && result.errors.some(error => [401, 403].includes(error?.status))) {
        throw new AniListProfileError("Reconnect AniList to view your private list.", 409);
      }
      throw new AniListProfileError("AniList could not load your account or list.");
    }
    return result;
  } catch (error) {
    if (error instanceof AniListProfileError) throw error;
    throw new AniListProfileError("AniList returned an unreadable response.");
  }
}

export function createAniListClient({
  origin,
  clientId = process.env.ANILIST_CLIENT_ID,
  clientSecret = process.env.ANILIST_CLIENT_SECRET,
  encryptionKey = process.env.ANIBLOOM_ANILIST_ENCRYPTION_KEY,
  fetchImpl = globalThis.fetch,
  now = Date.now,
} = {}) {
  const secure = origin?.startsWith("https://");
  if (!clientId || !clientSecret || !/^[a-f0-9]{64}$/i.test(encryptionKey || "")) return null;
  if (!secure && !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin || "")) return null;

  const redirectUri = origin + ANILIST_CALLBACK;
  const key = Buffer.from(encryptionKey, "hex");
  const flowPurpose = `anibloom:anilist:flow:v1:${origin}`;
  const draftPurpose = `anibloom:anilist:draft:v1:${origin}`;
  const tokenPurpose = id => `anibloom:anilist:token:v1:${id}`;
  const cache = new Map();
  const listMetadata = new WeakMap();

  function makeCookie(name, value, path, maxAge) {
    return `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  }

  function readCookie(request, name, purpose) {
    const cookie = request.headers.get("cookie")?.split(";")
      .map(part => part.trim()).find(part => part.startsWith(name + "="));
    const value = unseal(key, purpose, cookie?.slice(name.length + 1));
    return value?.expiresAt > now() ? value : null;
  }
  const flowCookie = (value, age) => makeCookie(FLOW_COOKIE, value, "/", age);
  const draftCookie = (value, age) => makeCookie(DRAFT_COOKIE, value, "/configure", age);
  const readFlow = request => readCookie(request, FLOW_COOKIE, flowPurpose);

  function dropCache(id) {
    for (const [cacheKey, entry] of cache) {
      if (cacheKey.startsWith(id + ":")) {
        clearTimeout(entry.timer);
        cache.delete(cacheKey);
      }
    }
  }

  async function fetchLists(id, connection) {
    const privateToken = unseal(key, tokenPurpose(id), connection.encryptedToken);
    if (!privateToken || privateToken.expiresAt <= now()) {
      throw new AniListProfileError("Reconnect AniList to view your private list.", 409);
    }
    const result = await requestJson(fetchImpl, GRAPHQL_URL,
      { query: LIST_QUERY, variables: { userId: privateToken.userId } }, privateToken.token);
    const collection = result?.data?.MediaListCollection;
    if (collection?.user?.id !== privateToken.userId || !Array.isArray(collection.lists)) {
      throw new AniListProfileError("AniList did not return your anime lists.");
    }
    const lists = new Map();
    const completed = new Set();
    for (const group of collection.lists) {
      let listId;
      const suppliedName = typeof group?.name === "string"
        ? group.name.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 100) : "";
      let name = suppliedName;
      if (group?.isCustomList === true && typeof group.name === "string") {
        listId = "anilist_custom_" + createHash("sha256").update(group.name).digest("hex").slice(0, 32);
      } else if (Object.hasOwn(STATUS_NAMES, group?.status)) {
        name ||= STATUS_NAMES[group.status];
        listId = "anilist_status_" + group.status.toLowerCase();
      }
      if (!listId || !name || !Array.isArray(group.entries)) continue;
      const list = lists.get(listId) ?? (lists.size < MAX_ANILIST_LISTS
        ? { id: listId, name, ids: new Set(), series: new Set(), movie: new Set() } : null);
      for (const entry of group.entries.slice(0, MAX_ANILIST_LIST_ENTRIES)) {
        if (entry?.media?.type !== "ANIME" || !Number.isInteger(entry.mediaId) || entry.mediaId <= 0) continue;
        const status = entry.status ?? (!group.isCustomList ? group.status : null);
        if (status === "COMPLETED" && completed.size < MAX_ANILIST_LIST_ENTRIES) completed.add(entry.mediaId);
        if (!list || list.ids.size >= MAX_ANILIST_LIST_ENTRIES || list.ids.has(entry.mediaId)) continue;
        list.ids.add(entry.mediaId);
        list[entry.media.format === "MOVIE" ? "movie" : "series"].add(entry.mediaId);
      }
      if (list?.ids.size) lists.set(listId, list);
    }
    const resultLists = [...lists.values()].map(list => ({ ...list, ids: [...list.ids], series: [...list.series], movie: [...list.movie] }));
    listMetadata.set(resultLists, { syncedAt: now(), completed });
    return resultLists;
  }

  function startFlow(fields) {
    const state = randomBytes(32).toString("base64url");
    const flow = { ...fields, state, expiresAt: now() + FLOW_SECONDS * 1000 };
    const target = new URL(OAUTH_URL + "/authorize");
    target.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: "code", state });
    return { location: target.href, cookie: flowCookie(seal(key, flowPurpose, flow), FLOW_SECONDS) };
  }

  return {
    start(id, session, revision) { return startFlow({ id, session, revision }); },
    startSetup(id, settings) {
      const draft = { id, settings, expiresAt: now() + ANILIST_DRAFT_SECONDS * 1000 };
      return { ...startFlow({ id, setup: true }), draftCookie: draftCookie(seal(key, draftPurpose, draft), ANILIST_DRAFT_SECONDS) };
    },
    readSetup(request) { return readCookie(request, DRAFT_COOKIE, draftPurpose); },
    clearSetupCookie() { return draftCookie("", 0); },
    callback(request, params) {
      const flow = readFlow(request);
      if (!flow || flow.code || params.getAll("state").length !== 1
        || !matchesState(flow.state, params.get("state"))) return null;
      const code = params.get("code");
      if (params.has("error") || params.getAll("code").length !== 1 || !CODE_PATTERN.test(code || "")) {
        return { id: flow.id, setup: flow.setup === true, cookie: flowCookie("", 0), finish: false };
      }
      // The profile session cookie is scoped to Configure. Pass the code back
      // there in an encrypted cookie so linking still requires that session.
      const ticket = { ...flow, code };
      const maxAge = Math.max(1, Math.ceil((flow.expiresAt - now()) / 1000));
      return { id: flow.id, setup: flow.setup === true, cookie: flowCookie(seal(key, flowPurpose, ticket), maxAge), finish: true };
    },
    finish(request, id, session) {
      const flow = readFlow(request);
      return !flow?.setup && flow?.id === id && flow.session === session && flow.code ? flow : null;
    },
    finishSetup(request, draft) {
      const flow = readFlow(request);
      return flow?.setup === true && flow.id === draft?.id && flow.code ? flow : null;
    },
    clearFlowCookie() { return flowCookie("", 0); },
    async connect(id, code) {
      const result = await requestJson(fetchImpl, OAUTH_URL + "/token", {
        grant_type: "authorization_code", client_id: clientId, client_secret: clientSecret,
        redirect_uri: redirectUri, code,
      });
      const token = result?.access_token;
      const seconds = result?.expires_in;
      if (typeof token !== "string" || !/^[A-Za-z0-9._~+\/=\-]{1,4096}$/.test(token)
        || !Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 366 * 86400) {
        throw new AniListProfileError("AniList did not return a usable access token.");
      }
      const viewer = (await requestJson(fetchImpl, GRAPHQL_URL, { query: VIEWER_QUERY }, token))?.data?.Viewer;
      if (!Number.isInteger(viewer?.id) || viewer.id <= 0 || typeof viewer.name !== "string"
        || !viewer.name.trim() || viewer.name.length > 80) {
        throw new AniListProfileError("AniList did not identify the signed-in account.");
      }
      const expiresAt = now() + seconds * 1000;
      return { name: viewer.name, expiresAt,
        encryptedToken: seal(key, tokenPurpose(id), { token, userId: viewer.id, expiresAt }) };
    },
    async loadLists(id, connection, { refresh = false } = {}) {
      if (connection.expiresAt <= now()) {
        throw new AniListProfileError("Reconnect AniList to view your private list.", 409);
      }
      const cacheKey = `${id}:${connection.revision}`;
      const existing = cache.get(cacheKey);
      if (existing && (!refresh || !existing.timer)) return existing.value;
      if (existing) clearTimeout(existing.timer);
      const entry = {};
      const remove = () => {
        if (cache.get(cacheKey) === entry) cache.delete(cacheKey);
      };
      entry.value = fetchLists(id, connection).then(list => {
        if (cache.get(cacheKey) === entry) {
          entry.timer = setTimeout(remove, Math.max(0, Math.min(LIST_TTL_MS, connection.expiresAt - now())));
          entry.timer.unref();
        }
        return list;
      }, error => {
        remove();
        throw error;
      });
      cache.set(cacheKey, entry);
      if (cache.size > MAX_CACHED_LISTS) {
        const oldest = cache.keys().next().value;
        clearTimeout(cache.get(oldest).timer);
        cache.delete(oldest);
      }
      return entry.value;
    },
    getListSyncTime(lists) { return listMetadata.get(lists)?.syncedAt; },
    getCompletedIds(lists) { return listMetadata.get(lists)?.completed; },
    async loadMedia(ids) {
      if (!ids.length) return [];
      const result = await requestJson(fetchImpl, GRAPHQL_URL, { query: MEDIA_QUERY, variables: { ids } });
      if (!Array.isArray(result?.data?.Page?.media)) throw new AniListProfileError("AniList could not load these titles.");
      const rows = new Map(result.data.Page.media
        .filter(row => row?.type === "ANIME" && Number.isInteger(row.id)).map(row => [row.id, row]));
      return ids.map(id => rows.get(id)).filter(Boolean);
    },
    dropCache,
  };
}
