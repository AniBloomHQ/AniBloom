import test from "node:test";
import assert from "node:assert/strict";
import { describeTrackerActivity, mapTrackerItem, previewTracker, resolveTrackerItem, resolveTrackerSeries } from "../lib/nuvio-tracker.js";
import { resolveVerifiedEpisode } from "../lib/tracker-episode-mapping.js";

test("episode mapping checks the season, ranges, overlaps, and split installments", () => {
  const source = "tmdb_show:85:s2";
  const mappings = { [source]: { "anilist:11": { "1-12": "1-12" }, "anilist:12": { "13-": "1-" } } };
  const item = { media: "tmdb:85:2:14", type: "series", action: "watched" };
  assert.deepEqual(mapTrackerItem(item, mappings), { id: 12, episode: 2 });
  assert.equal(mapTrackerItem({ ...item, media: "tmdb:85:1:14" }, mappings), null);
  for (const overlap of ["1-2", "1-2,4-6", "1-|2"]) {
    mappings[source]["anilist:13"] = { "13-14": overlap };
    assert.equal(mapTrackerItem(item, mappings), null);
  }
  assert.equal(mapTrackerItem({ ...item, media: "tmdb:85" }, mappings), null);
});

test("preview accumulates contiguous progress once, preserves statuses and handles airing totals", async () => {
  const at = Date.now();
  const series = (episode, action = "watched", extra = {}) => ({ media: "anilist:8:1:" + episode, type: "series", action, at, ...extra });
  const saved = { media: "anilist:8", type: "series", action: "libraryAdd", at };
  const items = [saved, series(1, "start"), series(1, "stop", { time: 89, duration: 100 }),
    series(2), series(1, "stop", { time: 90, duration: 100 }), series(2), { ...saved, action: "libraryRemove" }];
  const media = { id: 8, format: "TV", episodes: 2, status: "FINISHED", mediaListEntry: null };
  const preview = async (planning, data) => (await previewTracker({ items, planning },
    () => assert.fail("Direct IDs require no mapping dataset."), () => [data])).reverse().map(row => row.result);
  const result = await preview(true, media);
  assert.match(result[0], /add to Planning/);
  assert.match(result[1], /Playback only/);
  assert.match(result[2], /Below 90%/);
  assert.match(result[3], /Held for missing episode 1/);
  assert.match(result[4], /Completed · 0 → 2\/2/);
  assert.match(result[5], /Keep existing AniList status/);
  assert.match(result[6], /Keep the AniList entry/);
  assert.match((await preview(false, { ...media, status: "RELEASING", episodes: null }))[4], /Watching · 0 → 2/);
  assert.match((await preview(false, { ...media, mediaListEntry: { status: "PAUSED", progress: 0 } }))[4], /PAUSED/);
});

test("missing IMDb episode mappings use verified Cinemeta provider IDs and AniBridge ranges", async () => {
  const item = { media: "tt123:2:3", type: "series", action: "watched" };
  const mappings = { "tmdb_show:85:s2": { "anilist:11": { "1-12": "13-24" } } };
  const meta = { id: "tt123", imdb_id: "tt123", type: "series", moviedb_id: 85,
    videos: [{ id: item.media, season: 2, episode: 3 }] };
  let requests = 0;
  const cache = new Map();
  const fetchImpl = async url => {
    requests++;
    assert.equal(url, "https://v3-cinemeta.strem.io/meta/series/tt123.json");
    return Response.json({ meta });
  };
  assert.deepEqual(await resolveTrackerItem(item, mappings, { fetchImpl, cache }), { id: 11, episode: 15 });
  assert.deepEqual(await resolveTrackerItem(item, mappings, { fetchImpl, cache }), { id: 11, episode: 15 });
  assert.equal(requests, 1);
  assert.equal(await resolveTrackerItem({ ...item, media: "tt123:2:4" }, mappings, { fetchImpl, cache }), null);
  assert.equal(await resolveTrackerItem({ ...item, media: "tt123" }, mappings, { fetchImpl, cache }), null);
  assert.equal(await resolveTrackerItem(item, { ...mappings, "imdb_show:tt123:s2": {} }, { fetchImpl, cache }), null);
  const wrong = async () => Response.json({ meta: { ...meta, imdb_id: "tt999" } });
  assert.equal(await resolveTrackerItem(item, mappings, { fetchImpl: wrong, cache: new Map() }), null);
  const conflict = { "tmdb_show:85:s2": { "anilist:11": { "1-12": "13-24" }, "anilist:12": { "1-12": "1-12" } } };
  assert.equal(await resolveTrackerItem(item, conflict, { fetchImpl, cache }), null);
  await assert.rejects(resolveTrackerItem(item, mappings, { fetchImpl: async () => { throw Error("Unavailable"); }, cache: new Map() }), /Unavailable/);
});

