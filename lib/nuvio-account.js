import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { batchRequestSignal } from "./batch-deadline.js";

const CLOUD = "https://api.nuvio.tv";
// Public client identifier published by Nuvio's official cloud migration client.
const PUBLIC_KEY = "sb_publishable_1Clq8rlTVACkdcZuqr6_AD__xUUC_EN";
export class NuvioError extends Error {
  constructor(message, status = 409) { super(message); this.status = status; }
}
export const watchedKey = row => JSON.stringify([row.content_id, row.season ?? null, row.episode ?? null]);

export function createNuvioAccountClient({
  encryptionKey = process.env.ANIBLOOM_ANILIST_ENCRYPTION_KEY, fetchImpl = fetch, now = Date.now,
} = {}) {
  if (!/^[a-f\d]{64}$/i.test(encryptionKey ?? "")) return null;
  const key = Buffer.from(encryptionKey, "hex");
  const purpose = id => Buffer.from(`anibloom:nuvio:v1:${id}`);
  function seal(id, value) {
    const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(purpose(id));
    const body = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
  }
  function open(id, value) {
    try {
      const data = Buffer.from(value, "base64url"), cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
      cipher.setAAD(purpose(id)); cipher.setAuthTag(data.subarray(12, 28));
      return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]));
    } catch { throw new NuvioError("Reconnect Nuvio to continue."); }
  }
  async function request(path, body, token) {
    let response;
    try {
      response = await fetchImpl(CLOUD + path, { method: "POST", redirect: "error", signal: batchRequestSignal(10000),
        headers: { apikey: PUBLIC_KEY, "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
        body: JSON.stringify(body) });
    } catch { throw new NuvioError("Nuvio is unavailable. Try again later.", 503); }
    if (!response.ok) throw new NuvioError(response.status === 401 || response.status === 403
      ? "Reconnect Nuvio to continue." : "Nuvio could not complete the request. Create a fresh preview.", response.status === 429 ? 429 : 409);
    if (response.status === 204) return null;
    const text = await response.text();
    if (text.length > 12_000_000) throw new NuvioError("Nuvio returned too much data. No batch was applied.");
    try { return text ? JSON.parse(text) : null; } catch { throw new NuvioError("Nuvio returned an invalid response."); }
  }
  const rpc = (name, body, session) => request("/rest/v1/rpc/" + name, body, session?.accessToken);
  function tokens(value) {
    if (typeof value?.access_token !== "string" || !value.access_token || value.access_token.length > 16384
      || typeof value.refresh_token !== "string" || !value.refresh_token || value.refresh_token.length > 16384
      || !Number.isFinite(value.expires_in) || value.expires_in <= 0) throw new NuvioError("Nuvio sign-in was not completed.");
    return { accessToken: value.access_token, refreshToken: value.refresh_token, expiresAt: now() + value.expires_in * 1000 };
  }
  return {
    seal, open,
    async start() {
      const nonce = randomBytes(32).toString("base64url");
      const [flow] = await rpc("start_device_login_session", { p_device_nonce: nonce,
        p_redirect_base_url: "https://nuvio.tv/link", p_device_name: "AniBloom batch sync", p_device_type: "web" });
      const expires = Date.parse(flow?.expires_at);
      if (typeof flow?.device_code !== "string" || !/^[A-Z\d]{6}$/i.test(flow.user_code ?? "")
        || !Number.isFinite(expires) || expires <= now()) throw new NuvioError("Could not start Nuvio sign-in.");
      // Construct the allowlisted official URL; never trust an upstream redirect.
      return { code: flow.device_code, nonce, userCode: flow.user_code,
        url: "https://nuvio.tv/link?code=" + encodeURIComponent(flow.user_code), expiresAt: Math.min(expires, now() + 300000),
        interval: Math.max(3, Math.min(10, Number(flow.poll_interval_seconds) || 3)), pollAt: 0 };
    },
    async poll(flow) {
      if (flow.expiresAt <= now()) throw new NuvioError("Nuvio sign-in expired. Connect again.");
      if (flow.pollAt > now()) return null;
      flow.pollAt = now() + flow.interval * 1000;
      const [result] = await rpc("poll_tv_login_session", { p_code: flow.code, p_device_nonce: flow.nonce });
      if (result?.status === "pending") return null;
      if (result?.status !== "approved") throw new NuvioError("Nuvio sign-in expired or was declined. Connect again.");
      return tokens(await request("/functions/v1/tv-logins-exchange", { code: flow.code, device_nonce: flow.nonce }));
    },
    async refresh(session) {
      if (session.expiresAt > now() + 60000) return session;
      return tokens(await request("/auth/v1/token?grant_type=refresh_token", { refresh_token: session.refreshToken }));
    },
    async disconnect(session) { if (session) await request("/auth/v1/logout?scope=local", {}, session.accessToken); },
    async profiles(session) {
      const rows = await rpc("sync_pull_profiles", {}, session);
      if (!Array.isArray(rows)) throw new NuvioError("Nuvio could not load profiles.");
      return rows.filter(row => Number.isInteger(row.profile_index) && row.profile_index > 0 && row.profile_index <= 20)
        .map(row => ({ index: row.profile_index, name: String(row.name ?? "Profile").slice(0, 80),
          locked: !!(row.pin_enabled || row.pin_hash) }));
    },
    async cursor(session, profile) {
      const value = await rpc("sync_get_watched_items_delta_cursor", { p_profile_id: profile }, session);
      if (!Number.isSafeInteger(value) || value < 0) throw new NuvioError("Could not verify Nuvio history changes.");
      return value;
    },
    async snapshot(session, profile) {
      const before = await this.cursor(session, profile), rows = new Map();
      for (let page = 1; page <= 101; page++) {
        const data = await rpc("sync_pull_watched_items", { p_profile_id: profile, p_page: page, p_page_size: 500 }, session);
        if (!Array.isArray(data)) throw new NuvioError("Could not read Nuvio history.");
        for (const row of data) {
          if (row.profile_id !== profile || typeof row.content_id !== "string" || !["series", "movie"].includes(row.content_type)
            || (row.season != null && (!Number.isInteger(row.season) || row.season < 0))
            || (row.episode != null && (!Number.isInteger(row.episode) || row.episode <= 0))
            || rows.has(watchedKey(row))) throw new NuvioError("Nuvio history changed while reading. Create a fresh preview.");
          rows.set(watchedKey(row), { content_id: row.content_id, content_type: row.content_type, season: row.season ?? null,
            episode: row.episode ?? null, title: String(row.title ?? "Anime").slice(0, 200), watched_at: row.watched_at });
        }
        if (rows.size > 50000) throw new NuvioError("This history exceeds the batch limit.");
        if (data.length < 500) {
          if (before !== await this.cursor(session, profile)) throw new NuvioError("New Nuvio activity arrived. Create a fresh preview.");
          return { cursor: before, rows: [...rows.values()] };
        }
      }
      throw new NuvioError("This history exceeds the batch limit.");
    },
    async delta(session, profile, since) {
      const rows = await rpc("sync_pull_watched_items_delta", { p_profile_id: profile, p_since_event_id: since, p_limit: 1000 }, session);
      if (!Array.isArray(rows) || rows.length >= 1000) throw new NuvioError("New Nuvio activity requires a fresh preview.");
      let previous = since;
      for (const row of rows) {
        if (!Number.isSafeInteger(row.event_id) || row.event_id <= previous || !["delete", "upsert"].includes(row.operation)) {
          throw new NuvioError("Could not verify Nuvio change ordering.");
        }
        previous = row.event_id;
      }
      return rows;
    },
    async push(session, profile, rows) {
      return rpc("sync_push_watched_items", { p_profile_id: profile, p_items: rows }, session);
    },
    async remove(session, profile, rows) {
      return rpc("sync_delete_watched_items", { p_profile_id: profile,
        p_keys: rows.map(row => ({ content_id: row.content_id, season: row.season ?? null, episode: row.episode ?? null })) }, session);
    },
  };
}
