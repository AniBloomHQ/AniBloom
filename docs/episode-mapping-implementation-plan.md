# AniBloom episode mapping implementation plan

14 December 2026 · Proposal for review · Based on the local tracker and batch changes on main at 0d65a49

For execution across Codex sessions, start with the [agent playbook](episode-mapping/README.md). The [progress log](episode-mapping/progress.md) records implementation status separately from this design.

## Recommendation

First prevent incomplete reads from changing progress in the wrong direction. Then give every history record an outcome, let large scans finish across requests, and improve episode matching with a shared resolver. Start with the one-day date discrepancy because it has a reproducible example with strong corroborating IDs. Keep the existing private manifest URL, profile flow, tracker settings and separate confirmation for batch writes.

The goal is accurate coverage. A correct system will still hold ambiguous episodes, preserve protected entries, and report unavailable sources. A smaller skip count alone is not a release criterion.

## What the audit established

| Observation | Implication |
| --- | --- |
| The saved additive Nuvio → AniList run had 2 of 2 changes verified and 7,575 skipped items. Only 200 reasons survived. Of those, 120 were unchecked and 80 returned a generic mapping miss. | The displayed list is truncated and ordered. Do not extrapolate those proportions to the remaining 7,375. Completion measures accepted changes only. |
| The selected profile's read-only snapshot matched the saved Nuvio cursor. Its 8,959 records comprised 8,560 episodes, 326 movies and 73 series summaries. | An item is often an episode. Several provider records can describe one anime or even the same episode. |
| Of 8,886 episode/movie rows, 980 resolved directly and 7,906 lacked a direct match across 437 provider/type groups. The latter comprised 6,747 IMDb, 1,120 MAL, 36 TMDB, 2 TVDB and 1 Kitsu row. | These are pre-fallback counts. Unsupported IDs and conflicting ranges are included. They do not measure failed final matches or eligible writes. |
| The first 32 groups in snapshot order represented 1,862 of those rows. The largest 32 represented 5,724. Only the first 50 series summaries reach the resolver. | Throughput depends on ordering. Prioritize large groups early while guaranteeing that smaller groups eventually run. These figures measure potential work, not verified recoveries. |
| Two synthetic cold previews of 100 groups with four episodes each reached the same 32 groups both times. | Reopening a preview cannot guarantee eventual coverage. Warm caches may help but expire and differ by process. |
| The separate tracker queue contained 33 Tokyo Revengers watches. All 33 failed the current date comparison. A read-only candidate check found matching episode evidence for 13 in season 2, 13 in season 3 and 7 in season 4. | The callback queue and batch totals can overlap. Do not sum them. The candidate check predicts mapping eligibility only. No proposal was applied or retry forced. |

The earlier 7,878 figure came from a different run. The difference cannot be attributed solely to mapping changes. No raw profile history, tokens or private URLs are required in fixtures.

## Current decision points and risks

| Code | Finding |
| --- | --- |
| [Batch planner](../lib/nuvio-batch-plan.js) · `buildBatchPlan` | Groups only the allowance, then resolves rows sequentially. Stops admitting cold groups at 32 or below 18 seconds remaining. Some groups consume allowance without a usable fallback. Cached IMDb/TMDB roots can still need more uncached calls. MAL lacks a cache admission check. Only 200 skip details are retained. |
| [Tracker](../lib/nuvio-tracker.js) · `previewTracker`, `resolveTrackerItem` | A MAL-only queue never loads the mapping dataset. A synthetic MAL movie resolved with the dataset but stayed pending in isolation. The IMDb path can return a same-coordinate TMDB result before comparing a conflicting TVDB result. A synthetic conflict reproduced this first-match behavior. |
| [Metadata bridge](../lib/tracker-metadata-bridge.js) and [episode records](../lib/tracker-episode-mapping.js) | Strict date equality rejects some corroborated episodes. Some network failures become cached nulls indistinguishable from missing data. Candidate selection can stop at multiple installments before comparing exact episode IDs. Repeated full dataset and nested inventory scans multiply work on long shows. |
| [Batch planner](../lib/nuvio-batch-plan.js) · progress and `inverseEpisodes` | After aggregating to a set of numbers the planner loses the source and unresolved evidence. It recomputes progress from episode 1 even in additive mode. An inverse map under a different provider can authorize a reduction despite unresolved history. Reverse sync compares exact source keys and can propose duplicate marks under another ID. |
| [Profile sync](../lib/nuvio-profile-sync.js) and [preview UI](../assets/nuvio-sync.js) | Saved plans bind account, profile, tracker version and cursor, but do not record the mapping version. Both directions traverse forward history and report unrelated skips. The UI labels the first 200 as if they were the entire list. |