test("IMDb library additions verify the first episode and preserve existing AniList entries", async () => {
  const item = { media: "tt123", type: "series", action: "libraryAdd" };
  const mappings = { "tmdb_show:85:s1": { "anilist:11": { "1-12": "1-12" } } };
  const meta = { id: "tt123", imdb_id: "tt123", type: "series", moviedb_id: 85,
    videos: [{ id: "tt123:1:1", season: 1, episode: 1 }] };
  const options = data => ({ fetchImpl: async () => Response.json({ meta: data }), cache: new Map() });
  assert.deepEqual(await resolveTrackerItem(item, mappings, options(meta)), { id: 11, episode: 1 });
  assert.equal(await resolveTrackerItem(item, mappings, options({ ...meta, videos: [] })), null);
  assert.equal(await resolveTrackerItem(item, { ...mappings, "imdb_show:tt123:s1": {} }, options(meta)), null);
  const resolve = (event, data) => resolveTrackerItem(event, data, options(meta));
  const preview = entry => previewTracker({ items: [item], planning: true }, () => mappings,
    () => [{ id: 11, format: "TV", mediaListEntry: entry }], resolve);
  assert.deepEqual((await preview(null))[0].write, { mediaId: 11, status: "PLANNING" });
  assert.equal((await preview({ id: 22, status: "CURRENT", progress: 8 }))[0].write, undefined);
  assert.equal((await previewTracker({ items: [item], planning: false }, () => assert.fail(), () => assert.fail(), resolve))[0].write, undefined);
});

test("IMDb movies bridge only verified movie identities and keep metadata caches type-scoped", async () => {
  const item = { media: "tt123", type: "movie", action: "libraryAdd" };
  const mappings = { "tmdb_movie:85": { "anilist:11": {} } };
  const movie = { id: "tt123", imdb_id: "tt123", type: "movie", moviedb_id: 85 };
  const cache = new Map();
  const options = data => ({ fetchImpl: async () => Response.json({ meta: data }), cache });
  assert.deepEqual(await resolveTrackerItem(item, mappings, options(movie)), { id: 11, episode: 1 });
  assert.equal(await resolveTrackerItem({ ...item, type: "series" }, {}, options(movie)), null);
  assert.equal(await resolveTrackerItem(item, { ...mappings, "imdb_movie:tt123": {} }, options(movie)), null);
  assert.equal(await resolveTrackerItem(item, { "tmdb_movie:85": { "anilist:11": {}, "anilist:12": {} } }, options(movie)), null);
  assert.equal(await resolveTrackerItem(item, mappings, { ...options(movie), cache: new Map(),
    fetchImpl: async () => Response.json({ meta: { ...movie, imdb_id: "tt999" } }) }), null);
});

