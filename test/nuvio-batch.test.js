import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createNuvioAccountClient, watchedKey } from "../lib/nuvio-account.js";
import { withBatchDeadline } from "../lib/batch-deadline.js";
import { buildBatchPlan, inverseEpisodes } from "../lib/nuvio-batch-plan.js";
import { handleNuvioSync } from "../lib/nuvio-profile-sync.js";
import { createLocalProfileStore } from "../lib/addon-profile-store.js";
import { previewTracker, syncTracker } from "../lib/nuvio-tracker.js";
import { createAddonProfileHandler } from "../api/addon-profile.js";
import { createProfileCredentials, makeProfileCookies } from "../lib/addon-profile-auth.js";

const key = "ab".repeat(32);
const mappings = { "imdb_show:tt100:s1": { "anilist:10": { "1-3": "1-3" } }, "imdb_movie:tt200": { "anilist:20": {} } };
const item = (progress = 0, status = "PLANNING") => ({ id: 10, title: { userPreferred: "Sample Anime" }, format: "TV", episodes: 3,
  status: "FINISHED", mediaListEntry: { id: 30, userId: 2, progress, status, updatedAt: 123 } });
const episode = number => ({ content_id: "tt100", content_type: "series", title: "Sample Anime", season: 1, episode: number, watched_at: number * 1000 });
const plan = (options = {}) => buildBatchPlan({ direction: "nuvio-to-anilist", reductions: false,
  history: [], library: [item()], mappings, loadMedia: async () => [], resolveItem: async () => null, resolveSeries: async () => null, ...options });

test("batch episode inversion round-trips ranges, preserves seasons and rejects ambiguous aliases", () => {
  assert.deepEqual(inverseEpisodes(item(), mappings).map(row => row.episode), [1, 2, 3]);
  const alias = { ...mappings, "imdb_show:tt101:s1": mappings["imdb_show:tt100:s1"] };
  assert.equal(inverseEpisodes(item(), alias), null);
  assert.equal(inverseEpisodes(item(), alias, [episode(1)])[0].content_id, "tt100");
  assert.equal(inverseEpisodes(item(), { "imdb_show:tt100:s1": { "anilist:10": {} } }), null);
  const split = { "tmdb_show:22:s2": { "anilist:10": { "7-9": "1-3" } } };
  assert.deepEqual(inverseEpisodes(item(), split).map(row => [row.season, row.episode]), [[2, 7], [2, 8], [2, 9]]);
});

test("Nuvio import advances only consecutive episodes, additive default preserves progress", async () => {
  assert.equal((await plan({ history: [episode(3)] })).rows.length, 0);
  assert.equal((await plan({ history: [episode(1), episode(3)] })).rows[0].change.progress, 1);
  assert.equal((await plan({ history: [episode(1)], library: [item(2, "CURRENT")] })).rows.length, 0);
  const complete = await plan({ history: [episode(1), episode(2), episode(3)] });
  assert.equal(complete.rows[0].change.status, "COMPLETED");
  assert.equal(complete.rows[0].change.id, 30);
});

test("reductions require explicit mode and full inverse coverage; paused entries stay intact", async () => {
  assert.equal((await plan({ library: [item(3, "COMPLETED")] })).rows.length, 0);
  const reset = await plan({ reductions: true, history: [episode(2)], library: [item(3, "COMPLETED")] });
  assert.equal(reset.rows[0].change.progress, 0);
  assert.equal(reset.rows[0].change.status, "PLANNING");
  assert.equal((await plan({ reductions: true, library: [item(3, "COMPLETED")] })).rows.length, 0);
  assert.equal((await plan({ reductions: true, mappings: {}, library: [item(3, "COMPLETED")] })).rows.length, 0);
  assert.equal((await plan({ history: [episode(1)], library: [item(0, "PAUSED")] })).rows.length, 0);
});

test("reverse sync adds exact episodes without touching existing timestamps and removes stale series summaries", async () => {
  const root = { ...episode(1), season: null, episode: null };
  const result = await plan({ direction: "anilist-to-nuvio", reductions: true,
    history: [root, episode(1), episode(3)], library: [item(2, "CURRENT")] });
  assert.deepEqual(result.rows.flatMap(row => row.push).map(row => row.episode), [2]);
  assert.deepEqual(result.rows.flatMap(row => row.remove).map(row => row.episode), [3, null]);
  assert.equal(result.rows.flatMap(row => row.push).some(row => row.episode === 1), false);
  const additive = await plan({ direction: "anilist-to-nuvio", history: [episode(3)], library: [item(1, "CURRENT")] });
  assert.equal(additive.rows[0].remove.length, 0);
});

