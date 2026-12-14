import test from "node:test";
import assert from "node:assert/strict";
import { renderProfilePage } from "../lib/addon-profile-page.js";
import { catalogDefinitions, getSeasonInfo } from "../lib/catalog-config.js";

const seasonInfo = getSeasonInfo(new Date("2026-12-14T00:00:00Z"));
const base = { id: "00000000-0000-4000-8000-000000000001", origin: "https://example.test", seasonInfo,
  definitions: catalogDefinitions(seasonInfo), settings: { titleStyle: "english", catalogIds: ["top_season"] }, aniListAvailable: true };
const integration = { name: "Fixture", revision: "revision", expired: false, savedCatalogs: [] };

test("connected AniList adds optional Nuvio step 6, review 7 and install 8", () => {
  const page = renderProfilePage({ ...base, mode: "edit", step: 6, integration });
  assert.match(page, /data-start-step="6" data-nuvio-step="6"/);
  assert.match(page, /data-profile-go="6">.*?Integrate Nuvio/);
  assert.match(page, /data-profile-go="7">.*?Review Catalogs/);
  assert.match(page, /data-profile-go="8">.*?Install Addon/);
  assert.match(page, /id="profile-step-6"[^>]*>Connect your Nuvio profile/);
  assert.match(page, /data-nuvio-sync/);
  const install = renderProfilePage({ ...base, mode: "install", integration, catalogCount: 1 });
  assert.match(install, /Step 8 of 8/);
});

test("disconnected or expired AniList keeps seven setup steps and omits Nuvio controls", () => {
  for (const connection of [undefined, { ...integration, expired: true }]) {
    const page = renderProfilePage({ ...base, mode: "edit", step: 6, integration: connection });
    assert.doesNotMatch(page, /data-nuvio-sync|Integrate Nuvio|data-profile-go="8"/);
    assert.match(page, /id="profile-step-6"[^>]*>Review catalogs/);
  }
});

test("Nuvio Sync is a separate dashboard tab only for an active AniList integration", () => {
  const dashboard = { catalogs: [], section: "nuvio" };
  const page = renderProfilePage({ ...base, mode: "dashboard", dashboard, integration });
  assert.match(page, /data-initial-tab="profile-nuvio-tab"/);
  assert.match(page, /id="profile-nuvio-tab"[^>]*>Nuvio Sync/);
  const trackerPanel = page.slice(page.indexOf('<section id="profile-tracker-panel"'), page.indexOf('<section id="profile-nuvio-panel"'));
  assert.doesNotMatch(trackerPanel, /data-nuvio-sync/);
  assert.equal((page.match(/data-nuvio-sync/g) ?? []).length, 1);
  for (const connection of [undefined, { ...integration, expired: true }]) {
    assert.doesNotMatch(renderProfilePage({ ...base, mode: "dashboard", dashboard, integration: connection }), /profile-nuvio-tab|data-nuvio-sync/);
  }
});

test("password confirmation failures return to the shifted review step with the save dialog intact", () => {
  const page = renderProfilePage({ ...base, mode: "edit", integration, step: 6, error: true,
    message: "The profile password is incorrect." });
  assert.match(page, /data-start-step="7"/);
  assert.match(page, /id="save-confirmation"[^>]*data-password-error/);
});