test("missing AniList links follow exact provider episode ranges without extending their coverage", async () => {
  const item = { media: "tmdb:85:1:3", type: "series", action: "watched" };
  const mappings = {
    "tmdb_show:85:s1": { "tvdb_show:90:s2": { "1-19": "4-22" } },
    "tvdb_show:90:s2": { "anilist:11": { "4-11": "1-8" } },
  };
  assert.deepEqual(mapTrackerItem(item, mappings), { id: 11, episode: 3 });
  assert.equal(mapTrackerItem({ ...item, media: "tmdb:85:1:9" }, mappings), null);
  assert.equal(mapTrackerItem(item, { ...mappings,
    "tmdb_show:85:s1": { ...mappings["tmdb_show:85:s1"], "anilist:12": { "1-2": "1-2" } } }), null);
  assert.equal(mapTrackerItem(item, { ...mappings,
    "tmdb_show:85:s1": { ...mappings["tmdb_show:85:s1"], "tvdb_show:91:s1": { "1-19": "1-19" } },
    "tvdb_show:91:s1": { "anilist:12": { "1-19": "1-19" } } }), null);
  assert.equal(mapTrackerItem(item, { ...mappings,
    "tmdb_show:85:s1": { "tvdb_show:90:s2": { "1-19": "4-21" } } }), null);
});

test("IMDb episodes with missing TMDB seasons use verified TVDB metadata", async () => {
  const item = { media: "tt123:2:3", type: "series", action: "unwatched" };
  const mappings = { "tvdb_show:90:s2": { "anilist:11": { "1-13": "9-21" } } };
  const meta = { id: "tt123", imdb_id: "tt123", type: "series", moviedb_id: 85, tvdb_id: 90,
    videos: [{ id: item.media, season: 2, episode: 3, tvdb_id: 1000 }] };
  const options = data => ({ fetchImpl: async () => Response.json({ meta: data }), cache: new Map() });
  assert.deepEqual(await resolveTrackerItem(item, mappings, options(meta)), { id: 11, episode: 11 });
  assert.equal(await resolveTrackerItem(item, mappings, options({ ...meta, tvdb_id: null })), null);
  assert.equal(await resolveTrackerItem(item, mappings, options({ ...meta,
    videos: [{ id: item.media, season: 2, episode: 3 }] })), null);
  assert.equal(await resolveTrackerItem(item, { ...mappings,
    "tmdb_show:85:s2": { "anilist:12": { "1-2": "1-2" } } }, options(meta)), null);
  const [row] = await previewTracker({ items: [item] }, () => mappings,
    () => [{ id: 11, format: "ONA", mediaListEntry: { id: 30, status: "COMPLETED", progress: 56 } }],
    (event, data) => resolveTrackerItem(event, data, options(meta)));
  assert.deepEqual(row.write, { id: 30, mediaId: 11, status: "CURRENT", progress: 10 });
});

test("whole-series watched marks complete verified installments and respect finished totals", async () => {
  const mappings = {
    "tmdb_show:85:s1": { "anilist:11": { "1-3": "1-3" }, "anilist:12": { "4-6": "1-3" } },
    "tmdb_show:85:s2": { "anilist:13": { "1-2": "1-2" } },
  };
  const item = { media: "tmdb:85", type: "series", action: "watched", at: Date.now() };
  const media = [11, 12, 13].map(id => ({ id, format: "TV", status: "FINISHED", episodes: id === 13 ? 2 : 3,
    title: { userPreferred: "Installment " + id }, mediaListEntry: { id: id + 100, status: "PAUSED", progress: 0 } }));
  const preview = data => previewTracker({ items: [item], planning: false }, () => mappings, () => data);
  const [row] = await preview(media);
  assert.deepEqual(row.writes.map(({ mediaId, status, progress }) => ({ mediaId, status, progress })), [
    { mediaId: 11, status: "COMPLETED", progress: 3 }, { mediaId: 12, status: "COMPLETED", progress: 3 },
    { mediaId: 13, status: "COMPLETED", progress: 2 },
  ]);
  for (const invalid of [
    { ...media[0], episodes: null }, { ...media[0], status: "RELEASING" },
    { ...media[0], episodes: 12 }, { ...media[0], format: "MOVIE" },
  ]) {
    const [held] = await preview([invalid, ...media.slice(1)]);
    assert.equal(held.writes, undefined);
    assert.match(held.result, /Review required/);
  }
  const [duplicate] = await preview(media.map(item => ({ ...item, mediaListEntry: { status: "COMPLETED", progress: item.episodes } })));
  assert.deepEqual(duplicate.writes, []);
  const [direct] = await previewTracker({ items: [{ ...item, media: "anilist:11" }] }, () => ({}), () => [media[0]]);
  assert.equal(direct.writes[0].progress, 3);
  const overlap = { ...mappings, "tmdb_show:85:s1": { "anilist:11": { "1-3": "1-3" }, "anilist:12": { "3-5": "1-3" } } };
  assert.equal(await resolveTrackerSeries(item, overlap), null);
});

