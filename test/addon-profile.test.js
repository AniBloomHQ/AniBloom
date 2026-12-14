import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAddonProfileHandler } from "../api/addon-profile.js";
import { renderTracker } from "../lib/addon-profile-page.js";
import renderHome from "../api/home-selector.js";
import { syncTracker, trackerInstallUrl } from "../lib/nuvio-tracker.js";
import { createAniListClient } from "../lib/anilist-profile.js";
import { createCatalogPreviewHandler } from "../api/catalog-preview.js";
import { getSeasonInfo } from "../lib/catalog-config.js";
import { catalogResponseCacheKey, setCatalogRuntimeCacheForTests } from "../lib/catalog-runtime-cache.js";
import { createHostedProfileStore, createLocalProfileStore } from "../lib/addon-profile-store.js";

const origin = "https://anibloom.example";
const password = "test-only-passphrase";
const initial = { titleStyle: "native", catalog: ["top_season", "current_season"] };
const updated = { titleStyle: "english", catalog: ["current_season", "previous_season_movies"] };

function request(path, { form, cookie, from = origin, method } = {}) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(form || {})) {
    for (const part of Array.isArray(value) ? value : [value]) body.append(key, part);
  }
  return new Request(origin + path, {
    method: method || (form ? "POST" : "GET"),
    headers: { ...(form ? { origin: from } : {}), ...(cookie ? { cookie } : {}) },
    body: form ? body : undefined,
  });
}

async function createProfile(handler, settings = initial) {
  const response = await handler(request("/configure", {
    form: { action: "create", ...settings, password, confirmation: password },
  }));
  assert.equal(response.status, 303);
  const destination = response.headers.get("location");
  const path = destination.split("?")[0];
  assert.match(path, /^\/[a-f0-9-]{36}\/configure$/);
  const cookie = response.headers.get("set-cookie");
  assert.match(cookie, new RegExp("Path=" + path + ";"));
  assert.match(cookie, /HttpOnly; SameSite=Lax; Secure/);
  return { configurePath: path, manifestPath: path.replace("/configure", "/manifest.json"), cookie: cookie.split(";")[0], id: path.split("/")[1] };
}

test("protecting a profile creates a usable login before choosing catalogs", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-protect-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const handler = createAddonProfileHandler({ origin, store });
  const loginPage = await (await handler(request("/login"))).text();
  assert.match(loginPage, />Log in<\/button>/);
  assert.match(loginPage, /href="\/configure">Create user</);

  const form = { action: "protect", password, confirmation: password };
  const gate = await handler(request("/configure?step=6"));
  const firstPage = await gate.text();
  assert.match(firstPage, /Step 1 of 7/);
  assert.doesNotMatch(firstPage, /data-profile-wizard|name="catalog"/);
  assert.equal((await handler(request("/configure", { form, from: "https://example.invalid" }))).status, 403);
  const mismatch = await handler(request("/configure", { form: { ...form, confirmation: "different" } }));
  assert.equal(mismatch.status, 400);
  assert.deepEqual(mismatch.headers.getSetCookie(), []);

  const created = await handler(request("/configure", { form }));
  assert.equal(created.status, 303);
  const destination = created.headers.get("location");
  assert.match(destination, /^\/[a-f0-9-]{36}\/configure\?step=2$/);
  const [path] = destination.split("?");
  const id = path.split("/")[1];
  const profile = await store.get(id);
  assert.equal(profile.setupPending, true);
  assert.equal(profile.catalogIds.length, 9);
  assert.doesNotMatch(JSON.stringify(profile), /test-only-passphrase/);

  const login = await handler(request("/login", { form: { action: "login", profileId: id, password } }));
  assert.equal(login.headers.get("location"), destination);
  const cookie = login.headers.getSetCookie()[0].split(";")[0];
  const editor = await (await handler(request(destination, { cookie }))).text();
  assert.match(editor, /data-start-step="2" data-setup-pending/);
  assert.ok(editor.includes(id));
  assert.match(editor, /id="save-confirmation"/);
  const save = { action: "save", ...initial };
  assert.equal((await handler(request(path, { form: save }))).status, 401);
  assert.equal((await handler(request(path, { form: save, cookie, from: "https://example.invalid" }))).status, 403);
  assert.equal((await handler(request(path, { form: save, cookie }))).status, 401);
  assert.equal((await store.get(id)).setupPending, true);
  const saved = await handler(request(path, { form: { ...save, password }, cookie }));
  assert.equal(saved.headers.get("location"), path + "?saved=1");
  assert.equal((await store.get(id)).setupPending, undefined);
  const install = await (await handler(request(path + "?saved=1", { cookie }))).text();
  assert.match(install, /data-summary-language>Japanese</);
  assert.match(install, /data-summary-count>2</);
  assert.match(install, /data-copy-profile-id/);
  const manifest = await (await handler(request(`/${id}/manifest.json`))).json();
  assert.deepEqual(manifest.catalogs.map(row => row.id), initial.catalog);
  assert.equal((await handler(request(path, { form: { ...save, setupPending: "true" }, cookie }))).status, 401);
});

test("custom catalog names update a shareable manifest without changing IDs or routes", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-catalog-names-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const handler = createAddonProfileHandler({ origin, store: createLocalProfileStore(directory),
    serveCatalog: async () => Response.json({ metas: [] }) });
  const catalogNames = JSON.stringify([["current_season", "  <Now & Next>  "], ["upcoming_season", "Unselected"]]);
  const { configurePath, manifestPath, id, cookie } = await createProfile(handler, { ...initial, catalogNames });
  const readCatalogs = async () => (await (await handler(request(manifestPath))).json()).catalogs;
  const catalogs = await readCatalogs();
  assert.deepEqual(catalogs.map(catalog => catalog.id), initial.catalog);
  assert.equal(catalogs[1].name, "<Now & Next>");
  assert.equal((await handler(request(`/${id}/catalog/series/current_season.json`))).status, 200);
  const reviewPage = await (await handler(request(configurePath + "?step=6", { cookie }))).text();
  assert.match(reviewPage, /data-review-changes="[^"]*&lt;Now &amp; Next&gt;/);
  assert.doesNotMatch(reviewPage, /<Now & Next>|Unselected/);

  const update = (names, session = cookie) => handler(request(configurePath, {
    cookie: session, form: { action: "save", ...updated, password, ...(names !== undefined && { catalogNames: names }) },
  }));
  for (const names of ["invalid JSON", '[["current_season",""]]', '[["current_season","one"],["current_season","two"]]']) {
    const response = await update(names);
    assert.equal(response.status, 400);
    assert.match(await response.text(), /data-start-step="6"/);
  }
  assert.equal((await update("[]", "")).status, 401);
  assert.equal((await update(undefined)).status, 303);
  assert.equal((await readCatalogs())[0].name, "<Now & Next>");
  assert.equal((await update("[]")).status, 303);
  assert.notEqual((await readCatalogs())[0].name, "<Now & Next>");
});

test("smart catalogs preview rules, publish Discover placement, and page the saved query", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-smart-catalogs-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const calls = [];
  const handler = createAddonProfileHandler({
    origin, store, acquirePermit: async () => ({ allowed: true }),
    fetchSmartPage: async (rules, page, search = "") => {
      calls.push({ rules, page, search });
      return Array.from({ length: page === 1 ? 50 : 3 }, (_, offset) => {
        const id = (page - 1) * 50 + offset + 1;
        return { id, format: "MOVIE", title: { native: `作品 ${id}`, english: `Title ${id}` } };
      });
    },
    resolveAniListCatalog: async rows => rows.map(row => ({ id: "anilist:" + row.id, type: "movie",
      name: row.title.english, extra: { titleNative: row.title.native } })),
  });
  const smartId = "smart_" + "ac".repeat(16);
  const rules = { type: "movie", genre: "Fantasy", status: "FINISHED", sort: "SCORE_DESC", releaseWindow: 5, minScore: 80 };
  const catalog = { id: smartId, name: "<Fantasy Movies>", rules };
  const rulesQuery = "?" + new URLSearchParams({ smartPreview: JSON.stringify(rules), titleStyle: "native" });
  const sample = await handler(request("/configure" + rulesQuery));
  assert.equal(sample.status, 200);
  const preview = await sample.json();
  assert.equal(preview.artworkSource, "anilist");
  assert.equal(preview.metas.length, 12);
  assert.deepEqual(preview.metas[0], { name: "作品 1" });
  const invalidRules = "?" + new URLSearchParams({ smartPreview: JSON.stringify({ ...rules, minScore: 101 }) });
  assert.equal((await handler(request("/configure" + invalidRules))).status, 400);
  assert.deepEqual(calls, [{ rules, page: 1, search: "" }]);
  const profile = await createProfile(handler, { titleStyle: "native", catalog: [],
    smartCatalogs: JSON.stringify([catalog]), discoverOnly: smartId + ",current_season", catalogOrder: smartId });
  const { configurePath, manifestPath, cookie, id } = profile;
  assert.equal((await handler(request(configurePath + rulesQuery))).status, 401);
  assert.equal((await handler(request(configurePath + rulesQuery, { cookie }))).status, 200);
  const manifest = await (await handler(request(manifestPath))).json();
  assert.deepEqual(manifest.catalogs.map(({ id, name, type, showInHome }) => ({ id, name, type, showInHome })),
    [{ id: smartId, name: "<Fantasy Movies>", type: "movie", showInHome: false }]);
  assert.deepEqual((await store.get(id)).discoverOnly, [smartId]);
  const editor = await handler(request(configurePath + "?step=6", { cookie }));
  assert.match(await editor.text(), /data-start-step="6"/);
  const dashboard = await handler(request(configurePath + "?dashboard=1", { cookie }));
  const dashboardHtml = await dashboard.text();
  assert.ok(dashboardHtml.includes(`data-lineup-catalog="${smartId}"`));
  assert.match(dashboardHtml, /&quot;source&quot;:&quot;smart&quot;/);
  assert.match(dashboardHtml, /Movies · Smart catalog · Discover only/);
  assert.match(dashboardHtml, /Fantasy · Finished · Last 5 years · Score 80\+ · Highest rated/);
  assert.match(dashboardHtml, /data-preview-title-style="native"/);
  const route = `/${id}/catalog/movie/${smartId}`;
  assert.equal((await handler(request(route + ".json?skip=1001"))).status, 400);
  assert.equal((await handler(request(route.replace("/movie/", "/series/") + ".json"))).status, 404);
  const response = await handler(request(route + "/skip=49&search=Hero.json"));
  assert.deepEqual((await response.json()).metas.map(({ id, name }) => [id, name]),
    [50, 51, 52, 53].map(id => [`anilist:${id}`, `作品 ${id}`]));
  assert.deepEqual(calls.slice(-2), [{ rules, page: 1, search: "Hero" }, { rules, page: 2, search: "Hero" }]);
  const edit = { action: "save", ...initial, password };
  const invalid = await handler(request(configurePath, { cookie, form: {
    ...edit, smartCatalogs: JSON.stringify([catalog, catalog]),
  } }));
  assert.equal(invalid.status, 400);
  assert.match(await invalid.text(), /Check the name and rules for each smart catalog/);
  assert.equal((await handler(request(configurePath, { cookie, form: edit }))).status, 303);
  assert.ok((await (await handler(request(manifestPath))).json()).catalogs.some(c => c.id === smartId && c.showInHome === false));
  const remove = { ...edit, smartCatalogs: "[]", discoverOnly: "" };
  assert.equal((await handler(request(configurePath, { cookie, form: remove }))).status, 303);
  assert.equal((await handler(request(route + ".json"))).status, 404);
});

