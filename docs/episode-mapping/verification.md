# Verification and failure recovery

Use alongside the [cards](tasks.md) and [design](../episode-mapping-implementation-plan.md). Commands run from the repository root. Node 20 or newer is required. Use the repository lockfile and existing dependencies. Do not replace a working installation to troubleshoot a single failing test. No new package or hosted resource is needed for this process.

## Check names

Run the smallest reproducer first, then the card checks. A focused test filter never substitutes for a passing suite. Use the command exit code, not a truncated log. Include new test files in the applicable group as they are added.

**Core** combines Batch and Tracker.

```sh
node --test test/nuvio-batch.test.js test/nuvio-tracker.test.js test/tracker-metadata-bridge.test.js test/tracker-retries.test.js
```

**Batch** and **Tracker** can run separately.

```sh
node --test test/nuvio-batch.test.js
node --test test/nuvio-tracker.test.js test/tracker-metadata-bridge.test.js test/tracker-retries.test.js
```

**Profile**, **Dataset** and **UI** cover integration surfaces.

```sh
node --test test/addon-profile.test.js test/anilist-profile.test.js test/dev-server.test.js
node --test test/anibridge-mapping.test.js test/anibridge-compressed.test.js
node --test test/nuvio-sync-progress.test.js test/nuvio-profile-navigation.test.js
```

**Scale** and **Comparison** are new acceptance suites to build in M09 and M13. Suggested paths are `test/nuvio-scan.test.js` and `test/tracker-resolution-comparison.test.js`. Run each with `node --test` once created. Record actual paths if different. Use deterministic fake clocks, fixture providers and in-memory write spies. Throw on unexpected outbound calls. Never export a user's history to build fixtures.

**Full** includes the whole repository suite, changed JavaScript syntax and working tree checks. Repeat the syntax command for each changed JavaScript file. Also inspect untracked files because Git diff omits them.

```sh
node --check lib/nuvio-batch-plan.js
npm test
git diff --check
git diff --cached --check
git status --short --branch
```

## Acceptance matrix

| ID | Reproduction | Pass condition |
| --- | --- | --- |
| V01 | 3/3 target, explicit 1–3, only 1 resolves on the observed provider, complete inverse elsewhere. Repeat with timeout, missing response, unknown affected scope and unrelated verified target. | No 3 → 1 reduction. Preserve valid opted-in reconciliation when all evidence is complete. Entirely absent history cannot reset progress. |
| V02 | Current 2/3 plus episode 3 alone. Also 2/4 plus only 4, a finished versus airing target, invalid ordinal, unknown total, type mismatch, paused, dropped and repeating. | Advance to 3 only for confirmed consecutive progress. Complete only eligible finished titles. Explain gaps, preserve protected states, never coerce missing data to zero. |
| V03 | Stale whole-series summary with a failed explicit episode, partial season, special or unmatched installment. | No assumed completion. Preserve valid complete series and authorized explicit unwatch cases. |
| V04 | Same episode under two verified aliases, duplicate inverse candidates, shared badges and identical timestamps. | No duplicate addition or guessed deletion. Each approved removal uses the reviewed existing key once. Unchanged timestamps survive. |
| V05 | A lone MAL movie, mixed queue and journal-only newer alias. Include a grouped MAL root, unsupported Kitsu and malformed coordinates. | Load required mappings independent of queue composition. Unsupported input is explicit. No ordinal inferred from a franchise. |
| V06 | IMDb tuple with competing TMDB/TVDB targets, same ID with different ordinals, empty or overlapping range and positive direct control. | Disagreement is held. No first-result win or bypass via fallback. Deterministic across input order. |
| V07 | 400 synthetic inputs, 100 groups of four, 200-example limit, old preview, unknown title, zero-change result and reverse direction. | Full reason totals reconcile. The sample is labeled. Scan, title and apply counts are separate. No unrelated reverse skips. |
| V08 | Repeated lookups per root, simultaneous callers, nested downloads, stale cache, 404/429/5xx, timeout, null rows, malformed JSON and aborted request. | Bound calls and memory, honor retry timing, remove failed in-flight entries. Preserve error categories. No credentials in metadata requests. |
| V09 | Deterministic 8,959 rows including 8,560 episodes, 326 movies and 73 summaries. Model 980 direct matches and 437 fallback groups. Repeat reversed, shuffled, cold, warm, with an oversized group and 50,000 rows. | Same final proposals for the same evidence. Every group gets a turn. All summaries considered. No silent truncation, starvation or infinite retry. Over-bound cases fail safely. |
| V10 | Stop after a chunk, reload in another process, race two tabs, corrupt a checkpoint, change user/profile/PIN, disconnect, expire session and race a revision update. | Resume valid persisted work exactly once. Refuse stale or wrong-owner work. Never bypass locks, authentication or sign-in. No raw private state exposed. |
| V11 | Change Nuvio cursor, AniList target version, direction, reduction mode, tracker sequence, dataset or resolver version mid-scan and before apply. | Stale results cannot be applied. Revalidate or rebuild. No broadened approval or silent change of target. |
| V12 | Adjacent dates with corroboration, reused title years apart, same-day duplicate, exact-date control, generic label, missing/wrong episode or show ID, missing range and two-day disagreement. | Only the fully corroborated candidates pass. Assert exact installment and ordinal. Compare all changed destinations. |
| V13 | Multi-installment grouping, incomplete competitors, season-zero specials, recap, missing root, long absolute ranges, disagreeing anchors and episode counts. | Uncertain candidates remain held. No offset over an unverified boundary. Existing valid seasonal mappings remain intact. |
| V14 | Both directions with reductions disabled/enabled. Interrupt before and after attempted mutation, readback and checkpoint. Replay the same request and resume with a changed proposal. | Previews produce zero writes. Verify exact fake write count, keys, status, progress and order. No replay of uncertain effects. New proposals require review. |
| V15 | Watch then unwatch, reverse order, cross-provider aliases, episode versus series, delayed mapping, callback during batch, revoked authorization and journal rollover. | Latest applicable intent wins. A delayed old write cannot undo it. Preserve legitimate earlier gap fills and manual queue-version checks. |
| V16 | Dashboard and Step 6, narrow and desktop widths, keyboard, screen reader announcements, stale or expired plans, rapid double click, reload, offline, pause and close. | No duplicate request loop or auto-apply from scan controls. Preserve unsaved wizard choices. No clipped controls. Old previews show their limitations. |
| V17 | Boundary tests at, below and above existing request, size and operation limits. Disable a candidate rule while a preview and retries exist. | Stop safely on overflow. Reject obsolete plans. Hold affected retries. Preserve existing user data, stable manifest and catalogs. |

