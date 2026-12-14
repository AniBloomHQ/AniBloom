import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createHostedProfileStore, createLocalProfileStore } from "../lib/addon-profile-store.js";
import { receiveTracker, syncTracker, trackerToken } from "../lib/nuvio-tracker.js";
import { createTrackerRetryRunner } from "../lib/tracker-retries.js";
import { createTrackerRetriesHandler } from "../api/tracker-retries.js";

const mapping = { "tmdb_show:85:s1": { "anilist:11": { "1-3": "1-3" } },
  "tvdb_show:90:s1": { "anilist:11": { "1-3": "1-3" } } };

async function fixture(t, initialProgress = 0) {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-retries-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory), id = randomUUID();
  const connection = { revision: "retry", encryptedToken: "fixture", expiresAt: Date.now() + 3600000,
    tracker: { sync: true, combined: true, key: "fixture", version: "first", planning: true, items: [], pending: [] } };
  await store.updateAniList(id, null, connection);
  let mappings = {};
  let entry = { id: 99, status: initialProgress ? "CURRENT" : "PLANNING", progress: initialProgress };
  const writes = [];
  const aniList = {
    trackingMedia: async () => [{ id: 11, format: "TV", status: "FINISHED", episodes: 3, mediaListEntry: entry }],
    saveTrackingEntry: async (_id, _conn, change) => {
      writes.push(change);
      entry = { ...entry, status: change.status, progress: change.progress };
    },
  };
  const sync = () => syncTracker(id, connection.tracker.key, store, aniList, () => mappings);
  const send = async (action, media = "tmdb:85", episode = 1) => {
    const extra = new URLSearchParams({ action, ...(episode && { videoId: media + ":1:" + episode }) });
    return receiveTracker({ id, token: trackerToken(connection, true), combined: true,
      resource: "library", type: "series", media, extra: extra.toString() }, store,
    (body, status = 200) => Response.json(body, { status }), sync);
  };
  const update = async edit => {
    const current = await store.getAniList(id);
    const next = structuredClone(current);
    edit(next.tracker);
    next.tracker.version = randomUUID();
    assert.equal(await store.updateAniList(id, current.revision, next, current.tracker.version), true);
  };
  const due = () => update(tracker => { for (const item of tracker.pending) item.nextAttemptAt = 0; });
  return { store, id, aniList, writes, send, sync, update, due, directory,
    setMappings: value => { mappings = value; }, getEntry: () => entry,
    run: () => createTrackerRetryRunner({ store: createLocalProfileStore(directory), aniList, loadMappings: () => mappings })(),
  };
}

test("unmapped events survive restart, back off, and automatically sync when verified", async t => {
  const f = await fixture(t);
  await f.send("watched");
  let tracker = (await f.store.getAniList(f.id)).tracker;
  assert.equal(tracker.pending.length, 1);
  assert.equal(tracker.pending[0].retryMapping, true);
  assert.match(tracker.items[0].result, /retry automatically/);
  assert.ok(tracker.pending[0].nextAttemptAt > Date.now());
  f.setMappings(mapping);
  assert.deepEqual(await f.run(), { processed: 0, failed: 0 });
  await f.due();
  assert.deepEqual(await f.run(), { processed: 1, failed: 0 });
  assert.equal(f.getEntry().progress, 1);
  assert.equal(f.writes.length, 1);
  assert.equal((await f.store.getAniList(f.id)).tracker.pending.length, 0);
  await f.run();
  assert.equal(f.writes.length, 1);
});

test("a newer unwatch under another provider ID prevents a delayed watch", async t => {
  const f = await fixture(t);
  await f.send("watched");
  f.setMappings({ "tvdb_show:90:s1": mapping["tvdb_show:90:s1"] });
  await f.send("unwatched", "tvdb:90");
  f.setMappings(mapping);
  await f.due();
  await f.run();
  assert.equal(f.writes.length, 0);
  const tracker = (await f.store.getAniList(f.id)).tracker;
  assert.equal(tracker.pending.length, 0);
  assert.match(tracker.items[0].result, /Superseded by a newer/);
});

