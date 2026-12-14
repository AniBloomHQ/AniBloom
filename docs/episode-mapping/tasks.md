# Implementation work cards

Read the [playbook](README.md) before claiming a card. The [design](../episode-mapping-implementation-plan.md) governs behavior. The [verification key](verification.md) defines the check names. Paths are relative to the repository. Each card includes its prerequisites, primary edit locations, work and exit conditions. Add regression coverage to the named suites as part of each change. File names described as proposed are suggestions. Keep status in [progress.md](progress.md) only.

### M00 Establish a recoverable baseline
Needs none

- Inspect `lib/nuvio-batch-plan.js`, `lib/nuvio-profile-sync.js`, `lib/nuvio-tracker.js`, `lib/tracker-episode-mapping.js`, `lib/tracker-metadata-bridge.js`, `lib/nuvio-account.js`, their tests and the assets. Record existing modified and untracked paths by area. Verify Node, dependencies, branch, origin and any running preview.
- Run Core. Separate pre-existing failures from new ones. Identify the synthetic plan and connector fixtures in `test/nuvio-batch.test.js`. Check that no test uses live accounts.
- Exit when the baseline result, local-only files, environment limitations and first reproduction command are recorded. If the source baseline is missing, recover it before proceeding.

### M01 Build the regression cases
Needs M00

- Use `test/nuvio-batch.test.js`, `test/nuvio-tracker.test.js`, `test/tracker-metadata-bridge.test.js` and `test/tracker-retries.test.js`. Freeze synthetic source inventories and expected destinations. Reproduce V01–V06 from the verification matrix. Include a valid control for each hold.
- Run Core. Record exact failing names and observed proposals. This is a reproduction checkpoint. Verified here means the cases discriminate the issue, even if those new tests are red. No other card may claim a passing suite with expected failures hidden.
- Exit when each case has an owner in M02–M04, baseline failures are distinguished and no unrelated regression appears. Do not weaken or skip assertions. Keep this intermediate state local.

### M02 Preserve source evidence before changing progress
Needs M01

- In `buildBatchPlan` collect explicit rows, candidate installments, unresolved keys and summary rows per typed root before collapsing to episode sets. Unknown scope blocks reductions across the scan. Known uncertainty blocks the affected target. Keep unrelated additive progress possible.
- Require explicit opt-in, relevant complete source coverage and a valid inverse for reductions. Suppress a series summary when related explicit evidence is incomplete. Preserve opted-in, verified reductions and the separate apply confirmation.
- Exit when Batch passes V01 and V03, including a provider timeout, absent title, unknown overlap and an unrelated verified title. Record remaining named M01 failures.

### M03 Correct additive progress and reverse aliases
Needs M02

- In `lib/nuvio-batch-plan.js` start additive advancement at confirmed AniList progress. Advance across consecutive verified ordinals only. Validate media type and totals, protect existing statuses and surface the first gap. Preserve separate reconciliation logic for reductions.
- Index verified watched aliases by installment and ordinal before `inverseEpisodes` proposes additions. Keep the exact Nuvio keys. Do not infer a deletion or arbitrarily pick among multiple possible inverses.
- Exit when Batch passes V02 and V04, including existing timestamps, shared root badges, unknown totals, missing media and movie versus series mismatch.

### M04 Fix callback loading and provider disagreements
Needs M01

- In `previewTracker` load mappings for MAL-only candidates and relevant unresolved journal entries. In `resolveTrackerItem` compare applicable evidenced interpretations before accepting the first one. Reject conflicting results and malformed declared ranges. Compare identical candidates by ID **and** ordinal.
- Preserve callback parsing, tracker settings and private manifest URLs. Use fakes for retries. Keep new matches in comparison mode until callback safety gates pass.
- Exit when Tracker passes V05 and V06 with isolated and mixed queues, ambiguous ranges and a newer opposing event. Verify existing direct mappings still pass.

### M05 Define the outcome contract
Needs M03 M04

- Add a small shared module, proposed `lib/tracker-resolution.js`. Separate scan state, identity, progress decision and apply result. Define stable codes and retryability from the design. Retain wrappers for existing match-or-null callers. Keep proof details server-side.
- Specify normalized input keys, canonical ID and ordinal, evidence version, reason and optional next retry time. Ensure unsupported, malformed, timeout, rate limit, conflict and no-match outcomes remain distinct through cached lookups. Restrict provider input to validated IDs.
- Exit when Core passes, including every M01 case. Each code has one owner and an explicit UI fallback. Record the contract here or in the implementation docs before dependent work.

