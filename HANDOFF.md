# AniBloom development handoff

GitHub merge verified December 5, 2026, Manila time. The device-testing notes below date from November 24.

## Schedule release

GitHub confirmed `refs/heads/codex/english-subbed-schedules` at [415d3fc](https://github.com/AniBloomHQ/AniBloom/commit/415d3fcc1562f077ec940fe206a6ebdad2d64f95) in AniBloomHQ/AniBloom. [PR #585](https://github.com/AniBloomHQ/AniBloom/pull/585) was squash-merged into `main`. GitHub confirmed `refs/heads/main` at [b0b9ebb](https://github.com/AniBloomHQ/AniBloom/commit/b0b9ebbb1664e676c6dd6d450f6c1fb097280930). All five required PR checks passed. The mobile Chrome smoke test passed on retry following an intermittent setup-dialog close timeout. Post-merge [CI](https://github.com/AniBloomHQ/AniBloom/actions/runs/47454654521), [CodeQL](https://github.com/AniBloomHQ/AniBloom/actions/runs/47454654465), and the [secret scan](https://github.com/AniBloomHQ/AniBloom/actions/runs/47454654490) passed on main. The [controlled Vercel release](https://github.com/AniBloomHQ/AniBloom/actions/runs/47454654497) was skipped.

The scoped commit adds the optional English-subbed schedule for the two rolling three-day catalogs and bounds IDMapper and Anime Mapper response-body reads on cold builds. Public installs and profiles default to the original broadcast schedule. English-subbed requires the server-side `ANIMESCHEDULE_API_TOKEN`. The initial PR audit flagged the transitive cross-spawn dependency. The follow-up lockfile selects 7.1.2 within the existing range. The final head passed all 629 local tests and the production npm audit reported zero vulnerabilities. Live-data checks on the candidate returned 50 upcoming and 38 previous titles on broadcast, and 43 upcoming and 24 previous titles on English-subbed.

Local main was fast-forwarded to `b0b9ebb` after PR #585, preserving the profile, AniList, smart-catalog, and UI work. That work adds a seven-step setup, saved profile dashboard, imported AniList lists, rules-based catalogs, and lineup previews. The four-step wizard documented in the November baseline below describes the earlier release. Vercel deployment, production token configuration, and production verification remain on hold until limits refresh. The earlier production check returned HTTP 402 with `DEPLOYMENT_DISABLED` for both catalog routes.

## November 24 baseline

AniBloom is a Node.js ESM catalog addon for Nuvio. It serves AniList discovery catalogs and UUID-based profiles with selectable catalogs and anime title language. The next task is to verify on Nuvio TV, then Android, that each client refreshes an installed Redis-backed profile after an edit using the original manifest URL.

- Canonical repository is [AniBloomHQ/AniBloom](https://github.com/AniBloomHQ/AniBloom). The verified application baseline is [`d5f72de`](https://github.com/AniBloomHQ/AniBloom/commit/d5f72de39abdd18f4e3698b2f8d128040fc4ed64), the squash merge of [PR #583](https://github.com/AniBloomHQ/AniBloom/pull/583). [PR #582](https://github.com/AniBloomHQ/AniBloom/pull/582) added saved profiles and catalog previews.
- [`AGENTS.md`](AGENTS.md) records the handoff refresh procedure for future Codex pushes and merges. Recheck Git when starting a new session to see any documentation or application changes after the baseline.
- The handoff files were published in [PR #584](https://github.com/AniBloomHQ/AniBloom/pull/584). Local and GitHub `main` match at [`4db8af2`](https://github.com/AniBloomHQ/AniBloom/commit/4db8af2593579d6ede9557b2ca5af0ef65eb7e69). All five GitHub checks passed, and the [production release workflow was skipped](https://github.com/AniBloomHQ/AniBloom/actions/runs/45321967303). This post-merge note is a local handoff refresh.
- The Redis pilot was running on this Mac at [Configure](http://localhost:3017/configure) and [Sign in](http://localhost:3017/login). Both returned HTTP 200. Recheck listener and storage before using it in a new session. Keep AniBloom's preview on port 3017.
- Vercel deployment is on hold at the user's request. The [production release workflow was skipped](https://github.com/AniBloomHQ/AniBloom/actions/runs/45299014474) for the merge. The public Vercel manifest last returned HTTP 402 with `DEPLOYMENT_DISABLED`. Current hosted availability is unverified.

## Implementation

| Path | Responsibility |
| --- | --- |
| [`README.md`](README.md) | Installation, saved-profile workflow, and Redis pilot setup |
| [`api/home-selector.js`](api/home-selector.js) | Homepage setup dialog, default manifest action, and catalog cards |
| [`api/addon-profile.js`](api/addon-profile.js) | Create, login, edit, preview, and profile manifest and catalog routes |
| [`lib/addon-profile-store.js`](lib/addon-profile-store.js), [`lib/addon-profile-auth.js`](lib/addon-profile-auth.js) | Upstash and file-backed storage, password hashing, and scoped sessions |
| [`lib/addon-profile-page.js`](lib/addon-profile-page.js), [`assets/addon-profile.js`](assets/addon-profile.js), [`assets/addon-profile.css`](assets/addon-profile.css) | Shared profile wizard, step navigation, install layout, and profile styles |
| [`api/resolver-manifest.js`](api/resolver-manifest.js), [`api/catalog-source.js`](api/catalog-source.js), [`api/catalog-preview.js`](api/catalog-preview.js) | Manifest generation, AniList and ID-matching pipeline, and sample catalogs |
| [`scripts/dev-server.js`](scripts/dev-server.js) | Local preview, Redis pilot, and optional local annotation stylesheet hashes |
| [`vercel.json`](vercel.json), [`sync-version.yml`](.github/workflows/sync-version.yml) | Production routing and gated deployment workflow |

The public `/manifest.json` serves English titles and all nine catalogs. Profile creation and edits use the same four steps for language, catalogs, saving, and installation. Profiles offer English and Japanese. Existing Romaji profiles display English through their original URLs. Catalog previews and reordering are available during setup.

The public profile manifest is `/<UUID>/manifest.json`. Sign in at `/login` using the UUID and password, or open `/<UUID>/configure` and enter its password. Saving requires the password, keeps the UUID and manifest URL, and opens the separate install step. The manifest is shareable. Passwords are hashed, and sign-in uses a scoped session cookie. Normal Upstash profile records have no automatic expiry. The two disposable test profiles received explicit 10-minute cleanup TTLs.

The pilot reuses the existing `anibloom-production` Upstash Redis database on the free plan with eviction disabled. The preview reads and writes its own `anibloom:profile:v1:pilot:` namespace and listens on loopback. File-backed local profiles are in `.cache/addon-profiles`. Direct Nuvio install links use HTTPS. The local HTTP preview supplies the manifest URL for manual testing. The homepage's default install action from localhost points to the public manifest.

The initial catalog optimization and title-matching measurements are recorded in [`docs/empty-cache-catalog-results.md`](docs/empty-cache-catalog-results.md) and [`docs/identity-provider-audit.md`](docs/identity-provider-audit.md).

## Environment

- Node.js 20 or later, npm, and Git.
- Preview variables are `PORT`, `ANIBLOOM_PUBLIC_ORIGIN`, `ANIBLOOM_LOCAL_PROFILE_DIR`, and `ANIBLOOM_LOCAL_CACHE_FILE`.
- Redis pilot credential names are `ANIBLOOM_PROFILE_PILOT_REDIS_REST_URL` and `ANIBLOOM_PROFILE_PILOT_REDIS_REST_TOKEN`. Obtain access through the existing authorized connection if the process needs to be restarted. Hosted Redis uses `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
- `ANIBLOOM_DEV_PROFILE_STYLE_HASHES` allows exact Codex annotation stylesheet hashes for the loopback preview. Check the installed desktop app's overlay if annotation is unavailable after a restart or app update.

## Verified checks

- For PR #583, all 622 local tests and desktop and mobile Chrome smoke checks passed. GitHub passed Pull Request CI, Historical Secret Scan, and CodeQL.
- The shared wizard passed desktop and mobile create and edit checks, including keyboard step navigation, draft retention, password validation, and same-URL edits. The install layout was checked at widths down to 320 px.
- The real localhost Upstash pilot passed creation, editing, incorrect-password rejection, and fresh-session sign-in. Direct Redis readback confirmed the saved title style and catalog order.
- The latest refresh rehearsal used a single real Redis-backed profile. The TV sequence retrieved the changed Japanese manifest and the Android sequence retrieved the later English manifest. Both used the identical URL with `Cache-Control: no-store`, and removed catalog routes returned HTTP 404. Redis reported no TTL before the disposable profile's cleanup TTL was applied.

## Pending device validation

1. Confirm the TV is available. The Mac's ADB check found no connected devices or wireless debugging services, and no Android SDK emulator was configured. The user previously could not connect their TV through ADB. The latest request for TV readiness and permission to expose one disposable addon's read endpoints to the private LAN awaits a reply. The current preview remains loopback-only.
2. Start with **Nuvio TV** once a device and a reachable test manifest are available. Install the disposable profile once. Save a visible language and catalog change from localhost, then use **Refresh add-ons**. Verify that the refreshed catalog names and membership appear in Nuvio and that the installation still points to the original manifest URL.
3. Repeat with **Nuvio Android** after the TV check. Install once, make a second visible edit, use the installed add-on's refresh control, and verify the new state without reinstalling. Capture client versions and distinguish manifest fetch results from Home row rendering and client-specific row preferences.

The user approved testing with the existing Redis pilot, TV first and Android second. Real-device behavior remains unverified. LAN access is pending confirmation. Keep Vercel deployment on hold and preserve the current port and profile URLs.

## New session prompt

```text
Read AGENTS.md and HANDOFF.md. PR #585 is merged. Check GitHub main and the current profile-work PR status before continuing. Keep Vercel on hold until the user confirms limits have refreshed. When deployment resumes, configure the production server-side AnimeSchedule token and verify both three-day catalogs in broadcast and English-subbed modes.
```