test("a newer watched episode prevents an older delayed rollback", async t => {
  const f = await fixture(t, 3);
  await f.send("unwatched");
  f.setMappings({ "tvdb_show:90:s1": mapping["tvdb_show:90:s1"] });
  await f.send("watched", "tvdb:90", 3);
  f.setMappings(mapping);
  await f.due(); await f.run();
  assert.equal(f.getEntry().progress, 3);
  assert.equal(f.writes.length, 0);
});

test("a delayed earlier episode can still fill a newer watched episode's gap", async t => {
  const f = await fixture(t);
  await f.send("watched");
  f.setMappings({ "tvdb_show:90:s1": mapping["tvdb_show:90:s1"] });
  await f.send("watched", "tvdb:90", 2);
  f.setMappings(mapping);
  await f.due(); await f.run();
  assert.equal(f.getEntry().progress, 2);
  assert.equal((await f.store.getAniList(f.id)).tracker.pending.length, 0);
});

test("newer episode intent takes priority over delayed whole-series completion", async t => {
  const f = await fixture(t);
  await f.send("watched", "tmdb:85", null);
  f.setMappings({ "tvdb_show:90:s1": mapping["tvdb_show:90:s1"] });
  await f.send("unwatched", "tvdb:90", 2);
  f.setMappings(mapping);
  await f.due(); await f.run();
  assert.equal(f.writes.length, 0);
  assert.match((await f.store.getAniList(f.id)).tracker.items[0].result, /Superseded/);
});

test("arrival of a new change during resolution discards the stale unsent write", async t => {
  const f = await fixture(t);
  f.setMappings(mapping);
  const load = f.aniList.trackingMedia;
  let arrived = false;
  f.aniList.trackingMedia = async (...args) => {
    if (!arrived) { arrived = true; await f.send("unwatched"); }
    return load(...args);
  };
  await f.send("watched");
  assert.equal(f.writes.length, 0);
  assert.equal((await f.store.getAniList(f.id)).tracker.pending.length, 0);
});

test("retained legacy failures migrate and respect newer historical aliases", async t => {
  const f = await fixture(t, 3);
  await f.update(tracker => {
    tracker.items = [
      { eventId: "old", at: 1, media: "tmdb:85:1:1", type: "series", action: "unwatched", result: "Review required — no match." },
      { eventId: "new", at: 2, media: "tvdb:90:1:3", type: "series", action: "watched", result: "Already counted." },
    ];
  });
  f.setMappings(mapping);
  await f.run();
  assert.equal(f.writes.length, 0);
  assert.equal(f.getEntry().progress, 3);
  assert.match((await f.store.getAniList(f.id)).tracker.items[0].result, /Superseded/);
});

test("turning tracking off removes scheduled retries", async t => {
  const f = await fixture(t);
  await f.send("watched");
  await f.update(tracker => { tracker.sync = false; tracker.items = []; tracker.pending = []; delete tracker.journal; });
  f.setMappings(mapping);
  assert.deepEqual(await f.run(), { processed: 0, failed: 0 });
  assert.equal(f.writes.length, 0);
});

test("revoked AniList authorization pauses automatic and callback retries until reconnection", async t => {
  const f = await fixture(t);
  f.setMappings(mapping);
  let calls = 0;
  f.aniList.trackingMedia = async () => { calls++; throw Object.assign(new Error("Reconnect"), { status: 409 }); };
  await f.send("watched");
  const blocked = await f.store.getAniList(f.id);
  assert.equal(blocked.tracker.authBlocked, true);
  assert.match(blocked.tracker.error, /Reconnect AniList/);
  assert.equal(blocked.tracker.pending.length, 1);
  await f.send("watched", "tmdb:85", 2);
  assert.deepEqual(await f.run(), { processed: 0, failed: 0 });
  assert.equal(calls, 1);
  assert.equal(f.writes.length, 0);
  assert.equal((await f.store.getAniList(f.id)).tracker.pending.length, 2);
});