### M06 Reconcile totals and preserve old previews
Needs M05

- In `lib/nuvio-batch-plan.js` count outcomes for all inputs before sampling. Aggregate verified aliases and per-title decisions separately. Filter irrelevant reverse-direction history. In `nuvioPublicState` expose bounded groups, totals and sample size. Label legacy data without inventing missing reasons.
- Verify sample limits, compact season ranges, title fallbacks, zero changes and omitted media responses. Avoid including raw evidence or internal state in public JSON.
- Exit when Batch and Profile pass V07. Check exact input totals, unique titles and operation counts independently.

### M07 Present diagnostics in both entry points
Needs M06

- Change `renderNuvioSync` in `lib/addon-profile-page.js`, `assets/nuvio-sync.js`, `assets/nuvio-sync-progress.js` and `assets/addon-profile.css`. Show coverage, grouped reasons, sample size and unfinished work separately from verified changes. Use text nodes for provider labels.
- Keep unavailable controls hidden until the backend supports them. Preserve the wizard draft and dashboard tab. Check old previews and empty states.
- Exit when UI and Browser pass V07 and V16. A partial sample cannot imply that all items are listed or that all history is synchronized.

### M08 Index datasets and coalesce metadata reads
Needs M05

- In `lib/anibridge-mapping.js`, the two tracker metadata modules and `lib/nuvio-tracker.js`, build versioned lookup indexes for provider ranges, inventories, ordinals, anchors and duplicate identities. Retain competing candidates. Bound memory and expire stale entries. Include MAL.
- Separate private scan state from public metadata. Deduplicate in-flight reads, clean failed promises, preserve transient errors and invalidate versioned negatives. Compare indexed and original results against identical fixtures before adding rules.
- Exit when Tracker and Dataset pass V08. Measure request counts and index builds on a long series. No destination changes from indexing alone.

### M09 Schedule bounded and fair scan work
Needs M06 M08

- In `lib/batch-deadline.js` and the planner, separate grouping from resolution. Introduce a deterministic queue, proposed `lib/nuvio-scan.js`. Resolve cheap matches first, then gap-relevant and high-coverage groups with stable ordering and guaranteed progress for small groups. Include summaries beyond 50.
- Bound nested provider calls, concurrent groups and host traffic. Respect cancellation and retry delays. Split unusually large groups into resumable units. A group blocked on one provider cannot consume every request. Maintain a fake clock for tests.
- Exit when Batch and Scale pass the scheduler portion of V08–V09. Every step advances, records a specific wait/terminal reason or stops explicitly. No infinite continuation.

### M10 Persist an encrypted scan checkpoint
Needs M09

- In `lib/nuvio-profile-sync.js` use the existing `client.seal/open` and `updateNuvio` revision checks. Persist compact input fingerprints, remaining units, verified intervals, counts, retry times and snapshot bindings from the design. Keep a scan distinct from a confirmed preview and from this agent log.
- Test the local store and fake Redis contract in `lib/addon-profile-store.js`. Check serialized size before saving, reject unknown versions and discard stale checkpoints on disconnect or profile switch. Reuse the existing storage model. Escalate only if a significant architecture change is actually needed.
- Exit when Batch and Profile pass V10 including a process restart, two competing owners, corrupt state and size boundaries. No plaintext history in logs or browser storage.

### M11 Expose safe continuation and finalize previews
Needs M10

- Extend `handleNuvioSync` and `api/addon-profile.js` with authenticated same-origin continuation and retry actions. Verify session, unlocked profile, direction, mode, connector revision, tracker state, source cursor, target versions and dataset version. Make repeated requests idempotent with a scan ID and expected checkpoint revision.
- Persist before replying. Release the lock on every path. Revalidate before forming a ten-minute preview. Keep apply unavailable during scanning. Read-only actions must never call upstream progress mutations or enqueue callback writes.
- Exit when Profile and Batch pass V10–V11, including an expired session, stale responses, a lost response after persistence, clock drift and sign-out.

### M12 Connect scan controls and recovery
Needs M07 M11

- In the shared Step 6 and dashboard UI, implement Continue checking, Retry unavailable sources and Review changes. Allow one outstanding continuation. Handle reload, close, offline, pause, rate limits, expired scans and out-of-order responses. Stop on terminal errors or future retries. Keep scan and apply listeners separate.
- Run Scale with the full connector and frozen provider fixtures. Compare fresh processes with warm ones. Confirm mobile containment and announced progress.
- Exit when UI, Browser and Scale pass V09–V11 and V16. A saved partial scan can resume after a restart, and a stopped scan cannot silently apply.

