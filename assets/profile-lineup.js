(() => {
  const lineup = document.querySelector("[data-profile-lineup]");
  if (!lineup || typeof IntersectionObserver !== "function") return;
  const form = lineup.closest("form");
  const editor = lineup.querySelector("[data-profile-review]");
  const rows = editor ?? lineup.querySelector("[data-lineup-rows]");
  const tabs = [...lineup.querySelectorAll("[data-lineup-type]")];
  const panel = lineup.querySelector("[data-lineup-panel]");
  const empty = lineup.querySelector("[data-lineup-empty]");
  const orderHelp = lineup.querySelector("[data-lineup-order-help]");
  const records = new Map();
  const visible = new Set();
  const dismissed = Symbol("preview hidden");
  const savedCatalogs = JSON.parse(lineup.dataset.lineupCatalogs ?? "[]");
  let selectedType = "all";
  let active;

  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    loadVisible();
  }, { rootMargin: "120px 0px" });

  function isShown(record) {
    return record.element.isConnected && !record.element.closest("[hidden]");
  }

  async function loadVisible() {
    if (active || lineup.closest("[hidden]")) return;
    const record = [...records.values()].find(row => row.state === "queued" && visible.has(row.element) && isShown(row));
    if (!record) return;
    const controller = new AbortController();
    active = { controller, record };
    record.state = "loading";
    record.status.textContent = "Loading titles…";
    record.retry.hidden = true;
    record.titles.setAttribute("aria-busy", "true");
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(record.url, { signal: controller.signal, credentials: "same-origin" });
      if (!response.ok) {
        const rawDelay = response.headers.get("Retry-After");
        const seconds = /^\d+$/.test(rawDelay ?? "") ? Number(rawDelay) : (Date.parse(rawDelay) - Date.now()) / 1000;
        record.retryAt = Date.now() + 1000 * (Number.isFinite(seconds) ? Math.min(3600, Math.max(0, seconds)) : 0);
        throw new Error("Sample unavailable");
      }
      const { metas } = await response.json();
      if (!Array.isArray(metas)) throw new Error("Invalid sample");
      if (controller.signal.aborted) return;
      const titles = metas.filter(title => title && typeof title.name === "string").slice(0, 12);
      record.titles.replaceChildren(...titles.map(title => {
        const item = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = title.name;
        item.append(catalogSamplePoster(title), name);
        return item;
      }));
      record.status.textContent = titles.length ? "" : "No matching titles right now.";
      record.state = "loaded";
    } catch {
      const hidden = controller.signal.reason === dismissed;
      record.state = hidden ? "queued" : "error";
      record.status.textContent = hidden ? "" : "Could not load titles. Try again.";
      record.retry.hidden = hidden;
    } finally {
      if (controller.signal.reason === dismissed) record.state = "queued";
      clearTimeout(timeout);
      record.titles.setAttribute("aria-busy", "false");
      active = undefined;
      loadVisible();
    }
  }

  function makeRow(url) {
    const element = document.createElement("div");
    element.className = "profile-lineup-row";
    const status = document.createElement("p");
    status.className = "profile-help";
    status.setAttribute("role", "status");
    const titles = document.createElement("ul");
    titles.tabIndex = 0;
    const retry = document.createElement("button");
    retry.className = "outline-button";
    retry.type = "button";
    retry.textContent = "Retry titles";
    retry.hidden = true;
    const row = { element, status, titles, retry, url, state: "queued" };
    retry.addEventListener("click", () => {
      const seconds = Math.ceil(((row.retryAt ?? 0) - Date.now()) / 1000);
      if (seconds > 0) {
        status.textContent = `Try again in ${seconds} seconds.`;
        return;
      }
      row.state = "queued";
      loadVisible();
    });
    element.append(titles, status, retry);
    return row;
  }

  function forget(id, record) {
    if (active?.record === record) active.controller.abort(dismissed);
    observer.unobserve(record.element);
    visible.delete(record.element);
    records.delete(id);
    record.element.remove();
  }

  function render() {
    const catalogs = lineup.catalogs ?? savedCatalogs;
    const selected = new Set(catalogs.map(catalog => catalog.id));
    const { path, titleStyle, hideCompleted } = profilePreviewContext();
    for (const [id, record] of records) if (!selected.has(id)) forget(id, record);
    for (const tab of tabs) {
      const type = tab.dataset.lineupType;
      const count = catalogs.filter(catalog => type === "all" || catalog.type === type).length;
      tab.textContent = `${{ all: "All", series: "Series", movie: "Movies" }[type]} (${count})`;
      tab.setAttribute("aria-selected", String(type === selectedType));
      tab.tabIndex = type === selectedType ? 0 : -1;
    }
    panel.setAttribute("aria-labelledby", `lineup-tab-${selectedType}`);
    lineup.toggleAttribute("data-lineup-filtered", selectedType !== "all");
    orderHelp.hidden = !editor || selectedType === "all";
    let count = 0;
    const parents = new Map([...rows.children].map(row => [editor ? row.dataset.catalogId : row.dataset.lineupCatalog, row]));
    for (const catalog of catalogs) {
      const parent = parents.get(catalog.id);
      if (!parent) continue;
      parent.hidden = selectedType !== "all" && catalog.type !== selectedType;
      if (!parent.hidden) count++;
      const url = profilePreviewUrl(path, catalog, titleStyle, hideCompleted);
      let record = records.get(catalog.id);
      if (!record || record.url !== url) {
        if (record) forget(catalog.id, record);
        record = makeRow(url);
        records.set(catalog.id, record);
      }
      record.retry.setAttribute("aria-label", `Retry titles for ${catalog.name}`);
      record.titles.setAttribute("aria-label", `Titles in ${catalog.name}`);
      if (record.element.parentElement !== parent) {
        observer.unobserve(record.element);
        visible.delete(record.element);
        parent.append(record.element);
        observer.observe(record.element);
      }
      if (editor) {
        parent.querySelector('[data-move="up"]').disabled = selectedType !== "all" || !parent.previousElementSibling;
        parent.querySelector('[data-move="down"]').disabled = selectedType !== "all" || !parent.nextElementSibling;
      }
    }
    empty.hidden = count > 0;
    empty.textContent = catalogs.length ? `No ${selectedType === "movie" ? "movie" : "series"} catalogs selected.` : "Choose catalogs to see your lineup.";
    if (active && !isShown(active.record)) active.controller.abort(dismissed);
    loadVisible();
  }

  function selectTab(tab) {
    selectedType = tab.dataset.lineupType;
    render();
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => selectTab(tab));
    tab.addEventListener("keydown", event => {
      const index = tabs.indexOf(tab);
      let next;
      if (event.key === "ArrowRight") next = tabs[(index + 1) % tabs.length];
      if (event.key === "ArrowLeft") next = tabs[(index + tabs.length - 1) % tabs.length];
      if (event.key === "Home") next = tabs[0];
      if (event.key === "End") next = tabs[tabs.length - 1];
      if (!next) return;
      event.preventDefault();
      next.focus();
      selectTab(next);
    });
  }
  lineup.querySelector('[role="tablist"]').hidden = false;
  panel.setAttribute("role", "tabpanel");
  lineup.addEventListener("profile-lineup-changed", render);
  form?.addEventListener("profile-step-changed", render);
  form?.addEventListener("anilist-lists-refreshed", () => {
    for (const [id, record] of records) {
      if (new URL(record.url, location.href).searchParams.has("anilistPreview")) forget(id, record);
    }
    render();
  });
  render();
})();