## Operational drills

- **Interrupt at every durable boundary.** Inject an error immediately before persistence, after persistence but before response, and during restart. Recreate the client using the same fake store. Assert counts, cursor, remaining queue, lock ownership and number of upstream calls. A scan may repeat a read. It must never repeat a side effect.
- **Scale measurements.** Record seed, Node version, groups attempted/completed/deferred, cold calls by provider, repeated reads, longest request, retries, peak serialized bytes and final operation count. Check the 55-second budget including nested reads and the 18-second comparison reserve. Exercise the 2,000,000-byte plan limit, 50,000 history rows, 5,000 library entries, 5,000 episodes per target, 1,000 steps, 100 reverse marks per step and ten-minute preview lifetime. Use fake delays for deterministic deadline assertions.
- **Comparison.** Keep expected identities independent of provider order. Report unchanged, newly verified, newly held, changed destination and ambiguous cases separately. Review every changed destination against evidence. Any wrong labeled destination blocks promotion of that rule. Disable only the unsafe path, invalidate dependent plans and rerun affected cases. Never use a Git reset or a real account correction as rollback.
- **Environment failure.** Missing modules, wrong Node version and sandbox loopback errors are environment findings. Resolve them through the normal tooling and repeat the failed check. If a provider is unavailable, keep synthetic checks running and label the live evidence unavailable. Do not weaken assertions or substitute historical totals. Reconcile pre-existing unrelated failures separately.

## Browser and local preview

**Browser** uses synthetic fixtures on disposable profiles and a fake connector, with writes intercepted server-side. Use the existing browser tooling. Verify desktop plus 320px and 375px views, keyboard navigation, focus, announcements, draft retention and no console errors. Include both Step 6 and Profile → Nuvio Sync. Test the review/cancel paths for pending callbacks independently. Remove only fixtures created for the test. Record dimensions and results without private screenshots.

**Local preview** follows repository instructions after application changes. Documentation or a read-only agent helper alone does not change the running app.

1. Identify the actual listener with `lsof -nP -iTCP:3017 -sTCP:LISTEN` or the platform equivalent. Confirm it belongs to this checkout. Check for active OAuth, connector requests, leases and user operations without dumping credentials. Do not kill an unknown process. Preserve ongoing work.
2. Inspect `scripts/dev-server.js`. It runs a retry scan on startup and then every minute by default. Signed-in routes can also trigger retries. Keep candidate write rules inactive during read-only testing. Use disposable stores and `trackerRetryInterval: 0` in isolated test servers. That option alone does not prevent route-triggered writes.
3. Restart the workspace preview on the same loopback port with existing OAuth, profile storage, schedule and cache configuration. Reuse the known launch method. Verify the bind address and store selection before launch. Do not substitute a blank store, expose the listener to the LAN, or display environment values. If setup was interrupted, tell the user to reconnect.
4. Confirm service on [localhost:3017](http://localhost:3017), verify the changed behavior there and record observed results. Check the private manifest and catalogs only through authorized access. Use fresh previews in both directions on an isolated profile if a real preview would replace the user's saved work. Never click Apply or force a live retry as a smoke test.

## Evidence for final review

Record which cards are verified, commands and results, unresolved cases by reason, comparison totals, scale bounds, observed UI checks, preview restart outcome, mock versus real reads, remaining activation decisions and the next exact action. Distinguish local readiness, activation for real accounts and publication. Only claim the level actually verified.