test("independent episode records supplement stale ranges only after exact identity and episode verification", async () => {
  const mappings = { "tvdb_show:90:s1": { "anilist:11": { "1-8": "1-8" } },
    "anilist:11": { "mal:12345": { "1-8": "1-8" } } };
  const anchor = { tvdbId: 100, season: 1, episode: 1 };
  const metadata = { tmdbId: 85, tvdbId: 90, videos: [anchor] };
  const video = { title: "The Next Battle", airDate: "2026-12-06", tvdbId: 900 };
  const data = { mappings: { mal: 12345, anilist: 11, tmdb: 85 },
    episodes: { "1": { episode: "1", tvdbId: 100, tvdbShowId: 90 },
      "9": { episode: "9", title: { en: "The Next Battle" }, airDate: "2026-12-06" } } };
  let clock = Date.now();
  let offset = 0;
  const resolve = (payload, source = video, links = mappings) => resolveVerifiedEpisode(metadata, source, 1, links, {
    now: () => clock += 3600001,
    mapEpisode: source => ({ id: 11, episode: source.episode + offset }),
    fetchImpl: async url => {
      assert.equal(url, "https://cdn.jsdelivr.net/gh/subhajeetch-fl/anime-mapper@main/data/anime/012/12345.json");
      return Response.json(payload);
    },
  });
  assert.deepEqual(await resolve(data), { id: 11, episode: 9 });
  assert.equal(await resolve({ ...data, mappings: { ...data.mappings, anilist: 12 } }), null);
  assert.equal(await resolve({ ...data, mappings: { ...data.mappings, tmdb: 86 } }), null);
  assert.equal(await resolve(data, { ...video, airDate: "2026-12-07" }), null);
  assert.equal(await resolve(data, { ...video, title: "Similar but different battle" }), null);
  assert.equal(await resolve({ ...data, episodes: { ...data.episodes,
    "10": { ...data.episodes[9], episode: "10" } } }), null);
  assert.equal(await resolve(data, video, { ...mappings,
    "tvdb_show:90:s1": { ...mappings["tvdb_show:90:s1"], "anilist:12": { "9-12": "1-4" } } }), null);
  const byId = { ...data, episodes: { ...data.episodes, "9": { episode: "9", tvdbId: 900, tvdbShowId: 90 } } };
  assert.deepEqual(await resolve(byId, { tvdbId: 900 }), { id: 11, episode: 9 });
  assert.equal(await resolve(byId, { tvdbId: 901 }), null);
  offset = 2;
  assert.equal(await resolve(data), null);
  offset = 0;
  assert.equal(await resolve({ ...data, episodes: { "9": data.episodes[9] } }), null);
  assert.equal(await resolve({ ...data, episodes: { ...data.episodes, "1": { ...data.episodes[1], episode: "2" } } }), null);
});

