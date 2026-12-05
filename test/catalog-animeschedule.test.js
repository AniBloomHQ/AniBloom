import test from "node:test";
import assert from "node:assert/strict";
import { querySubSchedulePage } from "../lib/catalog-animeschedule.js";
import { catalogResponseCacheKey, setCatalogRuntimeCacheForTests } from "../lib/catalog-runtime-cache.js";

test("subbed schedules cross ISO week years, exclude raw and delayed entries, and use linked AniList IDs", async t => {
  const cache = new Map();
  setCatalogRuntimeCacheForTests(cache);
  const token = process.env.ANIMESCHEDULE_API_TOKEN;
  process.env.ANIMESCHEDULE_API_TOKEN = "test-only";
  t.after(() => {
    setCatalogRuntimeCacheForTests(null);
    if (token === undefined) delete process.env.ANIMESCHEDULE_API_TOKEN;
    else process.env.ANIMESCHEDULE_API_TOKEN = token;
  });
  const start = Date.parse("2027-01-03T23:00:00Z");
  const end = Date.parse("2027-01-05T00:00:00Z");
  const weeks = [], lookups = [];
  const sunday = { route: "season-2", episodeDate: "2027-01-03T23:30:00Z", airType: "sub", episodeNumber: 9 };
  const monday = { ...sunday, route: "other", episodeDate: "2027-01-04T01:00:00Z" };
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input);
    if (url.hostname === "graphql.anilist.co") {
      assert.ok(!new Headers(init.headers).has("Authorization"));
      assert.deepEqual(JSON.parse(init.body).variables.ids, [11, 22]);
      return Response.json({ data: { Page: { media: [{ id: 22 }, { id: 11 }] } } });
    }
    assert.equal(url.hostname, "animeschedule.net");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer test-only");
    if (url.pathname.endsWith("/timetables/sub")) {
      weeks.push(url.searchParams.get("year") + "-" + url.searchParams.get("week"));
      return Response.json(url.searchParams.get("week") === "53"
        ? [sunday, { ...sunday, route: "missing-sub", airType: "raw" }, { ...sunday, airingStatus: "delayed-air", route: "delayed" }]
        : [sunday, monday, { ...monday, route: "missing-id" }]);
    }
    const route = url.pathname.split("/").at(-1);
    lookups.push(route);
    const link = { "season-2": "anilist.co/anime/11/example", other: "https://anilist.co/anime/22/", "missing-id": "https://example.org/anime/123/" }[route];
    return Response.json({ route, websites: { aniList: link } });
  });
  const future = await querySubSchedulePage(start, end, true, 1);
  assert.deepEqual(future.filter(row => row.media).map(row => [row.episode, row.airingAt, row.media.id]), [
    [9, Date.parse(sunday.episodeDate) / 1000, 11], [9, Date.parse(monday.episodeDate) / 1000, 22],
  ]);
  const previous = await querySubSchedulePage(start, end, false, 1);
  assert.deepEqual(previous.filter(row => row.media).map(row => row.media.id), [22, 11]);
  assert.deepEqual(weeks.sort(), ["2026-53", "2027-1"]);
  assert.deepEqual(lookups.sort(), ["missing-id", "other", "season-2"]);
});

test("only the two subbed schedule catalogs get distinct catalog cache keys", () => {
  for (const id of ["upcoming_3_days", "previous_3_days", "current_season"]) {
    const key = scheduleMode => catalogResponseCacheKey({ id, skip: 0, search: "", scheduleMode });
    assert.equal(key(), key("broadcast"));
    assert.equal(key() === key("sub"), id === "current_season");
  }
});
