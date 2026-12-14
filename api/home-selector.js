import { renderCatalogPreviewDialog } from "../lib/catalog-preview-dialog.js";
import { getNuvioInstallUrl } from "../lib/nuvio-install.js";
import { readHomeProfileCookie, verifyHomeProfileCookie } from "../lib/addon-profile-auth.js";
import { createHostedProfileStore, normalizeProfileId } from "../lib/addon-profile-store.js";
import { BASE_URL, resolvePublicOrigin } from "./config.js";
import { getDonationUrl, renderSiteFooter } from "../lib/site-footer.js";

const CATALOGS = [
  ["Upcoming 3 days", "upcoming_3_days", "Anime with new episodes airing in the next 3 days."],
  ["Previous 3 days", "previous_3_days", "Anime that aired in the last 3 days."],
  ["Current Season", "current_season", "Anime in the current season."],
  ["Current Season Movies", "current_season_movies", "Movies from the current season."],
  ["Previous Season", "previous_season", "Anime from the recently ended season."],
  ["Previous Season Movies", "previous_season_movies", "Movies from the recently ended season."],
  ["Upcoming Season", "upcoming_season", "Anime from the next upcoming season."],
  ["Upcoming Season Movies", "upcoming_season_movies", "Movies from the next upcoming season."]
];

// All supported catalogs are advertised by the default manifest; Nuvio manages row visibility.
const ADDITIONAL_CATALOGS = [
  ["Top Anime of the Season", "top_season", "Popular anime from the current Japanese broadcast season."],
];

function icon(id) {
  const paths = {
    top_season: '<path d="M15 10h18v9c0 7-4 12-9 12s-9-5-9-12v-9Z"/><path d="M15 13H8v5c0 6 4 10 10 10M33 13h7v5c0 6-4 10-10 10"/><path d="M24 31v7M18 38h12M15 42h18"/><path d="m24 14 2.1 4.3 4.7.7-3.4 3.3.8 4.7-4.2-2.2-4.2 2.2.8-4.7-3.4-3.3 4.7-.7Z" fill="currentColor" stroke="none"/>',
    upcoming_3_days: '<rect x="7" y="10" width="27" height="29" rx="4"/><path d="M14 6v9M27 6v9M8 19h25"/><circle cx="33" cy="31" r="10" fill="#fce5ef" stroke="currentColor" stroke-width="2.5"/><path d="M33 25v6l4 2"/>',
    current_season: '<circle cx="24" cy="24" r="8"/><path d="M24 5v6M24 37v6M5 24h6M37 24h6M10.6 10.6l4.2 4.2m18.4 18.4 4.2 4.2m0-26.8-4.2 4.2M14.8 33.2l-4.2 4.2"/>',
    previous_season: '<rect x="7" y="9" width="34" height="32" rx="4"/><path d="M15 5v9M33 5v9M8 18h32"/><path d="m17 29 5 5 10-11"/>',
    upcoming_season: '<rect x="7" y="10" width="34" height="31" rx="4"/><path d="M15 6v9M33 6v9M8 19h32M24 35V24m-5 5 5-5 5 5"/>',
    previous_3_days: '<path d="M7 7v10h10"/><path d="M7 17a17 17 0 1 1 2 15"/><path d="M24 14v10l7 5"/>',
    current_season_movies: '<rect x="5" y="9" width="38" height="30" rx="4"/><path d="M13 9v30M35 9v30M5 17h8m-8 14h8m22-14h8m-8 14h8"/>',
    previous_season_movies: '<rect x="5" y="9" width="38" height="30" rx="4"/><path d="M13 9v30M35 9v30M5 17h8m-8 14h8m22-14h8m-8 14h8"/><circle cx="35" cy="32" r="10" fill="#fce5ef" stroke="currentColor" stroke-width="2.5"/><path d="m30 32 3 3 6-7"/>',
    upcoming_season_movies: '<rect x="5" y="9" width="38" height="30" rx="4"/><path d="M13 9v30M35 9v30M5 17h8m-8 14h8m22-14h8m-8 14h8"/><circle cx="35" cy="32" r="10" fill="#fce5ef" stroke="currentColor" stroke-width="2.5"/><path d="M35 37V27m-4 4 4-4 4 4"/>'
  };
  return '<svg viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">' + (paths[id] || '<circle cx="24" cy="24" r="14"/><path d="M24 16v16M16 24h16"/>') + '</svg>';
}

