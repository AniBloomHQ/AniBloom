import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import handler from "../api/home-selector.js";
import { createAddonProfileHandler } from "../api/addon-profile.js";
import { getDonationUrl } from "../lib/site-footer.js";
import { createPreviewServer } from "../scripts/dev-server.js";

function render() {
  let html = "";
  const res = { status() { return this; }, setHeader() {}, send(value) { html = value; return value; } };
  handler({}, res);
  return html;
}

test("homepage links to the public privacy and service disclosure", () => {
  const html = render();
  assert.match(html, /href="\/privacy\.html"/);
  assert.doesNotMatch(html, /document\.cookie|localStorage|sessionStorage|sendBeacon|google-analytics|googletagmanager|posthog/i);
  assert.match(html, /Privacy and Data/);
  assert.equal((html.match(/href="\/privacy\.html"/g) || []).length, 1);
});

test("homepage, profile pages, and privacy page provide the same footer links in order", async () => {
  const profile = createAddonProfileHandler({ origin: "https://anibloom.example" });
  const pages = [
    render(),
    await (await profile(new Request("https://anibloom.example/configure"))).text(),
    await (await profile(new Request("https://anibloom.example/login"))).text(),
    await readFile(new URL("../privacy.html", import.meta.url), "utf8"),
  ];
  for (const [index, page] of pages.entries()) {
    const footerLinks = page.match(/<nav class="footer-links"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    assert.ok(footerLinks);
    assert.deepEqual([...footerLinks.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(match => match.slice(1)), [
      ["https://github.com/AniBloomHQ/AniBloom", "Open Source"],
      [index === pages.length - 1 ? "https://buymeacoffee.com/mark475" : getDonationUrl(), "Buy Me a Coffee"],
      ["/privacy.html", "Privacy and Data"],
    ]);
  }
});

test("privacy disclosure accurately describes app data, third parties, and limits", async () => {
  const html = await readFile(new URL("../privacy.html", import.meta.url), "utf8");
  for (const phrase of [
    "The default install needs no sign-in",
    "salted password hash",
    "session cookie scoped to its configuration page",
    "IP address",
    "SHA-256",
    "search",
    "AniList",
    "The Movie Database",
    "Upstash",
    "Vercel",
    "IMDb",
    "Kitsu",
    "ARM",
    "Fribb",
    "AniBridge",
    "AniMap",
    "IDMapper",
    "Anime Mapper",
    "AnimeAPI",
    "does not set analytics or advertising cookies",
    "retention period",
    "third-party services",
  ]) assert.ok(html.toLowerCase().includes(phrase.toLowerCase()), phrase);
  assert.match(html, /https:\/\/anilist\.co\/privacy/);
  assert.match(html, /https:\/\/vercel\.com\/legal\/privacy-notice/);
  assert.match(html, /https:\/\/upstash\.com\/trust\/privacy/);
  assert.match(html, /https:\/\/www\.themoviedb\.org\/privacy-policy/);
  assert.match(html, /encrypted access token/);
  assert.match(html, /cached in server memory for up to five minutes/);
  assert.doesNotMatch(html, /we never collect ip|we delete all data after|gdpr compliant/i);
});


test("preview server serves the privacy disclosure page", async (t) => {
  const server = createPreviewServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/privacy.html`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(await response.text(), /Privacy &amp; service data/);
});