test("a stale whole-series summary does not mask missing explicit episode marks", async () => {
  const result = await plan({ reductions: true, library: [item(3, "COMPLETED")],
    history: [{ ...episode(1), episode: null, season: null }, episode(1)],
    resolveSeries: async () => ({ targets: [{ id: 10, coverage: [{ start: 1, end: 3 }] }] }) });
  assert.equal(result.rows[0].change.progress, 1);
});

test("movie inverse uses a movie mapping, never a show identity", async () => {
  const movie = { ...item(), id: 20, format: "MOVIE", episodes: 1, mediaListEntry: { id: 33, progress: 1, status: "COMPLETED" } };
  const result = await plan({ direction: "anilist-to-nuvio", library: [movie] });
  assert.equal(result.rows[0].push[0].content_id, "tt200");
  assert.equal(result.rows[0].push[0].episode, null);
});

function mockClient(respond, now = () => 1000) {
  return createNuvioAccountClient({ encryptionKey: key, now, fetchImpl: async (url, options) => {
    const result = await respond(url, JSON.parse(options.body), options);
    return result instanceof Response ? result : Response.json(result);
  } });
}

test("Nuvio encryption is randomized, authenticated and bound to the profile", () => {
  const client = mockClient(() => null), secret = { refreshToken: "private-token" };
  const sealed = client.seal("owner", secret);
  assert.notEqual(sealed, client.seal("owner", secret));
  assert.deepEqual(client.open("owner", sealed), secret);
  assert.throws(() => client.open("other", sealed), /Reconnect/);
  assert.throws(() => client.open("owner", sealed.slice(1)), /Reconnect/);
  assert.doesNotMatch(sealed, /private-token/);
});

test("device linking constructs only the official approval URL and honors poll cadence/expiry", async () => {
  let calls = 0, clock = 1000;
  const client = mockClient((url, body, options) => {
    calls++;
    assert.equal(options.redirect, "error");
    assert.equal(new URL(url).origin, "https://api.nuvio.tv");
    if (url.endsWith("start_device_login_session")) {
      assert.equal(body.p_device_nonce.length, 43);
      return [{ device_code: "private-code", user_code: "ABC123", verification_uri_complete: "https://evil.example",
        expires_at: new Date(301000).toISOString(), poll_interval_seconds: 1 }];
    }
    return [{ status: "pending" }];
  }, () => clock);
  const flow = await client.start();
  assert.equal(flow.url, "https://nuvio.tv/link?code=ABC123");
  assert.equal(flow.interval, 3);
  await client.poll(flow); await client.poll(flow); assert.equal(calls, 2);
  clock = 400000;
  await assert.rejects(client.poll(flow), /expired/);
});

test("Nuvio reads reject cross-profile data, duplicate pages, and changing cursors", async () => {
  let cursor = 1;
  const client = mockClient(url => url.endsWith("cursor") ? cursor++ : [{ ...episode(1), profile_id: 1 }]);
  await assert.rejects(client.snapshot({}, 1), /New Nuvio activity/);
  const cross = mockClient(url => url.endsWith("cursor") ? 1 : [{ ...episode(1), profile_id: 2 }]);
  await assert.rejects(cross.snapshot({}, 1), /history changed/);
  const duplicate = mockClient(url => url.endsWith("cursor") ? 1 : Array.from({ length: 500 }, () => ({ ...episode(1), profile_id: 1 })));
  await assert.rejects(duplicate.snapshot({}, 1), /history changed/);
});

test("Nuvio refresh rotates credentials and local disconnect never signs out other devices", async () => {
  const paths = [];
  const client = mockClient((url, body) => {
    paths.push(url);
    if (url.includes("grant_type")) {
      assert.equal(body.refresh_token, "old-refresh");
      return { access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600 };
    }
    return new Response(null, { status: 204 });
  });
  const fresh = await client.refresh({ expiresAt: 0, refreshToken: "old-refresh" });
  assert.equal(fresh.refreshToken, "new-refresh");
  await client.disconnect(fresh);
  assert.match(paths[1], /logout\?scope=local$/);
});

