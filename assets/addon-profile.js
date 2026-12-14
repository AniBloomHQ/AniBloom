const list = document.querySelector("[data-catalog-order]");
const previewSupported = typeof document.getElementById("catalog-preview")?.showModal === "function";

function updateOrderButtons(container) {
  for (const row of container.children) {
    row.querySelector('[data-move="up"]').disabled = !row.previousElementSibling;
    row.querySelector('[data-move="down"]').disabled = !row.nextElementSibling;
  }
}

function enableOrdering(container, status, nameForRow) {
  updateOrderButtons(container);
  function announce(row) {
    updateOrderButtons(container);
    status.textContent = `${nameForRow(row)} moved to position ${Array.from(container.children).indexOf(row) + 1}.`;
    container.dispatchEvent(new Event("catalog-order-changed"));
  }
  container.addEventListener("click", event => {
    const control = event.target.closest("[data-move]");
    if (!control || control.disabled) return;
    const row = control.closest("li");
    const up = control.dataset.move === "up";
    const neighbor = up ? row.previousElementSibling : row.nextElementSibling;
    if (!neighbor) return;
    container.dispatchEvent(new Event("catalog-order-start"));
    if (up) neighbor.before(row);
    else neighbor.after(row);
    announce(row);
    const target = control.disabled ? row.querySelector("button[data-move]:not(:disabled)") : control;
    target?.focus();
  });
  if (!container.matches("[data-profile-review]")) return;
  let drag;
  let frame;
  function moveRow() {
    const { row, y } = drag;
    let neighbor = row.previousElementSibling;
    while (neighbor && y < neighbor.getBoundingClientRect().top + neighbor.offsetHeight / 2) {
      neighbor.before(row);
      neighbor = row.previousElementSibling;
    }
    neighbor = row.nextElementSibling;
    while (neighbor && y > neighbor.getBoundingClientRect().top + neighbor.offsetHeight / 2) {
      neighbor.after(row);
      neighbor = row.nextElementSibling;
    }
  }
  function scrollWhileDragging() {
    if (!drag) return;
    const navigation = document.querySelector(".profile-step-actions").getBoundingClientRect();
    const bottom = Math.min(window.innerHeight, navigation.top);
    const top = document.querySelector(".site-header").getBoundingClientRect().bottom;
    const delta = drag.y < top + 44 ? -12 : drag.y > bottom - 44 ? 12 : 0;
    if (delta) {
      window.scrollBy(0, delta);
      moveRow();
    }
    frame = requestAnimationFrame(scrollWhileDragging);
  }
  container.addEventListener("pointerdown", event => {
    const handle = event.target.closest("[data-catalog-drag]");
    if (!handle || drag || event.button !== 0 || container.closest("[data-lineup-filtered]")) return;
    const row = handle.closest("li");
    drag = { row, index: Array.from(container.children).indexOf(row), pointer: event.pointerId, y: event.clientY };
    container.setPointerCapture(event.pointerId);
    row.setAttribute("data-dragging", "");
    frame = requestAnimationFrame(scrollWhileDragging);
  });
  container.addEventListener("pointermove", event => {
    if (drag?.pointer !== event.pointerId) return;
    drag.y = event.clientY;
    moveRow();
  });
  function finishDrag(event) {
    if (drag?.pointer !== event.pointerId) return;
    const { row, index } = drag;
    drag = null;
    cancelAnimationFrame(frame);
    row.removeAttribute("data-dragging");
    if (container.contains(row) && Array.from(container.children).indexOf(row) !== index) {
      container.dispatchEvent(new Event("catalog-order-start"));
      announce(row);
    }
  }
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) container.addEventListener(event, finishDrag);
}

if (list) {
  const status = document.getElementById("profile-order-status");
  const titleStyle = document.getElementById("title-style");
  titleStyle.addEventListener("change", () => {
    for (const row of list.children) {
      const label = row.querySelector("[data-catalog-name]");
      const name = label.dataset[titleStyle.value];
      label.textContent = name;
      for (const button of row.querySelectorAll("[data-move]")) {
        button.setAttribute("aria-label", `Move ${name} ${button.dataset.move}`);
      }
      const preview = row.querySelector("[data-preview-catalog]");
      if (preview) {
        preview.dataset.previewName = name;
        preview.setAttribute("aria-label", `Preview ${name}`);
      }
    }
  });
  enableOrdering(list, status, row => row.querySelector("label").textContent.trim());
  const presets = document.querySelector("[data-catalog-presets]");
  if (presets) presets.hidden = false;
  presets?.addEventListener("click", event => {
    const button = event.target.closest("[data-preset]");
    if (!button) return;
    list.dispatchEvent(new Event("catalog-preset-start"));
    const preset = button.dataset.preset;
    for (const input of list.querySelectorAll('input[name="catalog"]')) {
      input.checked = preset === "all" || (preset === "movies" && input.closest("li").dataset.catalogType === "movie")
        || (preset === "seasonal" && /^(previous|current|upcoming)_season$/.test(input.value));
    }
    list.querySelector("input:checked")?.dispatchEvent(new Event("input", { bubbles: true }));
    status.textContent = `${button.textContent} preset applied.`;
  });
}

function profilePreviewUrl(path, catalog, titleStyle, hideCompleted = false) {
  const params = new URLSearchParams({ titleStyle });
  if (catalog.source === "smart") params.set("smartPreview", JSON.stringify(catalog.rules));
  else if (catalog.source === "anilist") params.set("anilistPreview", catalog.id);
  else {
    params.set("preview", catalog.id);
    const schedule = document.getElementById("episode-schedule");
    if (schedule && ["upcoming_3_days", "previous_3_days"].includes(catalog.id)) params.set("scheduleMode", schedule.value);
    if (hideCompleted) params.set("hideCompleted", "1");
  }
  return `${path}?${params}`;
}

const wizard = document.querySelector("[data-profile-wizard]");
const profilePath = wizard?.getAttribute("action") ?? location.pathname;
const setupStorageKey = profilePath === "/configure" ? "anibloom:setup:v1" : `anibloom:setup:${profilePath}`;
const draftLifetime = 30 * 60 * 1000;
function readDraft() {
  try {
    const draft = JSON.parse(sessionStorage.getItem(setupStorageKey));
    if (!draft) return null;
    if (Date.now() - draft.savedAt < draftLifetime) return draft;
    sessionStorage.removeItem(setupStorageKey);
    return null;
  } catch {
    return null;
  }
}
function writeDraft(draft) {
  try {
    if (draft) sessionStorage.setItem(setupStorageKey, JSON.stringify(draft));
    else sessionStorage.removeItem(setupStorageKey);
  } catch {
    // Setup remains available when browser storage is disabled.
  }
}
if (document.querySelector("[data-profile-saved]") && readDraft()?.saving) writeDraft(null);

