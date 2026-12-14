import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Redis } from "@upstash/redis";
import { getAniListRedisCredentials } from "./catalog-rate-limiter.js";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WINDOW_SECONDS = 600;
const MAX_LOCAL_ANILIST_DRAFTS = 512;

export function trackerRetryDue(connection) {
  const tracker = connection?.tracker;
  if (!tracker?.sync || tracker.authBlocked || connection.expiresAt <= Date.now()) return null;
  const pending = tracker.pending ?? [];
  if (!pending.length && tracker.retryVersion) return null;
  if (!pending.length && !tracker.items?.some(item => item.result?.startsWith("Review required"))) return null;
  return Math.max(tracker.retryAt ?? 0, pending.length ? Math.min(...pending.map(item => item.nextAttemptAt ?? 0)) : 0);
}

export function normalizeProfileId(value) {
  return typeof value === "string" && UUID_V4.test(value) ? value.toLowerCase() : null;
}

export function createLocalProfileStore(directory) {
  const attempts = new Map();
  const aniListUpdates = new Map();
  const aniListDrafts = new Map();
  function profileFile(id, suffix = "") {
    if (!normalizeProfileId(id) || id !== id.toLowerCase()) throw new Error("Invalid profile ID");
    return join(directory, id + suffix + ".json");
  }
  async function getRecord(file) {
    try {
      return JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }
  async function putRecord(file, record, create) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = join(directory, randomUUID() + ".tmp");
    try {
      await writeFile(temporary, JSON.stringify(record), { flag: "wx", mode: 0o600 });
      if (create) await link(temporary, file);
      else await rename(temporary, file);
    } catch (error) {
      if (create && error.code === "EEXIST") return false;
      throw error;
    } finally {
      await unlink(temporary).catch(() => {});
    }
    return true;
  }
  async function updateAniListRecord(id, write) {
    const previous = aniListUpdates.get(id) ?? Promise.resolve();
    const update = previous.catch(() => {}).then(write);
    aniListUpdates.set(id, update);
    try { return await update; }
    finally { if (aniListUpdates.get(id) === update) aniListUpdates.delete(id); }
  }
  function removeDraft(id) {
    clearTimeout(aniListDrafts.get(id)?.timer);
    aniListDrafts.delete(id);
  }
  function getDraft(id) {
    const draft = aniListDrafts.get(id);
    if (draft?.expiresAt > Date.now()) return draft.connection;
    removeDraft(id);
    return null;
  }
  return {
    async dueTrackerRetries(now = Date.now(), limit = 25) {
      const files = await readdir(directory).catch(error => { if (error.code === "ENOENT") return []; throw error; });
      const due = [];
      for (const file of files.filter(name => name.endsWith(".anilist.json"))) {
        const id = normalizeProfileId(file.slice(0, -13));
        if (!id) continue;
        const connection = await getRecord(profileFile(id, ".anilist"));
        const at = trackerRetryDue(connection);
        if (at !== null && at <= now) due.push({ id, at });
      }
      return due.sort((a, b) => a.at - b.at).slice(0, limit).map(item => item.id);
    },
    get(id) { return getRecord(profileFile(id)); },
    put(id, record, { create = false } = {}) { return putRecord(profileFile(id), record, create); },
    getAniList(id) { return getRecord(profileFile(id, ".anilist")); },
    getNuvio(id) { return getRecord(profileFile(id, ".nuvio")); },
    updateNuvio(id, expectedRevision, record) {
      return updateAniListRecord(id, async () => {
        const file = profileFile(id, ".nuvio");
        if (((await getRecord(file))?.revision ?? null) !== expectedRevision) return false;
        return putRecord(file, record);
      });
    },
    updateAniList(id, expectedRevision, record, expectedTrackerVersion) {
      const file = profileFile(id, ".anilist");
      return updateAniListRecord(id, async () => {
        const current = await getRecord(file);
        if ((current?.revision ?? null) !== expectedRevision) return false;
        if (expectedTrackerVersion !== undefined && (current?.tracker?.version ?? "") !== expectedTrackerVersion) return false;
        return putRecord(file, record);
      });
    },
    getAniListDraft: getDraft,
    putAniListDraft(id, connection, ttlSeconds) {
      return updateAniListRecord(id, () => {
        if (getDraft(id)) return false;
        if (aniListDrafts.size >= MAX_LOCAL_ANILIST_DRAFTS) return false;
        const ttlMs = ttlSeconds * 1000;
        const timer = setTimeout(() => removeDraft(id), ttlMs);
        timer.unref();
        aniListDrafts.set(id, { connection, timer, expiresAt: Date.now() + ttlMs });
        return true;
      });
    },
    removeAniListDraft(id) { return updateAniListRecord(id, () => removeDraft(id)); },
    createWithAniListDraft(id, profile, revision) {
      return updateAniListRecord(id, async () => {
        const connection = getDraft(id);
        if (connection?.revision !== revision) return false;
        const file = profileFile(id, ".anilist");
        if (await getRecord(profileFile(id)) || !(await putRecord(file, connection, true))) return false;
        let saved = false;
        try {
          // The connection is readable by the add-on only after the profile file exists.
          saved = await putRecord(profileFile(id), profile, true);
          if (saved) removeDraft(id);
          return saved;
        } finally {
          if (!saved) await unlink(file);
        }
      });
    },
    async attempt(key, max) {
      const now = Date.now();
      const previous = attempts.get(key);
      const state = previous?.end > now ? previous : { count: 0, end: now + WINDOW_SECONDS * 1000 };
      attempts.delete(key);
      attempts.set(key, state);
      if (attempts.size > 4096) attempts.delete(attempts.keys().next().value);
      state.count++;
      return state.count <= max ? 0 : Math.ceil((state.end - now) / 1000);
    },
  };
}