test("smart and imported catalogs use the series root for grouped cards before and after saving", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-series-groups-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const base = "Mushoku Tensei: Jobless Reincarnation";
  const entry = (id, english, format = "TV") => ({ id, title: { english }, format });
  const native = "無職転生 ～異世界行ったら本気だす～";
  const rootPoster = "https://s4.anilist.co/file/anilistcdn/media/anime/cover/series-root.jpg";
  const root = { ...entry(108465, base), title: { english: base, native }, coverImage: { large: rootPoster } };
  const cour = entry(127720, base + " Cour 2");
  const second = entry(146065, base + " Season 2");
  const secondPart = entry(166873, base + " Season 2 Part 2");
  const third = entry(178789, base + " Season 3");
  const special = entry(141534, base + " Cour 2 - Eris the Goblin Slayer", "SPECIAL");
  const remake = entry(800000, base + " (2050)");
  const bleach = entry(269, "Bleach");
  const bloodWarName = "BLEACH: Thousand-Year Blood War";
  const bloodWar = entry(116674, bloodWarName);
  const separation = entry(159322, bloodWarName + " - The Separation");
  const conflict = entry(169755, bloodWarName + " - The Conflict");
  const calamity = entry(185874, bloodWarName + " - The Calamity");
  const linked = (row, related, relationType = "PREQUEL") => ({
    ...row, relations: { edges: [{ relationType, node: related }] },
  });
  const firstPage = [linked(third, secondPart), linked(cour, root), linked(secondPart, second),
    linked(special, cour, "PARENT"), linked(remake, root, "OTHER"),
    linked(calamity, conflict), linked(separation, bloodWar), linked(conflict, separation), bleach,
    ...Array.from({ length: 41 }, (_, index) => entry(index + 1, `Unrelated series ${index + 1}`))];
  const nextUnique = entry(51, "Another show");
  const secondPage = [linked(second, cour), linked(bloodWar, bleach), ...Array.from({ length: 4 }, (_, index) =>
    entry(52 + index, `Continuation page entry ${index + 1}`)), nextUnique];
  const groupedIds = new Set([cour.id, second.id, secondPart.id, bloodWar.id, separation.id, conflict.id]);
  const unique = [...firstPage, ...secondPage].filter(row => !groupedIds.has(row.id));
  const cardName = row => row.id === third.id ? base : row.id === calamity.id ? bloodWarName : row.title.english;
  const lookup = new Map([...firstPage, ...secondPage].map(row => [row.id, row]));
  const publicMedia = new Map([...lookup, [root.id, root]]);
  const listId = "anilist_status_completed";
  const series = [...lookup.keys()];
  const list = { id: listId, name: "Completed", ids: series, series, movie: [] };
  let rootUnavailable = false;
  const rootLookups = [];
  const handler = createAddonProfileHandler({
    origin, store, acquirePermit: async () => ({ allowed: true }),
    fetchSmartPage: async (_rules, page) => page === 1 ? firstPage : secondPage,
    loadSeriesMedia: async ids => {
      rootLookups.push(...ids);
      if (rootUnavailable) throw new Error("Public metadata unavailable");
      return ids.map(id => publicMedia.get(id)).filter(Boolean);
    },
    resolveAniListCatalog: async rows => rows.map(row => {
      const canonical = row.id === third.id ? root : row.id === calamity.id ? bloodWar : null;
      return {
        id: row.id === third.id ? "tt1234567" : `anilist:${row.id}`, type: "series", name: row.title.english,
        ...(canonical && { extra: { anilistId: row.id, identityCanonicalSeries: true, identityCanonicalSeriesAnilistId: canonical.id } }),
      };
    }),
    aniList: { readSetup: () => null, loadLists: async () => [list], loadMedia: async ids => ids.map(id => lookup.get(id)) },
  });
  const rules = { type: "series" };
  const smartId = "smart_" + "ca".repeat(16);
  const smartCatalogs = JSON.stringify([{ id: smartId, name: "My shows", rules }]);
  const settings = { ...initial, titleStyle: "english", smartCatalogs };
  const { id, configurePath, manifestPath, cookie } = await createProfile(handler, settings);
  const connection = { revision: "connected", encryptedToken: "test connection", expiresAt: Date.now() + 60_000 };
  await store.updateAniList(id, null, connection);
  const listsPath = configurePath + "?anilistLists=1";
  assert.equal((await handler(request(listsPath))).status, 401);
  const available = await handler(request(listsPath, { cookie }));
  assert.equal(available.status, 200);
  assert.equal(available.headers.get("cache-control"), "no-store");
  assert.equal(available.headers.get("access-control-allow-origin"), null);
  const { revision, lists, chosen } = await available.json();
  assert.deepEqual(chosen, []);
  assert.deepEqual(lists[0].catalogs, [{ id: listId + "_series", name: "Completed", type: "series" }]);
  assert.equal((await handler(request(configurePath, { cookie, form: {
    action: "save", ...settings, password, anilistRevision: revision, anilistCatalog: lists[0].id,
  } }))).status, 303);
  const saved = await handler(request(listsPath, { cookie }));
  assert.deepEqual((await saved.json()).chosen, [listId]);
  const manifest = await handler(request(manifestPath));
  assert.deepEqual((await manifest.json()).catalogs.filter(catalog => catalog.id.startsWith("anilist_"))
    .map(({ id, name, type }) => ({ id, name, type })), lists[0].catalogs);
  const smartPreview = "/configure?" + new URLSearchParams({ smartPreview: JSON.stringify(rules) });
  const importedPreview = configurePath + "?anilistPreview=" + listId + "_series";
  for (const path of [smartPreview, importedPreview]) {
    const sample = await handler(request(path, { cookie }));
    assert.equal(sample.status, 200);
    const { metas } = await sample.json();
    assert.deepEqual(metas.map(meta => meta.name), unique.slice(0, 12).map(cardName));
    assert.equal(metas[0].poster, rootPoster);
    const localized = await handler(request(path + "&titleStyle=native", { cookie }));
    assert.equal((await localized.json()).metas[0].name, native);
  }
  assert.ok(rootLookups.includes(root.id));
  rootLookups.length = 0;
  for (const catalog of [smartId, listId + "_series"]) {
    const path = `/${id}/catalog/series/${catalog}.json`;
    const read = async skip => {
      const response = await handler(request(path + `?skip=${skip}`));
      assert.equal(response.status, 200);
      return (await response.json()).metas;
    };
    const first = await read(0);
    assert.deepEqual(first.map(meta => meta.name), unique.slice(0, 50).map(cardName));
    assert.equal(first[0].id, "tt1234567");
    assert.equal(first[0].poster, rootPoster);
    assert.deepEqual((await read(50)).map(meta => meta.name), [nextUnique.title.english]);
    assert.deepEqual(await read(51), []);
  }
  assert.deepEqual(rootLookups, [root.id, bloodWar.id, root.id, bloodWar.id]);
  rootUnavailable = true;
  const fallback = await handler(request(smartPreview));
  assert.equal(fallback.status, 200);
  assert.equal((await fallback.json()).metas[0].name, third.title.english);
});

test("saved profiles support the TV phone workflow, then Android Configure and refresh", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-profile-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const handler = createAddonProfileHandler({ origin, store });
  const key = catalogResponseCacheKey({ id: "current_season", seasonInfo: getSeasonInfo(new Date()), skip: 50, search: "Attack", genre: "Action" });
  const meta = {
    id: "tt1234567", name: "Attack on Titan", type: "series", poster: "https://s4.anilist.co/cover.jpg",
    extra: { anilistId: 1, titleEnglish: "Attack on Titan", titleRomaji: "Shingeki no Kyojin", titleNative: "進撃の巨人" },
  };
  const cacheReads = [];
  setCatalogRuntimeCacheForTests({ async get(keyRead) {
    cacheReads.push(keyRead);
    assert.equal(keyRead, key);
    return { metas: [meta], freshUntil: Date.now() + 60000 };
  } });
  t.after(() => setCatalogRuntimeCacheForTests(null));

  const setup = await handler(request("/configure"));
  assert.equal(setup.headers.get("referrer-policy"), "same-origin");
  assert.match(await setup.text(), /Protect your profile/);
  const legacySetup = await handler(request("/native/extended/ranked/configure"));
  assert.match(await legacySetup.text(), /Protect your profile/);
  const profile = await createProfile(handler);
  const { configurePath, manifestPath, id, cookie } = profile;
  const installPage = await handler(request(configurePath + "?saved=1", { cookie }));
  const installHtml = await installPage.text();
  assert.match(installHtml, /aria-current="step"><span class="profile-step-control"><span[^>]*>7<\/span><span>Install Addon/);
  assert.match(installHtml, /aria-label="Profile navigation"[\s\S]*>Home<\/a>[\s\S]*>Profile<\/a>[\s\S]*value="logout"/);
  for (const step of [1, 2, 3, 4, 5, 6]) {
    const stepPath = configurePath + "?step=" + step;
    assert.ok(installHtml.includes(`href="${stepPath}"`));
    const editor = await handler(request(stepPath, { cookie }));
    assert.ok((await editor.text()).includes(`data-start-step="${step}"`));
  }
  const lockedEditor = await handler(request(configurePath + "?step=3"));
  const lockedHtml = await lockedEditor.text();
  assert.match(lockedHtml, /Sign in to edit your profile/);
  assert.doesNotMatch(lockedHtml, /value="logout"/);
  const skippedSave = await handler(request(configurePath + "?step=7", { cookie }));
  assert.match(await skippedSave.text(), /data-start-step="2"/);
  assert.ok(installHtml.includes(`href="nuvio://anibloom.example/${id}/manifest.json">Install in Nuvio</a>`));
  assert.ok(installHtml.includes(`value="https://anibloom.example/${id}/manifest.json"`));
  const catalogPath = `/${id}/catalog/series/current_season/skip=50&search=Attack&genre=Action.json`;
  const storeDump = await readFile(join(directory, id + ".json"), "utf8");
  assert.doesNotMatch(storeDump, /test-only-passphrase/);
  assert.match(JSON.parse(storeDump).passwordHash, /^[0-9a-f]{64}$/);

  await t.test("TV installs the shareable URL, then refreshes it after a phone edit", async () => {
    const manifest = await handler(request(manifestPath));
    assert.equal(manifest.headers.get("cache-control"), "no-store");
    const installed = await manifest.json();
    assert.equal(installed.behaviorHints.configurable, true);
    assert.deepEqual(installed.catalogs.map(c => c.id), initial.catalog);
    assert.match(installed.catalogs[1].name, /^今期のアニメ/);
    const catalog = await handler(request(catalogPath + "?titleMode=english&artwork=anilist"));
    assert.equal(catalog.status, 200);
    assert.equal(catalog.headers.get("cache-control"), "no-store");
    const { metas } = await catalog.json();
    assert.equal(metas[0].name, "進撃の巨人");
    assert.equal(metas[0].id, meta.id);
    assert.doesNotMatch(metas[0].poster, /lang=ja/);

    const freshHandler = createAddonProfileHandler({ origin, store: createLocalProfileStore(directory) });
    const signIn = await freshHandler(request(configurePath));
    assert.match(await signIn.text(), /Sign in to edit your profile/);
    const signedIn = await freshHandler(request(configurePath, { form: { action: "login", password } }));
    assert.equal(signedIn.status, 303);
    const phoneCookie = signedIn.headers.get("set-cookie").split(";")[0];
    const edit = await freshHandler(request(configurePath, { cookie: phoneCookie }));
    assert.match(await edit.text(), /<option value="native" selected>/);
    const saved = await freshHandler(request(configurePath, { cookie: phoneCookie, form: { action: "save", ...updated, password } }));
    assert.equal(saved.headers.get("location"), configurePath + "?saved=1");
    const refresh = await freshHandler(request(manifestPath));
    const refreshed = await refresh.json();
    assert.deepEqual(refreshed.catalogs.map(c => c.id), updated.catalog);
    assert.match(refreshed.catalogs[0].name, /^Current Season/);
    const installation = await freshHandler(request(saved.headers.get("location"), { cookie: phoneCookie }));
    assert.match(await installation.text(), /Install your AniBloom addon/);
    assert.equal((await freshHandler(request(`/${id}/catalog/series/top_season.json`))).status, 404);
  });

  await t.test("Android derives Configure from the manifest URL and sees saved titles on refresh", async () => {
    const path = manifestPath.replace(/\/manifest\.json$/, "/configure");
    const signIn = await handler(request(path));
    const body = await signIn.text();
    assert.match(body, /Sign in to edit your profile/);
    assert.ok(body.includes(manifestPath));
    const edit = await handler(request(path, { cookie }));
    assert.match(await edit.text(), /<option value="english" selected>/);
    const catalog = await handler(request(`/api/addon-profile?mode=catalog&profileId=${id}&type=series&catalogId=current_season&skip=50&search=Attack&genre=Action`));
    const { metas } = await catalog.json();
    assert.equal(metas[0].name, "Attack on Titan");
    assert.equal(metas[0].id, meta.id);
    assert.deepEqual(cacheReads, [key, key]);
    const reopened = await handler(request(`/configure?profile=${id}`));
    assert.equal(reopened.headers.get("location"), path);
  });

  await t.test("edits require a signed session and the correct password", async () => {
    const save = { action: "save", ...initial, password };
    assert.equal((await handler(request(configurePath, { form: save }))).status, 401);
    assert.equal((await handler(request(configurePath, { form: { ...save, password: "wrong password" }, cookie }))).status, 401);
    assert.equal((await handler(request(configurePath, { form: save, cookie, from: "https://example.test" }))).status, 403);
    assert.equal((await handler(request(configurePath, { form: { ...save, catalog: [] }, cookie }))).status, 400);
    assert.equal((await handler(request(configurePath, { form: { ...save, catalog: ["top_season", "top_season"] }, cookie }))).status, 400);
    const another = await createProfile(handler, updated);
    assert.equal((await handler(request(another.configurePath, { form: save, cookie }))).status, 401);
    assert.equal((await handler(request(manifestPath, { form: save, cookie }))).status, 405);
    const refreshed = await handler(request(manifestPath));
    assert.deepEqual((await refreshed.json()).catalogs.map(c => c.id), updated.catalog);
    const signedOut = await handler(request(configurePath, { form: { action: "logout" }, cookie }));
    assert.match(signedOut.headers.get("set-cookie"), /Max-Age=0/);
  });
});

