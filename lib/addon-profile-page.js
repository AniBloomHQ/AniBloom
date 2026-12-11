import { TITLE_PREFERENCES } from "./title-preference.js";
import { ANILIST_CATALOG_GENRES, catalogDefinitions } from "./catalog-config.js";
import { renderCatalogPreviewDialog } from "./catalog-preview-dialog.js";
import { getNuvioInstallUrl } from "./nuvio-install.js";
import { MAX_SMART_CATALOGS, SMART_SORTS, SMART_STATUSES } from "./smart-catalog.js";
import { getDonationUrl, renderSiteFooter } from "./site-footer.js";

const TITLE_LABELS = { english: "English", native: "Japanese" };
const PROFILE_STEPS = ["Protect Profile", "Select Language", "Select Built-in Catalogs", "Create Smart Catalogs", "Integrate AniList", "Review Catalogs", "Install Addon"];
export const PROFILE_SMART_STEP = 4;
export const PROFILE_ANILIST_STEP = 5;
export const PROFILE_REVIEW_STEP = 6;
export const PROFILE_CATALOG_REQUIRED = "Choose a built-in catalog in Step 3 or add a smart catalog.";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function newPasswordFields() {
  return `<label for="profile-password">Create a password</label>
    <input id="profile-password" name="password" type="password" autocomplete="new-password" minlength="12" aria-describedby="password-help" required>
    <p id="password-help" class="profile-help">Use at least 12 characters. Save your password somewhere safe. Password recovery is unavailable.</p>
    <label for="profile-confirm">Repeat password</label>
    <input id="profile-confirm" name="confirmation" type="password" autocomplete="new-password" minlength="12" required>`;
}