async function fixture(t, { direction = "nuvio-to-anilist", reductions = false, history = [episode(1)], library = [item()] } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-batch-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory), id = randomUUID();
  const crypt = createNuvioAccountClient({ encryptionKey: key });
  const tracker = { key: "installation", sync: true, combined: true, version: "v1", sequence: 0, retryVersion: 1, items: [], pending: [] };
  await store.updateAniList(id, null, { revision: "ani-v1", encryptedToken: "encrypted", expiresAt: Date.now() + 3600000, tracker });
  let cursor = 10, rows = structuredClone(history), events = [], writes = 0;
  const client = { ...crypt, refresh: async session => session, snapshot: async () => ({ cursor, rows: structuredClone(rows) }),
    cursor: async () => cursor, delta: async (_session, _profile, since) => events.filter(event => event.event_id > since),
    push: async (_session, profile, items) => { assert.equal(profile, 1); writes++;
      for (const row of items) { rows.push(row); events.push({ ...row, event_id: ++cursor, operation: "upsert" }); } },
    remove: async (_session, profile, items) => { assert.equal(profile, 1); writes++;
      for (const row of items) { rows = rows.filter(other => watchedKey(other) !== watchedKey(row)); events.push({ ...row, event_id: ++cursor, operation: "delete" }); } },
    disconnect: async () => {}, profiles: async () => [{ index: 1, name: "Test profile", locked: false }],
  };
  const media = structuredClone(library);
  const aniList = { trackingLibrary: async () => structuredClone(media), trackingMedia: async (_id, _conn, ids) => structuredClone(media.filter(row => ids.includes(row.id))),
    saveTrackingEntry: async (_id, _conn, change) => { writes++; const row = media.find(row => row.id === change.mediaId);
      row.mediaListEntry = { ...row.mediaListEntry, status: change.status, progress: change.progress }; } };
  await store.updateNuvio(id, null, { revision: "nu-v1", encrypted: crypt.seal(id, {
    session: { accessToken: "test-private-access", refreshToken: "test-private-refresh" },
    profile: { index: 1, name: "Test profile", locked: false }, profiles: [{ index: 1, name: "Test profile", locked: false }],
  }) });
  const call = (action, fields = {}) => handleNuvioSync({ id, sessionSignature: "owner", action,
    form: new URLSearchParams({ ...(action === "apply" && reductions && { confirmReductions: "yes" }), ...fields }),
    store, client, aniList, loadMappings: async () => mappings });
  const preview = await call("preview", { direction, reductions: reductions ? "yes" : "no" });
  return { id, store, client, aniList, media, call, preview, writes: () => writes, directory,
    changeNuvio: () => { cursor++; }, rows: () => rows };
}

test("encrypted preview applies once, confirms readback, and never exposes account tokens", async t => {
  const f = await fixture(t);
  assert.equal(f.writes(), 0);
  const response = await f.call("apply", { preview: f.preview.preview.id });
  assert.equal(response.preview.next, 1); assert.equal(f.media[0].mediaListEntry.progress, 1);
  await f.call("apply", { preview: f.preview.preview.id }); assert.equal(f.writes(), 1);
  assert.doesNotMatch(JSON.stringify(response), /test-private|encryptedToken|refreshToken|accessToken/);
  const disk = await readFile(join(f.directory, f.id + ".nuvio.json"), "utf8");
  assert.doesNotMatch(disk, /test-private|Sample Anime/);
});

test("new Nuvio changes after preview prevent any stale write", async t => {
  const f = await fixture(t); f.changeNuvio();
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /New activity/);
  assert.equal(f.writes(), 0);
});

test("new AniList progress and callback sequence changes override previewed work", async t => {
  const f = await fixture(t); f.media[0].mediaListEntry.updatedAt++;
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /New activity/);
  assert.equal(f.writes(), 0);
  const next = await fixture(t), connection = await next.store.getAniList(next.id);
  connection.tracker.sequence++; connection.tracker.version = "new-version";
  await next.store.updateAniList(next.id, connection.revision, connection);
  await assert.rejects(next.call("apply", { preview: next.preview.preview.id }), /New activity/);
  assert.equal(next.writes(), 0);
});