test("AniList connects the signed-in owner's account and publishes only selected lists to the same manifest URL", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-anilist-profile-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const requests = [];
  let refreshed = false;
  const aniList = createAniListClient({
    origin, clientId: "test-app", clientSecret: "test-secret", encryptionKey: "12".repeat(32),
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      requests.push({ url, body, token: options.headers.Authorization });
      if (url.endsWith("/oauth/token")) return Response.json({ access_token: "test-owner-token", expires_in: 3600 });
      if (body.query.includes("AniBloomViewer")) return Response.json({ data: { Viewer: { id: 17, name: "<PrivateOwner>" } } });
      if (body.query.includes("AniBloomPrivateAnimeLists")) {
        assert.deepEqual(body.variables, { userId: 17 });
        assert.equal(options.headers.Authorization, "Bearer test-owner-token");
        assert.match(body.query, /type: ANIME/);
        return Response.json({ data: { MediaListCollection: { user: { id: 17 }, lists: [
          { status: "CURRENT", name: "Watching now", entries: [
            { mediaId: 2, media: { type: "ANIME", format: "MOVIE" } },
            { mediaId: 1, media: { type: "ANIME", format: "TV" } },
            { mediaId: 4, media: { type: "MANGA", format: "MANGA" } },
            ...(refreshed ? [
              { mediaId: 5, media: { type: "ANIME", format: "TV" } },
              { mediaId: 6, media: { type: "ANIME", format: "MOVIE" } },
            ] : []),
          ] },
          { isCustomList: true, name: "<My custom list>", entries: [{ mediaId: 3, status: "COMPLETED", media: { type: "ANIME", format: "TV" } }] },
          { isCustomList: true, name: "Manga only", entries: [{ mediaId: 4, media: { type: "MANGA", format: "MANGA" } }] },
        ] } } });
      }
      assert.match(body.query, /AniBloomListMedia/);
      assert.match(body.query, /type: ANIME/);
      assert.ok(!body.variables.ids.includes(4));
      assert.equal(options.headers.Authorization, undefined);
      return Response.json({ data: { Page: { media: [
        { id: 3, type: "ANIME", format: "TV", title: { english: "Unselected title", native: "日本語の作品" } },
        { id: 1, type: "ANIME", format: "TV", title: { english: "Selected series" } },
        { id: 2, type: "ANIME", format: "MOVIE", title: { english: "Selected movie" } },
        { id: 5, type: "MANGA", format: "MANGA", title: { english: "Unexpected manga" } },
        { id: 6, type: "ANIME", format: "TV", title: { english: "Changed format" } },
      ] } } });
    },
  });
  const handler = createAddonProfileHandler({
    origin, store, aniList, acquirePermit: async () => ({ allowed: true }),
    resolveAniListCatalog: async rows => rows.map(row => ({ id: "anilist:" + row.id, name: row.title.english,
      type: row.format === "MOVIE" ? "movie" : "series" })),
    serveCatalog: async (_request, { excludeAniListIds }) => Response.json({ metas: [
      { id: "discovery", name: "Discovery title", anilistId: 8 },
      ...(excludeAniListIds?.has(3) ? [] : [{ id: "completed", name: "Completed title", anilistId: 3 }]),
    ] }),
    servePreview: async (_request, { excludeAniListIds }) => Response.json({ metas: [
      { name: "Discovery title" }, ...(excludeAniListIds?.has(3) ? [] : [{ name: "Completed title" }]),
    ] }),
  });
  const { id, configurePath, manifestPath, cookie } = await createProfile(handler);
  const baseManifest = await (await handler(request(manifestPath))).json();
  const privatePath = `/${id}/catalog/series/anilist_status_current_series.json`;
  const browserCookie = response => response.headers.get("set-cookie").split(";")[0];
  const connectPath = configurePath + "?anilist=connect";

  assert.doesNotMatch(await (await handler(request("/configure"))).text(), /name="anilistUsername"/);
  assert.match(await (await handler(request(connectPath))).text(), /Sign in to edit/);
  assert.equal((await handler(request(privatePath))).status, 404);
  const start = await handler(request(connectPath, { cookie }));
  const authorize = new URL(start.headers.get("location"));
  assert.equal(authorize.origin, "https://anilist.co");
  assert.equal(authorize.searchParams.get("redirect_uri"), origin + "/anilist/callback");
  assert.equal(authorize.searchParams.get("response_type"), "code");
  assert.match(start.headers.get("set-cookie"), /HttpOnly; SameSite=Lax; Secure/);
  const flow = browserCookie(start);
  const callbackParams = new URLSearchParams({ code: "test-authorization-code", state: authorize.searchParams.get("state") });
  const callback = "/anilist/callback?" + callbackParams;
  assert.equal((await handler(request(callback))).status, 400);
  assert.equal((await handler(request(callback + "&state=wrong", { cookie: flow }))).status, 400);
  assert.equal(requests.length, 0);
  const forwarded = await handler(request(callback, { cookie: flow }));
  assert.equal(forwarded.status, 303);
  assert.doesNotMatch(forwarded.headers.get("location"), /test-authorization-code/);
  const finish = forwarded.headers.get("location");
  const ticket = browserCookie(forwarded);
  assert.match(await (await handler(request(finish, { cookie: ticket }))).text(), /Sign in to edit/);
  const linked = await handler(request(finish, { cookie: cookie + "; " + ticket }));
  assert.equal(linked.status, 303);
  assert.match(linked.headers.get("location"), /anilist=connected/);
  const connection = await store.getAniList(id);
  assert.ok(connection.encryptedToken);
  assert.doesNotMatch(JSON.stringify(connection), /test-owner-token/);
  const replay = await handler(request(finish, { cookie: cookie + "; " + ticket }));
  assert.match(replay.headers.get("location"), /anilist=cancelled/);
  assert.equal(requests.filter(item => item.url.endsWith("/oauth/token")).length, 1);
  assert.equal(requests[1].token, "Bearer test-owner-token");

  const imported = await handler(request(linked.headers.get("location"), { cookie }));
  assert.equal(imported.headers.get("cache-control"), "no-store");
  const html = await imported.text();
  assert.match(html, /&lt;PrivateOwner&gt;/);
  assert.match(html, /&lt;My custom list&gt;/);
  assert.match(html, /Anyone with your existing manifest URL/);
  assert.match(html, /Lists with both series and movies appear as two catalogs/);
  assert.match(html, /name="anilistCatalog" value="anilist_status_current">/);
  assert.match(html, /data-anilist-refresh[^>]*>Refresh lists/);
  assert.doesNotMatch(html, /Choose AniList catalogs/);
  assert.match(html, /data-preview-catalog="anilist_status_current"\s+data-preview-source="anilist"/);
  assert.doesNotMatch(html, /Manga only/);
  assert.doesNotMatch(html, /test-owner-token|test-secret|encryptedToken/);
  const customId = html.match(/name="anilistCatalog" value="(anilist_custom_[0-9a-f]+)"/)[1];
  assert.deepEqual(await (await handler(request(manifestPath))).json(), baseManifest);
  assert.equal((await handler(request(privatePath))).status, 404);
  const previewPath = configurePath + `?anilistPreview=${customId}&titleStyle=native`;
  assert.equal((await handler(request(previewPath))).status, 401);
  const preview = await handler(request(previewPath, { cookie }));
  assert.equal(preview.headers.get("cache-control"), "no-store");
  assert.equal(preview.headers.get("access-control-allow-origin"), null);
  assert.deepEqual(await preview.json(), { metas: [{ name: "日本語の作品" }], artworkSource: "anilist" });

  const refreshPath = configurePath + "?anilistRefresh=1";
  const refreshForm = {};
  assert.equal((await handler(request(refreshPath, { form: refreshForm }))).status, 401);
  assert.equal((await handler(request(refreshPath, { cookie, form: refreshForm, from: "https://example.invalid" }))).status, 403);
  refreshed = true;
  const refresh = await handler(request(refreshPath, { cookie, form: refreshForm }));
  assert.equal(refresh.headers.get("cache-control"), "no-store");
  assert.equal(refresh.headers.get("access-control-allow-origin"), null);
  const refreshedLists = await refresh.json();
  assert.equal(refreshedLists.revision, connection.revision);
  assert.ok(Number.isFinite(refreshedLists.syncedAt));
  assert.match(refreshedLists.lists[0].fingerprint, /^[a-f0-9]{16}$/);
  assert.deepEqual(refreshedLists.chosen, []);
  assert.deepEqual(refreshedLists.lists.map(({ id, name, types, count }) => ({ id, name, types, count })), [
    { id: "anilist_status_current", name: "Watching now", types: ["series", "movie"], count: 4 },
    { id: customId, name: "<My custom list>", types: ["series"], count: 1 },
  ]);
  assert.equal(requests.filter(item => item.body.query?.includes("AniBloomPrivateAnimeLists")).length, 2);
  assert.deepEqual(await (await handler(request(manifestPath))).json(), baseManifest);
  const reviewMoviePath = configurePath + "?anilistPreview=anilist_status_current_movie";
  assert.equal((await handler(request(reviewMoviePath))).status, 401);
  for (const [format, title] of [["series", "Selected series"], ["movie", "Selected movie"]]) {
    const response = await handler(request(configurePath + `?anilistPreview=anilist_status_current_${format}`, { cookie }));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.deepEqual(await response.json(), { metas: [{ name: title }], artworkSource: "anilist" });
  }
  const wholeList = await handler(request(configurePath + "?anilistPreview=anilist_status_current", { cookie }));
  assert.deepEqual((await wholeList.json()).metas.map(({ name }) => name), [
    "Selected movie", "Selected series", "Changed format",
  ]);

  const save = await handler(request(configurePath, {
    cookie,
    form: { action: "save", ...initial, password, anilistRevision: connection.revision, anilistCatalog: "anilist_status_current" },
  }));
  assert.equal(save.status, 303);
  const installHtml = await (await handler(request(save.headers.get("location"), { cookie }))).text();
  assert.doesNotMatch(installHtml, /Manage AniList catalogs/);
  assert.match(installHtml, /href="[^"]+\?step=5"[^>]*><span[^>]*>5<\/span><span>Integrate AniList<\/span>/);
  const aniListStep = await handler(request(configurePath + "?step=5", { cookie }));
  assert.equal(aniListStep.status, 200);
  const stepHtml = await aniListStep.text();
  assert.match(stepHtml, /name="anilistCatalog" value="anilist_status_current" checked/);
  assert.match(stepHtml, /data-anilist-refresh[^>]*>Refresh lists[\s\S]*Reconnect AniList[\s\S]*Disconnect AniList/);
  assert.doesNotMatch(stepHtml, /Choose AniList catalogs/);
  const manifestResponse = await handler(request(manifestPath));
  const manifest = await manifestResponse.json();
  assert.equal(manifestResponse.headers.get("cache-control"), "no-store");
  assert.deepEqual(manifest.catalogs.slice(0, -2), baseManifest.catalogs);
  assert.deepEqual(manifest.catalogs.slice(-2).map(({ id, type, name }) => [id, type, name]), [
    ["anilist_status_current_series", "series", "Watching now (Series)"],
    ["anilist_status_current_movie", "movie", "Watching now (Movies)"],
  ]);
  const aniListCatalogs = manifest.catalogs.slice(-2).map(({ id, name, type }) => ({ id, name, type }));
  assert.deepEqual(refreshedLists.lists[0].catalogs, aniListCatalogs);
  const reviewPage = await handler(request(configurePath + "?step=6", { cookie }));
  const reviewHtml = await reviewPage.text();
  const savedCatalogs = reviewHtml.match(/data-saved-anilist="([^"]+)"/)[1].replaceAll("&quot;", '"');
  assert.deepEqual(JSON.parse(savedCatalogs), aniListCatalogs);
  assert.doesNotMatch(reviewHtml, /My custom list/);
  assert.doesNotMatch(await (await handler(request(configurePath + "?step=6"))).text(), /Watching now/);
  assert.doesNotMatch(JSON.stringify(manifest), /PrivateOwner|My custom list|test-owner-token/);
  assert.equal((await handler(request(`/${id}/catalog/series/${customId}.json`))).status, 404);
  assert.equal((await handler(request(`/${id}/catalog/series/${customId}_series.json`))).status, 404);
  assert.equal((await handler(request(`/${id}/catalog/movie/anilist_status_current.json`))).status, 404);
  assert.equal((await handler(request(`/${id}/catalog/series/anilist_status_current_movie.json`))).status, 404);
  assert.equal((await handler(request(privatePath + "?skip=100000"))).status, 400);
  const series = await handler(request(privatePath));
  assert.equal(series.headers.get("cache-control"), "no-store");
  assert.deepEqual((await series.json()).metas.map(meta => [meta.name, meta.type]), [["Selected series", "series"]]);
  const legacy = await handler(request(`/${id}/catalog/series/anilist_status_current.json`));
  assert.deepEqual((await legacy.json()).metas.map(meta => meta.name), ["Selected series"]);
  const movies = await handler(request(`/${id}/catalog/movie/anilist_status_current_movie.json`));
  assert.deepEqual((await movies.json()).metas.map(meta => [meta.name, meta.type]), [["Selected movie", "movie"]]);
  assert.deepEqual((await (await handler(request(`/${id}/catalog/movie/anilist_status_current_movie.json?skip=1`))).json()).metas, []);
  const discovery = await handler(request(`/${id}/catalog/series/current_season.json`));
  assert.deepEqual((await discovery.json()).metas.map(meta => meta.name), ["Discovery title", "Completed title"]);
  const mixedOrder = ["anilist_status_current_movie", "current_season", "anilist_status_current_series", "top_season"];
  const ordered = await handler(request(configurePath, { cookie, form: {
    action: "save", ...initial, password, catalogOrder: mixedOrder.join(","),
    completedFilterRevision: connection.revision, hideCompleted: "1",
  } }));
  assert.equal(ordered.status, 303);
  const reordered = await (await handler(request(manifestPath))).json();
  assert.deepEqual(reordered.catalogs.map(item => item.id), mixedOrder);
  assert.deepEqual((await store.get(id)).catalogIds, ["current_season", "top_season"]);
  const savedDashboard = await handler(request(configurePath + "?dashboard=1", { cookie }));
  const savedDashboardHtml = await savedDashboard.text();
  assert.match(savedDashboardHtml, /data-preview-hide-completed/);
  assert.match(savedDashboardHtml, /data-lineup-catalog="anilist_status_current_series"/);
  assert.match(savedDashboardHtml, /&quot;source&quot;:&quot;anilist&quot;/);
  assert.match(savedDashboardHtml, /Built-in catalogs hide titles you marked completed/);
  assert.doesNotMatch(savedDashboardHtml, /test-owner-token|My custom list/);
  const filtered = await handler(request(`/${id}/catalog/series/current_season.json`));
  assert.equal(filtered.headers.get("cache-control"), "no-store");
  assert.deepEqual((await filtered.json()).metas.map(meta => meta.name), ["Discovery title"]);
  const olderEditorSave = await handler(request(configurePath, { cookie, form: { action: "save", ...initial, password } }));
  assert.equal(olderEditorSave.status, 303);
  assert.deepEqual((await (await handler(request(manifestPath))).json()).catalogs.map(item => item.id),
    ["anilist_status_current_movie", "top_season", "anilist_status_current_series", "current_season"]);
  const filteredPreviewPath = configurePath + "?preview=current_season&hideCompleted=1";
  assert.equal((await handler(request(filteredPreviewPath))).status, 401);
  const filteredPreview = await handler(request(filteredPreviewPath, { cookie }));
  assert.deepEqual((await filteredPreview.json()).metas, [{ name: "Discovery title" }]);
  assert.deepEqual((await (await handler(request(privatePath))).json()).metas.map(meta => meta.name), ["Selected series"]);
  const foreignFilter = await handler(request(configurePath, { cookie, form: {
    action: "save", ...initial, password, completedFilterRevision: "old-revision", hideCompleted: "1",
  } }));
  assert.equal(foreignFilter.status, 409);
  const resetOrder = await handler(request(configurePath, { cookie, form: {
    action: "save", ...initial, password, catalogOrder: [...initial.catalog, "anilist_status_current_series", "anilist_status_current_movie"].join(","),
    completedFilterRevision: connection.revision,
  } }));
  assert.equal(resetOrder.status, 303);
  assert.equal((await store.get(id)).completedFilterRevision, null);
  const savedLists = await handler(request(refreshPath, { cookie, form: refreshForm }));
  assert.deepEqual((await savedLists.json()).chosen, ["anilist_status_current"]);

  const failedSave = await handler(request(configurePath, { cookie,
    form: { action: "save", ...initial, password: "wrong passphrase", anilistRevision: connection.revision,
      anilistCatalog: "anilist_status_current" } }));
  assert.equal(failedSave.status, 401);
  const failedSaveHtml = await failedSave.text();
  assert.match(failedSaveHtml, /data-start-step="7"/);
  assert.match(failedSaveHtml, /name="anilistCatalog" value="anilist_status_current" checked/);
  const forged = await handler(request(configurePath, { cookie,
    form: { action: "save", ...initial, password, anilistRevision: connection.revision,
      anilistCatalog: "anilist_status_planning" } }));
  assert.equal(forged.status, 400);
  const unselected = await handler(request(configurePath, { cookie,
    form: { action: "save", ...initial, password, anilistRevision: connection.revision } }));
  assert.equal(unselected.status, 303);
  assert.equal((await handler(request(privatePath))).status, 404);
  const reselected = await handler(request(configurePath, { cookie,
    form: { action: "save", ...initial, password, anilistRevision: connection.revision,
      anilistCatalog: "anilist_status_current" } }));
  assert.equal(reselected.status, 303);

  const signedOut = await handler(request(configurePath, { cookie, form: { action: "logout" } }));
  assert.equal(signedOut.headers.getSetCookie().filter(value => value.includes("Max-Age=0")).length, 2);

  const disconnect = { action: "anilist-disconnect" };
  assert.equal((await handler(request(configurePath, { form: disconnect }))).status, 401);
  assert.equal((await handler(request(configurePath, { form: disconnect, cookie, from: "https://example.invalid" }))).status, 403);
  const disconnected = await handler(request(configurePath, { form: disconnect, cookie }));
  assert.equal(disconnected.status, 303);
  assert.equal((await store.getAniList(id)).encryptedToken, undefined);
  assert.deepEqual(await (await handler(request(manifestPath))).json(), baseManifest);
  assert.equal((await handler(request(privatePath))).status, 404);
});

