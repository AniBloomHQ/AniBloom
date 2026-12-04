# AniBloom — Anime Discovery for Nuvio

<p align="center">
  <img src="assets/anibloom-icon.png" alt="AniBloom logo" width="128" />
</p>

[![Nuvio](https://img.shields.io/badge/Nuvio-addon-ff6f61.svg)](https://nuvio.tv)
[![Vercel](https://img.shields.io/badge/deployed_on-Vercel-black.svg?logo=vercel)](https://vercel.com)
[![Version](https://img.shields.io/badge/version-2.16.0-blue.svg)](https://github.com/AniBloomHQ/AniBloom/releases)

> Where anime blooms.

**AniBloom is a catalog-only addon for Nuvio.** It advertises all **nine supported catalogs** through one default manifest, including seasonal anime and movies, episode schedules, and popularity-ranked discovery. Choose which rows to display using your Nuvio catalog controls. This is development code: production remains on the last deployed version until a separately authorized release.

[Install AniBloom](https://anibloom.vercel.app/manifest.json) · [Homepage](https://anibloom.vercel.app/) · [Support the addon](https://buymeacoffee.com/mark475) · [Releases](https://github.com/AniBloomHQ/AniBloom/releases)

## What AniBloom is

AniBloom advertises these nine catalogs through one manifest:

- **Upcoming 3 days** — Anime with new episodes airing in the next 3 days.
- **Previous 3 days** — Anime that aired in the last 3 days.
- **Current Season** — Anime in the current season.
- **Current Season Movies** — Movies from the current season.
- **Previous Season** — Anime from the recently ended season.
- **Previous Season Movies** — Movies from the recently ended season.
- **Upcoming Season** — Anime from the next upcoming season.
- **Upcoming Season Movies** — Movies from the next upcoming season.

One additional ranked catalog is included in the **original** manifest:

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

Select **Start setup** in the homepage's **Get started** section to open the
default English installation in Nuvio, configure a profile, or sign in to a saved
profile. On a local HTTP preview, **Install default manifest** opens the public
HTTPS addon in Nuvio. Use **Open local manifest URL for manual setup** to test
the local addon.

Select any catalog card to open a poster-and-title preview. A preview uses a
prepared catalog when available; otherwise it requests one AniList discovery
page and skips provider-ID mapping. It displays up to 12 titles and reuses successful
responses in the current page for 60 seconds.
There is no catalog prefetch, pagination, polling, or automatic retry. Closing
the dialog cancels an unfinished request; temporary errors offer a manual retry
that respects `Retry-After`. External posters load directly in the browser;
failed or invalid images show a placeholder. Discovery previews use original
AniList covers, so enhanced artwork in Nuvio can differ. Without JavaScript or dialog
support, catalog links retain their original JSON destination.

These homepage changes are available in local source until separately released.
For a local instance whose manifests should also point locally, run:

```bash
ANIBLOOM_PUBLIC_ORIGIN=http://localhost:3000 npm run dev
```

Open `http://localhost:3000`. A localhost manifest URL works only on the
same computer. For another device, configure a reachable LAN or HTTPS origin as
described below; local HTTP installation depends on the Nuvio client.

If Codex browser annotations are blocked on local profile pages, the dev server
accepts the browser's exact CSP stylesheet hashes in
`ANIBLOOM_DEV_PROFILE_STYLE_HASHES` as a space-separated list of `sha256-…` values.
The hashes apply to profile HTML served on the configured loopback origin.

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

Choose **Configure a profile** in **Start setup** or visit `/configure`. To edit a saved profile, sign in from `/login` with its UUID and password or open its `/<UUID>/configure` page. Both use the same four steps:

1. **Select Language.** Choose English or Japanese for anime titles and catalog names. Japanese prefers the original AniList title. Existing Romaji profiles use English at the same UUID.
2. **Select Catalog.** Select and order at least one of the nine catalogs. Use **Preview** to see up to 12 sample titles in the selected language, including for unchecked catalogs.
3. **Save Profile.** Create a password for a new profile or confirm changes with the existing password. Keep it somewhere safe because there is no password recovery. Edits keep the same UUID and manifest URL.
4. **Install Addon.** Choose **Install in Nuvio** on HTTPS or copy the `/<UUID>/manifest.json` URL for manual installation. Anyone with the URL can use the profile. If it is already installed, refresh it in Nuvio to load the saved changes.

Click a step in the progress bar once the required fields in earlier steps are complete. Clicking **Install Addon** from the form saves the profile first and opens the install page after the password check.

Poster labels stay English. The public `/manifest.json` and legacy language aliases serve English titles with all nine catalogs.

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