export function renderProfilePage({ mode, seasonInfo, definitions, settings, id, origin, loginId, message, error, step = 1,
  setupPending = false, integration, aniListAvailable, subScheduleAvailable, aniListCatalogCount = 0, authorizeUrl, savedReview, resumeAvailable, dashboard, catalogCount }) {
  const standaloneLogin = mode === "login" && !id;
  const showPreviews = mode === "create" || mode === "edit";
  const hasCatalogPreviews = showPreviews || mode === "dashboard";
  const installing = mode === "install";
  const title = {
    protect: "Protect your profile",
    create: "Create your AniBloom profile",
    login: standaloneLogin ? "Sign in to AniBloom" : "Sign in to edit your profile",
    edit: setupPending ? "Set up your AniBloom profile" : "Edit your AniBloom profile",
    dashboard: "Your AniBloom profile",
    "authorize-anilist": "Connect your AniList profile",
    install: "Install your AniBloom addon",
    unavailable: "Profile unavailable",
  }[mode];
  const description = {
    protect: "Create a password to get your profile UUID and start choosing catalogs.",
    create: "Choose your title style and preview catalogs before installing in Nuvio.",
    login: standaloneLogin ? "Use the UUID from your manifest URL and your profile password." : "Enter the password you set when you created this profile.",
    edit: setupPending ? "Choose your title language and catalogs, then install in Nuvio." : "Update the title language and catalogs for your Nuvio profile.",
    install: "Use your profile’s manifest URL to add AniBloom to Nuvio.",
  }[mode];
  const path = id ? `/${id}/configure` : "/configure";
  const notice = message
    ? `<p class="profile-notice${error ? " profile-error" : ""}" role="${error ? "alert" : "status"}">${escapeHtml(message)}</p>`
    : "";
  let content = "";
  let aside = "";
  if (mode === "login") {
    content = `<form class="profile-form" method="post" action="${standaloneLogin ? "/login" : path}">
      <input type="hidden" name="action" value="login">
      ${standaloneLogin ? `<label for="profile-id">Profile UUID</label>
      <input id="profile-id" type="text" name="profileId" value="${escapeHtml(loginId)}" autocomplete="username" autocapitalize="none" spellcheck="false" required>` : ""}
      <label for="profile-password">Profile password</label>
      <input id="profile-password" type="password" name="password" autocomplete="current-password" required>
      <div class="profile-auth-actions">
        <button class="install-button" type="submit">Log in</button>
        ${standaloneLogin ? '<a class="outline-button" href="/configure">Create user</a>' : ""}
      </div>
    </form>`;
    if (id) aside = renderInstallLinks(id, origin);
  } else if (mode === "protect") {
    content = `<form class="profile-form" method="post" action="/configure">
      <input type="hidden" name="action" value="protect">
      ${newPasswordFields()}
      <button class="install-button" type="submit">Create profile and continue</button>
    </form><p class="profile-help profile-form-link">Already have a profile? <a class="guide-install-link" href="/login">Sign in</a>.</p>`;
  } else if (showPreviews) {
    const creating = mode === "create";
    const chosen = settings.catalogIds;
    const names = Object.fromEntries(TITLE_PREFERENCES.map(style => [
      style, Object.fromEntries(catalogDefinitions(seasonInfo, style).map(catalog => [catalog.id, catalog.name])),
    ]));
    const ordered = [...chosen.map(id => definitions.find(catalog => catalog.id === id)).filter(Boolean),
      ...definitions.filter(catalog => !chosen.includes(catalog.id))];
    const language = `
      <label for="title-style">Anime title style</label>
      <div class="profile-select">
        <select id="title-style" name="titleStyle" required>${TITLE_PREFERENCES.map(style =>
          `<option value="${style}"${style === settings.titleStyle ? " selected" : ""}>${TITLE_LABELS[style]}</option>`
        ).join("")}</select>
      </div>`;
    const catalogs = `
      <fieldset aria-describedby="profile-catalog-help"><legend class="profile-sr-only">Catalogs</legend>
        <p class="profile-help" id="profile-catalog-help">Select and order the built-in catalogs you want. You can create smart catalogs in Step ${PROFILE_SMART_STEP}.</p>
        <label for="episode-schedule">Episode schedule</label>
        <div class="profile-select"><select id="episode-schedule" name="scheduleMode" aria-describedby="episode-schedule-help">
          <option value="broadcast"${settings.scheduleMode !== "sub" ? " selected" : ""}>Original broadcast (default)</option>
          <option value="sub"${settings.scheduleMode === "sub" ? " selected" : subScheduleAvailable ? "" : " disabled"}>English-subbed</option>
        </select></div>
        <p class="profile-help" id="episode-schedule-help">Applies to Upcoming 3 days and Previous 3 days. English-subbed times come from <a href="https://animeschedule.net/">AnimeSchedule</a>.${subScheduleAvailable ? "" : " English-subbed schedules are currently unavailable on this instance."}</p>
        <div class="profile-catalog-presets" role="group" aria-label="Catalog presets" data-catalog-presets hidden>
          <button type="button" class="outline-button" data-preset="all">All 9</button>
          <button type="button" class="outline-button" data-preset="seasonal">Seasonal Series</button>
          <button type="button" class="outline-button" data-preset="movies">Movies Only</button>
        </div>
        <ol class="profile-catalogs" data-catalog-order>
        ${ordered.map(({ id, type }) => {
          const label = escapeHtml(names[settings.titleStyle]?.[id] || names.english[id]);
          const nameOptions = TITLE_PREFERENCES.map(style => `data-${style}="${escapeHtml(names[style][id])}"`).join(" ");
          return `<li data-catalog-type="${type}"><label><input name="catalog" type="checkbox" value="${id}"${chosen.includes(id) ? " checked" : ""}>
             <span data-catalog-name ${nameOptions}>${label}</span></label>
            <div class="profile-order"><button class="outline-button profile-preview-button" type="button" data-preview-catalog="${id}" data-preview-name="${label}" aria-label="Preview ${label}" aria-haspopup="dialog" aria-controls="catalog-preview" hidden>Preview</button>
              <button class="outline-button" type="button" data-move="up" aria-label="Move ${label} up">↑</button>
              <button class="outline-button" type="button" data-move="down" aria-label="Move ${label} down">↓</button></div></li>`;
        }).join("")}
      </ol><p id="profile-order-status" class="profile-sr-only" role="status"></p></fieldset>`;
    const anilist = renderAniListStep({ creating, path, integration, aniListAvailable, completedFilterRevision: settings.completedFilterRevision });
    const review = `${renderSetupSummary(settings, null)}<p class="profile-help">Drag the handles or use the arrows to set the order. Discover only keeps a catalog off Home by default in supported Nuvio clients.</p>
      <p class="profile-help" data-review-sharing hidden></p>
      ${savedReview && !setupPending ? `<details class="profile-review-changes" data-review-changes="${escapeHtml(JSON.stringify(savedReview))}" open>
        <summary>Changes from your saved profile</summary><ul data-review-change-list></ul>
      </details>` : ""}
      ${renderLineupPreview(null, `<ol class="profile-review-catalogs" data-profile-review data-saved-anilist="${escapeHtml(JSON.stringify(integration?.savedCatalogs ?? []))}"></ol>`)}
      <p class="profile-sr-only" data-review-order-status role="status"></p>`;
    const identity = setupPending
      ? '<p class="profile-help">Your profile is protected. Continue to choose your title language and catalogs.</p>'
      : renderProfileIdentity(id);
    const links = creating
      ? '<p class="profile-help profile-form-link">Already have a profile? <a class="guide-install-link" href="/login">Sign in</a>.</p>'
      : `<p class="profile-help profile-form-link"><a class="guide-install-link" href="${path}?dashboard=1">Your profile</a></p>`;
    content = `${links}${setupPending ? renderProfileIdentity(id) : ""}
    <form class="profile-form profile-wizard" method="post" action="${path}" data-profile-wizard data-start-step="${step}"${setupPending ? " data-setup-pending" : ""}>
      <input type="hidden" name="action" value="${creating ? "create" : "save"}">
      <input type="hidden" name="catalogOrder" value="${escapeHtml(Array.isArray(settings.catalogOrder) ? settings.catalogOrder.join(",") : "")}">
      <input type="hidden" name="catalogNames" value="${escapeHtml(JSON.stringify(settings.catalogNames ?? []))}">
      <input type="hidden" name="discoverOnly" value="${escapeHtml((settings.discoverOnly ?? []).join(","))}">
      <input type="hidden" name="smartCatalogs" value="${escapeHtml(JSON.stringify(settings.smartCatalogs ?? []))}">
      ${creating ? '<button type="submit" hidden aria-hidden="true">Continue</button>' : ""}
      ${resumeAvailable ? `<div class="profile-draft" data-profile-draft hidden>
        <p class="profile-help">You have an unfinished setup in this tab.</p>
        <div class="profile-anilist-actions">
          <button class="outline-button" type="button" data-resume-setup>Resume setup</button>
          <button class="outline-button" type="${creating ? "submit" : "button"}" ${creating ? 'name="setupAniList" value="start-fresh" formnovalidate' : 'data-discard-draft'}>Start fresh</button>
        </div>
      </div>` : ""}
      ${renderStep(1, creating ? "Protect your profile" : "Your protected profile", creating ? newPasswordFields() : identity)}
      ${renderStep(2, "Choose an anime title language", language)}
      ${renderStep(3, PROFILE_STEPS[2], catalogs)}
      ${renderStep(PROFILE_SMART_STEP, PROFILE_STEPS[PROFILE_SMART_STEP - 1], renderSmartBuilder())}
      ${renderStep(PROFILE_ANILIST_STEP, "Connect your AniList profile", anilist)}
      ${renderStep(PROFILE_REVIEW_STEP, "Review catalogs", review + (!creating && !setupPending ? `
        <label for="profile-password">Confirm with your password</label>
        <input id="profile-password" name="password" type="password" autocomplete="current-password" required>` : ""))}
      <div class="profile-step-actions">
        <p class="profile-help" data-selected-count role="status" hidden></p>
        <button class="outline-button" type="button" data-profile-undo hidden>Undo</button>
        <p class="profile-sr-only" data-undo-status role="status"></p>
        <div class="profile-navigation">
          <button class="outline-button" type="button" data-profile-back hidden>Back</button>
          <button class="install-button" type="button" data-profile-next hidden>Next</button>
          <button class="install-button" type="submit" data-profile-save>${creating || setupPending ? "Save profile" : "Save changes"}</button>
        </div>
      </div>
    </form>${integration && !creating ? `<form id="anilist-disconnect" method="post" action="${path}">
      <input type="hidden" name="action" value="anilist-disconnect">
    </form>` : ""}`;
  } else if (mode === "dashboard") {
    content = renderProfileIdentity(id) + renderDashboard(path, dashboard, settings, integration, aniListAvailable);
  } else if (mode === "authorize-anilist") {
    content = `<p class="profile-help">Sign in on AniList, then return to Step ${PROFILE_ANILIST_STEP} to choose your lists.</p>
      <div class="profile-anilist-actions">
        <a class="outline-button" href="/configure?step=${PROFILE_ANILIST_STEP}">Back to setup</a>
        <a class="install-button" href="${escapeHtml(authorizeUrl)}" data-anilist-authorize>Continue to AniList</a>
      </div>`;
  } else if (installing) {
    content = `<div class="profile-install-summary"${message === "Profile saved." ? " data-profile-saved" : ""}>
      ${renderSetupSummary(settings, catalogCount)}
      ${renderProfileIdentity(id)}
      ${renderInstallLinks(id, origin, { inWizard: true })}
      ${aniListCatalogCount ? '<p class="profile-help">This manifest includes your selected AniList lists. Anyone with the URL can see their titles.</p>' : ""}
      <p class="profile-help">If AniBloom is already installed, use Refresh add-ons in Nuvio to load your changes.</p>
      <p class="profile-edit-link"><a class="guide-install-link" href="${path}?dashboard=1">Your profile</a>
        <a class="guide-install-link" href="${path}">Edit profile</a></p>
    </div>`;
  } else {
    content = '<a class="outline-button" href="/configure">Back to Configure</a>';
  }
  const workspace = showPreviews || installing || mode === "protect";
  const signedIn = mode === "edit" || installing || mode === "dashboard";
  const configurePath = signedIn ? path : "/configure";
  const profilePath = signedIn ? `${path}?dashboard=1` : "/login";
  const singleColumnClass = showPreviews || installing || dashboard ? "profile-layout-setup" : "profile-layout-single";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="theme-color" content="#090B0D">
<title>${title} · AniBloom</title><link rel="icon" href="/assets/anibloom-icon-small.png">
<link rel="stylesheet" href="/assets/anibloom.css"><link rel="stylesheet" href="/assets/addon-profile.css">
${showPreviews ? '<script src="/assets/profile-smart-catalog.js" defer></script>' : ""}<script src="/assets/addon-profile.js" defer></script>${hasCatalogPreviews ? '<script src="/assets/catalog-preview-dialog.js" defer></script><script src="/assets/profile-lineup.js" defer></script>' : ""}
</head><body class="profile-page">
<a class="skip-link" href="#main-content">Skip to content</a>
<header class="site-header"><div class="container header-inner">
  <a class="brand" href="/" aria-label="AniBloom home"><img src="/assets/anibloom-icon.png" width="43" height="43" alt=""><span class="brand-name">AniBloom</span></a>
  <nav class="profile-header-actions" aria-label="Profile navigation">
    <a class="profile-home-link" href="/">Home</a>
    <a class="profile-home-link" href="${configurePath}"${workspace ? ' aria-current="page"' : ""}>Configure</a>
    <a class="profile-home-link" href="${profilePath}"${mode === "dashboard" || mode === "login" ? ' aria-current="page"' : ""}>Profile</a>
    <a class="profile-home-link profile-coffee-link" href="${getDonationUrl()}" target="_blank" rel="noopener noreferrer">Buy me a coffee</a>
  </nav>
  ${signedIn ? `<form method="post" action="${path}">
      <button class="profile-home-link profile-sign-out" name="action" value="logout" type="submit">Sign out</button>
    </form>` : ""}
</div></header>
<main class="install-guide profile-main${standaloneLogin ? " profile-main-standalone-login" : ""}" id="main-content"><div class="container${workspace ? " profile-workspace" : ""}">
  ${workspace ? `<aside class="profile-step-sidebar" aria-label="Setup navigation">${renderProfileSteps(installing ? PROFILE_STEPS.length : step, { installing, path, protecting: mode === "protect" })}</aside>` : ""}
  <div class="profile-content">
    <div class="guide-heading profile-heading"><div><h1>${title}</h1>${description ? `<p>${description}</p>` : ""}</div></div>
    <div class="install-layout profile-layout${aside ? "" : ` ${singleColumnClass}`}">
      <div class="install-options">${notice}${content}</div>
      ${aside ? `<aside class="install-options profile-aside">${aside}</aside>` : ""}
    </div>
  </div>
  ${showPreviews ? `<aside class="profile-review-rail" aria-labelledby="profile-rail-heading" hidden>
    <h2 id="profile-rail-heading">Review and install</h2>
    <dl>
      <div><dt>Title language</dt><dd data-rail-language></dd></div>
      <div><dt>Catalogs selected</dt><dd data-rail-count></dd></div>
    </dl>
    <p class="profile-help">Review your lineup and save it to get your install link.</p>
    <button class="install-button" type="button" data-review-lineup>Review catalogs</button>
  </aside>` : ""}
</div></main>
${renderSiteFooter()}
${hasCatalogPreviews ? renderCatalogPreviewDialog({ configurationPath: path, savedTitleStyle: dashboard && settings.titleStyle,
  hideCompleted: dashboard?.hideCompleted }) : ""}
</body></html>`;
}

function renderProfileIdentity(id) {
  if (!id) return "";
  return `<section class="profile-identity" aria-labelledby="profile-identity-heading">
    <h2 id="profile-identity-heading">Your profile ID</h2>
    <p class="profile-help" id="profile-id-help">Keep this ID and your password to sign in on another device.</p>
    <label class="profile-sr-only" for="profile-uuid">Profile UUID</label>
    <div class="profile-identity-actions">
      <input id="profile-uuid" type="text" value="${escapeHtml(id)}" readonly aria-describedby="profile-id-help">
      <button class="outline-button" type="button" data-copy-profile-id hidden>Copy profile ID</button>
    </div>
    <p class="profile-help" role="status" data-profile-id-status></p>
  </section>`;
}

function renderSetupSummary(settings, catalogCount) {
  return `<dl class="profile-setup-summary"${catalogCount == null ? " data-setup-summary hidden" : ""}>
    <div><dt>Title language</dt><dd data-summary-language>${TITLE_LABELS[settings.titleStyle]}</dd></div>
    <div><dt>Catalogs</dt><dd data-summary-count>${catalogCount ?? ""}</dd></div>
    <div><dt>Episode schedule</dt><dd data-summary-schedule>${settings.scheduleMode === "sub" ? "English-subbed" : "Original broadcast"}</dd></div>
  </dl>`;
}

function renderLineupPreview(catalogs, editor) {
  return `<div class="profile-lineup" data-profile-lineup${catalogs ? ` data-lineup-catalogs="${escapeHtml(JSON.stringify(catalogs))}"` : ""}>
    <div class="profile-lineup-tabs" role="tablist" aria-label="Catalog type" hidden>
      ${[["all", "All"], ["series", "Series"], ["movie", "Movies"]].map(([type, label], index) =>
        `<button class="outline-button" type="button" role="tab" id="lineup-tab-${type}" aria-selected="${index === 0}" aria-controls="lineup-panel" tabindex="${index === 0 ? 0 : -1}" data-lineup-type="${type}">${label}</button>`).join("")}
    </div>
    <p class="profile-help" data-lineup-order-help hidden>Choose All to reorder your full lineup.</p>
    <div id="lineup-panel" data-lineup-panel>
      ${editor ?? `<ol class="profile-lineup-catalogs" data-lineup-rows>${catalogs.map(renderDashboardCatalog).join("")}</ol>`}
      <p class="profile-help" role="status" data-lineup-empty hidden></p>
    </div>
  </div>`;
}

function renderDashboard(path, { catalogs, hideCompleted }, settings, integration, aniListAvailable) {
  const homeCount = catalogs.filter(catalog => catalog.showInHome !== false).length;
  const smartRules = new Map((settings.smartCatalogs ?? []).map(catalog => [catalog.id, catalog.rules]));
  const lineup = catalogs.map(({ id, name, type, showInHome }) => ({
    id, name, type, discoverOnly: showInHome === false,
    source: smartRules.has(id) ? "smart" : id.startsWith("anilist_") ? "anilist" : "builtin",
    rules: smartRules.get(id),
  }));
  return `<div class="profile-dashboard">
    <div class="profile-dashboard-details">
      <div><strong>Title language</strong><p class="profile-help">${TITLE_LABELS[settings.titleStyle]}</p></div>
      <div><strong>Episode schedule</strong><p class="profile-help">${settings.scheduleMode === "sub" ? "English-subbed" : "Original broadcast"}</p></div>
      <div><strong>AniList</strong><p class="profile-help">${integration?.expired ? "Reconnect required" : integration
        ? `Connected as ${escapeHtml(integration.name)}` : aniListAvailable ? "Ready to connect" : "Unavailable on this instance"}</p>
        ${hideCompleted ? '<p class="profile-help">Built-in catalogs hide titles you marked completed.</p>' : ""}</div>
    </div>
    <nav class="profile-anilist-actions" aria-label="Profile actions">
      <a class="install-button" href="${path}?step=2">Edit profile</a>
      <a class="outline-button" href="${path}?install=1">Install addon</a>
    </nav>
    <section aria-labelledby="saved-lineup-heading">
      <div class="profile-dashboard-lineup">
        <div><h2 id="saved-lineup-heading">Saved lineup</h2>
          <p class="profile-help">${homeCount} on Home by default · ${catalogs.length - homeCount} Discover only</p></div>
      </div>
      ${renderLineupPreview(lineup)}
    </section>
  </div>`;
}

function renderDashboardCatalog({ id, name, type, source, discoverOnly, rules }) {
  const label = escapeHtml(name);
  const details = rules ? [rules.genre, rules.status && SMART_STATUSES.find(([value]) => value === rules.status)?.[1],
    rules.releaseWindow === 1 ? "Last 12 months" : rules.releaseWindow && `Last ${rules.releaseWindow} years`,
    rules.minScore && `Score ${rules.minScore}+`, SMART_SORTS.find(([value]) => value === rules.sort)?.[1]].filter(Boolean).join(" · ") : "";
  return `<li data-lineup-catalog="${escapeHtml(id)}"><div class="profile-dashboard-catalog">
    <div>
      <h3>${label}</h3>
      <span class="profile-review-type">${type === "movie" ? "Movies" : "Series"} · ${{ smart: "Smart catalog", anilist: "AniList", builtin: "Built-in" }[source]} · ${discoverOnly ? "Discover only" : "Home"}</span>
      ${details ? `<p class="profile-help">${escapeHtml(details)}</p>` : ""}
    </div>
  </div></li>`;
}

function renderSmartBuilder() {
  const options = values => values.map(([value, label]) => `<option value="${value}">${label}</option>`).join("");
  return `<div class="profile-smart" data-smart-builder data-smart-limit="${MAX_SMART_CATALOGS}" hidden>
    <p class="profile-help">Create a rule-based catalog that updates as titles match. If you already selected a built-in catalog, you can skip this step.</p>
    <p class="profile-notice profile-error" data-catalog-error role="alert" hidden>${PROFILE_CATALOG_REQUIRED}</p>
    <ul class="profile-smart-catalogs" data-smart-list></ul>
    <button class="outline-button" type="button" data-add-smart aria-haspopup="dialog" aria-controls="profile-smart-editor">New smart catalog</button>
    <dialog class="catalog-preview profile-smart-editor" id="profile-smart-editor" data-smart-editor aria-labelledby="smart-editor-heading">
      <div class="preview-header">
        <h2 id="smart-editor-heading" data-smart-heading>New smart catalog</h2>
        <button class="preview-close" type="button" data-close-smart aria-label="Close smart catalog editor">×</button>
      </div>
      <div class="preview-body">
        <div class="profile-smart-fields">
          <label class="profile-smart-name">Catalog name <input data-smart-field="name" type="text" maxlength="80" placeholder="Top Fantasy Movies"></label>
          <label>Format <select data-smart-field="type"><option value="series">Series</option><option value="movie">Movies</option></select></label>
          <label>Genre <select data-smart-field="genre">${options([["", "Any genre"], ...ANILIST_CATALOG_GENRES.map(genre => [genre, genre])])}</select></label>
          <label>Release status <select data-smart-field="status">${options(SMART_STATUSES)}</select></label>
          <label>Release date <select data-smart-field="releaseWindow">${options([[0, "Any time"], [1, "Last 12 months"], [3, "Last 3 years"], [5, "Last 5 years"], [10, "Last 10 years"]])}</select></label>
          <label>Minimum AniList score <input data-smart-field="minScore" type="number" min="0" max="100" placeholder="Any score"></label>
          <label>Sort by <select data-smart-field="sort">${options(SMART_SORTS)}</select></label>
        </div>
        <div class="profile-anilist-actions">
          <button class="outline-button profile-preview-button" type="button" data-preview-smart data-preview-source="smart" aria-haspopup="dialog" aria-controls="catalog-preview">Preview matches</button>
          <button class="install-button" type="button" data-apply-smart>Use this catalog</button>
          <button class="outline-button" type="button" data-cancel-smart>Cancel</button>
        </div>
        <p class="profile-help" data-smart-error role="alert" hidden></p>
      </div>
    </dialog>
  </div>`;
}

function renderAniListListRow(list, selected = false) {
  const id = escapeHtml(list?.id ?? "");
  const name = escapeHtml(list?.name ?? "");
  const count = list?.count ?? 0;
  const catalogs = escapeHtml(JSON.stringify(list?.catalogs ?? []));
  return `<li data-anilist-catalogs="${catalogs}" data-list-fingerprint="${escapeHtml(list?.fingerprint)}"><label><input type="checkbox" name="anilistCatalog" value="${id}"${selected ? " checked" : ""}>
    <span>${name} · ${count} ${count === 1 ? "title" : "titles"}</span></label>
    <div class="profile-order"><button class="outline-button profile-preview-button" type="button" data-preview-catalog="${id}"
      data-preview-source="anilist" data-preview-name="${name}" aria-label="Preview ${name}" aria-haspopup="dialog"
      aria-controls="catalog-preview" hidden>Preview</button></div></li>`;
}

function renderAniListStep({ creating, path, integration, aniListAvailable, completedFilterRevision }) {
  const reconnect = integration ? "Reconnect AniList" : "Connect AniList";
  const connect = creating
    ? `<button class="outline-button" type="submit" name="setupAniList" value="connect" formnovalidate${aniListAvailable ? "" : ' disabled aria-describedby="anilist-unavailable"'}>${reconnect}</button>`
    : aniListAvailable ? `<a class="outline-button" href="${path}?anilist=connect">${reconnect}</a>` : "";
  if (!integration) return `<p class="profile-help">Sign in on AniList to import your own anime lists, including lists on a private profile. Choose which lists to include in Nuvio, or select Next to skip this step.</p>
    ${aniListAvailable ? "" : '<p class="profile-help" id="anilist-unavailable">AniList sign-in is unavailable on this instance.</p>'}
    ${connect ? `<div class="profile-anilist-actions">${connect}</div>` : ""}`;
  const { name, expired, revision, lists, chosen, syncedAt } = integration;
  const active = aniListAvailable && !expired;
  const syncTime = syncedAt ? new Date(syncedAt).toISOString() : "";
  return `<p class="profile-help">Connected as <strong>${escapeHtml(name)}</strong>.${expired ? " Reconnect to import your lists again." : ""}</p>
    <div class="profile-anilist-actions">
      ${active ? '<button class="outline-button" type="button" data-anilist-refresh hidden>Refresh lists</button>' : ""}
      ${!creating || !active ? connect : ""}
      <button class="outline-button" type="submit" ${creating ? 'name="setupAniList" value="disconnect" formnovalidate' : 'form="anilist-disconnect"'}>Disconnect AniList</button>
    </div>
    ${active ? `<p class="profile-help" role="status" data-anilist-status hidden></p>
    <p class="profile-help" data-anilist-sync${syncTime ? "" : " hidden"}>Last synced <time datetime="${syncTime}">${syncTime}</time></p>
    <div class="profile-completed-filter">
      <input type="hidden" name="completedFilterRevision" value="${escapeHtml(revision)}">
      <label><input type="checkbox" name="hideCompleted" value="1"${revision === completedFilterRevision ? " checked" : ""}>
        Hide completed anime in built-in catalogs</label>
      <p class="profile-help">Uses titles you marked completed on AniList.</p>
    </div>
    <fieldset class="profile-anilist" data-anilist-selection aria-describedby="anilist-sharing"${lists ? "" : " hidden"}><legend>Include AniList lists</legend>
      <p class="profile-help" id="anilist-sharing">Save your profile to include the selected lists in Nuvio. Lists with both series and movies appear as two catalogs. Anyone with your ${creating ? "" : "existing "}manifest URL can see the titles, including private entries.</p>
      <input type="hidden" name="anilistRevision" value="${escapeHtml(revision)}"${lists ? "" : " disabled"}>
      <div class="profile-list-filters" data-anilist-filters hidden>
        <div><label for="anilist-search">Search AniList lists</label>
          <input type="search" id="anilist-search" placeholder="List name"></div>
        <label class="profile-selected-only"><input type="checkbox" data-anilist-selected-only> Selected only</label>
        <p class="profile-help" data-anilist-filter-count role="status"></p>
      </div>
      <ul class="profile-catalogs" data-anilist-lists${lists?.length ? "" : " hidden"}>${lists?.map(list =>
        renderAniListListRow(list, chosen.includes(list.id))).join("") ?? ""}</ul>
      <p class="profile-help" data-anilist-empty${lists?.length ? " hidden" : ""}>AniList returned no anime lists with titles.</p>
      <p class="profile-help" data-anilist-no-match hidden>No lists match your filters.</p>
    </fieldset><template data-anilist-list-row>${renderAniListListRow()}</template>` : ""}`;
}

function renderProfileSteps(current, { installing, protecting, path }) {
  return `<p class="profile-mobile-step" data-profile-mobile-step${installing || protecting ? "" : " hidden"}>Step ${current} of ${PROFILE_STEPS.length} · <strong>${PROFILE_STEPS[current - 1]}</strong></p>
  <ol class="profile-steps" aria-label="Profile setup progress" data-profile-steps${installing || protecting ? "" : " hidden"}>
    ${PROFILE_STEPS.map((label, index) => {
      const number = index + 1;
      const content = `<span class="profile-step-number" aria-hidden="true">${number}</span><span>${label}</span>`;
      let control = `<button class="profile-step-control" type="button" data-profile-go="${number}">${content}</button>`;
      if (protecting) control = `<span class="profile-step-control">${content}</span>`;
      if (installing) {
        control = number < current
          ? `<a class="profile-step-control" href="${path}?step=${number}">${content}</a>`
          : `<span class="profile-step-control">${content}</span>`;
      }
      return `<li${number === current ? ' aria-current="step"' : ""}${number < current ? " data-complete" : ""}>${control}</li>`;
    }).join("")}
  </ol>`;
}

function renderStep(number, title, fields, { hidden = false } = {}) {
  return `<section class="profile-step" data-profile-step aria-labelledby="profile-step-${number}"${hidden ? " hidden" : ""}>
    <h2 id="profile-step-${number}" tabindex="-1">${title}</h2>${fields}
  </section>`;
}

function renderInstallLinks(id, origin, { inWizard = false } = {}) {
  const manifestUrl = `${origin}/${id}/manifest.json`;
  const install = getNuvioInstallUrl(manifestUrl);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
  return `${inWizard ? "" : "<h2>Install your profile</h2>"}
    <p class="profile-help">Anyone with this manifest URL can use this profile.</p>
    <label for="profile-link">Manifest URL</label>
    <input id="profile-link" type="url" readonly value="${escapeHtml(manifestUrl)}">
    <div class="profile-actions">${install ? `<a class="install-button" href="${escapeHtml(install)}">Install in Nuvio</a>`
      : '<button class="install-button" type="button" disabled aria-describedby="profile-install-help">Install in Nuvio</button>'}
      <button class="outline-button" type="button" data-copy-profile>Copy manifest URL</button></div>
    <p class="copy-status" role="status" id="profile-copy-status"></p>
    ${inWizard ? `<button class="outline-button" type="button" data-check-manifest hidden>Check manifest</button>
    <p class="profile-help" data-manifest-check role="status" hidden></p>
    ${loopback ? '<p class="profile-help">This localhost URL works only on this device. Use a reachable AniBloom URL to install on another device.</p>' : ""}
    <div class="profile-device-help">
      <details><summary>Nuvio TV</summary>
        <p class="profile-help">Open Addons on your TV and add the manifest URL. You can also add it through Account → Addons on nuvio.tv. After editing in AniBloom, refresh your add-ons using the same URL.</p>
      </details>
      <details><summary>Nuvio on Android</summary>
        <p class="profile-help">Open Settings → Content &amp; Discovery → Addons, then add the manifest URL. After editing in AniBloom, refresh your add-ons to load the changes.</p>
      </details>
      <a class="guide-install-link" href="https://nuvio.tv/docs/addon-protocol">Nuvio add-on documentation</a>
    </div>` : ""}
    ${install ? "" : '<p class="profile-help" id="profile-install-help">Copy the manifest URL for this HTTP preview. Opening Nuvio directly requires HTTPS.</p>'}
    ${inWizard ? "" : `<p class="profile-help">To edit from another device, bookmark <a class="guide-install-link" href="/${id}/configure">this configuration page</a>.</p>`}`;
}
