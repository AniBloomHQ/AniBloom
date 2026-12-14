import test from "node:test";
import assert from "node:assert/strict";
import { batchApplyProgress } from "../assets/nuvio-sync-progress.js";

const preview = { direction: "anilist-to-nuvio", next: 0, skippedCount: 2,
  rows: [{ title: "First anime" }, { title: "Second anime" }, { title: "Third anime" }] };

test("applying progress reports only verified changes and identifies the current anime", () => {
  const start = batchApplyProgress(preview, { phase: "applying" });
  assert.equal(start.percent, 0); assert.equal(start.complete, false);
  assert.match(start.message, /First anime.*change 1 of 3/);
  const next = batchApplyProgress({ ...preview, next: 1 }, { phase: "applying" });
  assert.equal(next.percent, 33); assert.match(next.count, /1 of 3 changes verified/);
  assert.match(next.message, /Second anime/);
});

test("a completed batch has a completion prompt, skipped summary and Nuvio refresh guidance", () => {
  const done = batchApplyProgress({ ...preview, next: 3 }, { phase: "complete" });
  assert.equal(done.percent, 100); assert.equal(done.complete, true);
  assert.equal(done.title, "Sync complete with skipped items");
  assert.match(done.message, /3 changes applied and verified.*2 items skipped/);
  assert.match(done.message, /Refresh or reopen Nuvio/);
  assert.equal(batchApplyProgress({ ...preview, next: 3, skippedCount: 0 }).title, "Sync complete");
});

test("paused work is not complete, including when reopening a partially applied preview", () => {
  const paused = batchApplyProgress({ ...preview, next: 1 }, { phase: "paused" });
  assert.equal(paused.complete, false); assert.equal(paused.title, "Sync paused");
  assert.match(paused.message, /Resume applying/);
  assert.equal(batchApplyProgress({ ...preview, next: 1 }).visible, true);
  assert.equal(batchApplyProgress(preview).visible, false);
  const requested = batchApplyProgress(preview, { phase: "applying", pausing: true });
  assert.match(requested.title, /Pausing after the current change/);
});

test("interrupted work keeps the verified count and never reports success, even at 100 percent", () => {
  const stopped = batchApplyProgress({ ...preview, next: 1 }, { phase: "error", error: "New activity arrived." });
  assert.equal(stopped.title, "Sync stopped"); assert.equal(stopped.applied, 1); assert.equal(stopped.complete, false);
  assert.match(stopped.message, /New activity arrived.*fresh preview/);
  assert.equal(batchApplyProgress({ ...preview, next: 3 }, { phase: "error" }).complete, false);
});

test("empty previews do not claim a completed sync and AniList completion uses the correct target", () => {
  const empty = batchApplyProgress({ ...preview, rows: [] });
  assert.equal(empty.complete, false); assert.equal(empty.visible, false);
  const done = batchApplyProgress({ ...preview, direction: "nuvio-to-anilist", next: 3 });
  assert.match(done.message, /AniList progress is up to date/);
  assert.doesNotMatch(done.message, /reopen Nuvio/);
});

test("a resumed run with no remaining changes has a completion prompt", () => {
  const view = batchApplyProgress({ ...preview, rows: [], skippedCount: 0 }, { phase: "complete" });
  assert.equal(view.complete, true); assert.equal(view.percent, 100);
  assert.match(view.message, /No verified changes remain/);
});
