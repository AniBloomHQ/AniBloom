import { batchApplyProgress } from "./nuvio-sync-progress.js";

(() => {
  const root = document.querySelector("[data-nuvio-sync]");
  if (!root) return;
  const find = selector => root.querySelector(selector);
  const feedback = find("[data-nuvio-feedback]"), connection = find("[data-nuvio-connection]");
  const dialog = find("[data-nuvio-preview]"), progress = find("[data-nuvio-progress]");
  let state, busy = false, applying = false, paused = false, timer, page = 0;
  let applyPhase = "idle", applyError = "";
  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function button(text, action) {
    const element = node("button", text, "outline-button"); element.type = "button";
    element.addEventListener("click", action); return element;
  }
  async function request(action, fields = {}) {
    const response = await fetch(root.dataset.url, { method: action ? "POST" : "GET", credentials: "same-origin",
      headers: { Accept: "application/json", ...(action && { "Content-Type": "application/x-www-form-urlencoded" }) },
      ...(action && { body: new URLSearchParams({ action, ...fields }) }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Nuvio request failed. Try again.");
    state = result; return result;
  }
  async function run(action, fields, trigger, { recovering = false } = {}) {
    if (busy) return;
    busy = true; connection.setAttribute("aria-busy", "true");
    const lockedButtons = [...root.querySelectorAll("button")].map(element => [element, element.disabled]);
    lockedButtons.forEach(([element]) => { element.disabled = true; });
    const originalLabel = trigger?.textContent, preparing = find("[data-nuvio-preparing]");
    if (trigger) {
      trigger.textContent = "Preparing preview…"; trigger.dataset.loading = ""; trigger.setAttribute("aria-busy", "true");
    }
    if (action === "preview" && preparing) {
      preparing.hidden = false; preparing.dataset.loading = "";
      preparing.textContent = `Preparing ${fields.direction === "nuvio-to-anilist" ? "Nuvio → AniList" : "AniList → Nuvio"} preview. Reading watched history and verifying episode mappings…`;
    }
    const notice = find("[data-nuvio-preview-notice]");
    if (recovering && notice) { notice.hidden = false; notice.textContent = "Checking both services for remaining changes…"; }
    feedback.textContent = action === "preview" ? "Reading both services and verifying episode mappings…" : "Working…";
    try {
      await request(action, fields); render();
      feedback.textContent = state.connected ? "Nuvio connected." : state.pending ? "Approve AniBloom on Nuvio, then return here." : "Nuvio is not connected.";
      if (action === "preview") {
        page = 0; applyPhase = "idle"; applyError = "";
        if (notice) {
          notice.hidden = !recovering;
          notice.textContent = recovering ? state.preview.rows.length
            ? "Preview refreshed. Applied changes are preserved. Review the remaining changes, then apply to continue."
            : "Preview refreshed. No verified changes remain to apply. Applied changes are preserved." : "";
        }
        renderPreview(); if (preparing) preparing.hidden = true;
        if (!dialog.open) dialog.showModal();
        if (recovering) find("#nuvio-preview-title").focus();
      }
      return true;
    } catch (error) {
      feedback.textContent = error.message;
      if (action === "preview" && preparing) preparing.textContent = error.message;
      if (recovering && notice) notice.textContent = error.message;
      return false;
    }
    finally {
      busy = false; connection.removeAttribute("aria-busy");
      lockedButtons.forEach(([element, disabled]) => { if (element.isConnected) element.disabled = disabled; });
      if (trigger) {
        trigger.textContent = originalLabel; delete trigger.dataset.loading; trigger.removeAttribute("aria-busy");
      }
      if (preparing) delete preparing.dataset.loading;
      if (state?.preview) updateApply();
    }
  }
  function render() {
    clearTimeout(timer); connection.replaceChildren();
    find("[data-nuvio-batch]").hidden = !state.connected || !state.selected;
    if (state.connected) {
      if (state.profiles.length) {
        const label = node("label", "Nuvio profile "), select = node("select");
        select.setAttribute("aria-label", "Nuvio profile");
        const placeholder = node("option", "Choose a profile"); placeholder.value = ""; select.append(placeholder);
        for (const profile of state.profiles) {
          const option = node("option", profile.name + (profile.locked ? " (PIN protected — unavailable)" : ""));
          option.value = String(profile.index); option.disabled = profile.locked;
          option.selected = state.selected?.index === profile.index; select.append(option);
        }
        label.append(select); connection.append(label);
        select.addEventListener("change", () => { if (select.value) run("select", { profile: select.value }); });
      } else connection.append(button("Load Nuvio profiles", () => run("profiles")));
      connection.append(button("Disconnect Nuvio", () => run("disconnect")));
      if (state.preview) {
        const expired = state.preview.expiresAt <= Date.now();
        connection.append(button(expired ? "Continue sync" : "Review saved preview", () => {
          page = 0; applyPhase = state.preview.expiresAt <= Date.now() && state.preview.next < state.preview.rows.length ? "error" : "idle";
          applyError = applyPhase === "error" ? "This saved preview is no longer current." : "";
          renderPreview(); dialog.showModal();
        }));
      }
      connection.append(node("p", "This encrypted connection is used only for batches you preview and apply. Disconnect removes it from AniBloom and signs out this session in Nuvio.", "profile-help"));
    } else if (state.pending && state.pending.expiresAt > Date.now()) {
      connection.append(node("p", `Nuvio code: ${state.pending.code}`));
      const link = node("a", "Open Nuvio to approve", "outline-button");
      const url = new URL(state.pending.url);
      if (url.origin === "https://nuvio.tv" && url.pathname === "/link") {
        link.href = url.href; link.target = "_blank"; link.rel = "noopener noreferrer"; connection.append(link);
      }
      connection.append(button("Cancel connection", () => run("disconnect")));
      timer = setTimeout(() => run("poll"), state.pending.interval * 1000);
    } else {
      const label = node("label"), consent = node("input"); consent.type = "checkbox";
      label.append(consent, document.createTextNode(" Allow AniBloom to connect to my Nuvio account for batch sync."));
      connection.append(label, node("p", "Nuvio grants a full account session across its profiles, rather than a history-only permission. AniBloom stores its tokens encrypted on the server and uses only profile and watched-history APIs. Approve on Nuvio's official site; do not enter your Nuvio password here.", "profile-help"));
      connection.append(button("Connect Nuvio", () => {
        if (!consent.checked) { feedback.textContent = "Confirm Nuvio account access before connecting."; consent.focus(); return; }
        run("connect", { consent: "yes" });
      }));
    }
  }
  function updateApply() {
    const plan = state?.preview, confirm = find("[data-nuvio-confirm-reductions] input");
    find("[data-nuvio-apply]").disabled = busy || applying || !plan || plan.next >= plan.rows.length
      || (plan.reductions && !confirm.checked);
    find("[data-nuvio-apply]").textContent = applying ? "Applying…" : plan?.next > 0 || applyPhase === "error" ? "Resume applying" : "Apply previewed changes";
    find("[data-nuvio-apply]").hidden = !!plan?.rows.length && plan.next === plan.rows.length;
  }
  function renderApplyProgress() {
    if (!state?.preview) return;
    const view = batchApplyProgress(state.preview, { phase: applyPhase, error: applyError, pausing: paused });
    const panel = find("[data-nuvio-apply-progress]"), bar = find("[data-nuvio-progress-bar]");
    panel.hidden = !view.visible; panel.dataset.state = view.kind;
    find("[data-nuvio-result-title]").textContent = view.title;
    find("[data-nuvio-apply-count]").textContent = view.count;
    find("[data-nuvio-result-message]").textContent = view.message;
    bar.max = Math.max(1, view.total); bar.value = view.applied;
    bar.setAttribute("aria-valuetext", view.count);
    find("[data-nuvio-done]").hidden = !view.complete;
    const recover = find("[data-nuvio-recover]");
    if (recover) recover.hidden = view.kind !== "error";
  }
  function renderPreview() {
    const plan = state.preview, container = find("[data-nuvio-preview-rows]");
    if (!plan) return;
    progress.textContent = `${plan.direction === "nuvio-to-anilist" ? "Nuvio → AniList" : "AniList → Nuvio"} · ${plan.next} of ${plan.rows.length} changes applied · ${plan.skippedCount} skipped`;
    container.replaceChildren();
    const table = node("table", null, "tracker-events"), head = node("thead"), heading = node("tr");
    ["Anime", "Proposed change", "Result"].forEach(text => heading.append(node("th", text))); head.append(heading); table.append(head);
    const body = node("tbody");
    for (const row of plan.rows.slice(page * 20, (page + 1) * 20)) {
      const tr = node("tr");
      [row.title, row.description, row.outcome || "Ready for confirmation"].forEach((text, index) => {
        const cell = node(index ? "td" : "th");
        if (index) cell.append(node("span", index === 1 ? "Proposed change" : "Result", "tracker-cell-label"));
        else cell.scope = "row";
        cell.append(node("div", text));
        if (index === 1 && row.details?.length) {
          const details = node("details"), list = node("ul"); details.append(node("summary", "View episode changes"));
          row.details.forEach(text => list.append(node("li", text))); details.append(list); cell.append(details);
        }
        tr.append(cell);
      }); body.append(tr);
    }
    table.append(body); const wrapper = node("div", null, "tracker-table-scroll"); wrapper.append(table); container.append(wrapper);
    if (plan.rows.length > 20) {
      const nav = node("nav", null, "profile-anilist-actions"); nav.setAttribute("aria-label", "Sync preview pages");
      const previous = button("Previous", () => { page--; renderPreview(); }); previous.disabled = page === 0;
      const next = button("Next", () => { page++; renderPreview(); }); next.disabled = (page + 1) * 20 >= plan.rows.length;
      nav.append(previous, node("span", `Page ${page + 1} of ${Math.ceil(plan.rows.length / 20)}`), next); container.append(nav);
    }
    if (!plan.rows.length) container.append(node("p", "No verified changes to apply."));
    if (plan.skipped.length) {
      const details = node("details"), list = node("ul"); details.append(node("summary", `Skipped items (${plan.skippedCount})`));
      for (const row of plan.skipped) list.append(node("li", `${row.title}: ${row.reason}`));
      details.append(list); container.append(details);
    }
    find("[data-nuvio-confirm-reductions]").hidden = !plan.reductions;
    renderApplyProgress();
    updateApply();
  }
  root.querySelectorAll("[data-nuvio-direction]").forEach(element => element.addEventListener("click", () => {
    find("[data-nuvio-confirm-reductions] input").checked = false;
    run("preview", { direction: element.dataset.nuvioDirection, reductions: find("[data-nuvio-reductions]").checked ? "yes" : "no" }, element);
  }));
  find("[data-nuvio-confirm-reductions] input").addEventListener("change", updateApply);
  find("[data-nuvio-close]").addEventListener("click", () => dialog.close());
  find("[data-nuvio-done]").addEventListener("click", () => dialog.close());
  async function refreshAndResume(trigger) {
    const plan = state?.preview;
    if (!plan || busy || applying) return;
    const confirm = find("[data-nuvio-confirm-reductions] input");
    if (plan.reductions && !confirm.checked) { confirm.focus(); return; }
    const ready = await run("preview", { direction: plan.direction, reductions: plan.reductions ? "yes" : "no", resume: plan.id }, trigger, { recovering: true });
    if (!ready) return;
    const notice = find("[data-nuvio-preview-notice]");
    if (!state.preview.resumeSafe) {
      if (notice) notice.textContent = "New or different changes were found. Review this refreshed preview before applying.";
      if (state.preview.reductions) confirm.checked = false;
      updateApply(); return;
    }
    if (notice) notice.textContent = "Preview refreshed. Applied changes are preserved. Continuing the remaining approved changes…";
    if (!state.preview.rows.length) {
      applyPhase = "complete"; renderApplyProgress(); updateApply(); find("[data-nuvio-result-title]").focus();
    } else await applyPreview();
  }
  find("[data-nuvio-recover]")?.addEventListener("click", () => refreshAndResume(find("[data-nuvio-recover]")));
  dialog.addEventListener("cancel", event => { if (applying) event.preventDefault(); });
  find("[data-nuvio-pause]").addEventListener("click", () => {
    paused = true; find("[data-nuvio-pause]").disabled = true; renderApplyProgress();
  });
  async function applyPreview() {
    if (busy || applying || find("[data-nuvio-apply]").disabled) return;
    applying = true; paused = false; applyPhase = "applying"; applyError = "";
    clearTimeout(timer); updateApply(); renderApplyProgress();
    find("[data-nuvio-apply-progress]").scrollIntoView({ block: "nearest" });
    find("[data-nuvio-pause]").hidden = false; find("[data-nuvio-pause]").disabled = false;
    find("[data-nuvio-close]").disabled = true;
    root.querySelectorAll("[data-nuvio-direction], [data-nuvio-connection] button, [data-nuvio-connection] select").forEach(element => { element.disabled = true; });
    try {
      while (!paused && state.preview.next < state.preview.rows.length) {
        await request("apply", { preview: state.preview.id,
          confirmReductions: find("[data-nuvio-confirm-reductions] input").checked ? "yes" : "no" }); renderPreview();
      }
      applyPhase = state.preview.next === state.preview.rows.length ? "complete" : "paused";
    } catch (error) {
      applyPhase = "error"; applyError = error.message;
      state.preview.expiresAt = 0;
    } finally {
      applying = false; find("[data-nuvio-pause]").hidden = true; find("[data-nuvio-close]").disabled = false;
      root.querySelectorAll("[data-nuvio-direction], [data-nuvio-connection] button, [data-nuvio-connection] select").forEach(element => { element.disabled = false; });
      renderApplyProgress(); updateApply();
      find("[data-nuvio-result-title]").focus();
    }
  }
  find("[data-nuvio-apply]").addEventListener("click", () => {
    if (state?.preview && (applyPhase === "error" || state.preview.expiresAt <= Date.now())) refreshAndResume(find("[data-nuvio-apply]"));
    else applyPreview();
  });
  run();
})();