test("a callback during final preflight blocks the batch and preserves its newer intent", async t => {
  const f = await fixture(t), original = f.client.cursor;
  f.client.cursor = async (...args) => {
    const connection = await f.store.getAniList(f.id);
    connection.tracker.sequence++; connection.tracker.version = "new-callback";
    await f.store.updateAniList(f.id, connection.revision, connection);
    return original(...args);
  };
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /New activity/);
  assert.equal(f.writes(), 0);
  assert.equal((await f.store.getAniList(f.id)).tracker.sequence, 2);
});

test("reverse batch verifies deletes, upserts, and the exact delta before advancing", async t => {
  const f = await fixture(t, { direction: "anilist-to-nuvio", reductions: true, history: [episode(3)], library: [item(2, "CURRENT")] });
  const first = await f.call("apply", { preview: f.preview.preview.id });
  assert.equal(first.preview.next, 1);
  const response = await f.call("apply", { preview: f.preview.preview.id });
  assert.equal(response.preview.next, 2);
  assert.deepEqual(f.rows().map(row => row.episode).sort(), [1, 2]);
  assert.equal(f.media[0].mediaListEntry.progress, 2);
});

test("ambiguous partial failures expire the preview rather than replaying the write", async t => {
  const f = await fixture(t, { direction: "anilist-to-nuvio", library: [item(2, "CURRENT")], history: [] });
  f.client.push = async () => { throw new Error("network lost after sending"); };
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /network lost/);
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /New activity/);
  assert.equal((await f.store.getAniList(f.id)).tracker.lease, undefined);
});

test("batch barriers supersede older mapping retries but never a newer unwatch", async () => {
  const pending = { eventId: "old", sequence: 1, action: "watched", type: "series", media: "anilist:10:1:1", at: 1000, retryMapping: true };
  const barrier = { eventId: "batch", sequence: 2, batch: true, action: "watched", type: "series", media: "anilist:10", at: 2000, targets: [{ id: 10 }] };
  const rows = await previewTracker({ items: [pending], journal: [barrier] }, async () => mappings, async () => [item()]);
  assert.match(rows[0].result, /Superseded/); assert.equal(rows[0].write, undefined);
  const newer = { ...pending, eventId: "new", sequence: 3, action: "unwatched" };
  const result = await previewTracker({ items: [newer], journal: [barrier] }, async () => mappings, async () => [item(3, "COMPLETED")]);
  assert.equal(result[0].write.progress, 0);
});

test("active batch lease prevents callback retry worker from writing", async t => {
  const f = await fixture(t), conn = await f.store.getAniList(f.id);
  conn.tracker.pending = [{ eventId: "p", sequence: 0, media: "anilist:10:1:1", type: "series", action: "watched", at: 1000 }];
  conn.tracker.lease = { owner: "batch", until: Date.now() + 60000 };
  await f.store.updateAniList(f.id, conn.revision, conn);
  await syncTracker(f.id, "installation", f.store, f.aniList, async () => mappings);
  assert.equal(f.writes(), 0);
});

test("profile endpoint enforces sign-in and same-origin POST, never grants API access from an addon URL", async t => {
  const f = await fixture(t), origin = "https://example.test", credentials = await createProfileCredentials("test-only-long-password");
  await f.store.put(f.id, { ...credentials, titleStyle: "english", catalogIds: ["top_season"] });
  const handler = createAddonProfileHandler({ store: f.store, origin, nuvio: f.client, aniList: f.aniList });
  const url = `${origin}/${f.id}/configure?nuvio=1`;
  assert.equal((await handler(new Request(url))).status, 401);
  const cookie = makeProfileCookies(f.id, credentials.sessionKey, true)[0].split(";")[0];
  const foreign = await handler(new Request(url, { method: "POST", headers: { cookie, origin: "https://evil.test",
    "Content-Type": "application/x-www-form-urlencoded" }, body: "action=disconnect" }));
  assert.equal(foreign.status, 403);
  const response = await handler(new Request(url, { headers: { cookie } }));
  assert.equal(response.status, 200); assert.match(response.headers.get("cache-control"), /no-store/);
  assert.doesNotMatch(await response.text(), /test-private/);
});

