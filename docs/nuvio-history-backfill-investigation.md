# Nuvio history backfill investigation

**December 14 update:** the user subsequently authorized product implementation. Connect Nuvio and both previewed manual batch directions are now implemented locally; see [implementation, limits and current verification](nuvio-batch-sync.md). The research-only scope and unimplemented statements below describe the earlier investigation stages. A fresh product connection/live batch validation is still pending; publication and deployment remain on hold.

Investigated December 13, 2026 (Asia/Manila). Research and protocol validation only. The user authorized account linking and a real history read, and manually approved a temporary device connection on the official Nuvio page. A temporary authentication session was created and signed out. The initial linking probe made no history writes. A later user-authorized Dragon Ball Z episode 1 reverse-write test temporarily removed and restored one Nuvio watched mark, preserving its original watched timestamp; AniList was unchanged. No account configuration changes or account-backup downloads were made. No product Connect Nuvio or batch-sync feature has been implemented.

## Conclusion

AniBloom can implement a user-facing import of existing Nuvio history. Nuvio has an authenticated account-export RPC and profile-scoped watched-history read APIs. These are separate from addon event callbacks. An addon install alone does not grant access to them.

The later live device-link test changes the recommendation: use a Nuvio Cloud connection for explicit, previewed batch sync. Device-code sign-in and a real profile-scoped history read passed. This avoids requiring a dashboard export menu or local-file access. The same connection can technically support AniList → Nuvio using the existing watched-item write/delete RPCs, and a later controlled episode-level cloud write/readback and Mac-app propagation test passed after fresh synchronization; see the final section. A full batch feature remains unimplemented. Account-backup import remains an optional fallback, not the prerequisite for this connection-based approach.

## Verified sources

- Official self-host backend main: `30f156807ae77b2aec80b091b0d513841a25ab91`, verified against the main branch during this investigation.
- Official desktop Dev: `bef1e9ee81907bdab2fbb50b30f3970f51b0c6e7`.
- Official mobile code-search snapshot: `244f4fa6c285d124347b018f8283f151edd06030`; the same watched sync adapter is present.
- Android TV and Smart TV code searches also found clients of the watched sync RPCs. This establishes source support, not a live test on every platform.

### Export exists