function iconName(id) {
  const names = {
    top_season: "trophy",
    upcoming_3_days: "calendar-clock",
    current_season: "sun",
    previous_season: "calendar-check",
    upcoming_season: "calendar-arrow-up",
    previous_3_days: "history",
    current_season_movies: "film",
    previous_season_movies: "film-check",
    upcoming_season_movies: "film-up"
  };
  return names[id] || "calendar";
}
function card(item, { routePrefix = "", optional = false } = {}) {
  const [name, id, description] = item;
  const type = id.endsWith("_movies") ? "movie" : "series";
  const url = `${BASE_URL}${routePrefix}/catalog/${type}/${id}.json`;
  const className = optional ? "catalog-card catalog-card-optional" : "catalog-card";
  return '<a class="' + className + '" href="' + url + '" data-preview-catalog="' + id + '" data-preview-type="' + type + '" data-preview-name="' + name + '" aria-haspopup="dialog" aria-controls="catalog-preview" aria-label="Open ' + name + ' catalog"><span class="catalog-icon" data-icon="' + iconName(id) + '" aria-hidden="true">' + icon(id) + '</span><span class="catalog-copy"><strong>' + name + '</strong><span>' + description + '</span><span class="preview-prompt">Preview titles <span aria-hidden="true">↗</span></span></span><svg class="catalog-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-7-7 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>';
}

function setupSection(manifest, profileId) {
  const instanceInstall = getNuvioInstallUrl(manifest);
  const install = instanceInstall ?? getNuvioInstallUrl(`${resolvePublicOrigin()}/manifest.json`);
  const manualLabel = instanceInstall ? "Open manifest URL for manual setup" : "Open local manifest URL for manual setup";
  const profilePath = profileId ? `/${profileId}/configure?dashboard=1` : null;
  const options = [
    [install, "Install default manifest", instanceInstall ? "English titles and all nine catalogs." : "English titles and all nine catalogs from the public AniBloom add-on."],
    profilePath ? [profilePath, "View profile", "See your saved catalogs, AniList connection, and install options."]
      : ["/login", "Sign in", "Log in to your profile or create a user to choose your catalogs."],
  ];
  return `<section class="install-guide" id="install" aria-labelledby="install-heading"><div class="container">
    <div class="install-options setup-panel">
      <h2 id="install-heading">Get started</h2>
      <p>Install all nine built-in catalogs, or create a protected profile with your title language, smart catalogs and AniList lists.</p>
      <button class="setup-start" id="start-setup" type="button" aria-haspopup="dialog" aria-controls="setup-dialog" hidden><span aria-hidden="true">▷</span> Start setup</button>
      <p class="setup-fallback"><a href="${install}">Install default manifest</a> or <a href="${profilePath ?? "/login"}">${profilePath ? "view your profile" : "sign in"}</a>.</p>
      <p class="setup-sign-in">${profilePath ? `Signed in. <a href="${profilePath}">View profile</a>.`
        : 'Already have a profile? <a href="/login">Sign in</a>.'}</p>
      <p class="setup-manual"><a class="guide-install-link" href="${manifest}">${manualLabel}</a></p>
    </div>
    <dialog class="catalog-preview setup-dialog" id="setup-dialog" aria-labelledby="setup-heading">
      <div class="preview-header"><h2 id="setup-heading">Set up AniBloom</h2><button class="preview-close" type="button" aria-label="Close setup" autofocus>×</button></div>
      <ul class="setup-choices">
        ${options.map(([href, label, description]) => `<li><a class="setup-choice" href="${href}">
          <span class="setup-choice-copy">
            <span class="setup-choice-title">${label}</span>
            <span class="setup-choice-description">${description}</span>
          </span>
          <span class="setup-choice-arrow" aria-hidden="true">→</span>
        </a></li>`).join("")}
      </ul>
    </dialog>
  </div></section>`;
}