test("connection requires broad-access consent, binds approval to the initiating session, and excludes locked profiles", async t => {
  const f = await fixture(t);
  await f.call("disconnect");
  let grants = 0;
  f.client.start = async () => ({ code: "private-device", nonce: "private-nonce", userCode: "ABC123", url: "https://nuvio.tv/link?code=ABC123",
    expiresAt: Date.now() + 300000, interval: 3 });
  f.client.poll = async () => { grants++; return { accessToken: "grant-token", refreshToken: "grant-refresh" }; };
  f.client.profiles = async () => [{ index: 1, name: "Locked", locked: true }, { index: 2, name: "Available", locked: false }];
  await assert.rejects(f.call("connect"), /Confirm Nuvio/);
  const pending = await f.call("connect", { consent: "yes" });
  assert.doesNotMatch(JSON.stringify(pending), /private-device|private-nonce/);
  await assert.rejects(handleNuvioSync({ id: f.id, sessionSignature: "other", action: "poll", form: new URLSearchParams(),
    store: f.store, client: f.client }), /this browser session/);
  assert.equal(grants, 0);
  const connected = await f.call("poll"); assert.equal(connected.connected, true);
  await assert.rejects(f.call("select", { profile: "1" }), /unlocked/);
  const selected = await f.call("select", { profile: "2" }); assert.equal(selected.selected.index, 2);
});

test("overlapping batch requests cannot claim the same connection", async t => {
  const f = await fixture(t);
  const old = await f.store.getNuvio(f.id);
  await f.store.updateNuvio(f.id, old.revision, { ...old, revision: randomUUID(), busyUntil: Date.now() + 60000 });
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /Another Nuvio request/);
  assert.equal(f.writes(), 0);
  assert.equal(await f.store.updateNuvio(f.id, old.revision, old), false);
});

test("disconnect removes encrypted connection even if upstream logout fails", async t => {
  const f = await fixture(t); f.client.disconnect = async () => { throw new Error("upstream unavailable private-token"); };
  await assert.rejects(f.call("disconnect"), /Connection removed/);
  const state = await f.call("status"); assert.equal(state.connected, false); assert.equal(state.preview, null);
  const disk = f.client.open(f.id, (await f.store.getNuvio(f.id)).encrypted);
  assert.deepEqual(disk, {});
});

test("a Nuvio change racing a reverse write stops subsequent chunks", async t => {
  const f = await fixture(t, { direction: "anilist-to-nuvio", history: [], library: [item(2, "CURRENT")] });
  const push = f.client.push;
  f.client.push = async (...args) => { await push(...args); f.changeNuvio(); };
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /New activity/);
  assert.equal(f.writes(), 1);
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /New activity/);
  assert.equal(f.writes(), 1);
});

test("long reverse imports use bounded steps, retain source checks, and resume without duplicate marks", async t => {
  const long = { ...item(205, "CURRENT"), episodes: 300 };
  const f = await fixture(t, { direction: "anilist-to-nuvio", history: [], library: [long] });
  const first = await f.call("preview", { direction: "anilist-to-nuvio" });
  // Install the longer verified range through the same server-side mapping loader.
  const call = (action, fields = {}) => handleNuvioSync({ id: f.id, sessionSignature: "owner", action, form: new URLSearchParams(fields),
    store: f.store, client: f.client, aniList: f.aniList,
    loadMappings: async () => ({ "imdb_show:tt100:s1": { "anilist:10": { "1-300": "1-300" } } }) });
  assert.equal(first.preview.rows.length, 0);
  const preview = await call("preview", { direction: "anilist-to-nuvio" });
  assert.equal(preview.preview.rows.length, 3);
  const a = await call("apply", { preview: preview.preview.id }); assert.equal(a.preview.next, 1);
  const b = await call("apply", { preview: preview.preview.id }); assert.equal(b.preview.next, 2);
  f.media[0].mediaListEntry.progress = 0;
  await assert.rejects(call("apply", { preview: preview.preview.id }), /New activity/);
  assert.equal(f.rows().length, 200);
});

test("shared series-summary removal appears only once across mapped installments", async () => {
  const second = { ...item(0, "PLANNING"), id: 11, episodes: 3 };
  const split = { "imdb_show:tt100:s1": { "anilist:10": { "1-3": "1-3" } }, "imdb_show:tt100:s2": { "anilist:11": { "1-3": "1-3" } } };
  const result = await plan({ direction: "anilist-to-nuvio", reductions: true, mappings: split, library: [item(1, "CURRENT"), second],
    history: [{ ...episode(1), season: null, episode: null }, episode(2), { ...episode(2), season: 2 }] });
  assert.equal(result.rows.flatMap(row => row.remove).filter(row => row.episode === null).length, 1);
});