if (wizard) {
  const panels = [...wizard.querySelectorAll("[data-profile-step]")];
  const progress = document.querySelector("[data-profile-steps]");
  const mobileStep = document.querySelector("[data-profile-mobile-step]");
  const selectedCount = wizard.querySelector("[data-selected-count]");
  const progressItems = [...progress.children];
  const progressButtons = [...progress.querySelectorAll("[data-profile-go]")];
  const back = wizard.querySelector("[data-profile-back]");
  const next = wizard.querySelector("[data-profile-next]");
  const save = wizard.querySelector("[data-profile-save]");
  const catalogError = wizard.querySelector("[data-catalog-error]");
  const review = wizard.querySelector("[data-profile-review]");
  const reviewStep = panels.findIndex(panel => panel.contains(review)) + 1;
  const smartBuilder = wizard.querySelector("[data-smart-builder]");
  const smartStep = panels.findIndex(panel => panel.contains(smartBuilder)) + 1;
  const savedAniListCatalogs = JSON.parse(review?.dataset.savedAnilist ?? "[]");
  const reviewSharing = wizard.querySelector("[data-review-sharing]");
  const reviewOrderField = wizard.elements.namedItem("catalogOrder");
  const reviewNamesField = wizard.elements.namedItem("catalogNames");
  const discoverField = wizard.elements.namedItem("discoverOnly");
  const smartField = wizard.elements.namedItem("smartCatalogs");
  const lineup = wizard.querySelector("[data-profile-lineup]");
  const undo = wizard.querySelector("[data-profile-undo]");
  const undoStatus = wizard.querySelector("[data-undo-status]");
  const discoverOnly = new Set(discoverField.value.split(",").filter(Boolean));
  let smartCatalogs = JSON.parse(smartField.value);
  let undoState;
  const catalogNames = new Map(JSON.parse(reviewNamesField.value));
  const reviewChanges = wizard.querySelector("[data-review-changes]");
  const savedReview = reviewChanges && JSON.parse(reviewChanges.dataset.reviewChanges);
  const savedNames = new Map(savedReview?.names);
  const savedRules = new Map(savedReview?.smartCatalogs.map(({ id, rules }) => [id, JSON.stringify(rules)]));
  let reviewOrder = reviewOrderField?.value.split(",").filter(Boolean) ?? [];
  const aniListRevision = wizard.elements.namedItem("anilistRevision");
  const completed = wizard.elements.namedItem("hideCompleted");
  const language = wizard.elements.namedItem("titleStyle");
  const schedule = wizard.elements.namedItem("scheduleMode");
  const password = wizard.elements.namedItem("password");
  const confirmation = wizard.elements.namedItem("confirmation");
  const saveDialog = wizard.querySelector("#save-confirmation");
  const confirmInDialog = typeof saveDialog?.showModal === "function";
  if (confirmInDialog) {
    saveDialog.querySelector("[data-password-slot]").append(wizard.querySelector("[data-save-password]"));
    save.setAttribute("aria-haspopup", "dialog");
    save.setAttribute("aria-controls", saveDialog.id);
    saveDialog.querySelector("[data-cancel-save]").addEventListener("click", () => saveDialog.close());
    saveDialog.addEventListener("close", () => {
      password.value = "";
      updateProgressButtons();
      save.focus();
    });
  }
  const encoder = new TextEncoder();
  let currentStep = Number(wizard.dataset.startStep);
  const creating = wizard.elements.namedItem("action").value === "create";
  const draftPrompt = wizard.querySelector("[data-profile-draft]");
  const keepDraft = creating || wizard.hasAttribute("data-setup-pending");
  const storedDraft = keepDraft ? readDraft() : null;
  const builder = setupSmartBuilder(smartBuilder, smartCatalogs, {
    beforeChange: recordUndo,
    onChange(catalogs) {
      const original = new Map(smartCatalogs.map(catalog => [catalog.id, catalog.name]));
      for (const { id, name } of catalogs) {
        if (original.has(id) && original.get(id) !== name) catalogNames.delete(id);
      }
      smartCatalogs = catalogs;
      syncPresentationFields();
      updateSelection();
    },
  });

  function syncPresentationFields() {
    reviewNamesField.value = JSON.stringify([...catalogNames]);
    reviewOrderField.value = reviewOrder.join(",");
    discoverField.value = [...discoverOnly].join(",");
    smartField.value = JSON.stringify(smartCatalogs);
  }

  function checkedCatalogs(name, toggled) {
    return [...wizard.querySelectorAll(`input[name="${name}"]`)].map(input => [input.value, input === toggled ? !input.checked : input.checked]);
  }

  function restoreChecks(container, picks, name) {
    const inputs = new Map([...container.querySelectorAll(`input[name="${name}"]`)].map(input => [input.value, input]));
    for (const [id, checked] of picks) {
      const input = inputs.get(id);
      if (!input) continue;
      input.checked = checked;
      if (container === list) list.append(input.closest("li"));
    }
    if (container === list) updateOrderButtons(list);
  }

  function recordUndo(message, toggled) {
    undoState = { order: [...reviewOrder], names: [...catalogNames], discoverOnly: [...discoverOnly], smartCatalogs,
      builtIn: checkedCatalogs("catalog", toggled), aniList: checkedCatalogs("anilistCatalog", toggled),
      aniListRevision: aniListRevision?.value };
    updateUndoButton();
    undoStatus.textContent = `${message} Undo is available.`;
  }

  function updateUndoButton() {
    undo.hidden = !undoState || currentStep < 3 || currentStep > reviewStep;
  }

  undo.addEventListener("click", () => {
    const previous = undoState;
    if (!previous) return;
    undoState = undefined;
    updateUndoButton();
    catalogNames.clear();
    for (const [id, name] of previous.names) catalogNames.set(id, name);
    discoverOnly.clear();
    for (const id of previous.discoverOnly) discoverOnly.add(id);
    smartCatalogs = previous.smartCatalogs;
    builder.replace(smartCatalogs);
    reviewOrder = previous.order;
    restoreChecks(list, previous.builtIn, "catalog");
    if (previous.aniListRevision === aniListRevision?.value) restoreChecks(wizard, previous.aniList, "anilistCatalog");
    syncPresentationFields();
    updateSelection();
    wizard.dispatchEvent(new Event("catalog-selections-changed"));
    undoStatus.textContent = "Last catalog edit undone.";
    panels[currentStep - 1].querySelector("h2").focus({ preventScroll: true });
  });

  function updateSelection() {
    catalogError.hidden = hasCatalogs();
    if (currentStep === reviewStep) renderReview();
    updateSelectedCount();
    updateProgressButtons();
    saveDraft();
  }

  function saveDraft(saving = false) {
    if (!keepDraft) return;
    const activeRevision = aniListRevision?.value ?? null;
    writeDraft({
      savedAt: Date.now(), step: currentStep, wizardVersion: 4, nuvioStep: wizard.hasAttribute("data-nuvio-step"), scheduleMode: schedule.value, titleStyle: language.value, order: reviewOrder, names: [...catalogNames],
      smartCatalogs, discoverOnly: [...discoverOnly],
      builtIn: [...list.querySelectorAll('input[name="catalog"]')].map(input => [input.value, input.checked]),
      aniListRevision: activeRevision, aniList: activeRevision
        ? [...wizard.querySelectorAll('input[name="anilistCatalog"]:checked')].map(input => input.value) : [],
      hideCompleted: Boolean(activeRevision && completed?.checked), saving,
    });
  }

  function restoreDraft(draft, { fromOAuth = false } = {}) {
    restoreChecks(list, draft.builtIn, "catalog");
    schedule.value = draft.scheduleMode === "sub" ? "sub" : "broadcast";
    language.value = draft.titleStyle;
    language.dispatchEvent(new Event("change"));
    const activeRevision = aniListRevision?.value ?? null;
    const sameConnection = activeRevision && activeRevision === draft.aniListRevision;
    smartCatalogs = draft.smartCatalogs ?? [];
    builder.replace(smartCatalogs);
    const availableIds = new Set([...draft.builtIn.map(([id]) => id), ...smartCatalogs.map(catalog => catalog.id)]);
    reviewOrder = sameConnection ? draft.order : draft.order.filter(id => availableIds.has(id));
    for (const [id, name] of draft.names ?? []) {
      if (sameConnection || availableIds.has(id)) catalogNames.set(id, name);
    }
    for (const id of draft.discoverOnly ?? []) {
      if (sameConnection || availableIds.has(id)) discoverOnly.add(id);
    }
    syncPresentationFields();
    if (sameConnection) {
      for (const choice of wizard.querySelectorAll('input[name="anilistCatalog"]')) {
        choice.checked = draft.aniList.includes(choice.value);
      }
      if (completed) completed.checked = draft.hideCompleted;
      wizard.dispatchEvent(new Event("anilist-lists-refreshed"));
    }
    if (!fromOAuth) {
      draftPrompt.hidden = true;
      let storedStep = draft.wizardVersion >= 3 ? draft.step : draft.step + (draft.wizardVersion !== 2 && draft.step >= 3 ? 2 : 1);
      if (storedStep >= 6 && Boolean(draft.nuvioStep) !== wizard.hasAttribute("data-nuvio-step")) {
        storedStep += wizard.hasAttribute("data-nuvio-step") ? 1 : -1;
      }
      showStep(Math.min(storedStep, hasCatalogs() ? reviewStep : smartStep));
    }
  }

  function selectedReviewCatalogs() {
    const catalogs = Array.from(list.querySelectorAll("input:checked"), input => {
      const row = input.closest("li");
      const name = row.querySelector("[data-catalog-name]").dataset[language.value];
      return { id: input.value, name, type: row.dataset.catalogType };
    });
    const aniListCatalogs = aniListRevision && !aniListRevision.disabled
      ? [...wizard.querySelectorAll('input[name="anilistCatalog"]:checked')]
        .flatMap(input => JSON.parse(input.closest("li").dataset.anilistCatalogs))
      : savedAniListCatalogs;
    const selected = [...catalogs, ...aniListCatalogs.map(catalog => ({ ...catalog, source: "anilist" })),
      ...smartCatalogs.map(({ id, name, rules }) => ({ id, name, rules, type: rules.type, source: "smart" }))];
    const remaining = new Map(selected.map(catalog => [catalog.id, catalog]));
    const ordered = [];
    for (const id of reviewOrder) {
      if (remaining.has(id)) ordered.push(remaining.get(id));
      remaining.delete(id);
    }
    return [...ordered, ...remaining.values()];
  }

  if (review && reviewOrderField) {
    enableOrdering(review, wizard.querySelector("[data-review-order-status]"), row => row.dataset.catalogLabel);
    review.addEventListener("catalog-order-start", () => recordUndo("Catalog moved."));
    list.addEventListener("catalog-order-start", () => recordUndo("Catalog moved."));
    list.addEventListener("catalog-preset-start", () => recordUndo("Catalog selections changed."));
    review.addEventListener("catalog-order-changed", () => {
      reviewOrder = [...review.children].map(row => row.dataset.catalogId);
      reviewOrderField.value = reviewOrder.join(",");
      renderChanges();
      saveDraft();
    });
    list.addEventListener("catalog-order-changed", () => {
      const known = new Set(reviewOrder);
      const builtIn = [...list.querySelectorAll("input:checked")].map(input => input.value).filter(id => known.has(id));
      const slots = new Set(builtIn);
      const nextId = builtIn.values();
      reviewOrder = reviewOrder.map(id => slots.has(id) ? nextId.next().value : id);
      saveDraft();
    });
  }

  function catalogName(catalog) {
    return catalogNames.get(catalog.id) ?? catalog.name;
  }

  function renderChanges() {
    const selected = selectedReviewCatalogs();
    const summary = wizard.querySelector("[data-setup-summary]");
    summary.hidden = false;
    summary.querySelector("[data-summary-language]").textContent = language.selectedOptions[0].textContent;
    summary.querySelector("[data-summary-count]").textContent = String(selected.length);
    summary.querySelector("[data-summary-schedule]").textContent = schedule.selectedOptions[0].textContent;
    lineup.catalogs = selected.map(catalog => ({ ...catalog, name: catalogName(catalog), discoverOnly: discoverOnly.has(catalog.id) }));
    lineup.dispatchEvent(new Event("profile-lineup-changed"));
    if (!savedReview) return;
    const previous = new Map(savedReview.catalogs.map(catalog => [catalog.id, catalog.name]));
    const next = new Map(selected.map(catalog => [catalog.id, catalogName(catalog)]));
    const languageChanged = savedReview.titleStyle !== language.value;
    const added = selected.filter(catalog => !previous.has(catalog.id)).map(catalogName);
    const removed = savedReview.catalogs.filter(catalog => !next.has(catalog.id)).map(catalog => catalog.name);
    const beforeOrder = [...previous.keys()].filter(id => next.has(id));
    const afterOrder = [...next.keys()].filter(id => previous.has(id));
    const reordered = afterOrder.filter((id, index) => id !== beforeOrder[index]).map(id => next.get(id));
    const renamed = selected.filter(({ id, source }) => previous.has(id) && previous.get(id) !== next.get(id)
      && (source || !languageChanged || savedNames.get(id) !== catalogNames.get(id)))
      .map(({ id }) => `${previous.get(id)} → ${next.get(id)}`);
    const placement = savedReview.catalogs.filter(catalog => next.has(catalog.id) && catalog.discoverOnly !== discoverOnly.has(catalog.id))
      .map(({ id }) => `${next.get(id)} → ${discoverOnly.has(id) ? "Discover only" : "Home"}`);
    const rulesChanged = smartCatalogs.filter(({ id, rules }) => savedRules.has(id) && savedRules.get(id) !== JSON.stringify(rules))
      .map(catalogName);
    const updates = [
      added.length && `Added ${added.join(", ")}`,
      removed.length && `Removed ${removed.join(", ")}`,
      reordered.length && `Reordered ${reordered.join(", ")}`,
      renamed.length && `Renamed ${renamed.join(", ")}`,
      placement.length && `Placement changed for ${placement.join(", ")}`,
      rulesChanged.length && `Rules changed for ${rulesChanged.join(", ")}`,
      (savedReview.scheduleMode ?? "broadcast") !== schedule.value && `Episode schedule changed to ${schedule.selectedOptions[0].textContent}.`,
      languageChanged && `Title language changed to ${language.selectedOptions[0].textContent}.`,
      savedReview.hideCompleted !== Boolean(completed?.checked) &&
        (completed?.checked ? "Hide completed anime enabled." : "Hide completed anime turned off."),
    ].filter(Boolean);
    reviewChanges.querySelector("[data-review-change-list]").replaceChildren(...(updates.length ? updates : ["No changes since last save."]).map(text => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }));
  }

  function updateRowName(row, catalog) {
    const name = catalogName(catalog);
    row.dataset.catalogLabel = name;
    row.querySelector("[data-review-name]").textContent = name;
    row.querySelector("[data-rename-catalog]").setAttribute("aria-label", `Rename ${name}`);
    row.querySelector("[data-catalog-placement]").setAttribute("aria-label", `Placement for ${name}`);
    const remove = row.querySelector("[data-catalog-remove]");
    if (remove) remove.setAttribute("aria-label", catalog.source === "anilist" ? `Remove AniList list for ${name}` : `Remove ${name}`);
    for (const button of row.querySelectorAll("[data-move]")) {
      button.setAttribute("aria-label", `Move ${name} ${button.dataset.move}`);
    }
    const preview = row.querySelector("[data-preview-catalog]");
    if (preview) {
      preview.dataset.previewName = name;
      preview.setAttribute("aria-label", `Preview ${name}`);
    }
  }

  function renderReview() {
    const selected = selectedReviewCatalogs();
    const imports = selected.filter(catalog => catalog.source === "anilist").length;
    const filtering = wizard.elements.namedItem("hideCompleted")?.checked;
    if (reviewSharing) {
      const shared = `${imports} AniList ${imports === 1 ? "catalog" : "catalogs"}. Anyone with your manifest URL can see their titles, including private entries.`;
      reviewSharing.textContent = [imports ? shared : "", filtering ? "Built-in catalogs hide titles you marked completed on AniList." : ""].filter(Boolean).join(" ");
      reviewSharing.hidden = !imports && !filtering;
    }
    review.replaceChildren(...selected.map(catalog => {
      const row = document.createElement("li");
      row.dataset.catalogId = catalog.id;
      const content = document.createElement("div");
      content.className = "profile-review-row";
      const handle = document.createElement("span");
      handle.className = "profile-drag-handle";
      handle.dataset.catalogDrag = "";
      handle.setAttribute("aria-hidden", "true");
      handle.textContent = "⋮⋮";
      const label = document.createElement("span");
      label.className = "profile-review-label";
      const name = document.createElement("strong");
      name.dataset.reviewName = "";
      const type = document.createElement("span");
      type.className = "profile-review-type";
      const source = { anilist: "AniList", smart: "Smart catalog" }[catalog.source] ?? "Built-in";
      type.textContent = `${catalog.type === "movie" ? "Movies" : "Series"} · ${source}`;
      label.append(name, type);
      content.append(handle, label);
      const actions = document.createElement("div");
      actions.className = "profile-order";
      const rename = document.createElement("button");
      rename.type = "button";
      rename.className = "outline-button";
      rename.dataset.renameCatalog = "";
      rename.textContent = "Rename";
      rename.setAttribute("aria-expanded", "false");
      const editor = document.createElement("label");
      editor.className = "profile-rename-editor";
      editor.hidden = true;
      const field = document.createElement("input");
      field.type = "text";
      field.autocomplete = "off";
      field.maxLength = 80;
      field.value = catalogNames.get(catalog.id) ?? "";
      field.placeholder = catalog.name;
      editor.append(`Name in Nuvio for ${catalog.name}`, field);
      let renameRecorded = false;
      rename.addEventListener("click", () => {
        editor.hidden = !editor.hidden;
        rename.setAttribute("aria-expanded", String(!editor.hidden));
        if (!editor.hidden) {
          renameRecorded = false;
          field.focus();
        }
      });
      field.addEventListener("input", () => {
        const customName = field.value.replace(/[\p{Cc}]/gu, "").trim();
        const override = customName && customName !== catalog.name ? customName : undefined;
        if (override === catalogNames.get(catalog.id)) return;
        if (!renameRecorded) {
          recordUndo("Catalog renamed.");
          renameRecorded = true;
        }
        if (override) catalogNames.set(catalog.id, override);
        else catalogNames.delete(catalog.id);
        syncPresentationFields();
        updateRowName(row, catalog);
        renderChanges();
        saveDraft();
      });
      field.addEventListener("keydown", event => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        rename.click();
        rename.focus();
      });
      actions.append(rename);
      const choice = document.createElement("select");
      choice.dataset.catalogPlacement = "";
      choice.append(new Option("Home", "home"), new Option("Discover only", "discover"));
      choice.value = discoverOnly.has(catalog.id) ? "discover" : "home";
      choice.addEventListener("change", () => {
        recordUndo("Catalog placement changed.");
        if (choice.value === "discover") discoverOnly.add(catalog.id);
        else discoverOnly.delete(catalog.id);
        syncPresentationFields();
        renderChanges();
        saveDraft();
      });
      actions.append(choice);
      const input = catalog.source === "anilist"
        ? [...wizard.querySelectorAll('input[name="anilistCatalog"]:checked')]
          .find(input => JSON.parse(input.closest("li").dataset.anilistCatalogs).some(entry => entry.id === catalog.id))
        : [...list.querySelectorAll("input:checked")].find(input => input.value === catalog.id);
      if (input || catalog.source === "smart") {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "outline-button";
        remove.dataset.catalogRemove = "";
        remove.textContent = catalog.source === "anilist" ? "Remove list" : "Remove";
        remove.addEventListener("click", () => {
          recordUndo("Catalog removed.");
          if (input) input.checked = false;
          else {
            smartCatalogs = smartCatalogs.filter(entry => entry.id !== catalog.id);
            builder.replace(smartCatalogs);
          }
          syncPresentationFields();
          updateSelection();
          wizard.dispatchEvent(new Event("catalog-selections-changed"));
          undo.focus();
        });
        actions.append(remove);
      }
      for (const [direction, arrow] of [["up", "↑"], ["down", "↓"]]) {
        const move = document.createElement("button");
        move.type = "button";
        move.className = "outline-button";
        move.dataset.move = direction;
        move.textContent = arrow;
        actions.append(move);
      }
      content.append(actions);
      row.append(content, editor);
      updateRowName(row, catalog);
      return row;
    }));
    updateOrderButtons(review);
    renderChanges();
  }

  function showStep(step, moveFocus = true) {
    currentStep = step;
    if (wizard.hasAttribute("data-setup-pending")) {
      document.querySelector(".profile-identity").hidden = step > 2;
    }
    if (step === reviewStep) renderReview();
    for (const [index, panel] of panels.entries()) panel.hidden = index + 1 !== step;
    for (const [index, item] of progressItems.entries()) {
      const number = index + 1;
      item.toggleAttribute("data-complete", number < step);
      if (number === step) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    }
    back.hidden = step === 1;
    next.hidden = step === panels.length;
    save.hidden = !next.hidden;
    updateUndoButton();
    const label = document.createElement("strong");
    label.textContent = progressItems[step - 1].querySelector(".profile-step-control > span:last-child").textContent;
    mobileStep.replaceChildren(`Step ${step} of ${progressItems.length} · `, label);
    updateSelectedCount();
    if (moveFocus) {
      if (draftPrompt) draftPrompt.hidden = true;
      panels[step - 1].querySelector("h2").focus();
      saveDraft();
    }
    wizard.dispatchEvent(new Event("profile-step-changed"));
  }

  function updateSelectedCount() {
    selectedCount.hidden = currentStep < 3 || currentStep > reviewStep;
    const count = selectedReviewCatalogs().length;
    document.querySelector("[data-rail-language]").textContent = language.selectedOptions[0].textContent;
    document.querySelector("[data-rail-count]").textContent = String(count);
    const text = `${count} ${count === 1 ? "catalog" : "catalogs"} selected`;
    if (selectedCount.textContent !== text) selectedCount.textContent = text;
  }

  function hasCatalogs() {
    return smartCatalogs.length > 0 || Boolean(wizard.querySelector('input[name="catalog"]:checked'));
  }

  function validateLanguage() {
    if (language.validity.valid) return true;
    if (currentStep !== 2) showStep(2);
    language.reportValidity();
    return false;
  }

  function validateCatalogs() {
    const checked = hasCatalogs();
    catalogError.hidden = checked;
    if (checked) return true;
    if (currentStep !== smartStep) showStep(smartStep);
    smartBuilder.querySelector("[data-add-smart]").focus();
    return false;
  }

  function advance() {
    if (validateLanguage() && (currentStep < smartStep || validateCatalogs())) showStep(currentStep + 1);
  }

  function updatePasswordValidity() {
    if (!password) return;
    let passwordError = "";
    if (password.value && [...password.value].length < password.minLength) {
      passwordError = `Use at least ${password.minLength} characters.`;
    } else if (encoder.encode(password.value).length > 256) {
      passwordError = "Use a password of at most 256 bytes.";
    }
    password.setCustomValidity(passwordError);
    confirmation?.setCustomValidity(confirmation.value && password.value !== confirmation.value ? "The passwords must match." : "");
  }

  function updateProgressButtons() {
    updatePasswordValidity();
    const languageReady = language.validity.valid;
    const catalogsReady = languageReady && hasCatalogs();
    const passwordReady = (!password || password.validity.valid) && (!confirmation || confirmation.validity.valid);
    const available = [true, ...panels.slice(1).map((_, index) => index + 2 <= smartStep ? languageReady : catalogsReady),
      catalogsReady && (confirmInDialog || passwordReady) && !save.disabled];
    for (const [index, button] of progressButtons.entries()) button.disabled = !available[index];
  }

  wizard.addEventListener("input", event => {
    if (event.isTrusted && ["catalog", "anilistCatalog"].includes(event.target.name)) {
      recordUndo(event.target.checked ? "Catalog selected." : "Catalog removed.", event.target);
    }
    if (event.target.name === "catalog" && event.target.checked) catalogError.hidden = true;
    updateProgressButtons();
    if (["catalog", "anilistCatalog", "titleStyle"].includes(event.target.name)) updateSelectedCount();
    if (["catalog", "titleStyle", "scheduleMode", "anilistCatalog", "hideCompleted"].includes(event.target.name)) saveDraft();
  });
  wizard.addEventListener("anilist-lists-refreshed", () => {
    if (currentStep === reviewStep) renderReview();
    updateSelectedCount();
    saveDraft();
  });
  progress.addEventListener("click", event => {
    const button = event.target.closest("[data-profile-go]");
    if (!button || button.disabled) return;
    const step = Number(button.dataset.profileGo);
    if (reviewStep && step > reviewStep && currentStep < reviewStep) {
      showStep(reviewStep);
    } else if (step > panels.length) {
      if (currentStep !== panels.length) showStep(panels.length);
      wizard.requestSubmit(save);
    } else if (step !== currentStep) {
      showStep(step);
    }
  });
  const reviewRail = document.querySelector(".profile-review-rail");
  reviewRail.hidden = false;
  document.querySelector("[data-review-lineup]").addEventListener("click", () => {
    if (validateLanguage() && validateCatalogs()) showStep(reviewStep);
  });
  back.addEventListener("click", () => showStep(currentStep - 1));
  next.addEventListener("click", advance);
  wizard.addEventListener("submit", event => {
    const action = event.submitter?.name === "setupAniList" ? event.submitter.value : null;
    if (action) {
      if (action === "connect" && (!validateLanguage() || !validateCatalogs())) {
        event.preventDefault();
      } else {
        if (action === "start-fresh") writeDraft(null);
        else saveDraft();
        if (action === "connect" && reviewOrderField) {
          reviewOrderField.value = selectedReviewCatalogs().map(catalog => catalog.id).join(",");
        }
        password.disabled = true;
        if (confirmation) confirmation.disabled = true;
      }
      return;
    }
    if (currentStep < panels.length) {
      event.preventDefault();
      advance();
      return;
    }
    if (!validateLanguage() || !validateCatalogs()) {
      event.preventDefault();
      return;
    }
    if (confirmInDialog && !saveDialog.open) {
      event.preventDefault();
      saveDialog.showModal();
      password.focus();
      return;
    }
    updatePasswordValidity();
    if (password && (!password.validity.valid || (confirmation && !confirmation.validity.valid))) {
      if (creating) showStep(1);
      if (password.reportValidity()) confirmation?.reportValidity();
      event.preventDefault();
      return;
    }
    if (reviewOrderField) reviewOrderField.value = selectedReviewCatalogs().map(catalog => catalog.id).join(",");
    saveDraft(true);
    save.disabled = true;
    updateProgressButtons();
  });
  window.addEventListener("pageshow", () => {
    save.disabled = false;
    if (password) password.disabled = false;
    if (confirmation) confirmation.disabled = false;
    updateProgressButtons();
  });

  // The same inputs submit as a single form when JavaScript is unavailable.
  wizard.noValidate = true;
  updateProgressButtons();
  progress.hidden = false;
  mobileStep.hidden = false;
  showStep(!hasCatalogs() && currentStep >= reviewStep ? smartStep : currentStep, false);
  if (confirmInDialog && saveDialog.hasAttribute("data-password-error")) {
    saveDialog.showModal();
    password.focus();
  }
  if (storedDraft && draftPrompt) {
    draftPrompt.querySelector("[data-discard-draft]")?.addEventListener("click", () => {
      writeDraft(null);
      draftPrompt.hidden = true;
    });
    draftPrompt.hidden = false;
    draftPrompt.querySelector("[data-resume-setup]").addEventListener("click", () => {
      restoreDraft(storedDraft);
      updateProgressButtons();
    });
  } else if (storedDraft && ["connected", "cancelled", "disconnected"].includes(new URLSearchParams(location.search).get("anilist"))) {
    restoreDraft(storedDraft, { fromOAuth: true });
    updateSelectedCount();
    updateProgressButtons();
    saveDraft();
  }
}

