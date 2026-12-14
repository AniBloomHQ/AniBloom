# Nuvio watch/unwatch live verification

Verified December 12, 2026, approximately 6:41–6:55 PM Asia/Manila. Nuvio for Mac reported version/build **1.1.42**. The existing private AniBloom installation used the local preview on port 3017 and a real connected AniList account.

All 12 scenarios below passed using native Nuvio controls. Each outcome was checked against AniBloom's received activity and a fresh authenticated AniList read. The test title was **Super Dragon Ball Heroes**, initially Completed at 56/56. Its season 6 episode 1 maps to AniList episode 51.

| Scenario | Observed result |
| --- | --- |
| Mark one episode unwatched | S6 E1 reset Completed 56 to Watching 50. |
| Mark that episode watched | Progress advanced from Watching 50 to Watching 51. |
| Mark the whole series unwatched | Plan to Watch, progress 0. |
| Mark the whole series watched | Completed, progress 56. |
| Retry an episode unwatch after a missing mapping | AniList remained at 56 while queued, then automatically became Watching 50 after mapping restoration. |
| Retry an episode watch after a missing mapping | AniList remained at 50 while queued, then automatically advanced to Watching 51. |
| Retry an entire-series unwatch | AniList remained at 51 while queued, then automatically became Plan to Watch at 0. |
| Retry an entire-series watch | AniList remained at 0 while queued, then automatically became Completed at 56. |
| Newer episode watch beats an older queued unwatch | The old unwatch was marked superseded. Progress stayed at 51 after retries. |
| Newer episode unwatch beats an older queued watch | The old watch was marked superseded. Progress stayed at 0 after retries. |
| Newer entire-series watch beats an older queued unwatch | The old reset was marked superseded. The entry remained Completed at 56. |
| Newer entire-series unwatch beats an older queued watch | The old completion was marked superseded. The entry remained Plan to Watch at 0. |

The retry tests used a temporary local harness that hid only the test title's AniList mapping links. Restoring the original verified mapping data simulated an upstream mapping becoming available. Only the affected queued test items had their retry due time advanced; the harness scanned every two seconds instead of the normal one-minute local scan. This exercised the real scheduler and AniList writes without waiting for the normal one-hour mapping retry delay. The retry worker was not invoked manually. No replacement or invented episode mappings were supplied.

Four ordinary native actions were verified before enabling the harness. During the controlled tests, an additional 14 native library callbacks were recorded: six episode callbacks and eight entire-series callbacks. All 14 returned HTTP 200. Their actions, queue outcomes, and AniList states were correlated. A carousel navigation attempt opened a stream picker, which was immediately dismissed; no playback-completion result is claimed from that interaction.

The same AniList list-entry ID was present throughout the checks. At completion, Nuvio showed the series watched and AniList was restored to **Completed, 56/56**, with no test-title updates pending. The temporary fault and accelerated scheduler were removed, and the normal preview was restored on port 3017. Existing unrelated pending mapping activities were not cleared.

These checks cover manual watched/unwatched actions in this Mac client. Player-stop completion, other client platforms, and hosted scheduled execution were not retested here. Cross-provider ID supersession, restart recovery, and changes arriving during resolution have separate automated regression coverage. The hosted daily job remains undeployed.


## December 13 playback and library follow-up

The user updated Nuvio's existing AniBloom installation to the private combined manifest. Nuvio reported catalog, player, and library resources, and fresh native callbacks arrived at the local preview. The previous catalog-only installation had not produced tracking callbacks. No hosted deployment was involved.

Dragon Ball Z initially had the same existing AniList entry at Completed, 291/291. Native whole-series unwatch reset it to Plan to Watch at 0 for the playback checks.

| Native action | Received activity and fresh AniList read |
| --- | --- |
| Close episode 1 at 4:16 of 24:13, 17.64% | Below 90% completion; Plan to Watch remained at 0. |
| Pause episode 1 beyond 90% | Playback only; progress remained at 0. |
| Close episode 1 at 23:00 of 24:13, 94.95% | Synced Watching, episode 1; the original entry ID was preserved. |
| Add Spirited Away (2001), previously absent from AniList, to Nuvio's library | Added to Planning, progress 0; a new AniList entry was created. |
| Remove Spirited Away from Nuvio's library | The same AniList Planning entry remained at 0. Nuvio again offered Add to library. |
| Mark the entire Dragon Ball Z series unwatched after the completeness fix | Synced Plan to Watch, 0 episodes. |
| Mark the entire Dragon Ball Z series watched after the completeness fix | Synced Completed, 291 episodes. |

The restoration attempt exposed a generic completeness bug: IMDb metadata included 291 regular episodes and 10 unrelated season-zero extras, but the fallback compared all 301 records against AniList's regular episode total. The fallback now counts regular episodes. Specials still require explicit mapping coverage into an already identified AniList entry. Regression coverage verifies that unrelated extras neither block a valid regular-series total nor authorize completion when the regular episode total is insufficient.

After the fix and preview restart, the native series unwatch/watch cycle passed. Dragon Ball Z was restored to Completed at 291/291 in both clients, its original AniList entry was retained, and no Dragon Ball Z updates remained pending. Spirited Away was removed from Nuvio and intentionally remains Plan to Watch on AniList, matching the configured library-removal behavior. Automatic updates and saved-title planning stayed enabled.

These new checks verify player-stop completion and library callbacks on Nuvio for Mac 1.1.42 against real AniList data. They supplement the December 12 retry and newer-intent tests above; hosted cron and other client platforms remain unverified.
