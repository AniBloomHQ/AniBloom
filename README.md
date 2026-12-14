# AniBloom — Anime Discovery for Nuvio

<p align="center">
  <img src="assets/anibloom-icon.png" alt="AniBloom logo" width="128" />
</p>

[![Nuvio](https://img.shields.io/badge/Nuvio-addon-ff6f61.svg)](https://nuvio.tv)
[![Vercel](https://img.shields.io/badge/deployed_on-Vercel-black.svg?logo=vercel)](https://vercel.com)
[![Version](https://img.shields.io/badge/version-2.16.0-blue.svg)](https://github.com/AniBloomHQ/AniBloom/releases)

> Where anime blooms.

**AniBloom is a catalog addon for Nuvio with an optional private AniList tracker.** The default manifest includes **9 built-in catalogs** for seasonal anime and movies, episode schedules, and popularity-ranked discovery. Choose which rows to display using your Nuvio catalog controls.

[Create a profile](#saved-profiles) to choose English or Japanese titles, build smart catalogs and import your AniList lists. Browse inline poster previews, personalize your catalog rows and save them to one manifest URL.

The public deployment follows the latest authorized release.

[Install AniBloom](https://anibloom.vercel.app/manifest.json) · [Homepage](https://anibloom.vercel.app/) · [Support the addon](https://buymeacoffee.com/mark475) · [Releases](https://github.com/AniBloomHQ/AniBloom/releases)

## Features

- **Nine built-in catalogs** for upcoming and recently aired episodes, seasonal series and movies, and popular anime.
- **Protected profiles** created before catalog setup. Sign in with your profile UUID and password, copy your profile ID, and reopen your saved dashboard.
- **English or Japanese titles** for each profile, with original broadcast or English-subbed episode schedules when enabled on the server.
- **Up to six smart catalogs** with genre, release status, release date and minimum score rules. Sort by popularity, rating or newest releases.
- **AniList integration** for selected public or private anime lists, list refreshes and an optional completed-anime filter for built-in catalogs.
- **Inline poster previews** on the dashboard and setup review, with All, Series and Movies tabs, horizontal scrolling and manual retries.
- **Catalog personalization** with custom names, ordering, Home or Discover-only placement, and Undo during setup. Edits keep the same manifest URL.

The latest navigation and inline-preview updates are available in source and the local preview, with hosted deployment on hold.

## What AniBloom is

The default manifest includes these built-in catalogs.

- **Upcoming 3 days** — Anime with new episodes airing in the next 3 days.
- **Previous 3 days** — Anime that aired in the last 3 days.
- **Current Season** — Anime in the current season.
- **Current Season Movies** — Movies from the current season.
- **Previous Season** — Anime from the recently ended season.
- **Previous Season Movies** — Movies from the recently ended season.
- **Upcoming Season** — Anime from the next upcoming season.
- **Upcoming Season Movies** — Movies from the next upcoming season.
- **Top Anime of the Season** — Popular current-season anime using upstream popularity ordering.

**Finding Top Anime in Nuvio:** This is the **ninth catalog** in the manifest. Some Nuvio versions display only the first eight Home rows initially, so an installed addon can be working correctly even if Top Anime is not immediately visible. In Nuvio Web, open **Settings → Home** to enable or reorder the Top Anime row; on supported TV/mobile builds, look for Catalog Customization. Do not install a separate ranked/extended manifest: those are compatibility aliases of the same nine catalogs.

**Manage your Home rows in Nuvio:** In supported Nuvio Web clients, go to **Settings → Home** to show, hide, and reorder catalog rows. On supported TV/mobile clients, look for **Catalog Customization** or **Reorder Home Catalogs**. The exact menu may vary by platform/version; disabling a catalog on some clients may also make it unavailable to collections. Installing all nine catalogs may increase initial requests until unwanted rows are disabled, particularly for the ranked feed. AniBloom itself does not auto-fetch all nine from the homepage. [Nuvio Web settings documentation](https://orochibraru.com/nuvio-web/docs/profiles-and-settings).

Profile setup offers an **Episode schedule** choice for **Upcoming 3 days** and **Previous 3 days**. Original broadcast is the default for public installs and profiles. English-subbed uses scheduled English subtitle releases from [AnimeSchedule](https://animeschedule.net/). Only confirmed sub entries with a linked AniList title qualify. Each episode moves from upcoming to previous at its scheduled sub time. Switching the preference keeps the same manifest URL.

Set `ANIMESCHEDULE_API_TOKEN` on the server to enable English-subbed schedules. Use one AnimeSchedule application token per AniBloom instance. Users only choose a preference. The server shares timetable and title-ID lookups across profiles. For the local preview, load the Git-ignored `.env.animeschedule.local` alongside your existing preview environment (for example, with Node's `--env-file=.env.animeschedule.local` flag). [API registration](https://animeschedule.net/api/v3/documentation)

Existing `/extended` and `/ranked` manifest URLs remain supported as compatibility aliases and now return the same nine catalogs. Old installations may cache the two retired schedule rows. Refresh or remove/reinstall AniBloom after a future deployment. The former same-day and seven-day catalog URLs now return HTTP 404; no hidden endpoints remain.

## What AniBloom is not

AniBloom is not a streaming service, media host, or metadata provider. It does not host, store, stream, or distribute anime. It also does not provide detailed metadata such as descriptions, artwork, or episode information.

Install a separate compatible metadata provider in Nuvio to supply detailed title information and artwork. Examples include **ioametadata**, **Xperience**, and **BingeCat**.

### P1 discovery options

The six seasonal series/movie catalogs advertise a fixed selection of optional genres. When supported by the Nuvio client, selecting a genre filters AniList results before pagination; direct catalog requests can also include `genre=Action`. Unfiltered catalogs behave as before. Title searches support English, Romaji, Native and AniList synonym titles, including common accents and punctuation variations. AniList still controls the upstream search candidate set.

**Resource considerations:** The default manifest now advertises all nine catalogs. A disabled Home row typically avoids its regular Home requests in supported clients, but that behavior is client-specific and does not prevent an initial fetch or usage elsewhere. The retained rolling three-day schedule feeds are bounded to eight AniList schedule pages, so busy periods may be incomplete. The ranked catalog uses one upstream page per request before identity resolution. We have **not measured** the increased live Vercel CPU or AniList request volume for this default change.

### BetterPosters catalog artwork (automatic; pending deployment)

**BetterPosters is the default** for catalog titles with a resolved compatible poster ID. The default install and saved profiles use English poster labels. Titles without a compatible poster ID keep their original high-resolution AniList cover. Catalog artwork is separate from metadata-provider details. If a BetterPosters image URL fails later, recovery depends on the Nuvio client; AniBloom cannot verify the remote image without extra server traffic.

The visual options follow the BetterPosters defaults: trend tags **on**, genre **on**, rating **on** (average source), quality tags **off**, and age-rating tags **off**. More URL variants are supported internally but not exposed as public install configuration. Images are fetched directly by Nuvio, without a Vercel image proxy or new server-side API calls.

Existing historical poster-provider manifest paths and explicit catalog artwork parameters remain accepted for old installations, but new installs only need the normal manifests. [BetterPosters behavior and limitations](docs/p2-enhancements.md).

## Installation

1. Open the AniBloom [homepage](https://anibloom.vercel.app/).
2. Select **Add to Nuvio**, then **Start setup** → **Install default manifest** to open the Nuvio app.

If the app does not open, use **Open manifest URL for manual setup** and paste the URL into Nuvio.

```text
https://anibloom.vercel.app/manifest.json
```

### Guided setup and website previews (development)

Select **Start setup** in the homepage’s **Get started** section to install the
default manifest or sign in. The sign-in page offers **Log in** and **Create user**. If you’re already signed in,
**View profile** opens your dashboard. On a local HTTP preview, **Install
default manifest** opens the public HTTPS addon in Nuvio. Use **Open local manifest
URL for manual setup** to test the local addon.

**Explore catalogs.** The homepage groups discovery into **Built-in (9)**, **Smart catalogs** and **AniList lists** tabs. Built-in catalogs offer public previews. The other tabs explain profile features and link to setup, or to the relevant step when signed in.

**Homepage previews.** Select any built-in catalog card to open a poster-and-title preview. A preview uses a
prepared catalog when available; otherwise it requests one AniList discovery
page and skips provider-ID mapping. It displays up to 12 titles and reuses successful
responses in the current page for 60 seconds.
There is no catalog prefetch, pagination, polling, or automatic retry. Closing
the dialog cancels an unfinished request; temporary errors offer a manual retry
that respects `Retry-After`. External posters load directly in the browser;
failed or invalid images show a placeholder. Discovery previews use original
AniList covers, so enhanced artwork in Nuvio can differ. Without JavaScript or dialog
support, catalog links retain their original JSON destination.

**Profile previews.** The dashboard has a **Profile configuration** tab for profile details and a **Catalogs** tab for the saved lineup, and an **AniBloom Tracker** tab for sync activity. The dashboard and Review Catalogs step show poster rows inline. All, Series and Movies tabs filter the selected catalogs while preserving their saved order. Each row loads up to 12 sample titles as it approaches the viewport. Loaded samples remain available while switching tabs on the page. Failed requests offer a manual retry that respects `Retry-After`.

These interface changes are included in source. Hosted deployment is on hold.
For a local instance whose manifests should also point locally, run:

```bash
PORT=3017 ANIBLOOM_PUBLIC_ORIGIN=http://localhost:3017 npm run dev
```

Open `http://localhost:3017`. A localhost manifest URL works only on the
same computer. For another device, configure a reachable LAN or HTTPS origin as
described below; local HTTP installation depends on the Nuvio client.

The dev server allows the known Codex browser annotation styles on profile pages
served on the configured loopback origin. If a Codex update changes those styles,
set `ANIBLOOM_DEV_PROFILE_STYLE_HASHES` to the new `sha256-…` values separated by
spaces and restart the preview. Set it to an empty string to disable the allowance.

The local server also enables prepared-page persistence, verified identity reuse,
compact provider lookup caching, and bounded catalog builds. See the
[fast local catalog pipeline](docs/fast-local-catalogs.md) for behavior and limits.
The [identity provider audit](docs/identity-provider-audit.md) records the latest
matching fixes, live correctness checks, timings and remaining optimization work.
The [shared provider cache comparison](docs/shared-provider-cache-results.md)
measures fresh-process rebuilds with the new Anime Mapper and positive Kitsu
caches. The [workflow cost audit](docs/workflow-cost-audit.md) identifies which
manual checks contact the hosted addon and how to reduce those requests.
The [first empty-cache catalog comparison](docs/empty-cache-catalog-results.md)
measures the latest cold-load changes. Set `ANIBLOOM_LOCAL_CACHE_FILE` to a new
filename to test with isolated empty storage; the default cache file is retained.

### Saved profiles

Choose **Start setup → Sign in → Create user** to begin profile setup, or open `/configure` directly. Returning users can log in at `/login` with their profile UUID and password. An unfinished profile reopens setup. A finished profile opens its dashboard.

1. **Protect Profile.** Set and confirm a password of at least 12 characters. AniBloom creates the profile immediately and shows its UUID on the language step. Use **Copy profile ID** to keep the UUID with your password. The profile ID is also available on the dashboard and install page. Password recovery is unavailable.
2. **Select Language.** Choose English or Japanese for anime titles and catalog names. Japanese prefers the original AniList title. Existing Romaji profiles use English at the same UUID.
3. **Select Built-in Catalogs.** Choose from the nine built-in catalogs. Start with **All 9**, **Seasonal Series**, or **Movies Only**, then adjust the selection. Use **Preview** to see sample titles in the selected language.
4. **Create Smart Catalogs.** Build rule-based catalogs. Use **Preview** beside any saved draft row to see matches, or **Edit** to change its rules in a modal. If you already selected a built-in catalog, you can select **Next** to skip this step.
5. **Integrate AniList.** When AniList sign-in is enabled, choose **Connect AniList** and approve access. You’ll return to Step 5 with your title language, built-in selections, and smart catalogs intact. Search by list name or turn on **Selected only** to check your picks.
6. **Review Catalogs.** Check the title language, catalog count, and episode schedule in the summary. Arrange built-in, AniList, and smart catalogs in manifest order. Rename a row, remove it, or set it to **Discover only** to keep it off Home by default in supported Nuvio clients. **Undo** reverses your latest catalog edit. Poster previews appear inline below each catalog. Use **All**, **Series**, or **Movies** to filter the lineup. Select **All** to reorder the complete lineup. Previews load as rows approach the viewport and keep loaded samples while you switch tabs. Each row offers a manual retry when loading fails.
7. **Install Addon.** Choose **Check manifest** to verify that the link opens from this browser and see the catalog count. Choose **Install in Nuvio** on HTTPS or copy the `/<UUID>/manifest.json` URL for manual installation. Open the guide for Nuvio TV or Android for help installing or refreshing it. A localhost URL works only on the device running AniBloom.

When AniList is connected, **Step 6: Integrate Nuvio** is added for optional account linking and previewed batch sync; Review Catalogs becomes Step 7 and Install Addon becomes Step 8. Without AniList, setup keeps its seven steps. Nuvio linking and batches use the same controls as the dashboard and keep unsaved catalog choices in place.

The profile dashboard shows your saved title language, episode schedule, AniList connection and catalog lineup. Use **Edit profile** to change your settings or **Install addon** to reopen your manifest link.

The **Nuvio Sync** tab, visible beside **AniBloom Tracker** when AniList is connected, provides **Connect Nuvio**, profile selection, and manual **Nuvio → AniList sync** / **AniList → Nuvio sync**. Approve the connection on Nuvio’s official site. Every batch shows a preview before applying; additive sync is the default, and progress reductions require explicit confirmation. Newer activity invalidates stale work. Preview buttons show loading feedback; applying shows percentage progress, current anime and a completion summary. **Resume applying** rebuilds a stopped preview and continues unchanged remaining proposals; new/different changes need review. Nuvio receives exact episode marks; refresh/reopen the app and open series details to refresh its Watched badge. The installed addon URL stays stable. See [Nuvio batch sync](docs/nuvio-batch-sync.md) for permissions, encrypted-session retention, matching rules, limits and verification status.

Use **Home** and **Profile** in the profile-page header to move between pages. **Buy me a coffee** opens the configured support page. On larger screens, Configure places the steps in a sidebar and shows a review panel beside the settings.

Click a step in the progress navigation once the required fields in earlier steps are complete. On phones, **Back** and **Next** stay within reach while you scroll the wizard. If you reload while creating a profile, use **Resume setup** to recover recent choices in the same tab or **Start fresh** to clear the draft. In **Review Catalogs**, select **Save profile** or **Save changes**, then confirm with your password to open **Install Addon**. Later catalog edits keep the same manifest URL.

Poster labels stay English. The public `/manifest.json` and legacy language aliases serve English titles with all nine catalogs.

#### Smart catalogs

Create up to six rule-based rows per profile without connecting an AniList account. Choose series or movies, then optionally filter by genre, release status, release date, and minimum AniList score. Choose a sort order, preview matches, and select **Use this catalog** to add the row. Results change as titles match the rules. Nuvio’s own Home settings can also affect which rows appear.

Smart catalogs and imported AniList lists group linked seasons, cours, and numbered or subtitled installments into a single card per series. Explicitly titled bonus episodes can join their verified parent series. The card uses the main series title and AniList cover when available. Its position follows the first matching installment in the smart catalog sort or AniList list order.

#### Automatic AniList updates from Nuvio

In **Configure → Step 5 (Integrate AniList)**, connect AniList and choose **Enable automatic AniList updates**. Finish setup and install the **one private AniBloom manifest URL** from **Install Addon**. It serves your selected catalogs and receives playback and library events. A TV or phone needs an address it can reach. If you previously installed the catalog and tracker separately, replace those installs with the combined URL. Later catalog edits keep the same combined URL. The earlier shareable catalog URL continues to serve catalogs only. Open the **AniBloom Tracker** tab on your profile to review activity, inspect pending updates and confirm or cancel a manual retry, or disable tracking. Step 5 uses inline checkboxes for automatic updates and Plan to Watch. Tracking changes apply immediately and preserve unsaved configuration edits.

A playback stop at 90% or higher or a manual watched mark advances consecutive, verified episodes on AniList. Finishing a known final episode of a finished installment marks it Completed. The tracker holds episode gaps and reports ambiguous matches. Playback updates preserve paused, dropped and rewatching entries. Explicitly marking a whole series watched completes its verified, finished AniList entries and sets their full episode counts, including specials explicitly mapped into the same entry. Marking the series unwatched resets those entries to Plan to Watch with zero progress. Unwatching an individual episode rolls progress back to the preceding episode when it was already counted. Scores and notes stay attached. If an episode mapping is missing, AniBloom checks the metadata source for verified episode identity records, or follows one explicit provider episode range to AniList. A newer independent episode record can supplement an incomplete range when the anime identity and the exact episode ID, or title and air date, agree. It preserves episode offsets. Different seasonal numbering and grouped-series history can be reconciled when independent episode identities agree. A grouped series is checked episode by episode rather than assuming every season belongs to one installment. Conflicting or ambiguous evidence remains unresolved. Enable **Add new saved titles to Plan to Watch** to sync library additions. For provider series bookmarks the tracker resolves season 1 episode 1. Nuvio sends callbacks on a best-effort basis.

**Refresh activity** shows anime names, seasons, episodes and confirmed results in a table with 10 activities per desktop page. At phone and tablet widths up to 800px, rows become labeled cards and scrolling reveals 10 more activities at a time, ending with **End** after the last saved item. A floating **Back to top** control is available on all website pages after scrolling down; it uses an arrow-only circle on narrow screens and a labeled pill on desktop. Missing or incomplete mappings stay pending and are checked again after an hour. Retained failures from the earlier tracker are recovered automatically. Newer watch/unwatch changes take priority over older retries, including verified alternate IDs for the same installment. **Retry pending updates** checks immediately. A revoked AniList token pauses retries until reconnection. Removing a title from Nuvio's library preserves its AniList entry and progress. The service stores the latest 100 activity items and up to 500 outstanding items per installation. While work is pending, it also retains up to 500 recent change records to protect newer intent. A retry is retired before the history needed to protect it expires. Disabling automatic updates clears these records and ignores new playback and library callbacks. The combined manifest URL stays the same and continues serving catalogs. Re-enabling resumes updates through that installed URL. Disconnecting or replacing AniList also revokes the tracker.

The local preview scans for due work every minute, including after a restart. The hosted daily retry job is declared in `vercel.json` at `/api/tracker-retries`, covering up to 25 due profiles per invocation. Set `CRON_SECRET` to a random secret before deploying it. The endpoint requires `Authorization: Bearer <CRON_SECRET>`. Active callbacks and signed-in profile visits also resume due work. Scheduled checks reload mapping data at most hourly. Hosted scheduling requires a production deployment, which remains on hold.

#### AniList catalogs

- Connect your own AniList account to import anime lists, including lists on a private profile. **Refresh lists** shows when the fetch succeeded and any additions, removals, or changes since the lists shown in the wizard were loaded. Use **Preview** to sample a list before selecting it.
- A list with one media type keeps its AniList name. A mixed list appears as two catalogs, such as **Watching (Series)** and **Watching (Movies)**. AniBloom imports anime only.
- Anyone with your saved manifest URL can see the titles in the AniList lists you include, including private entries. Uncheck a list and save to remove it, or use **Disconnect AniList** to remove all imported catalogs.
- Enable **Hide completed anime in built-in catalogs** to filter titles you’ve marked completed on AniList. The filter applies to your profile’s built-in catalogs and their previews while the selected AniList connection is active. AniList imports keep their own list contents.
- From **Install Addon**, select **Integrate AniList** in the progress bar to return to your lists. If a list gains or loses a media type, use **Refresh lists**, save, and refresh the add-on in Nuvio.

#### Enable AniList sign-in on your instance

Register an application in [AniList developer settings](https://anilist.co/settings/developer). Its redirect URL must be the configured `ANIBLOOM_PUBLIC_ORIGIN` followed by `/anilist/callback`. The local preview uses `http://localhost:3017/anilist/callback` when the origin is `http://localhost:3017`. Configure `ANILIST_CLIENT_ID`, `ANILIST_CLIENT_SECRET`, and `ANIBLOOM_ANILIST_ENCRYPTION_KEY` on the server. Generate the encryption key with `openssl rand -hex 32` and keep it stable across restarts. Use HTTPS for hosted instances. If you change the encryption key or the AniList authorization expires, users need to reconnect and choose their lists again.

AniBloom encrypts AniList access tokens and uses them to read anime lists and to save progress when automatic tracking is enabled. AniList grants broad tokens and does not issue refresh tokens. List memberships are cached in server memory for up to five minutes. Discovery catalogs stay available in your saved manifest on the same URL.

#### Use your saved profile in Nuvio

- **Nuvio TV:** Add the manifest URL on the TV. Use the profile's configuration link on your phone to edit it, then use **Refresh add-ons** on TV to request the updated manifest.
- **Nuvio Android:** Use **Configure** on the installed add-on to open the profile's sign-in page. After saving, refresh the add-on if catalog changes aren't visible.

Nuvio may keep its own Home row order or visibility settings. Check those if the downloaded manifest has updated but the Home screen still looks the same.

For local development, profile records are stored in `.cache/addon-profiles`. Set `ANIBLOOM_LOCAL_PROFILE_DIR` to choose a different directory. For a hosted instance, set `ANIBLOOM_PUBLIC_ORIGIN` to the HTTPS origin where users open Configure and supply the existing server-side `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` settings (the legacy KV-prefixed names are also supported). Hosted profiles use a separate key namespace for each Vercel environment and have no automatic expiry. The default install is available without profile storage.

To run the local profile pilot against Upstash, provide its REST URL and write token through the server environment as `ANIBLOOM_PROFILE_PILOT_REDIS_REST_URL` and `ANIBLOOM_PROFILE_PILOT_REDIS_REST_TOKEN`. Set `ANIBLOOM_PUBLIC_ORIGIN` to your localhost origin. The pilot listens on loopback and keeps its profiles and edit counters under `anibloom:profile:v1:pilot:`. It does not import local files or use these two settings for catalog caching or catalog rate limiting. Use a Redis instance with eviction disabled for saved profiles.

## Self-hosting

You can run your own AniBloom instance instead of using the public deployment. The project supports local development with its included Node.js preview server and deployment to your own Vercel project.

### Requirements

- Node.js 20 or newer
- npm
- Git

### Option 1: Run locally

1. Clone the repository and enter the project directory:

   ```bash
   git clone https://github.com/AniBloomHQ/AniBloom.git
   cd AniBloom
   ```

2. Install the project dependencies:

   ```bash
   npm install
   ```

3. Start the local server:

   ```bash
   npm run dev
   ```

   The server listens on port `3000` by default. Open [http://localhost:3000](http://localhost:3000) to view the homepage.

   To use a different port, set the `PORT` environment variable before starting the server. For example:

   ```bash
   PORT=8080 npm run dev
   ```

4. Use your local manifest URL in Nuvio:

   ```text
   http://localhost:3000/manifest.json
   ```

   If Nuvio runs on a different device, `localhost` refers to that device—not the computer hosting AniBloom. In that case, use the host computer's reachable LAN address and ensure its firewall allows the chosen port. Only expose the server to networks you trust.

**Public origin for self-hosting:** The official public URLs remain the default. To advertise your own HTTPS domain consistently in the manifest logo, catalog cards, and Nuvio install links, configure the **non-secret** environment variable `ANIBLOOM_PUBLIC_ORIGIN` to the origin only (e.g. `https://anime.example.org`). Do not include a path, credentials, query, fragment or private token. Invalid values are rejected at startup rather than silently generating incorrect or unsafe links. Local development may use private HTTP addresses such as `http://localhost:3000` or `http://192.168.1.12:3000` only outside Vercel/production; public deployments require HTTPS. The request `Host` header is never used to choose the advertised origin. If using a local HTTP address, Nuvio's remote-device/HTTPS restrictions may require manual installation or a proper HTTPS reverse proxy. See [P1 validation and self-hosting guidance](docs/p1-validation.md).

The local preview server implements the homepage, manifest, version, catalog, and static asset routes. It is intended for local use and development; use the Vercel deployment option below for a public, serverless instance.

### Option 2: Deploy to your own Vercel project

1. Create or sign in to a [Vercel account](https://vercel.com/signup).
2. Install the Vercel CLI:

   ```bash
   npm install --global vercel
   ```

3. Clone the repository if you have not already, then open its directory:

   ```bash
   git clone https://github.com/AniBloomHQ/AniBloom.git
   cd AniBloom
   ```

4. Link the local project to a new Vercel project and follow the prompts:

   ```bash
   vercel link
   ```

   Choose or create the Vercel project you want to use. Keep the project root directory set to the repository root. AniBloom uses the included `vercel.json` rewrites and `api/` serverless functions; do not set a separate output directory.

5. Deploy a preview to verify the setup:

   ```bash
   vercel
   ```

6. When the preview works, deploy to production:

   ```bash
   vercel --prod
   ```

7. Copy your deployment's manifest URL into Nuvio:

   ```text
   https://YOUR-VERCEL-DOMAIN/manifest.json
   ```

   Replace `YOUR-VERCEL-DOMAIN` with the domain assigned to your Vercel project or a custom domain you have configured.

### Optional environment variable

Set `DONATION_URL` in your Vercel project's environment variables to configure the homepage's **Support development** link. The value must be an HTTPS URL. If it is missing or invalid, the homepage falls back to `https://buymeacoffee.com/mark475`. Configure the variable separately for each environment where you want a custom destination.

Vercel may ask you to confirm project settings during the first deployment. Use the repository root, Node.js 20 or newer, and no custom build or output directory unless Vercel's current project setup specifically requires otherwise. Review your own Vercel plan's function, bandwidth, and usage limits; those limits and any associated costs are controlled by your account.

### Keeping your instance updated

To update your self-hosted copy, pull the latest changes from the repository:

```bash
git pull
npm install
```

For a local instance, restart the server after updating. For Vercel, run `vercel --prod` again from the linked project directory after pulling the changes.

## Support the public instance

The public AniBloom instance is currently hosted on Vercel's **Hobby plan**. Its resource and usage limits may affect response times or availability during periods of higher traffic.

If community donations become sufficient, I may move the public instance to a higher Vercel plan for more generous resource and usage limits. An upgrade may help accommodate more traffic, although it cannot guarantee faster responses in every situation.

If AniBloom is useful to you, you can support its ongoing maintenance and hosting through [Buy Me a Coffee](https://buymeacoffee.com/mark475). Donations are optional. You can also use the self-hosting instructions above and run your own instance.

## Privacy and operations

- [Public privacy and service-data disclosure](https://anibloom.vercel.app/privacy.html)
- [Operational incident-response runbook](docs/operations-incident-response.md)
- [Catalog upstream resilience](docs/catalog-resilience.md)

## Development

AniBloom is a JavaScript serverless addon deployed on Vercel.

- **Production:** `v2.15.0`
- **Development:** `v2.16.0`

Run the automated test suite:

```bash
npm install
npm test
```

## License

AniBloom is licensed under the MIT License. See [LICENSE](LICENSE).
