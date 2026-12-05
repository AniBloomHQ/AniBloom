(() => {
  const lineup = document.querySelector("[data-profile-lineup]");
  if (typeof lineup?.showModal !== "function") return;
  const form = lineup.closest("form");
  const trigger = document.querySelector("[data-open-lineup]");
  const close = lineup.querySelector(".preview-close");
  const rows = lineup.querySelector("[data-lineup-rows]");
  const homeOnly = lineup.querySelector("[data-lineup-home]");
  const records = new Map();
  const visible = new Set();
  const dismissed = Symbol("lineup dismissed");
  const savedCatalogs = JSON.parse(lineup.dataset.lineupCatalogs ?? "[]");
  let active;

  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    loadVisible();
  }, { root: lineup, rootMargin: "120px 0px" });

  async function loadVisible() {
    if (active || !lineup.open || lineup.closest("[hidden]")) return;
    const record = [...records.values()].find(row => row.state === "queued" && visible.has(row.element) && row.element.isConnected);
    if (!record) return;
    const controller = new AbortController();
    active = controller;
    record.state = "loading";
    record.status.textContent = "Loading sample…";
    record.retry.hidden = true;
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(record.url, { signal: controller.signal, credentials: "same-origin" });
      if (!response.ok) {
        record.retryAt = Date.now() + 1000 * Math.min(60, Number(response.headers.get("Retry-After")) || 0);
        throw new Error("Sample unavailable");
      }
      const { metas } = await response.json();
      const titles = metas.filter(title => title && typeof title.name === "string").slice(0, 4);
      for (const title of titles) {
        const item = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = title.name;
        item.append(catalogSamplePoster(title), name);
        record.titles.append(item);
      }
      record.status.textContent = titles.length ? "" : "No matching titles right now.";
      record.state = "loaded";
    } catch {
      const closing = controller.signal.reason === dismissed;
      record.state = closing ? "queued" : "error";
      record.status.textContent = closing ? "" : "Sample unavailable.";
      record.retry.hidden = closing;
    } finally {
      clearTimeout(timeout);
      active = undefined;
      loadVisible();
    }
  }

  function makeRow(url) {
    const element = document.createElement("section");
    element.className = "profile-lineup-row";
    const heading = document.createElement("h3");
    const placement = document.createElement("span");
    placement.className = "profile-review-type";
    const status = document.createElement("p");
    status.className = "profile-help";
    status.setAttribute("role", "status");
    const titles = document.createElement("ul");
    const retry = document.createElement("button");
    retry.className = "outline-button";
    retry.type = "button";
    retry.textContent = "Retry sample";
    retry.hidden = true;
    const row = { element, heading, placement, status, titles, retry, url, state: "queued" };
    retry.addEventListener("click", () => {
      const seconds = Math.ceil(((row.retryAt ?? 0) - Date.now()) / 1000);
      if (seconds > 0) {
        status.textContent = `Try again in ${seconds} seconds.`;
        return;
      }
      row.state = "queued";
      loadVisible();
    });
    element.append(heading, placement, titles, status, retry);
    return row;
  }

  function forget(id, record) {
    observer.unobserve(record.element);
    visible.delete(record.element);
    records.delete(id);
    record.element.remove();
  }

  function render() {
    if (!lineup.open) return;
    const catalogs = lineup.catalogs ?? savedCatalogs;
    const selected = new Set(catalogs.map(catalog => catalog.id));
    const { path, titleStyle, hideCompleted } = profilePreviewContext();
    for (const [id, record] of records) if (!selected.has(id)) forget(id, record);
    const next = [];
    for (const catalog of catalogs) {
      const url = profilePreviewUrl(path, catalog, titleStyle, hideCompleted);
      let record = records.get(catalog.id);
      if (!record || record.url !== url) {
        if (record) forget(catalog.id, record);
        record = makeRow(url);
        records.set(catalog.id, record);
      }
      record.heading.textContent = catalog.name;
      record.placement.textContent = catalog.discoverOnly ? "Discover only" : "Home";
      record.retry.setAttribute("aria-label", `Retry sample for ${catalog.name}`);
      if (homeOnly.checked && catalog.discoverOnly) {
        observer.unobserve(record.element);
        visible.delete(record.element);
      } else {
        observer.observe(record.element);
        next.push(record.element);
      }
    }
    if (!next.length) {
      const empty = document.createElement("p");
      empty.className = "profile-help";
      empty.textContent = homeOnly.checked ? "No catalogs set to appear on Home." : "Select catalogs to preview your lineup.";
      next.push(empty);
    }
    const wanted = new Set(next);
    for (const row of [...rows.children]) if (!wanted.has(row)) row.remove();
    for (const [index, row] of next.entries()) {
      if (rows.children[index] !== row) rows.insertBefore(row, rows.children[index] ?? null);
    }
  }

  trigger.hidden = false;
  trigger.addEventListener("click", () => {
    lineup.showModal();
    document.body.classList.add("preview-open");
    render();
  });
  close.addEventListener("click", () => lineup.close());
  lineup.addEventListener("close", () => {
    if (lineup.open) return;
    active?.abort(dismissed);
    document.body.classList.remove("preview-open");
    trigger.focus({ preventScroll: true });
  });
  lineup.addEventListener("profile-lineup-changed", render);
  homeOnly.addEventListener("change", render);
  form?.addEventListener("anilist-lists-refreshed", () => {
    for (const [id, record] of records) if (record.url.includes("?") && new URL(record.url, location.href).searchParams.has("anilistPreview")) forget(id, record);
    render();
  });
})();