## Delivery sequence

### 1. Protect progress and establish regression tests

Start in [batch tests](../test/nuvio-batch.test.js), [tracker tests](../test/nuvio-tracker.test.js) and [retry tests](../test/tracker-retries.test.js). Reproduce these cases before changing behavior.

| Synthetic case | Observed today | Required behavior |
| --- | --- | --- |
| AniList 3/3, Nuvio episodes 1–3, only episode 1 maps on the observed provider, complete inverse on another provider, reductions enabled | Proposes 3 → 1 with two skips | Hold the reduction. A complete mapping elsewhere does not prove the source was fully read. |
| AniList 2/3 with only a verified episode 3 in the snapshot, additive mode | No proposal or skip | Propose 3/3 when status allows. Begin at existing progress and require each next episode. Episode 4 alone must wait for 3. |
| A verified whole-series summary with an unresolved explicit episode under the same root | Can propose full completion | Explicit records take precedence even when unresolved. Do not infer completion from that summary. |
| A watched episode already present under a verified alternate ID | Reverse sync can propose it again | Deduplicate proven equivalents. Hold competing or incomplete identities. Never delete a guessed alias. |
| Two applicable provider interpretations point to different installments | First result can win | Hold as conflicting unless episode-level evidence proves one coordinate system inapplicable. |

Retain a per-root ledger of explicit records before resolving any episode. Track possible affected installments, resolved episode keys, unknowns and summaries. Block reductions for affected titles while relevant evidence is incomplete. If the affected scope cannot be bounded, disable reductions for that scan. Do not treat an entirely absent title as an unwatch. Require explicit opt-in, a complete relevant scan, verified inverse coverage and the existing additional confirmation for reconciliation. Preserve explicit newer callback unwatch semantics.

Check media type and positive episode bounds before aggregating. A movie mapping must resolve to a movie. Distinguish unknown totals from known out-of-range episodes. Keep existing finished-status requirements for completion and paused, dropped and repeating protection. Keep an unresolved gap visible even when earlier verified episodes can advance progress.

**Exit condition** — All reproduction tests pass, existing valid reduction and callback ordering tests still pass, and a failed read cannot increase destructive proposals.

### 2. Make outcomes measurable and actionable

Introduce a shared resolution result in a small mapping module. Keep compatibility wrappers for existing callers that expect a match or null while migrating the planner, callback preview and retry journal together. Keep resolution separate from the decision to change progress.

| Stage | Example outcomes | Next action |
| --- | --- | --- |
| Source validation | unsupported provider, malformed coordinates, season summary | Explain the limitation. Do not spend lookup capacity on unsupported IDs. |
| Scan | queued, time limit, rate limited, timeout, provider unavailable | Continue unfinished work or retry with backoff. Preserve the actual reason on cache hits. |
| Identity | verified direct range, verified alias, no range, duplicate identity, conflicting ranges, insufficient evidence | Store the resolution path and bounded evidence internally. Conflicts stay held. |
| Progress | already counted, equivalent alias, missing preceding episode, protected status, unknown total, missing AniList response, incomplete inverse | Explain the decision per title. Separate unchanged items from skipped items. |
| Apply | proposed, verified, superseded, stale, uncertain | Count accepted operations independently from scanned records. Re-read uncertain results before any further proposal. |

Give each input exactly one scan outcome. Account separately for distinct AniList installments and operations, since a series summary may cover several entries and multiple episodes may produce one update. Persist complete counts **before** truncating examples. Include the number of displayed examples, grouped by reason, series and season with compact episode ranges. When the title is only an episode name, use verified show metadata or label the episode without guessing a series. Avoid sending raw internal evidence or credentials to the browser.

Update `nuvioPublicState`, `assets/nuvio-sync.js`, `assets/nuvio-sync-progress.js` and the shared Step 6/dashboard markup. Show scan coverage separately from apply progress. Offer **Continue checking** for deferred work, **Retry unavailable sources** for transient failures and **Review changes** for verified proposals. Both retry controls are read-only. Label old previews as limited samples and require a new preview for a full breakdown.

**Exit condition** — A 400-record fixture reconciles exactly even with a 200-example cap. No unchecked row says it failed to match. Reverse sync reports only affected AniList targets and relevant history conflicts.

### 3. Finish large scans within existing request limits