[`sync_export_account_backup`](https://github.com/NuvioMedia/self-host/blob/30f156807ae77b2aec80b091b0d513841a25ab91/database/migrations/00000000000000_baseline.sql#L1729) returns:

- `format: "nuvio_account_backup"`, `version: 1`, account scope, and `exported_at`.
- `data.profiles`, including profile identifiers and names.
- `data.watched_items`, including profile, provider content ID, media type, title, season, episode, and watched timestamp.
- `data.watch_progress`, including profile, content/video IDs, position, duration, and last-watched timestamp.
- Other account data, including addon URLs, library items, settings, collections, and tracker preferences.

The export excludes account sessions, profile PIN hashes, tracker tokens, and provider credentials. It still contains unrelated account data and potentially sensitive addon URLs; it should not be treated as a history-only file.

Nuvio's official [`import-account.sh`](https://github.com/NuvioMedia/self-host/blob/30f156807ae77b2aec80b091b0d513841a25ab91/scripts/import-account.sh) explicitly signs in to the official cloud backend and calls `POST /rest/v1/rpc/sync_export_account_backup`. This is strong source evidence that the format is intended for cloud-account migration, not merely an unused self-host database function. The script was inspected, not executed; it also performs restore operations that are outside this task.

### History APIs exist

The official [desktop sync adapter](https://github.com/NuvioMedia/NuvioDesktop/blob/bef1e9ee81907bdab2fbb50b30f3970f51b0c6e7/composeApp/src/commonMain/kotlin/com/nuvio/app/features/watching/sync/SupabaseWatchedSyncAdapter.kt) calls:

| RPC | Relevant behavior |
| --- | --- |
| `sync_pull_watched_items` | Reads a selected profile's current watched items, with page and page-size parameters. |
| `sync_get_watched_items_delta_cursor` | Reads the latest watched-change event ID. |
| `sync_pull_watched_items_delta` | Reads ordered upsert/delete events after a cursor. |

The backend authorizes access using the signed-in account's session and scopes reads to the account and selected profile. The [function grants](https://github.com/NuvioMedia/self-host/blob/30f156807ae77b2aec80b091b0d513841a25ab91/database/migrations/00000000000004_function_security.sql) require authenticated access for these RPCs and account export. The reviewed [authentication code](https://github.com/NuvioMedia/NuvioDesktop/blob/bef1e9ee81907bdab2fbb50b30f3970f51b0c6e7/composeApp/src/commonMain/kotlin/com/nuvio/app/core/auth/AuthRepository.kt) supports account email/password sign-in. No history-only third-party OAuth authorization flow was found in the reviewed source and documentation. An ordinary account session is not a read-only permission grant simply because AniBloom chooses only read calls.

### Addon callbacks do not backfill history

The [addon dispatcher](https://github.com/NuvioMedia/NuvioDesktop/blob/bef1e9ee81907bdab2fbb50b30f3970f51b0c6e7/composeApp/src/commonMain/kotlin/com/nuvio/app/features/addons/AddonEvents.kt) sends playback and library actions to active addons. It supplies no history snapshot request in this dispatcher. This agrees with the [published addon protocol](https://nuvio.tv/docs/addon-protocol). The currently installed AniBloom tracker can handle new actions, but cannot request all old history through those resources.

### Signed-in export-workflow validation

No native watched-history export feature was found in the reviewed desktop/mobile account settings or export-related source searches. Android TV's export strings refer to collections and configuration, which are not watched history. This is a qualified finding, not proof that no version has another export UI.

The user signed in to the official account dashboard and authorized continuing validation. The selected profile's cloud watched records and playback progress were visible, including the previously tested Dragon Ball Z series. The following signed-in screens were inspected:

| Screen | Observed controls relevant to export |
| --- | --- |
| Overview | Sync counts, profile summary, navigation; no export control found. |
| Advanced | Sign-in email and account deletion actions; no export control found. |
| Profiles | Profile selection, creation/editing, settings copying, and PIN controls; no export control found. |
| Watched | Refresh, add/delete actions, per-title record viewing, and pagination; no export control found. |
| Watch Progress | Completed-item filtering, refresh, add/edit/delete actions; no export control found. |

The account page advertised no WebMCP tools. This establishes that no straightforward export workflow was found in these inspected screens, not that the backend export RPC is unavailable. No account action or watch-state mutation was submitted. The signed-in page was returned to Overview.

Public self-host documentation says the dashboard is distributed as a compiled image built from private website source. A backup could not be downloaded through the inspected UI, so a real authenticated call to the export RPC and inspection of its returned file remain unverified. Existing browser sessions were not extracted or repurposed for API calls. This was the initial blocker for a file-based import. The subsequently approved device-link probe below validates a direct history-read alternative without extracting this browser session or collecting the user's password.

## Options

| Approach | Assessment |
| --- | --- |
| Account-backup file import | Optional fallback. Verified schema; no Nuvio password/session needs to reach AniBloom. A user-facing export workflow remains unverified. |
| Direct Nuvio cloud connection | Recommended for the requested manual batch buttons after the successful device-code and history-read test. Requires explicit broad-account consent, selected-profile handling, guarded batch jobs, and session lifecycle design. No history-only scope exists in the reviewed flow. |
| Local desktop storage import | Possible advanced fallback. Desktop stores profile-specific watched payloads, but formats and storage access vary. Does not provide a general phone/TV workflow. |
| Addon-only automatic historical scan | No supported history-read mechanism found in the existing addon event protocol. |

## Earlier file-import proposal (optional fallback)

1. Obtain a Nuvio backup using a verified official export UI if available. Otherwise provide a small, reviewable local export helper based on the official export RPC. Such a helper should only authenticate with Nuvio and export; it must not run the official migration/restore script or move accounts.
2. In AniBloom, choose **Tracker → Import Nuvio history** and select the backup file.
3. Parse the file in the browser, select one Nuvio profile, and extract only history fields. Ignore addon URLs, unrelated profiles, settings, and credentials. Send only the normalized selected history for matching.
4. Show anime names, verified episode mappings, existing AniList state, proposed changes, skipped records, and conflicts before applying.
5. On confirmation, run a resumable, bounded import job with per-item outcomes. Reuse verified mapping and AniList update logic. Do not load an arbitrary full account into the visible 100-item callback list or overflow the existing pending limits.
6. Record snapshot/import boundaries and check current live intents before each write and retry. Newer watch/unwatch actions must supersede imported work. Unknown or inconsistent source timestamps require review rather than treating old history as a new action today.

Default to adding missing watched progress and advancing verified consecutive episodes. Complete only verified finished installments. Do not reduce existing AniList progress by default. Preserve scores, notes, entry identity, and the existing paused/dropped/rewatching policies unless the user explicitly chooses a different import mode.

## Unwatched limitations

A backup is a snapshot of current watched items. It does not export the watched delta-event journal. Missing entries are not reliable evidence of an explicit unwatch action: data may be unsynced, local to another device, managed by another tracking provider, or absent from the selected profile.

The backend delta API does expose explicit `delete` events, produced by [`sync_delete_watched_items`](https://github.com/NuvioMedia/self-host/blob/30f156807ae77b2aec80b091b0d513841a25ab91/database/migrations/00000000000000_baseline.sql#L1660). However, delta completeness/retention and production availability were not live-verified. Its `watched_at` field is copied from the removed watched record; it is not the unwatch occurrence time. Event IDs order Nuvio's own changes, but cannot by themselves establish ordering against AniBloom callback receipt times. Full historical rollback requires a separately validated reconciliation design and explicit user review.

For the first release, import positive watched history; continue handling new explicit unwatches through the existing tracker. A later progress-reduction mode can preview selected reductions without inferring them from an incomplete backup.

## Verification gaps before implementation/release

- A file-based fallback still needs an export acquisition path. This is no longer a prerequisite for direct account-based batch sync after the successful device-link test.
- The authorized direct history-read test below passed for one real profile and two pages. Validate full-job pagination and larger histories before release. A real account-backup download remains untested and is unnecessary for the recommended connection-based path.
- Confirm that local-only/guest history and third-party-provider watched state may not be included in Nuvio Cloud. Provide an accurate coverage summary rather than claiming all devices are complete.
- For any direct connector, validate supported authentication, CORS if browser-side, session revocation, self-host discovery, and endpoint/version handling. Prefer a supported scoped grant if Nuvio introduces one.
- Test duplicate imports, episode gaps, mapped specials, ambiguous IDs, interrupted jobs, and newer live actions during matching/apply/retry.

No application code, runtime configuration, credentials, or user watch state was changed. Only research documentation was updated. Existing deployment and publication holds remain in effect.


## Live account-link and history-read validation

The user approved investigating secure account linking and validating a real history read before product implementation, then additionally requested investigation of manual batch sync in both directions. A disposable Node probe outside the repository used only an explicit endpoint allowlist. It received no password and did not extract an existing browser/app session. It kept its nonce and tokens only in process memory and did not retain the refresh token.

The official [device-link client](https://github.com/NuvioMedia/NuvioDesktop/blob/bef1e9ee81907bdab2fbb50b30f3970f51b0c6e7/composeApp/src/commonMain/kotlin/com/nuvio/app/core/auth/DeviceLinkAuthRepository.kt) establishes this flow:

1. Start `start_device_login_session` using a fresh random nonce and the official HTTPS `/link` page.
2. Show the returned user code and identifiable device name on Nuvio's own website.
3. The user manually approves the request while signed in to Nuvio.
4. Poll using the private device code plus nonce.
5. Exchange the approved, single-use request through `tv-logins-exchange` for an account session.

The implementation and nonce/expiry/grant rules are in the official [hosted-sync migration](https://github.com/NuvioMedia/self-host/blob/30f156807ae77b2aec80b091b0d513841a25ab91/database/migrations/00000000000011_hosted_sync_updates.sql) and [exchange function](https://github.com/NuvioMedia/self-host/blob/30f156807ae77b2aec80b091b0d513841a25ab91/volumes/functions/tv-logins-exchange/index.ts). The pending request expires after five minutes. Its display name is supplied by the requesting client, so it is not equivalent to a registered, publisher-verified OAuth application identity.

Observed results from the authorized live probe:

| Check | Actual result |
| --- | --- |
| Device consent | The official page displayed the temporary AniBloom validation name; the user approved it and the page confirmed Device linked. |
| Token exchange | Succeeded. The response reported an expiry of 604800 seconds (seven days). The refresh token was immediately discarded. |
| Profile read | Succeeded; a primary profile was selected explicitly and was not PIN-protected. Unrelated profile history was not fetched. |
| Watched page 1 | 25 records, including episode records and the known test series. Expected history fields were present and every record matched the selected profile. |
| Watched page 2 | 25 records, with no overlapping content/episode keys between the two sampled pages. |
| Change cursor/feed | Succeeded. The sampled delta response contained an upsert event; event ordering was valid. No delete event was encountered in this limited live sample. |
| Watched/AniList mutations | Zero. No progress writes, watched-item writes/deletes, or library changes were called. |
| Cleanup | `POST /auth/v1/logout?scope=local` returned HTTP 204, then the process exited successfully and discarded its access token. No tokens or raw history were written to disk. |
| Existing browser session | Still signed in at the account Overview page after the probe's local sign-out. |

The authentication request and temporary session were the only state-changing operations. Only safe counts, schema field names, page overlap, and expected-test-title presence were reported. No private record payload, account identifier, token, nonce, or user code is retained in this document.

This validates an actual Nuvio Cloud history read, not merely source-level feasibility. It does not establish a scoped read-only grant: the issued session has ordinary account permissions, and the probe enforced its own read-only allowlist.

## Security recommendation

- Use the official device-link consent flow; do not ask users to enter Nuvio passwords into AniBloom or paste session tokens. Bind pending requests to the signed-in AniBloom profile, CSRF/state, private nonce, and a short expiry. Verify the official approval origin and authenticated Nuvio identity before saving any association.
- Disclose that Nuvio grants account-level access across profiles. Selecting one profile in AniBloom limits AniBloom's behavior, not the underlying token's powers. No history-only or third-party-scoped grant was confirmed.
- The observed seven-day lifetime is material. Prefer a session limited to the explicit batch workflow for an initial release, discarding refresh tokens and signing out afterward. A persistent Keep connected option would need separate, explicit scope approval, server-side encrypted token storage, rotation/revocation handling, and defined retention.
- Use local-scope sign-out; the default global sign-out could affect the user's other devices. Supabase access JWTs can remain valid until expiry after sign-out, so HTTP 204 does not prove immediate access-token invalidation. The probe discarded all token material; a product must avoid leaks through URLs, client storage, logs, or returned errors. See [Supabase sign-out semantics](https://supabase.com/docs/guides/auth/signout).
- Keep history data profile-scoped and limited to fields required for matching. Do not retrieve a full account backup, provider credentials, addon URLs, or unrelated profiles for ordinary history sync.

## Both requested batch directions

A profile page can offer **Nuvio → AniList** and **AniList → Nuvio** buttons backed by one explicit Nuvio connection. Each should open a direction-specific comparison and confirmation, then start a bounded, resumable job. These are user-initiated batches; continuous two-way synchronization is a separate feature.

| Direction | Evidence and proposed behavior |
| --- | --- |
| Nuvio → AniList | The real history read passed. Resolve current cloud watched records through verified episode mappings, compute consecutive progress and finished completions, and show AniList changes before applying. Preserve entries and progress when source coverage is missing or ambiguous. |
| AniList → Nuvio | The backend exposes additive `sync_push_watched_items` and targeted `sync_delete_watched_items`, scoped to the authenticated account and explicit profile. Map AniList progress to Nuvio's provider IDs and exact season/episode keys. Add only missing marks; preserve timestamps on unchanged marks. A later separately authorized episode 1 write/readback and Mac propagation test passed; large batches and immediate open-view refresh remain unverified. |

[Backend write/delete definitions](https://github.com/NuvioMedia/self-host/blob/30f156807ae77b2aec80b091b0d513841a25ab91/database/migrations/00000000000000_baseline.sql) show that both operations create watched delta events. Do not use account restore or replace-whole-library operations for these jobs.

Nuvio's [watched repository](https://github.com/NuvioMedia/NuvioDesktop/blob/bef1e9ee81907bdab2fbb50b30f3970f51b0c6e7/composeApp/src/commonMain/kotlin/com/nuvio/app/features/watched/WatchedRepository.kt) reads Nuvio Cloud through snapshot/delta sync when Nuvio Sync is the active watched source. Trakt, Simkl, or MDBList can supply a separate active source. Therefore writing Nuvio Cloud does not guarantee that a device currently showing another provider's watched state will display those marks. The batch preview must explain source selection rather than changing device settings silently.

Both directions require:

- One selected profile and one job direction, with explicit source/destination labels and a dry-run diff.
- Verified inverse episode mappings for AniList → Nuvio; franchise catalog identity alone cannot establish season/episode ordering. Ambiguous IDs, gaps, specials, and unknown totals remain held.
- An explicit option and per-title review for unwatch/progress reductions. Absence from a source list must not erase destination history. Preserve unrelated titles, scores, notes, and existing entry identity.
- Snapshot boundaries, per-profile job locking, source/job fingerprints, and current-state checks before apply/retry. Skip or re-preview records changed after the preview. Existing live watch/unwatch changes take precedence over imported work.
- No claim of atomic last-write-wins across both services: the reviewed external mutations have no cross-service compare-and-swap. Re-reading, skipping stale differences, and post-write verification reduce races; source deltas and callback receipt timestamps cannot simply be compared as one shared clock.
- Persisted checkpoints, rate limits, cancellation, and per-item outcomes for large histories. Do not place a full backfill into the 100 visible callback items or exceed the existing bounded retry queue.

The user subsequently authorized the controlled reverse-write test documented below. Product implementation still requires approval of the manual batch scope; no Connect Nuvio feature or profile-page batch controls have been added.


## Controlled AniList → Nuvio write test

The user explicitly authorized a Dragon Ball Z write test and restoration of its original watched state, then manually approved a fresh temporary Nuvio device connection. The temporary probe allowed mutations only for the primary profile, the verified Dragon Ball Z provider ID, season 1 episode 1. Other watched items, playback progress, library data, and AniList writes were outside its mutation allowlist. It included a timeout restoration safeguard and a private restoration backup without tokens.

Preflight confirmed AniList **Completed, 291/291**, with the existing list entry retained, and independently verified that Nuvio season 1 episode 1 maps to AniList episode 1. Nuvio Cloud initially returned **292 records** for the series; exactly one was the test episode. The native Mac client showed the episode watched and the series Watched badge.

| Stage | Observed result |
| --- | --- |
| Targeted setup unwatch | `sync_delete_watched_items` removed only season 1 episode 1. The immediate readback matched the original series snapshot with only that episode removed. A corresponding delete event was read from the delta feed. |
| Native propagation | The already open details view retained its cached watched mark. After quitting/reopening Nuvio and loading the primary profile, episode 1 displayed unwatched while adjacent episodes remained watched. |
| AniList-driven restoration | A fresh AniList read still showed Completed 291/291 and the same entry identity. That source state authorized the episode's watched mark. `sync_push_watched_items` restored it using the original episode title, type, keys, and watched timestamp. Fresh cloud readback verified the episode and exact original timestamp. |
| Native restored state | After another fresh app sync, episode 1 displayed Watched. The series action offered Mark as unwatched. Returning from details to the library showed the original series Watched badge. No native watched/unwatched mutation was used to obtain this result. |
| Final AniList verification | Still Completed 291/291, with no pending tracker updates for the test title. No AniList mutation was called by the test. |
| Session cleanup | Local-scope sign-out returned HTTP 204 and the probe exited successfully. Access/refresh tokens were never written to disk. |

### Series-summary reconciliation and refresh limits

The immediate episode-restoration snapshot contained 291 records rather than the original 292, so its full-record fingerprint did **not** match the initial snapshot. This must not be described as byte-for-byte restoration of every database record. The native client had refreshed while one episode was unwatched. Its [series reconciliation code](https://github.com/NuvioMedia/NuvioDesktop/blob/bef1e9ee81907bdab2fbb50b30f3970f51b0c6e7/composeApp/src/commonMain/kotlin/com/nuvio/app/features/watched/WatchedRepository.kt#L972) removes a stale whole-series marker when the series is incomplete, then marks a series watched when all main-season episodes are watched again. This is consistent with the observed record-count change and badge behavior. An exact field-level diff of that additional record was not captured, and a final full cloud snapshot after the native badge recalculation was not taken.

The explicitly requested user-facing watched state was restored: the test episode was watched with its original timestamp, the native whole-series watched badge returned, and AniList retained its original completion/progress. A batch implementation must account for Nuvio's episode marks and whole-series marker reconciliation, not assume that adding one missing episode immediately restores every summary record or cached badge.

The test establishes cloud write/delete support and native propagation after a fresh synchronization. It does **not** establish immediate live refresh in an already open details screen. Do not promise instant on-device batch results; verify native sync behavior further and show an appropriate refresh/reopen instruction if required.

The controlled probe and its restoration backup were disposable validation artifacts outside the repository. Only this investigation report and the handoff were updated in the repository. No application code or product configuration changed, so an application test-suite rerun was not required; the temporary probe passed a syntax check and the live checks above. Existing uncommitted product work and deployment/publication holds remain unchanged.