test("an in-flight pre-profile AniList setup keeps its selections across authorization", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-anilist-draft-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  let exchanges = 0;
  const aniList = createAniListClient({
    origin, clientId: "test-app", clientSecret: "test-secret", encryptionKey: "23".repeat(32),
    fetchImpl: async (url, options) => {
      if (url.endsWith("/oauth/token")) {
        exchanges++;
        return Response.json({ access_token: "draft-owner-token", expires_in: 3600 });
      }
      const { query } = JSON.parse(options.body);
      if (query.includes("AniBloomViewer")) return Response.json({ data: { Viewer: { id: 17, name: "Draft owner" } } });
      if (query.includes("AniBloomListMedia")) return Response.json({ data: { Page: { media: [
        { id: 5, type: "ANIME", format: "MOVIE", title: { english: "Test movie" } },
      ] } } });
      return Response.json({ data: { MediaListCollection: { user: { id: 17 }, lists: [
        { status: "CURRENT", name: "Watching", entries: [{ mediaId: 5, media: { type: "ANIME", format: "MOVIE" } }] },
      ] } } });
    },
  });
  const handler = createAddonProfileHandler({ origin, store, aniList });
  const setup = await handler(request("/configure?step=5"));
  assert.match(await setup.text(), /name="action" value="protect"/);

  const blocked = await handler(request("/configure", {
    form: { action: "create", setupAniList: "connect", ...initial },
  }));
  assert.equal(blocked.status, 401);
  assert.deepEqual(blocked.headers.getSetCookie(), []);

  const startLegacyDraft = () => aniList.startSetup(randomUUID(), {
    titleStyle: initial.titleStyle, catalogIds: initial.catalog, catalogOrder: initial.catalog,
  });
  const { cookie: startCookie, draftCookie, location } = startLegacyDraft();
  const authorize = new URL(location);
  const cookieValue = cookie => cookie.split(";")[0];
  assert.match(draftCookie, /Path=\/configure; Max-Age=1800; HttpOnly; SameSite=Lax; Secure/);
  const draft = aniList.readSetup(request("/configure", { cookie: cookieValue(draftCookie) }));
  assert.deepEqual(draft.settings, { titleStyle: initial.titleStyle, catalogIds: initial.catalog, catalogOrder: initial.catalog });
  assert.equal(draft.password, undefined);
  const freshSetup = await handler(request("/configure", { cookie: cookieValue(draftCookie) }));
  assert.match(await freshSetup.text(), /data-start-step="1"/);
  const manifestPath = `/${draft.id}/manifest.json`;
  assert.equal((await handler(request(manifestPath))).status, 404);

  const params = new URLSearchParams({ code: "draft-test-code", state: authorize.searchParams.get("state") });
  const callback = await handler(request("/anilist/callback?" + params, { cookie: cookieValue(startCookie) }));
  const finishPath = callback.headers.get("location");
  assert.equal(finishPath, "/configure?step=5&anilist=finish");
  const ticket = cookieValue(callback.headers.get("set-cookie"));
  const rejected = await handler(request(finishPath, { cookie: ticket }));
  assert.match(rejected.headers.get("location"), /anilist=cancelled/);
  assert.equal(exchanges, 0);

  const connected = await handler(request(finishPath, { cookie: ticket + "; " + cookieValue(draftCookie) }));
  assert.match(connected.headers.get("location"), /anilist=connected/);
  assert.equal(exchanges, 1);
  const pending = await store.getAniListDraft(draft.id);
  assert.ok(pending.encryptedToken);
  assert.doesNotMatch(JSON.stringify(pending), /draft-owner-token/);
  assert.equal(await store.getAniList(draft.id), null);
  assert.equal((await handler(request(manifestPath))).status, 404);
  const linkedSetup = await handler(request("/configure", { cookie: cookieValue(draftCookie) }));
  assert.match(await linkedSetup.text(), /data-start-step="1"/);
  const resumed = await handler(request(connected.headers.get("location"), { cookie: cookieValue(draftCookie) }));
  const html = await resumed.text();
  assert.match(html, /data-start-step="5"/);
  assert.match(html, /option value="native" selected/);
  assert.match(html, /value="top_season" checked[\s\S]*value="current_season" checked/);
  assert.match(html, /Connected as <strong>Draft owner<\/strong>/);
  assert.match(html, /name="anilistCatalog" value="anilist_status_current">/);
  assert.doesNotMatch(html, /draft-owner-token|draft-test-code/);
  const previewPath = "/configure?anilistPreview=anilist_status_current";
  assert.equal((await handler(request(previewPath))).status, 401);
  const preview = await handler(request(previewPath, { cookie: cookieValue(draftCookie) }));
  assert.deepEqual(await preview.json(), { metas: [{ name: "Test movie" }], artworkSource: "anilist" });
  const reviewPreview = await handler(request(previewPath + "_movie", { cookie: cookieValue(draftCookie) }));
  assert.deepEqual(await reviewPreview.json(), { metas: [{ name: "Test movie" }], artworkSource: "anilist" });
  const refresh = await handler(request("/configure?anilistRefresh=1", { form: {}, cookie: cookieValue(draftCookie) }));
  const refreshedLists = await refresh.json();
  assert.equal(refreshedLists.revision, pending.revision);
  assert.deepEqual(refreshedLists.chosen, []);
  assert.ok(Number.isFinite(refreshedLists.syncedAt));
  assert.deepEqual(refreshedLists.lists.map(({ fingerprint, ...summary }) => {
    assert.match(fingerprint, /^[a-f0-9]{16}$/);
    return summary;
  }), [{ id: "anilist_status_current", name: "Watching", types: ["movie"], count: 1,
    catalogs: [{ id: "anilist_status_current_movie", type: "movie", name: "Watching" }] }]);
  assert.equal(await store.get(draft.id), null);

  const form = { action: "create", ...initial, password, confirmation: password,
    catalogOrder: ["anilist_status_current_movie", ...initial.catalog].join(","),
    catalogNames: JSON.stringify([["anilist_status_current_movie", "Movie night"]]),
    completedFilterRevision: pending.revision, hideCompleted: "1",
    anilistRevision: pending.revision, anilistCatalog: "anilist_status_current" };
  const badPassword = await handler(request("/configure", { form: { ...form, confirmation: "different" }, cookie: cookieValue(draftCookie) }));
  assert.equal(badPassword.status, 400);
  const badPasswordHtml = await badPassword.text();
  assert.match(badPasswordHtml, /data-start-step="1"/);
  assert.match(badPasswordHtml, /value="anilist_status_current" checked/);
  assert.equal(await store.get(draft.id), null);

  const save = await handler(request("/configure", { form, cookie: cookieValue(draftCookie) }));
  assert.equal(save.headers.get("location"), `/${draft.id}/configure?saved=1`);
  assert.equal(save.headers.getSetCookie().filter(cookie => cookie.includes("Max-Age=0")).length, 2);
  const manifest = await (await handler(request(manifestPath))).json();
  assert.deepEqual(manifest.catalogs.map(catalog => catalog.id), ["anilist_status_current_movie", ...initial.catalog]);
  const { type, name } = manifest.catalogs[0];
  assert.equal((await store.get(draft.id)).completedFilterRevision, pending.revision);
  assert.deepEqual({ type, name }, { type: "movie", name: "Movie night" });
  const originalCatalog = `/${draft.id}/catalog/movie/anilist_status_current.json?skip=1`;
  assert.deepEqual(await (await handler(request(originalCatalog))).json(), { metas: [] });
  assert.equal((await handler(request(`/${draft.id}/catalog/series/anilist_status_current_series.json`))).status, 404);
  assert.equal((await handler(request(previewPath, { cookie: cookieValue(draftCookie) }))).status, 409);
  assert.equal(await store.getAniListDraft(draft.id), null);
  assert.equal((await store.getAniList(draft.id)).revision, pending.revision);
  const duplicate = await handler(request("/configure", { form, cookie: cookieValue(draftCookie) }));
  assert.equal(duplicate.status, 409);

  const secondCookie = cookieValue(startLegacyDraft().draftCookie);
  const secondDraft = aniList.readSetup(request("/configure", { cookie: secondCookie }));
  await store.putAniListDraft(secondDraft.id, pending, 60);
  const resetForm = { action: "create", setupAniList: "start-fresh" };
  const forbidden = await handler(request("/configure", { form: resetForm, cookie: secondCookie, from: "https://elsewhere.example" }));
  assert.equal(forbidden.status, 403);
  assert.ok(await store.getAniListDraft(secondDraft.id));
  const reset = await handler(request("/configure", { form: resetForm, cookie: secondCookie }));
  assert.equal(reset.status, 303);
  assert.equal(reset.headers.get("location"), "/configure");
  assert.equal(reset.headers.getSetCookie().filter(cookie => cookie.includes("Max-Age=0")).length, 2);
  assert.equal(await store.getAniListDraft(secondDraft.id), null);
  assert.ok(await store.getAniList(draft.id));
});