test("whole-series coverage includes explicitly mapped specials within the same AniList entry", async () => {
  const root = { media: "tt123", type: "series", action: "watched" };
  const meta = { id: "tt123", imdb_id: "tt123", type: "series", moviedb_id: 85, tvdb_id: 90,
    videos: [[0, 1], [0, 2], [1, 1], [1, 2]].map(([season, episode]) => ({ id: `tt123:${season}:${episode}`, season, episode })) };
  const mappings = { "tmdb_show:85:s1": { "anilist:11": { "1-2": "3-4" } },
    "tvdb_show:90:s0": { "anilist:11": { "1-2": "1-2" }, "anilist:12": { "3": "1" } },
    "tvdb_show:90:s1": { "anilist:11": { "1-2": "3-4" } } };
  const resolve = (row, links) => resolveTrackerSeries(row, links, {
    fetchImpl: async () => Response.json({ meta }), cache: new Map(),
  });
  const [row] = await previewTracker({ items: [root] }, () => mappings,
    () => [{ id: 11, format: "ONA", episodes: 4, status: "FINISHED" }], undefined, resolve);
  assert.deepEqual(row.writes, [{ mediaId: 11, status: "COMPLETED", progress: 4 }]);
  assert.deepEqual(row.series.targets.map(item => item.id), [11]);
});

test("whole IMDb series completion checks explicit identity and the full episode count", async () => {
  const item = { media: "tt123", type: "series", action: "watched" };
  const mappings = { "tmdb_show:85:s1": { "anilist:11": { "1-2": "1-2" } } };
  const meta = { id: "tt123", imdb_id: "tt123", type: "series", moviedb_id: 85,
    videos: [1, 2, 3, 4].map(episode => ({ id: "tt123:1:" + episode, season: 1, episode })) };
  const resolve = (item, mappings) => resolveTrackerSeries(item, mappings, {
    fetchImpl: async () => Response.json({ meta }), cache: new Map(),
  });
  const media = { id: 11, format: "TV", status: "FINISHED", episodes: 4, mediaListEntry: null };
  const preview = data => previewTracker({ items: [item] }, () => mappings, () => [data], undefined, resolve);
  assert.equal((await preview(media))[0].writes[0].progress, 4);
  assert.equal((await preview({ ...media, episodes: 5 }))[0].writes, undefined);
  assert.equal(await resolveTrackerSeries({ ...item, action: "libraryAdd" }, mappings), null);
  assert.equal(await resolveTrackerSeries({ ...item, media: "kitsu:10" }, mappings), null);
});

test("unrelated season-zero extras do not inflate the regular IMDb series total", async () => {
  const item = { media: "tt123", type: "series", action: "watched" };
  const mappings = {
    "tmdb_show:85:s1": { "anilist:11": { "1-2": "1-2" } },
    "tmdb_show:85:s0": { "anilist:12": { "1": "1" } },
  };
  const videos = [[0, 1], [0, 2], [1, 1], [1, 2], [2, 1], [2, 2]]
    .map(([season, episode]) => ({ id: `tt123:${season}:${episode}`, season, episode }));
  const resolve = (row, links) => resolveTrackerSeries(row, links, {
    fetchImpl: async () => Response.json({ meta: {
      id: "tt123", imdb_id: "tt123", type: "series", moviedb_id: 85, videos,
    } }), cache: new Map(),
  });
  const preview = episodes => previewTracker({ items: [item] }, () => mappings,
    () => [{ id: 11, format: "TV", status: "FINISHED", episodes }], undefined, resolve);
  const [complete] = await preview(4);
  assert.deepEqual(complete.writes, [{ mediaId: 11, status: "COMPLETED", progress: 4 }]);
  assert.deepEqual(complete.series.targets.map(target => target.id), [11]);
  for (const total of [5, 6]) {
    const [held] = await preview(total);
    assert.equal(held.writes, undefined);
    assert.equal(held.retryMapping, true);
  }
});