### M13 Compare old and proposed identity decisions
Needs M12

- Build a read-only comparison harness in tests. Feed old and candidate decisions the same synthetic inventories and mapping version. Use labeled expected IDs and ordinals independent of both resolvers. Fail on accidental network calls or writes.
- Separate unchanged, newly verified, newly held and changed targets. Review every changed destination and a representative sample per new rule. Keep candidate results out of apply and automatic retries.
- Exit when Tracker and Dataset pass V12 for existing behavior, including timeouts and conflicting evidence. Record comparison totals without private inputs.

### M14 Handle adjacent dates with corroborating IDs
Needs M13

- In `lib/tracker-metadata-bridge.js` and `lib/tracker-episode-mapping.js` follow every adjacent-date condition in the design. Preserve date precision. Require unique broadcast-window matches in both inventories, confirmed stable IDs, provider coordinates, corroborating date, explicit range and ordinal agreement. Check format and episode bounds before eligibility.
- Add synthetic cases mirroring the 13 + 13 + 7 distribution, a repeated title years apart, and a separate exact-date S4E10 case. Never hardcode a series.
- Exit when Tracker and Comparison pass V12. A date window without corroborating evidence authorizes zero matches.

### M15 Verify grouped and absolute episode numbering
Needs M14

- Compare every plausible installment using indexed provider episode IDs and mapped anchors. Reject unresolved competitors, conflicting ordinals and unsupported whole MAL roots. Distinguish installments from grouped history. Do not assume absolute or seasonal offsets across specials, recaps or gaps.
- Use synthetic long shows and multi-part seasons in `test/tracker-metadata-bridge.test.js`. Keep unsupported providers explicit across parser, manifest and planner. A catalog identity is never sufficient evidence of episode order.
- Exit when Tracker, Comparison and Scale pass V13. All ambiguous fixtures are held, every confirmed ordinal is correct, and no new write path is enabled.

### M16 Integrate imports and reverse reconciliation
Needs M15

- Route `buildBatchPlan` through the shared resolver. Preserve raw keys for reverse operations and enforce exact round trips. Recheck blocked reductions and summary precedence with new aliases. Version the evidence attached to new previews. Leave old plans viewable but require a fresh review when safe application cannot be established.
- Exit when Batch, Comparison and Scale pass V01–V04 and V14 with new rules, both directions, reductions on/off and the exact before/after operation set. No writes during comparison.

### M17 Guard apply, recovery and newer intent
Needs M16

- Update `safeResume`, apply preflight and checkpointing in `lib/nuvio-profile-sync.js`. Bind approval to the target, prior state, action, mode and mapping evidence. Auto-resume only an unchanged approved subset. Any changed effects require review. Preserve readback, leases, barriers and expiry before ambiguous writes.
- Exit when Batch and Profile pass V10, V11, V14 and V15. Simulate failure before send, after send, after readback and before replying. A second worker cannot duplicate a mutation. Never promise cross-service atomicity.

### M18 Integrate callbacks and retry supersession
Needs M17

- Use the shared decisions in `previewTracker`, activity descriptions, pending review, journal resolution and retry workers. Resolve newer aliases first. Hold old writes when newer unresolved events might overlap. Retain sequence barriers, revoked-auth handling, automatic tracking preferences and versioned manual confirmation. Batch skips never enter the callback queue.
- Exit when Tracker, Batch and Profile pass V05, V06, V12–V15, including reversed arrival order, whole-series versus episode conflicts, journal eviction and in-flight changes. Confirm enabling new rules cannot bypass the rollout gate.

### M19 Verify the integrated candidate locally
Needs M18

- Run all verification groups and Full. Inspect both entry points with synthetic data. Confirm coverage, admission limits, final plan size, expired state, rollback, account isolation, exact watch effects and healthy catalogs. Update `docs/nuvio-batch-sync.md` and relevant README/privacy text. Record residual limitations and any required decisions.
- Follow Local preview in verification.md. Keep live mutations out of the test procedure. If enabling a rule would cause pending callbacks to write to a real account without authorization, keep that rule inactive for live writes and document the remaining activation decision.
- Exit when V01–V17 and the local release checks have evidence. Report any unavailable checks separately. No commit, push, PR, deployment or real data correction is part of this card.
