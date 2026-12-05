import assert from "node:assert/strict";
import test from "node:test";
import { collectGroupedCatalogRows, resolveCatalogSeriesRoots } from "../lib/catalog-series-groups.js";

test("groups KonoSuba's numbered seasons and linked Bonus Stage, and follows the movie bridge to season one", async () => {
  const title = "KONOSUBA -God's blessing on this wonderful world!";
  const media = (id, english, format = "TV") => ({ id, title: { english }, format, relations: { edges: [] } });
  const first = media(21202, title);
  const second = media(21699, title + " 2");
  const movie = media(102976, title + "- Legend of Crimson", "MOVIE");
  const third = media(136804, title + " 3");
  const bonus = media(181244, title.toUpperCase() + " 3 -BONUS STAGE-", "OVA");
  const spinoff = media(150075, "KONOSUBA -An Explosion on This Wonderful World!");
  const namedOVA = media(21574, title + ": God's Blessings On This Wonderful Choker!", "OVA");
  const link = (source, relationType, target) => {
    const { id, title, format } = target;
    source.relations.edges.push({ relationType, node: { id, title, format } });
  };
  link(first, "SEQUEL", second);
  link(second, "PREQUEL", first);
  link(second, "SEQUEL", movie);
  link(movie, "PREQUEL", second);
  link(movie, "SEQUEL", third);
  link(third, "PREQUEL", movie);
  link(bonus, "PARENT", third);
  link(spinoff, "PARENT", first);
  link(namedOVA, "PARENT", first);

  const batches = [[third, spinoff, second], [bonus, first, movie, namedOVA]];
  const collect = options => collectGroupedCatalogRows(async page => ({ rows: batches[page - 1], last: page === batches.length }),
    { limit: 5, maxPages: batches.length, ...options });
  assert.deepEqual(await collect(), [third, spinoff, movie, namedOVA]);
  assert.deepEqual(await collect({ skip: 2 }), [movie, namedOVA]);
  assert.deepEqual(await collectGroupedCatalogRows(async () => ({ rows: [bonus, third, first], last: true }),
    { limit: 5, maxPages: 1 }), [bonus]);

  const publicMedia = new Map([first, second, third, movie].map(row => [row.id, row]));
  const roots = await resolveCatalogSeriesRoots([third, bonus, spinoff, movie, namedOVA],
    async ids => ids.map(id => publicMedia.get(id)).filter(Boolean));
  assert.deepEqual(roots, new Map([[third.id, first], [bonus.id, first]]));
});

test("a linked movie needs a verified same-series predecessor to supply the TV series card", async () => {
  const title = "Example anime";
  const movie = { id: 2, title: { english: title + ": The Movie" }, format: "MOVIE", relations: { edges: [
    { relationType: "PREQUEL", node: { id: 1, title: { english: "Different anime" }, format: "TV" } },
  ] } };
  const season = { id: 3, title: { english: title + " 2" }, format: "TV", relations: { edges: [
    { relationType: "PREQUEL", node: movie },
  ] } };
  assert.equal((await resolveCatalogSeriesRoots([season], async () => [movie])).size, 0);
});