test("completion status updates even when the existing episode count already matches", async () => {
  const result = await plan({ history: [episode(1), episode(2), episode(3)], library: [item(3, "CURRENT")] });
  assert.equal(result.rows[0].change.status, "COMPLETED");
});

test("PIN protection enabled after selection blocks preview and apply", async t => {
  const f = await fixture(t);
  f.client.profiles = async () => [{ index: 1, name: "Now locked", locked: true }];
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /PIN protected/);
  assert.equal(f.writes(), 0);
});

test("unverified attempted writes still protect against older retries and require a new preview", async t => {
  const f = await fixture(t);
  f.aniList.saveTrackingEntry = async () => { throw new Error("uncertain transport"); };
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /uncertain transport/);
  const tracker = (await f.store.getAniList(f.id)).tracker;
  assert.equal(tracker.journal.at(-1).batch, true);
  assert.deepEqual(tracker.journal.at(-1).targets, [{ id: 10 }]);
  const result = await f.call("status"); assert.equal(result.preview.expiresAt, 0);
});

test("a callback arriving after sending a write invalidates remaining work and outranks its barrier", async t => {
  const f = await fixture(t), save = f.aniList.saveTrackingEntry;
  f.aniList.saveTrackingEntry = async (...args) => {
    await save(...args);
    const conn = await f.store.getAniList(f.id);
    conn.tracker.sequence++; conn.tracker.version = "newer-watch";
    await f.store.updateAniList(f.id, conn.revision, conn);
  };
  const result = await f.call("apply", { preview: f.preview.preview.id });
  const tracker = (await f.store.getAniList(f.id)).tracker;
  assert.equal(result.preview.expiresAt, 0);
  assert.equal(tracker.sequence, 2); assert.equal(tracker.journal.at(-1).sequence, 1);
});

test("AniList batch client reads complete pages and allows confirmed manual writes with automatic tracking off", async () => {
  const { createAniListClient } = await import("../lib/anilist-profile.js");
  let page = 0, writes = 0;
  const api = createAniListClient({ origin: "https://example.test", clientId: "fixture", clientSecret: "fixture", encryptionKey: key,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      if (url.endsWith("/oauth/token")) return Response.json({ access_token: "fixture-access", expires_in: 3600 });
      if (body.query.includes("AniBloomViewer")) return Response.json({ data: { Viewer: { id: 2, name: "Fixture" } } });
      if (body.query.includes("AniBloomBatchLibrary")) {
        page++; assert.equal(body.variables.page, page);
        return Response.json({ data: { Page: { pageInfo: { hasNextPage: page === 1 }, mediaList: [{
          id: 30 + page, userId: 2, progress: 1, status: "CURRENT", updatedAt: 123,
          media: { ...item(), id: 10 + page, mediaListEntry: undefined },
        }] } } });
      }
      assert.match(body.query, /SaveMediaListEntry/); writes++;
      assert.deepEqual(Object.keys(body.variables).sort(), ["id", "mediaId", "progress", "status"]);
      return Response.json({ data: { SaveMediaListEntry: { mediaId: 10, userId: 2, status: "CURRENT", progress: 1 } } });
    } });
  const connection = await api.connect("owner", "fixture-code");
  const rows = await api.trackingLibrary("owner", connection); assert.equal(rows.length, 2); assert.equal(rows[0].mediaListEntry.updatedAt, 123);
  await assert.rejects(api.saveTrackingEntry("owner", connection, { id: 30, mediaId: 10, progress: 1, status: "CURRENT" }), /Reconnect/);
  await api.saveTrackingEntry("owner", connection, { id: 30, mediaId: 10, progress: 1, status: "CURRENT" }, { batch: true });
  assert.equal(writes, 1);
});

test("an expired operation budget prevents new outbound calls", async () => {
  const { withBatchDeadline } = await import("../lib/batch-deadline.js");
  let requests = 0;
  const client = mockClient(() => { requests++; return []; });
  await assert.rejects(withBatchDeadline(() => client.start(), -1), /unavailable/);
  assert.equal(requests, 0);
});