test("episode unwatch rolls counted progress back while preserving entry identity", async () => {
  const item = { media: "anilist:8:1:3", type: "series", action: "unwatched" };
  const media = { id: 8, format: "TV", episodes: 12, status: "FINISHED",
    mediaListEntry: { id: 77, status: "COMPLETED", progress: 12 } };
  const preview = (event, data = media) => previewTracker({ items: [event] }, () => ({}), () => [data]);
  assert.deepEqual((await preview(item))[0].write, { mediaId: 8, status: "CURRENT", progress: 2, id: 77 });
  assert.deepEqual((await preview({ ...item, media: "anilist:8:1:1" }))[0].write,
    { mediaId: 8, status: "PLANNING", progress: 0, id: 77 });
  assert.equal((await preview(item, { ...media, mediaListEntry: { status: "CURRENT", progress: 1 } }))[0].write, undefined);
  assert.equal((await preview(item, { ...media, mediaListEntry: null }))[0].write, undefined);
  const root = { ...item, media: "anilist:8" };
  assert.deepEqual((await preview(root, { ...media, episodes: null, status: "RELEASING" }))[0].writes,
    [{ mediaId: 8, status: "PLANNING", progress: 0, id: 77 }]);
});

test("unknown AniList formats never authorize series progress writes or resets", async () => {
  const media = { id: 8, format: null, status: "FINISHED", episodes: 3,
    mediaListEntry: { id: 99, status: "COMPLETED", progress: 3 } };
  for (const action of ["watched", "unwatched"]) {
    for (const source of ["anilist:8", "anilist:8:1:1"]) {
      const [row] = await previewTracker({ items: [{ type: "series", action, media: source }] }, () => ({}), () => [media]);
      assert.equal(row.write, undefined);
      assert.equal(row.writes, undefined);
      assert.equal(row.retryMapping, true);
    }
  }
});

test("activity titles resolve old provider IDs in batches and keep stored titles", async () => {
  const rows = [
    { media: "tt123:6:26", type: "series", action: "unwatched" },
    { media: "tt123:6:25", type: "series", action: "unwatched" },
    { media: "anilist:8:1:3", type: "series", action: "watched" },
    { media: "tmdb:85:2:3", type: "series", action: "start" },
    { media: "tt124", type: "movie", action: "watched", title: "Stored movie title" },
  ];
  let requests = 0;
  const fetchImpl = async () => {
    requests++;
    return Response.json({ meta: { id: "tt123", imdb_id: "tt123", type: "series", name: "Fairy Tail", moviedb_id: 10, videos: [] } });
  };
  const described = await describeTrackerActivity(rows, async ids => ids.map(id => ({ id, title: { userPreferred: "Anime " + id } })),
    { fetchImpl, cache: new Map(), loadMappings: async () => ({ "tmdb_show:85:s2": { "anilist:9": { "1-12": "1-12" } } }) });
  assert.deepEqual(described.map(row => row.title), ["Fairy Tail", "Fairy Tail", "Anime 8", "Anime 9", "Stored movie title"]);
  assert.equal(requests, 1);
  assert.equal((await describeTrackerActivity([rows[0]], async () => [],
    { fetchImpl: async () => { throw Error("Offline"); }, cache: new Map() }))[0].title, undefined);
});

test("explicit unwatch discards earlier held episode watches", async () => {
  const episode = { media: "anilist:8:1:3", type: "series", action: "watched" };
  const media = { id: 8, format: "TV", status: "FINISHED", episodes: 12, mediaListEntry: null };
  for (const target of ["anilist:8", "anilist:8:1:3"]) {
    const rows = await previewTracker({ items: [episode, { ...episode, media: target, action: "unwatched" }] },
      () => ({}), () => [media]);
    assert.equal(rows[1].held, false);
    assert.match(rows[1].result, /Superseded/);
    assert.ok(rows.every(row => !row.write && !row.writes?.length));
  }
});