test("setup previews work before a profile exists and use the chosen title style", async () => {
  const preview = createCatalogPreviewHandler({
    acquirePermit: async () => ({ allowed: true }),
    getCache: async () => ({ metas: [{ name: "English title", extra: { titleNative: "日本語の作品" } }] }),
  });
  const handler = createAddonProfileHandler({ origin, servePreview: preview.fetch });

  const setup = await handler(request("/configure"));
  const html = await setup.text();
  assert.doesNotMatch(html, /data-preview-catalog=/);
  assert.match(html, /name="action" value="protect"/);

  const sample = await handler(request("/configure?preview=current_season"));
  assert.equal(sample.status, 200);
  assert.equal(sample.headers.get("Cache-Control"), "no-store");
  assert.deepEqual((await sample.json()).metas, [{ name: "English title" }]);
  const japanese = await handler(request("/api/addon-profile?mode=setup&preview=current_season_movies&titleStyle=native"));
  assert.equal(japanese.status, 200);
  assert.deepEqual((await japanese.json()).metas, [{ name: "日本語の作品" }]);
  assert.equal((await handler(request("/configure?preview=unknown"))).status, 404);
  assert.equal((await handler(request("/configure?preview=current_season&titleStyle=unknown"))).status, 400);
});

test("saved profile previews are private, allow unchecked catalogs and reflect the draft title style", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-profile-preview-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  let cacheReads = 0;
  const preview = createCatalogPreviewHandler({
    acquirePermit: async () => ({ allowed: true }),
    getCache: async () => {
      cacheReads++;
      return { metas: [{
        name: "English title", id: "tt1234567",
        extra: { titleRomaji: "Romaji title", titleNative: "日本語の作品" },
      }] };
    },
  });
  const handler = createAddonProfileHandler({ origin, store, servePreview: preview.fetch });
  const { configurePath, id, cookie } = await createProfile(handler);
  const samplePath = configurePath + "?preview=previous_season_movies";

  const setup = await handler(request("/configure"));
  assert.match(await setup.text(), /Protect your profile/);
  const signedOut = await handler(request(configurePath));
  assert.doesNotMatch(await signedOut.text(), /data-preview-catalog/);
  assert.equal((await handler(request(samplePath))).status, 401);
  assert.equal((await handler(request(configurePath + "?preview=bad", { cookie }))).status, 404);
  assert.equal((await handler(request(samplePath + "&titleStyle=bad", { cookie }))).status, 400);
  assert.equal(cacheReads, 0);

  const edit = await handler(request(configurePath, { cookie }));
  assert.match(edit.headers.get("Content-Security-Policy"), /img-src 'self' https:/);
  const editHtml = await edit.text();
  assert.equal((editHtml.match(/data-preview-catalog=/g) || []).length, 9);
  assert.match(editHtml, /<option value="native" selected>Japanese<\/option>/);

  assert.equal((await handler(request(samplePath + "&titleStyle=romaji", { cookie }))).status, 400);
  const draft = await handler(request(samplePath + "&titleStyle=english", { cookie }));
  assert.equal(draft.status, 200);
  assert.equal(draft.headers.get("Cache-Control"), "no-store");
  assert.equal(draft.headers.get("Access-Control-Allow-Origin"), null);
  const poster = "https://btttr.cc/poster/imdb/poster-default/tt1234567.jpg";
  assert.deepEqual((await draft.json()).metas, [{ name: "English title", poster }]);
  const rewritten = await handler(request(`/api/addon-profile?mode=configure&profileId=${id}&preview=previous_season_movies`, { cookie }));
  assert.deepEqual((await rewritten.json()).metas, [{ name: "日本語の作品", poster }]);
  assert.deepEqual((await store.get(id)).catalogIds, initial.catalog);
  assert.equal((await store.get(id)).titleStyle, "native");
  assert.equal(cacheReads, 2);
});