test("season-only summaries never complete an entire series and malformed episode coordinates are skipped", async () => {
  let seriesLookups = 0;
  const result = await plan({ history: [{ ...episode(1), episode: null }, { ...episode(1), season: null }],
    resolveSeries: async () => { seriesLookups++; return { targets: [{ id: 10, direct: true }] }; } });
  assert.equal(seriesLookups, 0); assert.equal(result.rows.length, 0); assert.equal(result.skippedCount, 2);
});

test("progress reductions also require explicit server-side apply confirmation", async t => {
  const f = await fixture(t, { reductions: true, history: [episode(1)], library: [item(3, "COMPLETED")] });
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id, confirmReductions: "no" }), /Confirm the previewed/);
  assert.equal(f.writes(), 0);
});

test("refreshing a stopped preview reads confirmed state instead of replaying an uncertain write", async t => {
  const f = await fixture(t), save = f.aniList.saveTrackingEntry;
  f.aniList.saveTrackingEntry = async (...args) => { await save(...args); throw new Error("response lost after update"); };
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /response lost/);
  const refreshed = await f.call("preview", { direction: "nuvio-to-anilist" });
  assert.notEqual(refreshed.preview.id, f.preview.preview.id);
  assert.equal(refreshed.preview.rows.length, 0);
  assert.equal(f.writes(), 1);
});

test("batch failures retain AniList rate-limit feedback so recovery can wait safely", async t => {
  const { AniListProfileError } = await import("../lib/anilist-profile.js");
  const f = await fixture(t), origin = "https://example.test", credentials = await createProfileCredentials("test-only-long-password");
  await f.store.put(f.id, { ...credentials, titleStyle: "english", catalogIds: ["top_season"] });
  f.aniList.trackingLibrary = async () => { const error = new AniListProfileError("AniList rate limit reached.", 429); error.retryAfter = 17; throw error; };
  const handler = createAddonProfileHandler({ store: f.store, origin, nuvio: f.client, aniList: f.aniList });
  const cookie = makeProfileCookies(f.id, credentials.sessionKey, true)[0].split(";")[0];
  const response = await handler(new Request(`${origin}/${f.id}/configure?nuvio=1`, { method: "POST", headers: {
    cookie, origin, "Content-Type": "application/x-www-form-urlencoded" }, body: "action=preview&direction=nuvio-to-anilist" }));
  assert.equal(response.status, 429); assert.equal(response.headers.get("retry-after"), "17");
  assert.match((await response.json()).error, /AniList rate limit reached.*17 seconds/);
  assert.equal(f.writes(), 0);
});

test("batch metadata budget counts anime titles, not every episode of the same anime", async () => {
  let lookups = 0;
  const result = await plan({ mappings: {}, library: [{ ...item(), episodes: 12 }],
    history: Array.from({ length: 12 }, (_, index) => episode(index + 1)),
    resolveItem: async input => { lookups++; return { id: 10, episode: Number(input.media.split(':').at(-1)) }; } });
  assert.equal(lookups, 12);
  assert.equal(result.rows[0].change.progress, 12); assert.equal(result.rows[0].change.status, "COMPLETED");
  assert.equal(result.skippedCount, 0);
});

test("titles beyond the lookup budget are distinguished from genuinely unresolved mappings", async () => {
  const result = await plan({ mappings: {}, history: Array.from({ length: 33 }, (_, index) => ({ ...episode(1), content_id: 'tt' + (100 + index) })) });
  assert.equal(result.skippedCount, 33);
  assert.match(result.skipped[0].reason, /Waiting for a verified episode mapping/);
  assert.match(result.skipped[32].reason, /lookup limit reached.*has not been checked/);
});

test("resume refresh permits only unchanged remaining approved changes", async t => {
  const f = await fixture(t);
  const refreshed = await f.call("preview", { direction: "nuvio-to-anilist", resume: f.preview.preview.id });
  assert.equal(refreshed.preview.resumeSafe, true);
  assert.notEqual(refreshed.preview.id, f.preview.preview.id);
  assert.equal(f.writes(), 0);
  await f.call("apply", { preview: refreshed.preview.id });
  assert.equal(f.writes(), 1);
});

test("resume refresh flags new watch changes for review instead of automatically approving them", async t => {
  const f = await fixture(t);
  f.rows().push(episode(2)); f.changeNuvio();
  const refreshed = await f.call("preview", { direction: "nuvio-to-anilist", resume: f.preview.preview.id });
  assert.equal(refreshed.preview.resumeSafe, false);
  assert.equal(f.writes(), 0);
});

