import assert from "node:assert/strict";
import test from "node:test";
import { createAniListClient } from "../lib/anilist-profile.js";

const origin = "https://anibloom.example";
const credentials = { origin, clientId: "test-id", clientSecret: "test-secret", encryptionKey: "8d".repeat(32) };
const profileId = "test-profile";
const session = "test-profile-session";

function requestWithCookie(cookie) {
  return new Request(origin + "/anilist/callback", { headers: { cookie: cookie.split(";")[0] } });
}

test("AniList authorization uses a short-lived state bound to the initiating profile session", () => {
  let now = 1;
  const aniList = createAniListClient({ ...credentials, now: () => now });
  const first = aniList.start(profileId, session, null);
  const second = aniList.start(profileId, session, null);
  const state = new URL(first.location).searchParams.get("state");
  assert.notEqual(state, new URL(second.location).searchParams.get("state"));
  assert.doesNotMatch(first.cookie, /test-profile-session/);
  const callback = new URLSearchParams({ state, code: "test-code" });
  assert.equal(aniList.callback(requestWithCookie(second.cookie), callback), null);
  const denied = aniList.callback(requestWithCookie(first.cookie), new URLSearchParams({ state, error: "access_denied" }));
  assert.equal(denied.finish, false);
  assert.match(denied.cookie, /Max-Age=0/);
  const result = aniList.callback(requestWithCookie(first.cookie), callback);
  assert.equal(result.finish, true);
  assert.doesNotMatch(result.cookie, /test-code/);
  assert.equal(aniList.finish(requestWithCookie(result.cookie), profileId, "another-session"), null);
  assert.equal(aniList.finish(requestWithCookie(result.cookie), "another-profile", session), null);
  assert.equal(aniList.finish(requestWithCookie(result.cookie), profileId, session).code, "test-code");
  now += 601_000;
  assert.equal(aniList.callback(requestWithCookie(first.cookie), callback), null);
  assert.equal(aniList.finish(requestWithCookie(result.cookie), profileId, session), null);
});

test("AniList lists are bound to the authorized viewer and cached per connection revision", async () => {
  let listRequests = 0;
  let listOwner = 123;
  const aniList = createAniListClient({
    ...credentials,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      if (url.endsWith("/oauth/token")) {
        assert.equal(body.grant_type, "authorization_code");
        assert.equal(body.redirect_uri, origin + "/anilist/callback");
        return Response.json({ access_token: "test-access-token", expires_in: 3600 });
      }
      assert.equal(options.headers.Authorization, "Bearer test-access-token");
      if (body.query.includes("AniBloomViewer")) return Response.json({ data: { Viewer: { id: 123, name: "Test viewer" } } });
      assert.deepEqual(body.variables, { userId: 123 });
      listRequests++;
      return Response.json({ data: { MediaListCollection: { user: { id: listOwner }, lists: [
        { status: "CURRENT", entries: [
          { mediaId: 11, media: { type: "ANIME", format: "TV" } },
          { mediaId: 11, media: { type: "ANIME", format: "TV" } },
          { mediaId: 22, media: { type: "ANIME", format: "MOVIE" } },
          { mediaId: 33, media: { type: "MANGA", format: "MANGA" } },
        ] },
        { isCustomList: true, name: "A custom list", entries: [{ mediaId: 11, media: { type: "ANIME", format: "TV" } }] },
      ] } } });
    },
  });
  const connection = { ...await aniList.connect(profileId, "test-code"), revision: "first" };
  assert.doesNotMatch(JSON.stringify(connection), /test-access-token/);
  const [lists, sameLists] = await Promise.all([
    aniList.loadLists(profileId, connection), aniList.loadLists(profileId, connection),
  ]);
  assert.equal(listRequests, 1);
  assert.equal(lists, sameLists);
  assert.deepEqual(lists[0], { id: "anilist_status_current", name: "Watching", ids: [11, 22], series: [11], movie: [22] });
  assert.match(lists[1].id, /^anilist_custom_[0-9a-f]{32}$/);
  await assert.rejects(aniList.loadLists("other-profile", connection), /Reconnect AniList/);
  assert.equal(listRequests, 1);
  const [freshLists, sameFreshLists] = await Promise.all([
    aniList.loadLists(profileId, connection, { refresh: true }), aniList.loadLists(profileId, connection, { refresh: true }),
  ]);
  assert.equal(listRequests, 2);
  assert.notEqual(freshLists, lists);
  assert.equal(freshLists, sameFreshLists);
  aniList.dropCache(profileId);
  listOwner = 999;
  await assert.rejects(aniList.loadLists(profileId, connection), /did not return your anime lists/);
  listOwner = 123;
  await aniList.loadLists(profileId, connection);
  assert.equal(listRequests, 4);
});

test("AniList requires credentials and limits plain HTTP callbacks to loopback", () => {
  assert.equal(createAniListClient({ ...credentials, encryptionKey: "invalid" }), null);
  assert.equal(createAniListClient({ ...credentials, origin: "http://192.168.1.2:3017" }), null);
  assert.ok(createAniListClient({ ...credentials, origin: "http://localhost:3017" }));
});