const trackingForm = document.querySelector("[data-step-tracking]");
if (trackingForm) {
  const controls = document.querySelector("[data-step-tracking-controls]");
  const automatic = trackingForm.elements.namedItem("automaticTracking");
  const planning = trackingForm.elements.namedItem("planning");
  const status = controls.querySelector("[data-step-tracking-status]");
  let saved = { enabled: automatic.checked, planning: planning.checked };
  let busy = false;
  controls.querySelector("[data-tracking-apply]").hidden = true;
  planning.disabled = !automatic.checked;

  function applyTrackingState(state) {
    automatic.checked = state.enabled;
    planning.checked = state.planning;
    if (typeof state.installation === "string") trackingForm.elements.installation.value = state.installation;
    saved = state;
  }

  trackingForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    const body = new URLSearchParams(new FormData(trackingForm));
    busy = true;
    automatic.disabled = true;
    planning.disabled = true;
    status.textContent = "Saving tracking settings…";
    try {
      const response = await fetch(trackingForm.getAttribute("action"), {
        method: "POST", headers: { Accept: "application/json" }, body, signal: AbortSignal.timeout(12000),
      });
      const state = await response.json();
      if (!response.ok || typeof state.enabled !== "boolean") throw new Error();
      applyTrackingState(state);
      status.textContent = state.enabled ? "Automatic updates are on. Use the private URL in Install Addon."
        : "Automatic updates are off. Your addon URL and catalogs keep working.";
    } catch {
      applyTrackingState(saved);
      status.textContent = "Could not confirm the change. Checking the current settings…";
      try {
        const response = await fetch(trackingForm.getAttribute("action") + "?tracker=1", {
          headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000),
        });
        const state = await response.json();
        if (!response.ok || typeof state.sync !== "boolean") throw new Error();
        applyTrackingState({ enabled: state.sync, planning: state.planning, installation: state.installation });
        status.textContent = "Current settings loaded. Try your change again if needed.";
      } catch {
        status.textContent = "Could not verify tracking settings. Reload Step 5 before changing tracking again.";
        return;
      }
    } finally {
      busy = false;
      automatic.disabled = false;
      planning.disabled = !automatic.checked;
    }
  });
  controls.addEventListener("change", event => {
    if (event.target === automatic || event.target === planning) trackingForm.requestSubmit();
  });
}