test("resume cannot switch the previously reviewed direction or reduction mode", async t => {
  const f = await fixture(t);
  await assert.rejects(f.call("preview", { direction: "anilist-to-nuvio", resume: f.preview.preview.id }), /New activity/);
  await assert.rejects(f.call("preview", { direction: "nuvio-to-anilist", reductions: "yes", resume: f.preview.preview.id }), /New activity/);
  assert.equal(f.writes(), 0);
});

test("resume refresh excludes a reverse write that landed before its response was lost", async t => {
  const f = await fixture(t, { direction: "anilist-to-nuvio", history: [], library: [item(2, "CURRENT")] });
  const push = f.client.push;
  f.client.push = async (...args) => { await push(...args); throw new Error("response lost"); };
  await assert.rejects(f.call("apply", { preview: f.preview.preview.id }), /response lost/);
  const refreshed = await f.call("preview", { direction: "anilist-to-nuvio", resume: f.preview.preview.id });
  assert.equal(refreshed.preview.resumeSafe, true); assert.equal(refreshed.preview.rows.length, 0);
  assert.equal(f.writes(), 1);
});

test("manual tracker retries require a pending review and reject changed queues", async t => {
  const f = await fixture(t), origin = 'https://example.test', credentials = await createProfileCredentials('test-only-long-password');
  await f.store.put(f.id, { ...credentials, titleStyle: 'english', catalogIds: ['top_season'] });
  const conn = await f.store.getAniList(f.id);
  const pending = { eventId: 'pending-review-event', sequence: 1, media: 'anilist:10:1:1', type: 'series', action: 'watched',
    at: Date.now(), nextAttemptAt: Date.now() + 3600000 };
  conn.tracker = { ...conn.tracker, sequence: 1, pending: [pending], items: [pending], version: 'pending-v1' };
  await f.store.updateAniList(f.id, conn.revision, conn);
  let runs = 0;
  const handler = createAddonProfileHandler({ store: f.store, origin, aniList: f.aniList,
    trackingMappings: async () => mappings, deferTracking: promise => { runs++; return promise; } });
  const cookie = makeProfileCookies(f.id, credentials.sessionKey, true)[0].split(';')[0];
  const path = `${origin}/${f.id}/configure`;
  const response = await handler(new Request(path + '?tracker=pending', { headers: { cookie, accept: 'application/json' } }));
  const review = await response.json();
  assert.equal(response.status, 200); assert.match(review.html, /Review pending updates/);
  assert.match(review.html, /Sample Anime/); assert.match(review.html, /Would set Watching/);
  assert.match(review.html, /Confirm retry/); assert.match(review.html, /Cancel manual retry/);
  assert.equal(f.writes(), 0); assert.equal(runs, 0);
  const retry = fields => handler(new Request(path, { method: 'POST', headers: { cookie, origin,
    accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ action: 'tracker-retry', revision: 'ani-v1', installation: 'installation', ...fields }) }));
  assert.equal((await retry({})).status, 409);
  assert.equal((await retry({ confirmedPending: 'yes', pendingVersion: 'stale-version' })).status, 409);
  assert.equal(f.writes(), 0);
  assert.equal((await retry({ confirmedPending: 'yes', pendingVersion: 'pending-v1' })).status, 303);
  assert.equal(f.writes(), 1); assert.equal(runs, 1);
});

test("cached metadata does not consume the cold-title allowance and unavailable metadata stays skipped", async () => {
  let calls=0;
  const result=await plan({mappings:{}, history:Array.from({length:40},(_,index)=>({...episode(1),content_id:'tt'+(90000+index)})),
    metadataCached:()=>true, resolveItem:async()=>{calls++;throw new Error('Provider unavailable');}});
  assert.equal(calls,40);
  assert.ok(result.skipped.every(row=>/temporarily unavailable/.test(row.reason)));
});

test("a preview reserves time for comparison instead of starting more cold lookups", async () => {
  let calls=0;
  const result=await withBatchDeadline(()=>plan({mappings:{},history:[episode(1)],metadataCached:()=>false,
    resolveItem:async()=>{calls++;return null;}}),17000);
  assert.equal(calls,0);
  assert.match(result.skipped[0].reason,/lookup limit reached/);
});