1. Normalize and group by media type, provider and root. Index the immutable AniBridge dataset once per version by descriptor, root, target and range. Build episode indexes once per inventory by provider episode ID, coordinate and normalized title/date. Cache mapped anchors per inventory and mapping version. Avoid repeated full scans for each episode.
2. Run cheap direct checks for every eligible row. Resolve groups relevant to gaps and existing progress first, then high-coverage groups, with a stable tie-breaker and a persisted queue for all remaining groups. Include series summaries in the same work queue. Keep the current per-request limits as initial safeguards.
3. Coalesce concurrent reads for a provider key, including MAL. Start with up to three concurrent groups and a per-provider limiter. Charge actual uncached requests including nested reads. Bound each fetch by the smaller of its timeout and remaining budget. Respect provider retry delays, back off transient failures and avoid caching them as missing mappings. Isolate failed groups without swallowing cancellation, invalid authorization or snapshot changes.
4. Add a versioned encrypted scan checkpoint through the existing connector store and conditional updates. Persist completed group outcomes, compact verified episode intervals, unresolved reason counts, due retries and remaining group keys. Bind to selected profile, connection revisions, direction, reduction mode, history cursor, tracker sequence/version, relevant AniList state and resolver/dataset version. Never share private matched history through a public metadata cache.
5. Continue in bounded authenticated requests while the preview is open. Release the connector lock after each request. Resume after reload only if the snapshot still matches. On drift invalidate affected work or restart conservatively. Re-read history with cursor checks when needed. A transient failure must not starve untouched groups. Stop automatic continuation when only future retries or review cases remain.
6. Measure serialized size before saving. Preserve the 55-second operation budget, 2 MB plan bound, 50,000 history rows, 5,000 library entries, 1,000 apply steps and 100 reverse marks per step. If compact state cannot fit, stop safely with a clear explanation. Do not silently discard pending groups. Evaluate separate storage only if benchmarks require it.

Keep scan continuation separate from approved apply recovery. Finalize a fresh ten-minute preview after comparison and revalidation. Never add newly discovered changes to an already approved batch. Verify unchanged results with warm caches, cold processes, reversed row order, a restart between chunks, and simulated provider outages.

**Exit condition** — Every eligible group gets an attempt or a specific terminal explanation. With available fixture providers the 437-group workload finishes with no budget-only skips, and all 73 summaries are considered. Final proposals are independent of row order and cache state.

### 4. Resolve episodes using corroborated identity

Use one decision path for batch imports, live callbacks, manual retry previews and supersession checks. Ensure mapping data is loaded for MAL-only queues and relevant unresolved journal entries. Make provider support consistent across manifest, parser, planner and resolver. Explicitly classify unsupported Kitsu inputs until trustworthy episode evidence exists.

1. Prefer a unique valid provider-to-AniList episode range, preserving offsets. Validate both endpoints and lengths. A malformed, empty, overlapping or conflicting declared range requires review. A catalog title link can supply candidates only.
2. For missing ranges, find candidate installments from validated show IDs and mapped provider relationships. Distinguish TVDB seasonal coordinates, TMDB coordinates, absolute numbering, MAL installment ordinals and specials. Check explicit provider episode IDs before using a coordinate from another provider. Never assume the same season and episode number identifies the same story across providers.
3. For grouped MAL and multi-installment shows, compare the exact provider episode ID against every plausible installment within the lookup budget. Require one consistent destination, verified show identity, valid ordinal and matching existing anchors. If some competing candidates are unchecked, defer the result. Never spread a MAL ID across the franchise. Do not infer whole-series completion from grouped identity alone.
4. For long shows with missing seasonal ranges, use indexed source episode IDs or unique title/date pairs and verify the overlap with known mappings. Split checks at installment boundaries, recaps and specials. Do not extrapolate a fixed offset over gaps. Require explicit season-zero coverage for specials. Where a root ID is missing, require corroboration of both the show and episode before use.
5. Treat exact normalized title/date agreement as supporting evidence. Normalize Unicode and punctuation consistently, reject generic episode labels and conflicting stable IDs. Never authorize progress from fuzzy title similarity, matching counts, release year or a one-day tolerance alone. Keep unverified records visible with a reason.

#### First targeted improvement — adjacent release dates

The public TMDB addon and Cinemeta dates differed by one calendar day for every pending Tokyo Revengers episode in this audit. The discrepancy is consistent with different publication dates or time zones. The cause was not established. Preserve the original timestamps and date precision. Use a declared source time zone where available and never convert a date-only value into an assumed local timestamp.

Allow an adjacent-day candidate only when **all** conditions hold.

- The two inventories agree on validated series roots, the source episode identifier, and a specific normalized title. The candidate is unique in both inventories within one calendar day of the corroborating date.
- Cinemeta and Anime Mapper agree on a unique TVDB episode ID and show ID. The recorded provider coordinates match. Anime Mapper confirms the MAL, TMDB and AniList identities, and its episode date agrees with one inventory. All three dates span at most one calendar day.
- The explicit TVDB range maps to the same AniList ID and episode ordinal as the episode record. The target format and bounds are valid, and no stronger evidence or declared range conflicts. If the stable ID, corroborating date or range is unavailable, hold for review.