const trackingContainer = document.querySelector("[data-dashboard-tracker]");
if (trackingContainer) {
  const content = trackingContainer.querySelector("[data-tracker-content]");
  const feedback = trackingContainer.querySelector("[data-tracker-status]");
  const headingActions = trackingContainer.querySelector("[data-tracker-heading-actions]");
  let disposeActivity = () => {};
  function paginateActivity() {
    disposeActivity();
    const activity = content.querySelector("[data-tracker-activity]");
    if (!activity) return;
    const rows = [...activity.querySelectorAll("tbody tr")];
    const pagination = activity.querySelector("[data-tracker-pagination]");
    const previous = activity.querySelector('[data-tracker-page="previous"]');
    const next = activity.querySelector('[data-tracker-page="next"]');
    const footer = activity.querySelector("[data-tracker-scroll-footer]");
    const loadMore = activity.querySelector("[data-tracker-load-more]");
    const end = activity.querySelector("[data-tracker-end]");
    const mobile = window.matchMedia("(max-width: 800px)");
    const pageSize = 10;
    const pages = Math.ceil(rows.length / pageSize);
    let page = 0;
    let visible = pageSize;
    const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
      if (mobile.matches && entries.some(entry => entry.isIntersecting) && visible < rows.length) {
        visible = Math.min(visible + pageSize, rows.length);
        showPage();
      }
    }, { rootMargin: "0px 0px 240px 0px" }) : null;
    function showPage() {
      const start = mobile.matches ? 0 : page * pageSize;
      const limit = mobile.matches ? visible : start + pageSize;
      rows.forEach((row, index) => { row.hidden = index < start || index >= limit; });
      pagination.hidden = mobile.matches;
      footer.hidden = !mobile.matches;
      activity.querySelector("[data-tracker-range]").textContent = `Showing ${start + 1}–${Math.min(start + pageSize, rows.length)} of ${rows.length} activities`;
      activity.querySelector("[data-tracker-page-label]").textContent = `Page ${page + 1} of ${pages}`;
      previous.disabled = page === 0;
      next.disabled = page === pages - 1;
      const finished = visible >= rows.length;
      activity.querySelector("[data-tracker-scroll-status]").textContent = `Showing ${Math.min(visible, rows.length)} of ${rows.length} activities`;
      end.hidden = !finished;
      loadMore.hidden = finished || !!observer;
      if (!mobile.matches || finished) observer?.unobserve(footer);
      else observer?.observe(footer);
    }
    showPage();
    mobile.addEventListener("change", showPage);
    disposeActivity = () => {
      observer?.disconnect();
      mobile.removeEventListener("change", showPage);
    };
    loadMore.addEventListener("click", () => {
      visible = Math.min(visible + pageSize, rows.length);
      showPage();
    });
    pagination.addEventListener("click", event => {
      const button = event.target.closest("[data-tracker-page]");
      if (!button || button.disabled) return;
      page += button === next ? 1 : -1;
      showPage();
      if (button.disabled) (button === next ? previous : next).focus({ preventScroll: true });
    });
  }
  function placeTrackerActions() {
    const actions = content.querySelector(".profile-tracker-actions");
    headingActions.replaceChildren(...(actions ? [actions] : []));
  }
  placeTrackerActions();
  paginateActivity();
  let busy = false;

  async function loadTracking(url, options = {}) {
    if (busy) return;
    busy = true;
    content.inert = true;
    headingActions.inert = true;
    feedback.textContent = "Loading tracking activity…";
    try {
      const response = await fetch(url, { ...options, headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
      if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Sign in again to manage tracking.");
      const view = await response.json();
      if (typeof view.html !== "string") throw new Error(view.error || "Could not load tracking activity.");
      // The authenticated configure endpoint escapes activity and account data in this fragment.
      content.innerHTML = view.html;
      placeTrackerActions();
      paginateActivity();
      trackingContainer.setAttribute("data-tracker-loaded", "");
      feedback.textContent = view.message || "";
    } catch (error) {
      feedback.textContent = error.name === "Error" ? error.message : "Could not load tracking activity. Please try again.";
    } finally {
      content.inert = false;
      headingActions.inert = false;
      busy = false;
    }
  }

  trackingContainer.addEventListener("tracking-open", () => {
    if (!trackingContainer.hasAttribute("data-tracker-loaded")) loadTracking(trackingContainer.dataset.trackerUrl);
  });
  trackingContainer.addEventListener("click", event => {
    const refresh = event.target.closest("[data-refresh-tracking]");
    if (refresh) {
      event.preventDefault();
      loadTracking(refresh.href);
    }
  });
  trackingContainer.addEventListener("submit", event => {
    event.preventDefault();
    const form = event.target;
    loadTracking(form.getAttribute("action"), { method: "POST", body: new URLSearchParams(new FormData(form, event.submitter)) });
  });
}

const aniListAuthorization = document.querySelector("[data-anilist-authorize]");
if (aniListAuthorization) window.location.replace(aniListAuthorization.href);

const aniListRefresh = wizard?.querySelector("[data-anilist-refresh]");
if (aniListRefresh) {
  const selection = wizard.querySelector("[data-anilist-selection]");
  const listElement = selection.querySelector("[data-anilist-lists]");
  const empty = selection.querySelector("[data-anilist-empty]");
  const revision = wizard.elements.namedItem("anilistRevision");
  const template = wizard.querySelector("[data-anilist-list-row]");
  const status = wizard.querySelector("[data-anilist-status]");
  const sync = wizard.querySelector("[data-anilist-sync]");
  const time = sync?.querySelector("time");
  const filters = selection.querySelector("[data-anilist-filters]");
  const search = filters.querySelector('input[type="search"]');
  const selectedOnly = filters.querySelector("[data-anilist-selected-only]");
  const filterCount = filters.querySelector("[data-anilist-filter-count]");
  const noMatch = selection.querySelector("[data-anilist-no-match]");

  function filterLists() {
    const query = search.value.trim().normalize("NFKC").toLocaleLowerCase();
    let visible = 0;
    const rows = [...listElement.children];
    for (const row of rows) {
      const name = row.querySelector("[data-preview-name]").dataset.previewName.normalize("NFKC").toLocaleLowerCase();
      row.hidden = !name.includes(query) || (selectedOnly.checked && !row.querySelector("input").checked);
      if (!row.hidden) visible++;
    }
    filters.hidden = rows.length === 0;
    listElement.hidden = visible === 0;
    noMatch.hidden = !rows.length || visible !== 0;
    const count = `Showing ${visible} of ${rows.length} ${rows.length === 1 ? "list" : "lists"}`;
    if (filterCount.textContent !== count) filterCount.textContent = count;
  }

  selection.addEventListener("input", filterLists);
  wizard.addEventListener("catalog-selections-changed", filterLists);
  search.addEventListener("keydown", event => {
    if (event.key === "Enter") event.preventDefault();
  });
  wizard.addEventListener("anilist-lists-refreshed", filterLists);
  filterLists();
  function showSyncTime(value) {
    if (!time || !value) return;
    const date = new Date(value);
    time.dateTime = date.toISOString();
    time.textContent = date.toLocaleString();
    sync.hidden = false;
  }

  function listNames(names) {
    return names.length <= 3 ? names.join(", ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  }

  function refreshSummary(before, after) {
    if (!before) return `AniList lists refreshed. Found ${after.length} ${after.length === 1 ? "list" : "lists"}.`;
    const added = [];
    const updated = [];
    const gainedMovies = [];
    const currentIds = new Set(after.map(item => item.id));
    const removed = [...before].filter(([id]) => !currentIds.has(id)).map(([, list]) => list.name);
    for (const list of after) {
      const previous = before.get(list.id);
      if (!previous) added.push(list.name);
      else if (list.types.includes("movie") && !previous.hasMovie) gainedMovies.push(list.name);
      else if (list.fingerprint !== previous.fingerprint || list.name !== previous.name) updated.push(list.name);
    }
    const summary = [added.length && `Added ${listNames(added)}.`, removed.length && `Removed ${listNames(removed)}.`,
      gainedMovies.length && `New movie catalogs for ${listNames(gainedMovies)}.`, updated.length && `Updated ${listNames(updated)}.`].filter(Boolean);
    return summary.length ? `AniList lists refreshed. ${summary.join(" ")}` : "AniList lists refreshed. No changes.";
  }

  showSyncTime(time?.dateTime);
  aniListRefresh.hidden = false;
  async function loadLists({ refresh = false } = {}) {
    if (aniListRefresh.hasAttribute("aria-disabled")) return;
    aniListRefresh.setAttribute("aria-disabled", "true");
    status.hidden = false;
    status.textContent = refresh ? "Refreshing AniList lists…" : "Loading AniList lists…";
    try {
      const url = new URL(wizard.getAttribute("action"), window.location.href);
      url.searchParams.set(refresh ? "anilistRefresh" : "anilistLists", "1");
      const response = await fetch(url, { method: refresh ? "POST" : "GET", signal: AbortSignal.timeout(12_000) });
      const data = await response.json();
      if (!response.ok) {
        status.textContent = data.error || "Could not refresh AniList lists. Try again.";
        return;
      }
      if (revision.value !== data.revision) {
        status.textContent = "Your AniList connection changed. Reload this page to manage the new connection.";
        return;
      }
      const listsLoaded = !revision.disabled;
      const previous = listsLoaded ? new Map([...listElement.children].map(row => {
        const input = row.querySelector("input");
        const catalogRows = JSON.parse(row.dataset.anilistCatalogs);
        return [input.value, { name: row.querySelector("[data-preview-name]").dataset.previewName,
          fingerprint: row.dataset.listFingerprint, hasMovie: catalogRows.some(catalog => catalog.type === "movie") }];
      })) : null;
      const selected = listsLoaded ? [...listElement.querySelectorAll("input:checked")].map(input => input.value) : data.chosen;
      const rows = data.lists.map(list => {
        const row = template.content.cloneNode(true);
        row.firstElementChild.dataset.anilistCatalogs = JSON.stringify(list.catalogs ?? []);
        row.firstElementChild.dataset.listFingerprint = list.fingerprint;
        const input = row.querySelector("input");
        input.value = list.id;
        input.checked = selected.includes(list.id);
        row.querySelector("label span").textContent = `${list.name} · ${list.count} ${list.count === 1 ? "title" : "titles"}`;
        const preview = row.querySelector("[data-preview-catalog]");
        preview.dataset.previewCatalog = list.id;
        preview.dataset.previewName = list.name;
        preview.setAttribute("aria-label", `Preview ${list.name}`);
        preview.hidden = !previewSupported;
        return row;
      });
      const focused = listElement.contains(document.activeElement);
      listElement.replaceChildren(...rows);
      listElement.hidden = !rows.length;
      empty.hidden = Boolean(rows.length);
      revision.value = data.revision;
      revision.disabled = false;
      selection.hidden = false;
      wizard.dispatchEvent(new Event("anilist-lists-refreshed"));
      if (focused) aniListRefresh.focus({ preventScroll: true });
      const removed = selected.some(id => !data.lists.some(list => list.id === id));
      showSyncTime(data.syncedAt);
      status.textContent = [refresh ? refreshSummary(previous, data.lists) : "AniList lists loaded.",
        removed && "A selected list is no longer available."].filter(Boolean).join(" ");
      status.hidden = !refresh && !removed;
    } catch {
      status.textContent = "Could not load AniList lists. Select Refresh lists to try again.";
    } finally {
      aniListRefresh.removeAttribute("aria-disabled");
    }
  }

  function loadListsOnEntry() {
    if (revision.disabled && !selection.closest("[data-profile-step]").hidden) loadLists();
  }

  aniListRefresh.addEventListener("click", () => loadLists({ refresh: true }));
  wizard.addEventListener("profile-step-changed", loadListsOnEntry);
  loadListsOnEntry();
}

const copyProfileId = document.querySelector("[data-copy-profile-id]");
if (copyProfileId) {
  copyProfileId.hidden = false;
  copyProfileId.addEventListener("click", async () => {
    const input = document.getElementById("profile-uuid");
    const status = document.querySelector("[data-profile-id-status]");
    try {
      await navigator.clipboard.writeText(input.value);
      status.textContent = "Profile ID copied.";
    } catch {
      input.focus();
      input.select();
      status.textContent = "The profile ID is selected. Copy it manually.";
    }
  });
}

document.querySelector("[data-copy-profile]")?.addEventListener("click", async () => {
  const input = document.getElementById("profile-link");
  const status = document.getElementById("profile-copy-status");
  try {
    await navigator.clipboard.writeText(input.value);
    status.textContent = "Manifest URL copied.";
  } catch {
    input.select();
    status.textContent = "The URL is selected. Copy it manually.";
  }
});

const manifestCheck = document.querySelector("[data-check-manifest]");
if (manifestCheck) {
  manifestCheck.hidden = false;
  manifestCheck.addEventListener("click", async () => {
    const manifest = document.getElementById("profile-link");
    const status = document.querySelector("[data-manifest-check]");
    manifestCheck.disabled = true;
    status.hidden = false;
    status.textContent = "Checking the manifest URL…";
    try {
      const response = await fetch(manifest.value, { credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error("Manifest request failed");
      const { catalogs } = await response.json();
      if (!Array.isArray(catalogs) || !catalogs.length || !catalogs.every(catalog =>
        typeof catalog?.id === "string" && ["series", "movie"].includes(catalog.type) && typeof catalog.name === "string")) {
        throw new Error("Invalid manifest");
      }
      status.textContent = `Manifest is reachable from this browser. It contains ${catalogs.length} ${catalogs.length === 1 ? "catalog" : "catalogs"}.`;
    } catch {
      status.textContent = "Could not verify the manifest URL. Try again.";
    } finally {
      manifestCheck.disabled = false;
    }
  });
}


const dashboardTabs = document.querySelector("[data-dashboard-tabs]");
if (dashboardTabs) {
  const tabs = [...dashboardTabs.querySelectorAll('[role="tab"]')];
  const panels = [...document.querySelectorAll("[data-dashboard-panel]")];
  function selectDashboardTab(tab) {
    for (const button of tabs) {
      button.setAttribute("aria-selected", String(button === tab));
      button.tabIndex = button === tab ? 0 : -1;
    }
    for (const panel of panels) {
      panel.hidden = panel.id !== tab.getAttribute("aria-controls");
      panel.setAttribute("role", "tabpanel");
      panel.tabIndex = 0;
      if (!panel.hidden) panel.dispatchEvent(new Event("tracking-open"));
    }
  }
  dashboardTabs.addEventListener("click", event => {
    const tab = event.target.closest('[role="tab"]');
    if (tab) {
      selectDashboardTab(tab);
      tab.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  });
  dashboardTabs.addEventListener("keydown", event => {
    const index = tabs.indexOf(event.target);
    if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    selectDashboardTab(tabs[next]);
    tabs[next].focus();
    tabs[next].scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  selectDashboardTab(tabs.find(tab => tab.id === dashboardTabs.dataset.initialTab) ?? tabs[0]);
  dashboardTabs.hidden = false;
}