const ATTEMPT_SCRIPT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[1]) end
if count <= tonumber(ARGV[2]) then return 0 end
return math.max(redis.call("TTL", KEYS[1]), 1)
`;

const UPDATE_ANILIST_SCRIPT = `
local current = redis.call("GET", KEYS[1])
local revision = current and cjson.decode(current).revision or ""
if revision ~= ARGV[1] then return 0 end
if ARGV[3] ~= "*" then
  local tracker = current and cjson.decode(current).tracker
  if (tracker and tracker.version or "") ~= ARGV[3] then return 0 end
end
redis.call("SET", KEYS[1], ARGV[2])
if ARGV[4] ~= "" then
  redis.call("ZADD", KEYS[2], ARGV[4], ARGV[5])
else
  redis.call("ZREM", KEYS[2], ARGV[5])
end
return 1
`;

const CREATE_WITH_ANILIST_SCRIPT = `
local draft = redis.call("GET", KEYS[1])
if not draft or cjson.decode(draft).revision ~= ARGV[1] then return 0 end
if redis.call("EXISTS", KEYS[2], KEYS[3]) ~= 0 then return 0 end
redis.call("MSET", KEYS[2], ARGV[2], KEYS[3], draft)
redis.call("DEL", KEYS[1])
return 1
`;

const UPDATE_NUVIO_SCRIPT = `
local current = redis.call("GET", KEYS[1])
if (current and cjson.decode(current).revision or "") ~= ARGV[1] then return 0 end
redis.call("SET", KEYS[1], ARGV[2])
return 1
`;

export function createHostedProfileStore(
  credentials = getAniListRedisCredentials(),
  { environment = process.env.VERCEL_ENV || process.env.NODE_ENV || "production" } = {},
) {
  if (!credentials) return null;
  const redis = new Redis({
    ...credentials,
    enableTelemetry: false,
    retry: false,
    signal: () => AbortSignal.timeout(2000),
  });
  const prefix = `anibloom:profile:v1:${environment}:`;
  const draftKey = id => prefix + "anilist-draft:" + id;
  return {
    dueTrackerRetries(now = Date.now(), limit = 25) {
      return redis.zrange(prefix + "tracker-retries", 0, now, { byScore: true, offset: 0, count: limit });
    },
    get(id) { return redis.get(prefix + id); },
    async put(id, record, { create = false } = {}) {
      return (await redis.set(prefix + id, record, create ? { nx: true } : { xx: true })) === "OK";
    },
    getAniList(id) { return redis.get(prefix + "anilist:" + id); },
    getNuvio(id) { return redis.get(prefix + "nuvio:" + id); },
    async updateNuvio(id, expectedRevision, record) {
      return (await redis.eval(UPDATE_NUVIO_SCRIPT, [prefix + "nuvio:" + id],
        [expectedRevision ?? "", JSON.stringify(record)])) === 1;
    },
    async updateAniList(id, expectedRevision, record, expectedTrackerVersion) {
      return (await redis.eval(UPDATE_ANILIST_SCRIPT, [prefix + "anilist:" + id, prefix + "tracker-retries"],
        [expectedRevision ?? "", JSON.stringify(record), expectedTrackerVersion ?? "*", trackerRetryDue(record) ?? "", id])) === 1;
    },
    getAniListDraft(id) { return redis.get(draftKey(id)); },
    async putAniListDraft(id, connection, ttlSeconds) {
      return (await redis.set(draftKey(id), connection, { nx: true, ex: ttlSeconds })) === "OK";
    },
    removeAniListDraft(id) { return redis.del(draftKey(id)); },
    async createWithAniListDraft(id, profile, revision) {
      return (await redis.eval(CREATE_WITH_ANILIST_SCRIPT, [draftKey(id), prefix + id, prefix + "anilist:" + id],
        [revision, JSON.stringify(profile)])) === 1;
    },
    attempt(key, max) {
      return redis.eval(ATTEMPT_SCRIPT, [prefix + "limit:" + key], [WINDOW_SECONDS, max]);
    },
  };
}