test("standalone sign-in opens the existing profile after UUID and password verification", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-login-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const handler = createAddonProfileHandler({ origin, store });
  const { id, configurePath } = await createProfile(handler);

  const setup = await handler(request("/configure"));
  const setupHtml = await setup.text();
  assert.match(setupHtml, /href="\/login">Sign in/);
  assert.doesNotMatch(setupHtml, /Open a saved profile/);
  const login = await handler(request("/login"));
  assert.equal(login.status, 200);
  assert.equal(login.headers.get("cache-control"), "no-store");
  const loginHtml = await login.text();
  assert.match(loginHtml, /method="post" action="\/login"/);
  assert.match(loginHtml, /profile-main-standalone-login/);
  assert.match(loginHtml, /name="profileId"/);
  assert.match(loginHtml, /type="password" name="password"/);
  assert.equal((await handler(request("/log-in"))).status, 404);

  const form = { action: "login", profileId: ` ${id.toUpperCase()} `, password };
  assert.equal((await handler(request("/login", { form, from: "https://example.test" }))).status, 403);
  for (const fields of [
    { ...form, password: "wrong password" },
    { ...form, profileId: "669e4b5c-597d-4115-a8df-81f299a7f555" },
    { ...form, profileId: "invalid UUID" },
  ]) {
    const rejected = await handler(request("/login", { form: fields }));
    assert.equal(rejected.status, 401);
    assert.equal(rejected.headers.get("set-cookie"), null);
    assert.match(await rejected.text(), /The profile UUID or password is incorrect/);
  }

  const signedIn = await handler(request("/api/addon-profile?mode=login", { form }));
  assert.equal(signedIn.status, 303);
  const dashboardPath = configurePath + "?dashboard=1";
  assert.equal(signedIn.headers.get("location"), dashboardPath);
  const [session, homeSession] = signedIn.headers.getSetCookie();
  assert.ok(session.includes(`Path=${configurePath};`));
  assert.match(session, /HttpOnly; SameSite=Lax; Secure/);
  assert.match(homeSession, /^anibloom_profile_home=.*; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/);
  const profileCookie = session.split(";")[0];
  const homeCookie = homeSession.split(";")[0];
  const cookies = `${profileCookie}; ${homeCookie}`;
  const homeResponse = (cookie, profileStore = store) => renderHome({ headers: { cookie } }, {
    status() { return this; }, setHeader() {}, send(html) { return html; },
  }, { profileStore });
  const home = await homeResponse(homeCookie);
  assert.ok(home.includes(`Signed in. <a href="${dashboardPath}">View profile</a>`));
  assert.ok(home.includes(`class="setup-choice" href="${dashboardPath}"`));
  assert.ok(home.includes(`href="${configurePath}?step=4">Create a smart catalog`));
  assert.ok(home.includes(`href="${configurePath}?step=5">Manage AniList lists`));
  assert.doesNotMatch(home, /href="\/login"|Configure a profile/);
  const tamperedCookie = homeCookie.slice(0, -1) + (homeCookie.endsWith("0") ? "1" : "0");
  assert.match(await homeResponse(tamperedCookie), /Already have a profile\?/);
  assert.match(await homeResponse(homeCookie, { get() { throw new Error("Storage unavailable"); } }), /Already have a profile\?/);
  const lockedEditor = await handler(request(configurePath, { cookie: homeCookie }));
  assert.match(await lockedEditor.text(), /Sign in to edit your profile/);
  const lockedDashboard = await handler(request(dashboardPath, { cookie: homeCookie }));
  assert.doesNotMatch(await lockedDashboard.text(), /Saved lineup/);
  const dashboard = await handler(request(dashboardPath, { cookie: cookies }));
  const dashboardHtml = await dashboard.text();
  assert.match(dashboardHtml, /Your AniBloom profile/);
  assert.match(dashboardHtml, /Saved lineup/);
  assert.match(dashboardHtml, /class="profile-home-link profile-coffee-link" href="https:\/\/buymeacoffee\.com\/mark475" target="_blank" rel="noopener noreferrer">Buy me a coffee/);
  assert.ok(dashboardHtml.includes(`href="${configurePath}?step=2">Edit profile`));
  assert.ok(dashboardHtml.includes(`href="${configurePath}?install=1">Install addon`));
  assert.doesNotMatch(dashboardHtml, /data-profile-wizard|Edit catalogs|Manage AniList|data-anilist-refresh|data-move/);
  assert.match(dashboardHtml, /data-lineup-catalog="current_season"/);
  assert.match(dashboardHtml, /role="tablist" aria-label="Catalog type"/);
  assert.match(dashboardHtml, /data-lineup-type="movie">Movies<\/button>/);
  assert.doesNotMatch(dashboardHtml, /data-open-lineup/);
  assert.match(dashboardHtml, /data-lineup-catalogs="/);
  assert.match(dashboard.headers.get("content-security-policy"), /img-src 'self' https:/);
  const editor = await handler(request(configurePath + "?step=1", { cookie: cookies }));
  assert.deepEqual(editor.headers.getSetCookie(), []);
  const editorHtml = await editor.text();
  assert.match(editorHtml, /Edit your AniBloom profile/);
  assert.match(editorHtml, /data-profile-wizard data-start-step="1"/);
  assert.doesNotMatch(editorHtml, /Install saved profile/);
  const install = await handler(request(configurePath + "?install=1", { cookie: profileCookie }));
  const [upgradedHomeSession] = install.headers.getSetCookie();
  assert.equal(upgradedHomeSession.split(";")[0], homeCookie);
  const installHtml = await install.text();
  assert.ok(installHtml.includes(`value="https://anibloom.example/${id}/manifest.json"`));
  assert.doesNotMatch(installHtml, /Profile saved\./);
  const logout = await handler(request(configurePath, { cookie: cookies, form: { action: "logout" } }));
  assert.equal(logout.status, 303);
  assert.deepEqual(logout.headers.getSetCookie().map(cookie => cookie.split(";")[0]), [
    "anibloom_profile=", "anibloom_profile_home=",
  ]);
  assert.match(await homeResponse(""), /Already have a profile\? <a href="\/login">Sign in/);
});

test("saving with the Upstash store updates the same UUID and returns to the install step", async t => {
  const records = new Map();
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://redis.example/pipeline");
    const commands = JSON.parse(options.body);
    return Response.json(commands.map(([command, key, value, flag]) => {
      if (command === "eval") return { result: 0 };
      if (command === "get") return { result: records.get(key) ?? null };
      assert.equal(command, "set");
      writes.push({ key, flag });
      if (flag === "xx" && !records.has(key)) return { result: null };
      records.set(key, value);
      return { result: "OK" };
    }));
  });
  const store = createHostedProfileStore({ url: "https://redis.example", token: "test-only" }, { environment: "test" });
  const handler = createAddonProfileHandler({ origin, store });
  const { id, configurePath, manifestPath, cookie } = await createProfile(handler);
  const save = await handler(request(configurePath, {
    cookie,
    form: { action: "save", ...updated, password },
  }));
  const key = `anibloom:profile:v1:test:${id}`;
  assert.equal(save.status, 303);
  assert.equal(save.headers.get("location"), configurePath + "?saved=1");
  assert.deepEqual(writes, [{ key, flag: "nx" }, { key, flag: "xx" }]);
  assert.equal(records.size, 1);
  assert.equal(JSON.parse(records.get(key)).titleStyle, updated.titleStyle);
  const manifest = await (await handler(request(manifestPath))).json();
  assert.deepEqual(manifest.catalogs.map(catalog => catalog.id), updated.catalog);
});

test("legacy Romaji profiles use English and invalid wizard submissions return to the relevant step", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-profile-legacy-title-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const handler = createAddonProfileHandler({ origin, store });
  const { id, manifestPath, configurePath, cookie } = await createProfile(handler);
  await store.put(id, { ...await store.get(id), titleStyle: "romaji" });
  const manifest = await handler(request(manifestPath));
  const catalogs = (await manifest.json()).catalogs;
  assert.deepEqual(catalogs.map(catalog => catalog.id), initial.catalog);
  assert.match(catalogs[1].name, /^Current Season/);
  const editor = await handler(request(configurePath, { cookie }));
  const editorHtml = await editor.text();
  assert.match(editorHtml, /<option value="english" selected>English<\/option>/);
  assert.doesNotMatch(editorHtml, /<option value="romaji"/);
  assert.match(editorHtml, /id="profile-step-3"[^>]*>Select Built-in Catalogs/);
  assert.match(editorHtml, /id="profile-step-4"[^>]*>Create Smart Catalogs/);
  assert.match(editorHtml, /id="profile-step-5"[^>]*>Connect your AniList profile/);
  assert.match(editorHtml, /id="profile-step-6"[^>]*>Review catalogs/);
  assert.match(editorHtml, /Confirm with your password/);
  assert.match(editorHtml, /role="tablist" aria-label="Catalog type"/);
  assert.match(editorHtml, /class="profile-lineup" data-profile-lineup/);
  assert.doesNotMatch(editorHtml, /<dialog [^>]*id="profile-lineup"/);
  assert.doesNotMatch(editorHtml, /Install saved profile/);
  assert.match(editorHtml, /aria-label="Profile navigation"[\s\S]*>Profile<\/a>[\s\S]*value="logout" type="submit">Sign out/);
  assert.equal((await store.get(id)).titleStyle, "romaji");

  for (const [fields, step] of [
    [{ titleStyle: "romaji" }, 2],
    [{ catalog: [] }, 4],
    [{ confirmation: "a different password" }, 1],
  ]) {
    const failed = await handler(request("/configure", {
      form: { action: "create", ...initial, password, confirmation: password, ...fields },
    }));
    assert.equal(failed.status, 400);
    const html = await failed.text();
    assert.ok(html.includes(`data-start-step="${step}"`));
    assert.doesNotMatch(html, /test-only-passphrase|a different password/);
  }
});

test("profile Vercel rewrites send sign-in, UUID and catalog routes to the profile handler", async () => {
  const config = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  const routes = config.rewrites.filter(route => route.destination.startsWith("/api/addon-profile"));
  assert.deepEqual(routes.map(route => route.destination), [
    "/api/addon-profile?mode=addon&addonPath=:addonPath*",
    "/api/addon-profile?mode=tracker&trackerPath=:trackerPath*",
    "/api/addon-profile?mode=setup",
    "/api/addon-profile?mode=login",
    "/api/addon-profile?mode=anilist-callback",
    "/api/addon-profile?mode=setup",
    "/api/addon-profile?mode=configure&profileId=:profileId",
    "/api/addon-profile?mode=manifest&profileId=:profileId",
    "/api/addon-profile?mode=catalog&profileId=:profileId&type=:type&catalogId=:catalogId",
    "/api/addon-profile?mode=catalog&profileId=:profileId&type=:type&catalogId=:catalogId&extra=:extra*",
  ]);
  const unavailable = createAddonProfileHandler({ origin });
  assert.equal((await unavailable(request("/bad-id/manifest.json"))).status, 404);
  assert.equal((await unavailable(request("/669e4b5c-597d-4115-a8df-81f299a7f555/manifest.json"))).status, 503);
});

test("profile schedule defaults to broadcast and can be edited on the installed URL", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-schedule-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const echoMode = async (_request, options) => Response.json({ mode: options.scheduleMode ?? "broadcast" });
  const handler = createAddonProfileHandler({ origin, store: createLocalProfileStore(directory),
    serveCatalog: echoMode, servePreview: echoMode });
  const choices = { titleStyle: "english", catalog: ["upcoming_3_days", "previous_3_days"] };
  const profile = await createProfile(handler, choices);
  const { id, configurePath, cookie } = profile;
  async function mode(path) { return (await (await handler(request(path, { cookie }))).json()).mode; }
  const route = row => `/${id}/catalog/series/${row}.json`;
  const update = scheduleMode => handler(request(configurePath, { cookie, form: {
    action: "save", ...choices, password, ...(scheduleMode && { scheduleMode }),
  } }));
  for (const row of choices.catalog) assert.equal(await mode(route(row)), "broadcast");
  assert.equal((await update("sub")).status, 303);
  assert.equal((await update(undefined)).status, 303);
  for (const row of choices.catalog) {
    assert.equal(await mode(route(row)), "sub");
    assert.equal(await mode(configurePath + "?preview=" + row), "sub");
    assert.equal(await mode(configurePath + "?preview=" + row + "&scheduleMode=broadcast"), "broadcast");
  }
  assert.match(await (await handler(request(configurePath + "?step=2", { cookie }))).text(), /value="sub" selected/);
  assert.equal((await update("dub")).status, 400);
  assert.equal((await update("broadcast")).status, 303);
  assert.equal(await mode(route("upcoming_3_days")), "broadcast");
});