test("newer intent protects retries after the visible activity list has rolled over", async t => {
  const f = await fixture(t);
  await f.send("watched");
  f.setMappings({ "tvdb_show:90:s1": mapping["tvdb_show:90:s1"] });
  await f.send("unwatched", "tvdb:90");
  await f.update(tracker => { tracker.items = []; });
  f.setMappings(mapping);
  await f.due(); await f.run();
  assert.equal(f.writes.length, 0);
  assert.equal((await f.store.getAniList(f.id)).tracker.pending.length, 0);
});

test("a retry is retired before its bounded protective journal is evicted", async t => {
  const f = await fixture(t);
  await f.send("watched");
  await f.update(tracker => {
    tracker.journal.push(...Array.from({ length: 501 }, (_, i) => ({ eventId: "new-" + i,
      sequence: ++tracker.sequence, media: "anilist:20:1:1", type: "series", action: "watched", at: Date.now() })));
  });
  f.setMappings(mapping);
  await f.due(); await f.run();
  const tracker = (await f.store.getAniList(f.id)).tracker;
  assert.equal(tracker.pending.length, 0);
  assert.match(tracker.items[0].result, /protective activity history expired/);
  assert.equal(f.writes.length, 0);
});

test("scheduled retry endpoint requires its secret and never exposes profile details", async () => {
  let calls = 0;
  const handler = createTrackerRetriesHandler({ secret: () => "test-secret", run: async () => { calls++; return { processed: 1, failed: 0 }; } });
  const req = (token, method = "GET") => new Request("https://example.com/api/tracker-retries", {
    method, headers: { authorization: token },
  });
  assert.equal((await handler(req(""))).status, 401);
  assert.equal((await handler(req("Bearer wrong"))).status, 401);
  assert.equal((await handler(req("Bearer test-secret", "POST"))).status, 405);
  const response = await handler(req("Bearer test-secret"));
  assert.deepEqual(await response.json(), { processed: 1, failed: 0 });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(calls, 1);
  const disabled = createTrackerRetriesHandler({ secret: () => undefined, run: () => assert.fail() });
  assert.equal((await disabled(req("Bearer undefined"))).status, 401);
});

test("hosted retries use the persistent due index and update it in the connection CAS", async t => {
  const commands = [];
  const id = randomUUID();
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const payload = JSON.parse(options.body);
    const batched = Array.isArray(payload[0]);
    const batch = batched ? payload : [payload];
    commands.push(...batch);
    const results = batch.map(([command]) => ({ result: command === "zrange" ? [id] : 1 }));
    return Response.json(batched ? results : results[0]);
  });
  const store = createHostedProfileStore({ url: "https://redis.example", token: "fixture" }, { environment: "test" });
  assert.deepEqual(await store.dueTrackerRetries(123, 5), [id]);
  const connection = { revision: "fixture", expiresAt: Date.now() + 10000,
    tracker: { sync: true, version: "new", pending: [{ nextAttemptAt: 120 }] } };
  assert.equal(await store.updateAniList(id, "fixture", connection, "old"), true);
  const update = commands.find(command => command[0] === "eval");
  assert.equal(update[2], 2);
  assert.match(update[3], /:anilist:/);
  assert.match(update[4], /:tracker-retries$/);
  assert.deepEqual(update.slice(-3), ["old", 120, id]);
  assert.ok(update[1].indexOf('tracker.version') < update[1].indexOf('redis.call("ZADD"'));
  assert.ok(commands[0].some(value => String(value).toLowerCase() === "byscore"));
  await store.updateAniList(id, "fixture", { ...connection, tracker: { sync: false, version: "off", pending: [] } }, "new");
  assert.deepEqual(commands.at(-1).slice(-2), ["", id]);
});
