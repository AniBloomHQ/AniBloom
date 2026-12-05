function setupSmartBuilder(builder, initial, { beforeChange, onChange }) {
  const list = builder.querySelector("[data-smart-list]");
  const add = builder.querySelector("[data-add-smart]");
  const editor = builder.querySelector("[data-smart-editor]");
  const heading = builder.querySelector("[data-smart-heading]");
  const error = builder.querySelector("[data-smart-error]");
  const apply = builder.querySelector("[data-apply-smart]");
  const preview = builder.querySelector("[data-preview-smart]");
  preview.dataset.previewCatalog = "smart";
  const fields = Object.fromEntries([...editor.querySelectorAll("[data-smart-field]")].map(field => [field.dataset.smartField, field]));
  const limit = Number(builder.dataset.smartLimit);
  let catalogs = initial;
  let editing;
  let trigger;
  if (typeof editor.showModal !== "function") return { replace() {} };

  function rules() {
    return {
      type: fields.type.value, genre: fields.genre.value, status: fields.status.value, sort: fields.sort.value,
      releaseWindow: Number(fields.releaseWindow.value), minScore: Number(fields.minScore.value),
    };
  }

  function updatePreview() {
    preview.dataset.previewName = fields.name.value.trim() || "Smart catalog matches";
    preview.dataset.smartRules = JSON.stringify(rules());
    preview.disabled = !fields.minScore.validity.valid;
  }

  function open(catalog, button) {
    trigger = button;
    editing = catalog?.id;
    fields.name.value = catalog?.name ?? "";
    fields.type.value = catalog?.rules.type ?? "series";
    fields.genre.value = catalog?.rules.genre ?? "";
    fields.status.value = catalog?.rules.status ?? "";
    fields.sort.value = catalog?.rules.sort ?? "POPULARITY_DESC";
    fields.releaseWindow.value = catalog?.rules.releaseWindow ?? "0";
    fields.minScore.value = catalog?.rules.minScore || "";
    heading.textContent = catalog ? "Edit smart catalog" : "New smart catalog";
    error.hidden = true;
    updatePreview();
    editor.showModal();
    document.body.classList.add("preview-open");
    fields.name.focus();
  }

  function render() {
    list.replaceChildren(...catalogs.map(catalog => {
      const row = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = catalog.name;
      const info = document.createElement("span");
      info.className = "profile-review-type";
      info.textContent = [catalog.rules.type === "movie" ? "Movies" : "Series", catalog.rules.genre,
        catalog.rules.releaseWindow && `Last ${catalog.rules.releaseWindow} years`,
        catalog.rules.minScore && `Score ${catalog.rules.minScore}+`].filter(Boolean).join(" · ");
      label.append(info);
      row.append(label);
      const actions = document.createElement("div");
      actions.className = "profile-order";
      const sample = document.createElement("button");
      sample.type = "button";
      sample.className = "outline-button profile-preview-button";
      sample.textContent = "Preview";
      sample.dataset.previewCatalog = catalog.id;
      sample.dataset.previewName = catalog.name;
      sample.dataset.previewSource = "smart";
      sample.dataset.smartRules = JSON.stringify(catalog.rules);
      sample.setAttribute("aria-label", `Preview ${catalog.name}`);
      sample.setAttribute("aria-haspopup", "dialog");
      sample.setAttribute("aria-controls", "catalog-preview");
      actions.append(sample);
      for (const verb of ["Edit", "Remove"]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "outline-button";
        button.textContent = verb;
        button.setAttribute("aria-label", `${verb} ${catalog.name}`);
        if (verb === "Edit") {
          button.dataset.editSmart = catalog.id;
          button.setAttribute("aria-haspopup", "dialog");
          button.setAttribute("aria-controls", "profile-smart-editor");
        }
        button.addEventListener("click", () => {
          if (verb === "Edit") {
            open(catalog, button);
          } else {
            beforeChange("Catalog removed.");
            catalogs = catalogs.filter(entry => entry.id !== catalog.id);
            render();
            onChange(catalogs);
            add.focus();
          }
        });
        actions.append(button);
      }
      row.append(actions);
      return row;
    }));
    add.disabled = catalogs.length >= limit;
    add.textContent = add.disabled ? `Limit of ${limit} smart catalogs reached` : "New smart catalog";
  }

  add.addEventListener("click", () => open(undefined, add));
  editor.addEventListener("input", updatePreview);
  editor.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.target.tagName !== "INPUT" || event.isComposing) return;
    event.preventDefault();
    apply.click();
  });
  for (const selector of ["[data-cancel-smart]", "[data-close-smart]"]) {
    editor.querySelector(selector).addEventListener("click", () => editor.close());
  }
  editor.addEventListener("close", () => {
    if (editor.open) return;
    if (!document.querySelector(".catalog-preview[open]")) document.body.classList.remove("preview-open");
    const replacement = [...list.querySelectorAll("[data-edit-smart]")].find(button => button.dataset.editSmart === editing);
    const next = trigger?.isConnected && !trigger.disabled ? trigger : replacement ?? list.querySelector("[data-edit-smart]");
    next?.focus({ preventScroll: true });
  });
  apply.addEventListener("click", () => {
    const name = fields.name.value.replace(/[\p{Cc}]/gu, "").trim();
    if (!name || !fields.minScore.reportValidity()) {
      error.textContent = !name ? "Give your catalog a name." : "Enter a whole-number score from 0 to 100.";
      error.hidden = false;
      if (!name) fields.name.focus();
      return;
    }
    if (!editing && catalogs.length >= limit) return;
    beforeChange(editing ? "Smart catalog updated." : "Smart catalog added.");
    const entry = { id: editing || `smart_${crypto.randomUUID().replaceAll("-", "")}`, name, rules: rules() };
    catalogs = editing ? catalogs.map(catalog => catalog.id === editing ? entry : catalog) : [...catalogs, entry];
    render();
    onChange(catalogs);
    editor.close();
  });
  builder.hidden = false;
  render();
  return {
    replace(values) {
      catalogs = values;
      if (editor.open) editor.close();
      render();
    },
  };
}