test("private tracker receives Nuvio callbacks, previews progress and revokes its separate install", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-tracker-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const lookups = [];
  const aniList = createAniListClient({ origin, clientId: "test", clientSecret: "fixture", encryptionKey: "91".repeat(32),
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      if (url.endsWith("/oauth/token")) return Response.json({ access_token: "fixture", expires_in: 3600 });
      assert.equal(options.headers.Authorization, "Bearer fixture");
      if (body.query.includes("AniBloomViewer")) return Response.json({ data: { Viewer: { id: 1, name: "Tester" } } });
      assert.match(body.query, /^query AniBloomTrackingPreview/);
      lookups.push(body.variables.ids);
      return Response.json({ data: { Page: { media: [{ id: 90, format: "TV", title: { userPreferred: "Test season" }, episodes: 12,
        status: "FINISHED", mediaListEntry: { userId: 1, status: "CURRENT", progress: 3 } }] } } });
    } });
  const handler = createAddonProfileHandler({ store, origin, aniList, trackingMappings: () => ({
    "imdb_show:tt98:s2": { "anilist:90": { "1-12": "1-12" } },
  }) });
  const { id, configurePath, manifestPath, cookie } = await createProfile(handler);
  await store.updateAniList(id, null, { ...await aniList.connect(id, "example"), revision: "first" });
  const form = { action: "tracker-enable", revision: "first", planning: "on" };
  assert.equal((await handler(request(configurePath, { form }))).status, 401);
  assert.equal((await handler(request(configurePath, { form, cookie, from: "https://other.example" }))).status, 403);
  assert.equal((await handler(request(configurePath, { form, cookie }))).status, 303);
  const pagePath = configurePath + "?tracker=1";
  const page = await (await handler(request(pagePath, { cookie }))).text();
  const install = new URL(/id="preview-manifest" type="url" readonly value="([^"]+)"/.exec(page)[1]);
  const base = install.pathname.slice(0, -"/manifest.json".length);
  assert.doesNotMatch(await (await handler(request(pagePath))).text(), /private tracker manifest URL/i);
  const publicManifest = await (await handler(request(manifestPath))).json();
  assert.deepEqual(publicManifest.resources.map(r => r.name), ["catalog"]);
  assert.ok(!JSON.stringify(publicManifest).includes(base));
  assert.deepEqual((await (await handler(request(install.pathname))).json()).resources.map(r => r.name), ["player", "library"]);
  const event = "/player/series/tt98%3A2%3A4/action=stop&currentTime=95&duration=100.json";
  const manual = "/library/series/tt98/action=watched&videoId=tt98%3A2%3A4%2Ctt98%3A2%3A5.json";
  const wrong = base.slice(0, -43) + "a".repeat(43);
  assert.equal((await handler(request(wrong + event))).status, 404);
  assert.equal((await handler(request(base + event, { method: "OPTIONS" }))).status, 204);
  assert.equal((await handler(request(base + event.replace("=95", "=oops")))).status, 400);
  assert.equal((await handler(request(base + event))).status, 200);
  const internal = "/api/addon-profile?" + new URLSearchParams({ mode: "tracker", trackerPath: (base + manual).slice("/tracker/".length) });
  const replies = await Promise.all([handler(request(internal)), handler(request(base + event))]);
  assert.ok(replies.every(reply => reply.status === 200));
  assert.equal(lookups.length, 0);
  const preview = await (await handler(request(configurePath + "?tracker=preview", { cookie }))).text();
  assert.deepEqual(lookups, [[90]]);
  assert.equal(preview.match(/3 → 4\/12/g)?.length, 1);
  assert.match(preview, /4 → 5\/12/);
  const conn = await store.getAniList(id);
  assert.equal(conn.tracker.items.length, 4);
  assert.equal((await handler(request(configurePath, { cookie, form: {
    action: "tracker-disable", revision: "first", installation: conn.tracker.key,
  } }))).status, 303);
  assert.equal((await handler(request(install.pathname))).status, 404);
  assert.equal((await handler(request(base + event))).status, 404);
  assert.equal((await store.getAniList(id)).tracker, undefined);
  await handler(request(configurePath, { form, cookie }));
  assert.equal((await handler(request(base + event))).status, 404);
  const newPage = await (await handler(request(pagePath, { cookie }))).text();
  const newInstall = new URL(/id="preview-manifest" type="url" readonly value="([^"]+)"/.exec(newPage)[1]);
  await handler(request(configurePath, { form: { action: "anilist-disconnect" }, cookie }));
  assert.equal((await handler(request(newInstall.pathname))).status, 404);
});

test("Nuvio callbacks automatically save confirmed progress and planning through the connected AniList account", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-tracker-write-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const entries = new Map([[90, { id: 700, userId: 1, status: "CURRENT", progress: 3 }]]);
  const writes = [];
  let nextWriteFailure;
  let beforeRead;
  const aniList = createAniListClient({ origin, clientId: "test", clientSecret: "fixture", encryptionKey: "91".repeat(32),
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      if (url.endsWith("/oauth/token")) return Response.json({ access_token: "fixture", expires_in: 3600 });
      assert.equal(options.headers.Authorization, "Bearer fixture");
      if (body.query.includes("AniBloomViewer")) return Response.json({ data: { Viewer: { id: 1, name: "Tester" } } });
      if (body.query.startsWith("query AniBloomTrackingPreview")) {
        await beforeRead?.();
        return Response.json({ data: { Page: { media: body.variables.ids.map(id => ({
          id, format: "TV", episodes: 6, status: "FINISHED", mediaListEntry: entries.get(id) ?? null,
        })) } } });
      }
      assert.match(body.query, /^mutation .*SaveMediaListEntry/s);
      if (nextWriteFailure) {
        const response = nextWriteFailure;
        nextWriteFailure = null;
        return response;
      }
      const { id, mediaId, status, progress } = body.variables;
      assert.equal(id, entries.get(mediaId)?.id);
      writes.push(body.variables);
      const entry = { id: id ?? 701, userId: 1, mediaId, status, progress: progress ?? 0 };
      entries.set(mediaId, entry);
      return Response.json({ data: { SaveMediaListEntry: entry } });
    } });
  const handler = createAddonProfileHandler({ store, origin, aniList, deferTracking: task => task,
    serveCatalog: async request => Response.json({ search: new URL(request.url).searchParams.get("search") }),
    trackingMappings: async () => ({ "tmdb_show:123:s2": { "anilist:90": { "1-6": "1-6" } } }) });
  const { id, configurePath, cookie } = await createProfile(handler);
  await store.updateAniList(id, null, { ...await aniList.connect(id, "example"), revision: "test" });
  const form = { action: "tracker-sync", returnTo: "anilist", revision: "test", planning: "on" };
  assert.equal((await handler(request(configurePath, { form }))).status, 401);
  assert.equal((await handler(request(configurePath, { form, cookie, from: "https://other.example" }))).status, 403);
  // An installed preview URL was previously authorized only for reads.
  await handler(request(configurePath, { cookie, form: { action: "tracker-enable", revision: "test" } }));
  const trackerPath = configurePath + "?tracker=1";
  const previewPage = await (await handler(request(trackerPath, { cookie }))).text();
  const previewBase = new URL(/id="preview-manifest" type="url" readonly value="([^"]+)"/.exec(previewPage)[1]).pathname.replace("/manifest.json", "");
  const stop = (episode, time) => '/player/series/tmdb%3A123%3A2%3A' + episode + '/action=stop&currentTime=' + time + '&duration=100.json';
  await handler(request(previewBase + stop(4, 95)));
  form.installation = (await store.getAniList(id)).tracker.key;
  const stepFive = await (await handler(request(configurePath + "?step=5", { cookie }))).text();
  assert.match(stepFive, /name="automaticTracking" form="step-tracking"/);
  assert.doesNotMatch(stepFive, /Manage tracking|id="tracking-dialog"/);
  const enabled = await handler(request(configurePath, { form, cookie }));
  assert.equal(enabled.status, 303);
  assert.equal(enabled.headers.get("location"), configurePath + "?step=5");
  const installPage = await (await handler(request(configurePath + "?install=1", { cookie }))).text();
  const base = new URL(/id="profile-link" type="url" readonly value="([^"]+)"/.exec(installPage)[1]).pathname.replace("/manifest.json", "");
  const getDialog = request(trackerPath, { cookie });
  getDialog.headers.set("accept", "application/json");
  const view = await (await handler(getDialog)).json();
  assert.equal(view.sync, true);
  assert.match(view.html, /Refresh activity/);
  assert.ok(!view.html.includes(base));
  const bookmark = await (await handler(request(trackerPath, { cookie }))).text();
  assert.match(bookmark, /<h1>Your AniBloom profile<\/h1>/);
  assert.match(bookmark, /data-initial-tab="profile-tracker-tab"/);
  assert.doesNotMatch(bookmark, /id="tracking-dialog"/);
  const review = await (await handler(request(configurePath + "?step=6", { cookie }))).text();
  assert.match(review, /Changes from your saved profile[\s\S]*?data-profile-save[\s\S]*?data-confirm-save[\s\S]*?data-profile-review /);
  const manifest = await (await handler(request(base + "/manifest.json"))).json();
  const catalogOnly = await (await handler(request("/" + id + "/manifest.json"))).json();
  assert.equal(manifest.id, catalogOnly.id);
  assert.deepEqual(manifest.resources.map(resource => resource.name), ["catalog", "player", "library"]);
  assert.deepEqual(catalogOnly.resources.map(resource => resource.name), ["catalog"]);
  assert.deepEqual(manifest.catalogs, catalogOnly.catalogs);
  const catalog = "/catalog/series/current_season/search=Space%20Show.json";
  assert.deepEqual(await (await handler(request(base + catalog))).json(), { search: "Space Show" });
  const rewrite = "/api/addon-profile?" + new URLSearchParams({ mode: "addon", addonPath: (base + catalog).slice("/addon/".length) });
  assert.deepEqual(await (await handler(request(rewrite))).json(), { search: "Space Show" });
  assert.equal((await handler(request(base + "/configure"))).headers.get("location"), configurePath);
  assert.equal((await handler(request(base.replace("/addon/", "/tracker/") + "/manifest.json"))).status, 404);
  assert.equal((await handler(request(previewBase + stop(4, 95)))).status, 404);
  const send = async path => assert.equal((await handler(request(base + path))).status, 200);
  await send(stop(4, 50));
  await send(stop(5, 95)); // Held while 4 is missing.
  assert.deepEqual(writes, []);
  await Promise.all([send(stop(4, 90)), send(stop(4, 95))]);
  assert.deepEqual(writes, [{ id: 700, mediaId: 90, status: "CURRENT", progress: 5 }]);
  nextWriteFailure = new Response(null, { status: 503 });
  await send('/library/series/tmdb%3A123/action=watched&videoId=tmdb%3A123%3A2%3A6.json');
  assert.deepEqual(writes[1], { id: 700, mediaId: 90, status: "COMPLETED", progress: 6 });
  await send('/library/series/anilist%3A91/action=libraryAdd.json');
  assert.deepEqual(writes[2], { mediaId: 91, status: "PLANNING" });
  await send('/library/series/anilist%3A91/action=libraryRemove.json');
  await send(stop(6, 99));
  assert.equal(writes.length, 3);
  const latest = await store.getAniList(id);
  assert.equal(latest.tracker.pending.length, 0);
  assert.ok(latest.listCacheRevision);
  assert.match(await (await handler(request(configurePath + "?tracker=1", { cookie }))).text(), /Synced Completed · episode 6/);

  beforeRead = async () => {
    const response = await handler(request(configurePath, { form: { action: "anilist-disconnect" }, cookie }));
    assert.equal(response.status, 303);
  };
  await send('/library/series/anilist%3A92/action=libraryAdd.json');
  assert.equal(writes.length, 3);
  assert.equal((await handler(request(base + "/manifest.json"))).status, 404);
  assert.equal((await handler(request(base + catalog))).status, 404);
});