function exploreSection(profileId) {
  const configure = profileId ? `/${profileId}/configure` : "/configure";
  const smartPath = profileId ? `${configure}?step=4` : configure;
  const aniListPath = profileId ? `${configure}?step=5` : configure;
  return `<section class="catalog-section section-reveal" id="catalogs"><div class="container">
    <div class="section-heading"><h2>Explore catalogs</h2>
      <p>Start with <strong>9 built-in catalogs</strong>, create your own with smart rules, or bring your AniList lists into Nuvio.</p>
    </div>
    <div class="catalog-explore-tabs" role="tablist" aria-label="Explore catalog sources" hidden>
      ${[["builtin", "Built-in (9)"], ["smart", "Smart catalogs"], ["anilist", "AniList lists"]].map(([key, label], index) =>
        `<button type="button" id="explore-tab-${key}" role="tab" aria-selected="${index === 0}" aria-controls="explore-panel-${key}" tabindex="${index === 0 ? 0 : -1}" data-explore-tab="${key}">${label}</button>`).join("")}
    </div>
    <div id="explore-panel-builtin" data-explore-panel="builtin" aria-labelledby="explore-tab-builtin">
      <h3>Built-in catalogs</h3>
      <p class="catalog-explore-intro">Seasonal series and movies, episode schedules and popular anime. Select a catalog to preview its titles.</p>
      <div class="catalog-grid">${CATALOGS.map((item) => card(item)).join("")}</div>
      <section class="optional-catalogs" aria-labelledby="optional-catalogs-heading">
        <h3 id="optional-catalogs-heading">More included catalogs</h3>
        <p>Top Anime of the Season is the ninth built-in catalog and may be hidden from Home initially. In Nuvio Web, use Settings → Home. On supported TV and mobile clients, open Catalog Customization to enable or reorder it. A newly enabled ranking row may generate extra requests.</p>
        <div class="catalog-grid optional-catalog-grid">${ADDITIONAL_CATALOGS.map((item) => card(item, { optional: true })).join("")}</div>
      </section>
    </div>
    <div id="explore-panel-smart" data-explore-panel="smart" aria-labelledby="explore-tab-smart">
      <div class="catalog-explore-detail">
        <div>
          <h3>Build catalogs around what you like</h3>
          <p>Create up to six smart catalogs in your profile. Matching titles update as anime meet your rules.</p>
          <ul><li>Choose series or movies.</li><li>Filter by genre, release status, release window and minimum score.</li><li>Sort by popularity, rating or newest releases.</li></ul>
          <a class="catalog-setup-link" href="${smartPath}">${profileId ? "Create a smart catalog" : "Create a profile for smart catalogs"}</a>
        </div>
        <div>
          <h3>Preview and personalize</h3>
          <p>Preview matching titles before adding a catalog. Give it a name, arrange it in your lineup and choose Home or Discover only placement in supported Nuvio clients.</p>
          <p>On your profile and setup review, browse inline poster rows with All, Series and Movies tabs. Edit your rules later using the same manifest URL.</p>
        </div>
      </div>
    </div>
    <div id="explore-panel-anilist" data-explore-panel="anilist" aria-labelledby="explore-tab-anilist">
      <div class="catalog-explore-detail">
        <div>
          <h3>Your AniList lists in Nuvio</h3>
          <p>Connect your AniList account from your profile and choose the anime lists to include, including lists from a private account.</p>
          <ul><li>Import status lists and custom lists.</li><li>Get separate series and movie catalogs for mixed lists.</li><li>Refresh lists and preview titles before saving.</li></ul>
          <a class="catalog-setup-link" href="${aniListPath}">${profileId ? "Manage AniList lists" : "Create a profile to connect AniList"}</a>
        </div>
        <div>
          <h3>Keep your discovery lineup personal</h3>
          <p>Optionally hide completed anime from built-in catalogs using your AniList history. Choose which imported lists appear in your lineup.</p>
          <p>Anyone with your saved manifest URL can see titles in the lists you include, including private entries. AniList sign-in requires configuration on the AniBloom instance you use.</p>
        </div>
      </div>
    </div>
  </div></section>`;
}

function featureIcon(kind) {
  const paths = {
    layers: '<path d="m24 5 18 10-18 10L6 15 24 5Z"/><path d="m6 23 18 10 18-10M6 31l18 10 18-10"/>',
    radio: '<path d="M14 10Q2 24 14 38M34 10Q46 24 34 38M20 17Q13 24 20 31M28 17Q35 24 28 31"/><circle cx="24" cy="38" r="3" fill="currentColor" stroke="none"/>',
    bolt: '<path d="m27 3-19 24h14l-2 18 20-26H26l1-16Z" fill="currentColor" stroke="none"/>',
    profile: '<circle cx="24" cy="16" r="8"/><path d="M9 42v-5a15 15 0 0 1 30 0v5"/>',
    smart: '<path d="M8 12h32M8 24h32M8 36h32"/><circle cx="18" cy="12" r="4" fill="#202327"/><circle cx="31" cy="24" r="4" fill="#202327"/><circle cx="21" cy="36" r="4" fill="#202327"/>',
    preview: '<rect x="5" y="8" width="16" height="30" rx="3"/><rect x="27" y="8" width="16" height="30" rx="3"/><path d="M10 31h6m16 0h6"/>'
  };
  return '<svg viewBox="0 0 48 48" aria-hidden="true">' + paths[kind] + '</svg>';
}