| Read-only example | Candidate AniList entry | Matching candidates |
| --- | --- | ---: |
| Tokyo Revengers S2 | 142853 | 13 |
| Tokyo Revengers S3 | 163329 | 13 |
| Tokyo Revengers S4 E1–7 | 178083 | 7 |

Global title uniqueness excluded S4E1 because S1E14 used the same title in 2021. The 2026 broadcast window separated them. The composite identity probe supported all 33 candidates. This was an isolated diagnostic. The production resolver still needs the rule, conflict checks, target validation and end-to-end tests. Keep S4E10 as a separate positive regression. Use synthetic fixtures for a repeated title years apart, same-day duplicate, mismatched episode ID, conflicting installment, missing anchor, generic title and two-day difference.

**Exit condition** — The independent fixture suite verifies both the destination installment and ordinal. All negative cases stay held. Any divergence between old and new verified targets is reviewed before enabling writes. No series-specific ID or offset is added to runtime code.

### 5. Apply the same protections in both directions

- **Nuvio → AniList.** Collapse verified aliases to one installment/episode while retaining original source keys and explicit watch intent. Advance consecutive progress only. Report the first missing episode and later verified episodes waiting behind it. Never treat a skipped record as an unwatch.
- **AniList → Nuvio.** Check known equivalent watched keys before adding anything. Prefer an unambiguous existing provider identity. Require complete inverse coverage and an exact forward round trip for each destination. Many-to-one imports do not imply a safe reverse choice. Remove only explicitly reviewed existing keys. Keep summary invalidation, refresh instructions and badge recalculation behavior.
- **Callbacks and retries.** Keep raw event keys and sequence order alongside canonical targets. Resolve newer journal entries before replaying delayed events. If a newer unresolved action may overlap, hold the older write until disambiguated. Keep the existing tracker lease, bounded journal, batch barriers and manual confirmation. Batch skips must never enter the automatic callback write queue.
- **Preview and resume.** Bind approved changes to the evidence and target versions used for comparison. Reject stale plans on profile, connection, history, tracker or mapping drift. Keep readback after each operation. Rebuild after an uncertain write and require review for new targets, different effects or changed evidence. No write is allowed during scanning.

**Exit condition** — Watch → unwatch and unwatch → watch sequences across alternate IDs always respect newer intent. A new callback during scanning or applying invalidates stale work. Resume cannot silently broaden the approved scope.

## Verification and rollout

| Gate | Required evidence |
| --- | --- |
| Baseline | Preserve current positive mappings and existing retry, batch and metadata tests. Add synthetic examples for each observed failure before fixing it. This planning review ran 85 targeted tests successfully. |
| Correctness | Compare old and proposed resolvers in memory over the same frozen fixtures. Count unchanged, newly verified, newly held and changed targets separately. Manually inspect every changed target and representative new matches per rule. Require zero incorrect destinations in the labeled suite and zero writes from conflicts or incomplete reductions. |
| Scale | Replay synthetic distributions matching the observed workload and the 50,000-row limit. Record per-request duration, peak serialized bytes, provider calls, retries, processed groups and first missing episodes. Simulate 429s, slow responses, malformed metadata, eviction and interruption. Demonstrate progress across cold workers. |
| UX and security | Verify grouped reasons and scan/apply counters on desktop and mobile in both entry points. Test keyboard access, sign-out, disconnect, profile changes and cross-profile isolation. Do not log history rows, access tokens or private URLs. |
| Local release | Run the full Node suite, syntax and diff checks. Restart localhost:3017 with existing configuration after code changes. Generate read-only previews in both directions and compare outcomes. Keep write tests on fakes unless separately authorized. |

Ship diagnostics and safety fixes first. Introduce scan continuation next. Evaluate new identity rules in read-only comparison mode before allowing them in fresh batch previews. Enable automatic callbacks last, after verifying supersession and retry behavior. No hosted rollout is part of this plan.

If a rule misroutes an episode, disable that rule, invalidate affected checkpoints and previews, and hold dependent automatic retries. Retain the safety fixes. Rebuild from current state before proposing any corrections. Never revert user progress automatically.

**First implementation slice** — Add the failing safety fixtures, preserve unresolved source evidence, fix MAL-only loading and additive gap handling, and expose exact reason counts and sample limits. This gives the next scan a trustworthy baseline before widening any write eligibility.