test("inline tracking preserves the combined installation and catalogs while updates are off", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-inline-tracking-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const writes = [];
  let reads = 0;
  let beforeRead;
  const aniList = {
    readSetup: () => null, loadLists: async () => [], clearFlowCookie: () => "",
    trackingMedia: async (_id, _conn, ids) => {
      reads++;
      await beforeRead?.();
      return ids.map(id => ({ id, format: "TV", status: "RELEASING", episodes: 12, mediaListEntry: null }));
    },
    saveTrackingEntry: async (_id, _conn, change) => { writes.push(change); },
  };
  const handler = createAddonProfileHandler({ store, origin, aniList, deferTracking: task => task,
    serveCatalog: async () => Response.json({ metas: [{ id: "anilist:90", name: "Fixture title" }] }) });
  const { id, configurePath, cookie } = await createProfile(handler);
  await store.updateAniList(id, null, { revision: "inline", name: "Fixture", encryptedToken: "fixture", expiresAt: Date.now() + 60000 });
  const settings = { action: "tracker-settings", returnTo: "anilist", revision: "inline", automaticTracking: "on", installation: "" };
  async function submit(form, withCookie = cookie) {
    const req = request(configurePath, { form, cookie: withCookie });
    req.headers.set("accept", "application/json");
    return handler(req);
  }
  assert.equal((await submit(settings, "")).status, 401);
  const enabled = await (await submit(settings)).json();
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.planning, false);
  assert.ok(enabled.installation);
  const manifest = trackerInstallUrl(origin, id, await store.getAniList(id));
  const signedOut = await (await handler(request(configurePath))).text();
  assert.match(signedOut, /Catalog-only install/);
  assert.match(signedOut, /This public URL serves catalogs only/);
  assert.match(signedOut, /Sign in to get your private catalog and tracking URL/);
  assert.ok(!signedOut.includes(manifest));
  const withPlanning = { ...settings, installation: enabled.installation, planning: "on" };
  assert.equal((await (await submit(withPlanning)).json()).planning, true);
  assert.equal(trackerInstallUrl(origin, id, await store.getAniList(id)), manifest);
  assert.equal((await (await submit({ ...settings, installation: enabled.installation })).json()).planning, false);
  assert.deepEqual((await store.get(id)).catalogIds, initial.catalog);
  // Records created before the stable-install flag retain their existing URL too.
  const legacy = await store.getAniList(id);
  delete legacy.tracker.combined;
  assert.equal(await store.updateAniList(id, legacy.revision, legacy, legacy.tracker.version), true);
  const { automaticTracking, ...disable } = withPlanning;
  const base = new URL(manifest).pathname.replace("/manifest.json", "");
  const beforeManifest = await (await handler(request(base + "/manifest.json"))).json();
  const catalogPath = base + "/catalog/series/current_season.json";
  const beforeCatalog = await (await handler(request(catalogPath))).json();
  const stopped = "/player/series/anilist%3A90%3A1%3A2/action=stop&currentTime=95&duration=100.json";
  const added = "/library/series/anilist%3A91/action=libraryAdd.json";
  assert.equal((await (await submit(disable)).json()).enabled, false);
  assert.equal((await (await submit(disable)).json()).enabled, false);
  const paused = await store.getAniList(id);
  assert.equal(paused.tracker.sync, false);
  assert.equal(trackerInstallUrl(origin, id, paused), manifest);
  assert.deepEqual(await (await handler(request(base + "/manifest.json"))).json(), beforeManifest);
  assert.deepEqual(await (await handler(request(catalogPath))).json(), beforeCatalog);
  const installPage = await (await handler(request(configurePath + "?install=1", { cookie }))).text();
  assert.ok(installPage.includes(manifest));
  assert.match(await (await handler(request(configurePath + "?tracker=1", { cookie }))).text(), /Your addon URL and catalogs keep working/);
  for (const path of [stopped, added]) assert.equal((await handler(request(base + path))).status, 200);
  assert.deepEqual((await store.getAniList(id)).tracker, paused.tracker);
  assert.equal(reads, 0);
  assert.deepEqual(writes, []);

  const resumed = await (await submit(withPlanning)).json();
  assert.equal(resumed.enabled, true);
  assert.equal(resumed.installation, enabled.installation);
  assert.equal(trackerInstallUrl(origin, id, await store.getAniList(id)), manifest);
  assert.equal((await handler(request(base + stopped.replace("%3A2/", "%3A1/")))).status, 200);
  assert.deepEqual(writes, [{ mediaId: 90, status: "CURRENT", progress: 1 }]);
  assert.equal((await handler(request(base + added))).status, 200);
  assert.deepEqual(writes[1], { mediaId: 91, status: "PLANNING" });

  // Disabling during an upstream read prevents the pending write and a later replay.
  beforeRead = async () => {
    beforeRead = undefined;
    assert.equal((await (await submit(disable)).json()).enabled, false);
  };
  assert.equal((await handler(request(base + "/library/series/anilist%3A92/action=libraryAdd.json"))).status, 200);
  assert.equal(writes.length, 2);
  assert.equal((await (await submit(withPlanning)).json()).enabled, true);
  assert.deepEqual((await store.getAniList(id)).tracker.pending, []);
  await handler(request(configurePath, { form: { action: "anilist-disconnect" }, cookie }));
  assert.equal((await handler(request(base + "/manifest.json"))).status, 404);
});

test("a whole-series Nuvio callback completes grouped installments and retries partial failures", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-whole-series-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const entries = new Map();
  const writes = [];
  let failSecond = true;
  const aniList = {
    readSetup: () => null, loadLists: async () => [],
    trackingMedia: async (_id, _conn, ids) => ids.map(id => ({ id, format: "TV", status: "FINISHED", episodes: 3,
      title: { userPreferred: "Installment " + id }, mediaListEntry: entries.get(id) ?? null })),
    saveTrackingEntry: async (_id, _conn, change) => {
      if (change.mediaId === 91 && failSecond) {
        failSecond = false;
        throw Object.assign(new Error("Temporary failure"), { status: 503 });
      }
      writes.push(change);
      entries.set(change.mediaId, { status: change.status, progress: change.progress });
    },
  };
  const mappings = { "tmdb_show:123:s1": { "anilist:90": { "1-3": "1-3" }, "anilist:91": { "4-6": "1-3" } } };
  const handler = createAddonProfileHandler({ store, origin, aniList, deferTracking: task => task, trackingMappings: () => mappings });
  const { id, configurePath, cookie } = await createProfile(handler);
  await store.updateAniList(id, null, { revision: "series", encryptedToken: "fixture", expiresAt: Date.now() + 60000 });
  await handler(request(configurePath, { cookie, form: { action: "tracker-sync", revision: "series" } }));
  const connection = await store.getAniList(id);
  const base = new URL(trackerInstallUrl(origin, id, connection)).pathname.replace("/manifest.json", "");
  const callback = base + "/library/series/tmdb%3A123/action=watched.json";
  assert.equal((await handler(request(callback))).status, 200);
  assert.deepEqual(writes, [
    { mediaId: 90, status: "COMPLETED", progress: 3 }, { mediaId: 91, status: "COMPLETED", progress: 3 },
  ]);
  assert.equal((await store.getAniList(id)).tracker.pending.length, 0);
  assert.match((await store.getAniList(id)).tracker.items[0].result, /Synced Completed/);
  await handler(request(callback));
  assert.equal(writes.length, 2);
  await handler(request(base + "/library/series/tmdb%3A123/action=unwatched.json"));
  assert.deepEqual(writes.slice(2), [
    { mediaId: 90, status: "PLANNING", progress: 0 }, { mediaId: 91, status: "PLANNING", progress: 0 },
  ]);
  await handler(request(base + "/library/series/tmdb%3A123/action=unwatched.json"));
  assert.equal(writes.length, 4);
  for (const actions of [["watched", "unwatched"], ["unwatched", "watched"]]) {
    let live = await store.getAniList(id);
    live.tracker.lease = { owner: "test-queue", until: Date.now() + 60000 };
    await store.updateAniList(id, live.revision, live, live.tracker.version);
    for (const action of actions) await handler(request(base + "/library/series/tmdb%3A123/action=" + action + ".json"));
    live = await store.getAniList(id);
    assert.equal(live.tracker.pending.length, 1);
    assert.equal(live.tracker.pending[0].action, actions[1]);
    assert.match(live.tracker.items.at(-2).result, /Superseded/);
    delete live.tracker.lease;
    await store.updateAniList(id, live.revision, live, live.tracker.version);
    await syncTracker(id, live.tracker.key, store, aniList, () => mappings);
    assert.equal((await store.getAniList(id)).tracker.pending.length, 0);
  }
  assert.equal(writes.length, 6);
  await handler(request(configurePath, { cookie, form: {
    action: "tracker-disable", revision: "series", installation: connection.tracker.key,
  } }));
  assert.equal((await handler(request(callback))).status, 200);
  assert.equal(writes.length, 6);
});

test("Nuvio IMDb library additions create Planning once and library removal preserves watched progress", async t => {
  const directory = await mkdtemp(join(tmpdir(), "anibloom-library-flow-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createLocalProfileStore(directory);
  const writes = [];
  let entry = null;
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(String(url), "https://v3-cinemeta.strem.io/meta/series/tt998877.json");
    return Response.json({ meta: { id: "tt998877", imdb_id: "tt998877", type: "series", moviedb_id: 123,
      videos: [{ id: "tt998877:1:1", season: 1, episode: 1 }] } });
  });
  const aniList = {
    readSetup: () => null,
    trackingMedia: async () => [{ id: 90, format: "TV", episodes: 12, status: "FINISHED", mediaListEntry: entry }],
    saveTrackingEntry: async (_id, _conn, change) => {
      writes.push(change);
      entry = { id: 99, status: change.status, progress: change.progress ?? 0 };
    },
  };
  const handler = createAddonProfileHandler({ store, origin, aniList, deferTracking: task => task,
    trackingMappings: () => ({ "tmdb_show:123:s1": { "anilist:90": { "1-12": "1-12" } } }) });
  const { id, configurePath, cookie } = await createProfile(handler);
  await store.updateAniList(id, null, { revision: "library", encryptedToken: "fixture", expiresAt: Date.now() + 60000 });
  const form = { action: "tracker-sync", revision: "library", planning: "on" };
  assert.equal((await handler(request(configurePath, { cookie, form }))).status, 303);
  const connection = await store.getAniList(id);
  const base = new URL(trackerInstallUrl(origin, id, connection)).pathname.replace("/manifest.json", "");
  const callback = action => handler(request(base + "/library/series/tt998877/action=" + action + ".json"));
  assert.equal((await callback("libraryAdd")).status, 200);
  assert.deepEqual(writes, [{ mediaId: 90, status: "PLANNING" }]);
  await callback("libraryAdd");
  assert.equal(writes.length, 1);
  assert.equal((await handler(request(base + "/library/series/tt998877/action=watched&videoId=tt998877%3A1%3A1.json"))).status, 200);
  assert.equal(entry.progress, 1);
  assert.equal(entry.status, "CURRENT");
  await callback("libraryRemove");
  await callback("libraryAdd");
  assert.equal(writes.length, 2);
  assert.deepEqual(entry, { id: 99, status: "CURRENT", progress: 1 });
  assert.match((await store.getAniList(id)).tracker.items.at(-2).result, /Keep the AniList entry and progress/);
  const off = { action: "tracker-sync", revision: "library", installation: connection.tracker.key };
  await handler(request(configurePath, { cookie, form: off }));
  await callback("libraryAdd");
  assert.equal(writes.length, 2);
  assert.match((await store.getAniList(id)).tracker.items.at(-1).result, /Saved-title tracking is off/);
});

test("tracker activity shows an escaped anime title, episode and readable watch action", () => {
  const html = renderTracker("/profile/configure", { active: true, sync: true, combined: true, installation: "fixture",
    revision: "fixture", count: 1, rows: [{
      title: "Fairy Tail <script> <ScRiPt>", media: "tt1409055:6:26", type: "series", action: "unwatched", at: Date.now(),
      result: "Synced Watching · episode 25.",
    }] });
  assert.match(html, /Fairy Tail &lt;script&gt; &lt;ScRiPt&gt;/);
  assert.match(html, /<table class="tracker-events" role="table">/);
  assert.match(html, /<th scope="col" role="columnheader">AniList result<\/th>/);
  assert.match(html, /Season 6 · Episode 26/);
  assert.match(html, /<div>Marked unwatched<\/div>/);
  assert.doesNotMatch(html, /tt1409055|<script\b/i);
});