const hostedProfileStore = createHostedProfileStore();

export default function handler(req, res, { profileStore = hostedProfileStore } = {}) {
  const cookie = readHomeProfileCookie(req.headers?.cookie);
  const id = normalizeProfileId(cookie?.id);
  if (!id || !profileStore) return renderHome(res);
  return Promise.resolve().then(() => profileStore.get(id)).then(profile => {
    const signedIn = typeof profile?.sessionKey === "string" && verifyHomeProfileCookie(cookie, profile.sessionKey);
    return renderHome(res, signedIn ? id : undefined);
  }, () => renderHome(res));
}

function renderHome(res, profileId) {
  const manifest = BASE_URL + "/manifest.json";
  const donate = getDonationUrl();
  const html = [
    '<!doctype html><html lang="en"><head>',
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="dark light"><meta name="theme-color" content="#090B0D">',
    '<meta name="description" content="Discover anime in Nuvio with nine built-in catalogs, password-protected profiles, smart catalogs, AniList imports and inline poster previews.">',
    '<title>AniBloom — Anime Discovery for Nuvio</title><link rel="stylesheet" href="/assets/anibloom.css"><link rel="stylesheet" href="/assets/site-scroll.css"><script src="/assets/site-scroll.js" defer></script><script src="/assets/anibloom-home.js" defer></script><script src="/assets/catalog-preview-dialog.js" defer></script></head><body>',
    '<a class="skip-link" href="#main-content">Skip to content</a>',
    '<header class="site-header"><div class="container header-inner">',
    '<a class="brand" href="#home" aria-label="AniBloom home"><img src="/assets/anibloom-icon.png" width="43" height="43" alt=""><span class="brand-name">AniBloom</span><span class="brand-tagline">Anime Discovery for Nuvio</span></a>',
    '<nav class="desktop-nav" aria-label="Main navigation"><a class="active" href="#home" data-section-link="home" aria-current="location">Overview</a><a href="#catalogs" data-section-link="catalogs">Catalogs</a><a href="#about" data-section-link="about">About</a><a class="header-coffee" href="' + donate + '" target="_blank" rel="noopener noreferrer" aria-label="Buy me a coffee" title="Buy me a coffee"><span>Buy me a coffee</span><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h12v7a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8Z"/><path d="M16 9h2a3 3 0 0 1 0 6h-2M3 22h15M7 2v2m4-2v2"/></svg></a></nav>',
    '<a class="install-button header-install" href="#install"><span aria-hidden="true">↓</span> Add to Nuvio</a>',
    '<details class="mobile-menu"><summary aria-label="Open navigation menu"><span class="menu-icon" aria-hidden="true"><span></span></span></summary><nav aria-label="Mobile navigation"><a class="active" href="#home" data-section-link="home" aria-current="location">Overview</a><a href="#catalogs" data-section-link="catalogs">Catalogs</a><a href="#about" data-section-link="about">About</a><a href="' + donate + '" target="_blank" rel="noopener noreferrer">Buy me a coffee</a><a href="#install">Add to Nuvio</a></nav></details>',
    '</div></header><main id="main-content">',
    '<section class="hero-section" id="home"><div class="hero-stage"><div class="container hero-grid"><div class="hero-copy">',
    '<h1>Discover anime.<br>Every season.</h1><p class="hero-lead">Anime discovery catalogs, organized for Nuvio.</p>',
    '<p class="hero-description">Explore seasonal anime and movies, build smart catalogs, and bring your AniList lists into a personal Nuvio lineup.</p>',
    '<div class="hero-actions"><a class="install-button" href="#install"><span aria-hidden="true">↓</span> Add to Nuvio</a><a class="outline-button" href="#catalogs">Explore catalogs →</a></div>',
    '<p class="metadata-provider-note">Catalogs only. Use a separate metadata provider in Nuvio<br>(e.g., ioametadata, Xperience, BingeCat, or other compatible providers).</p>',
    '</div></div>',
    '<div class="hero-art"><img src="/assets/anibloom-anime-hero-artwork.webp" width="1024" height="683" alt="Anime-inspired Nuvio discovery interface on a tablet and phone, framed by cherry blossoms" fetchpriority="high"></div></div>',
    '<div class="container features"><article class="feature"><span class="feature-icon">' + featureIcon("layers") + '</span><div><h2>Seasonal discovery</h2><p>Browse anime by season, including upcoming, current, and previous releases.</p></div></article>',
    '<article class="feature"><span class="feature-icon" data-icon="radio">' + featureIcon("radio") + '</span><div><h2>Airing now &amp; next</h2><p>Follow the next and previous three days of episodes. Profiles can choose original broadcast or English-subbed schedules when available.</p></div></article>',
    '<article class="feature"><span class="feature-icon">' + featureIcon("bolt") + '</span><div><h2>AniList catalogs</h2><p>Import selected anime lists, including private lists. You can also hide completed anime from your built-in catalogs.</p></div></article>',
    '<article class="feature"><span class="feature-icon">' + featureIcon("profile") + '</span><div><h2>Saved profiles</h2><p>Protect your profile with a password, choose English or Japanese titles, and update your lineup using the same manifest URL.</p></div></article>',
    '<article class="feature"><span class="feature-icon">' + featureIcon("smart") + '</span><div><h2>Smart catalogs</h2><p>Create up to six catalogs with rules for genre, release status, release date and score. Sort by popularity, rating or newest releases.</p></div></article>',
    '<article class="feature"><span class="feature-icon">' + featureIcon("preview") + '</span><div><h2>Inline previews</h2><p>Browse poster rows on your profile and setup review. Filter by All, Series or Movies before installing.</p></div></article></div></section>',
    setupSection(manifest, profileId),
    exploreSection(profileId),
    '<section class="about-section section-reveal" id="about"><div class="container"><div class="about-grid"><div class="about-label"><span class="about-kicker">About AniBloom</span><h2>What AniBloom is</h2></div><div class="about-copy"><p>AniBloom is a catalog-only Nuvio addon for discovering anime. It organizes titles into focused catalogs for upcoming episodes, recently aired episodes, and current, previous, and upcoming seasons—including seasonal movies.</p><p>It helps you find what to watch. Nuvio and your separately installed providers handle the metadata and playback experience.</p></div><div class="about-label about-label-secondary"><h2>What AniBloom is not</h2></div><div class="about-copy"><p>AniBloom is not a streaming service, media host, or metadata provider. It does not host, store, stream, or distribute anime, and it does not provide metadata such as descriptions, artwork, or episode information.</p><p>To see detailed titles and artwork in Nuvio, use a compatible metadata provider alongside AniBloom.</p></div></div><section class="donation-section reveal-on-scroll" id="support" aria-labelledby="support-heading"><div><h2 id="support-heading">Support the addon</h2><p>Your support helps keep AniBloom maintained.</p></div><a class="button donation-button" data-support-button href="' + donate + '" target="_blank" rel="noopener noreferrer">Support development</a></section></div></section></main>',
    renderSiteFooter({ showSubtitle: true }),
    renderCatalogPreviewDialog(),
    '<script>(function(){const links=Array.from(document.querySelectorAll("[data-section-link]"));const sections=links.map(link=>document.getElementById(link.dataset.sectionLink)).filter(Boolean);const header=document.querySelector(".site-header");const revealItems=Array.from(document.querySelectorAll(".feature,.catalog-card,.about-label,.about-copy,.donation-section,.section-reveal"));const setActive=id=>links.forEach(link=>{const active=link.dataset.sectionLink===id;link.classList.toggle("active",active);if(active)link.setAttribute("aria-current","location");else link.removeAttribute("aria-current");});const updateActive=()=>{header?.classList.toggle("is-floating",window.scrollY>24);const marker=Math.min(window.innerHeight*0.35,260);let current=sections[0];for(const section of sections){if(section.getBoundingClientRect().top<=marker)current=section;else break;}setActive(current.id);header?.classList.toggle("is-floating",window.scrollY>24);};const reveal = (entries, observer) => entries.forEach(entry => { if (!entry.isIntersecting) return; entry.target.classList.add("is-visible"); observer.unobserve(entry.target); });const sectionObserver=new IntersectionObserver(reveal,{threshold:.1,rootMargin:"0px 0px -18%"});const cardObserver=new IntersectionObserver(reveal,{threshold:.25,rootMargin:"0px 0px -12%"});revealItems.forEach(item=>{item.classList.add("reveal-on-scroll");if(item.classList.contains("catalog-card"))cardObserver.observe(item);else if(item.classList.contains("section-reveal"))sectionObserver.observe(item);else sectionObserver.observe(item);});links.forEach(link=>link.addEventListener("click",()=>setActive(link.dataset.sectionLink)));window.addEventListener("scroll",updateActive,{passive:true});window.addEventListener("resize",updateActive);window.addEventListener("hashchange",updateActive);updateActive();})();</script></body></html>'
  ].join("");
  res.status(200);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Vary", "Cookie");
  return res.send(html);
}
