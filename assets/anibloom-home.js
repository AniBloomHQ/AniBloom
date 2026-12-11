const setupButton = document.getElementById("start-setup");
const setupDialog = document.getElementById("setup-dialog");
const mobileMenu = document.querySelector(".mobile-menu");

mobileMenu?.querySelector('a[href="#install"]')?.addEventListener("click", () => {
  mobileMenu.open = false;
});

if (setupButton && typeof setupDialog?.showModal === "function") {
  setupButton.hidden = false;
  document.querySelector(".setup-fallback").hidden = true;
  setupButton.addEventListener("click", () => {
    setupDialog.showModal();
    document.body.classList.add("preview-open");
  });
  function finishClose() {
    if (document.querySelector(".catalog-preview[open]")) return;
    document.body.classList.remove("preview-open");
    setupButton.focus({ preventScroll: true });
  }
  function closeSetup() {
    setupDialog.close();
    finishClose();
  }
  setupDialog.querySelector(".preview-close").addEventListener("click", closeSetup);
  setupDialog.addEventListener("cancel", event => {
    event.preventDefault();
    closeSetup();
  });
  setupDialog.addEventListener("close", finishClose);
}

const exploreTabs = [...document.querySelectorAll("[data-explore-tab]")];
const explorePanels = [...document.querySelectorAll("[data-explore-panel]")];
if (exploreTabs.length) {
  function selectExploreTab(tab) {
    for (const candidate of exploreTabs) {
      const selected = candidate === tab;
      candidate.setAttribute("aria-selected", String(selected));
      candidate.tabIndex = selected ? 0 : -1;
    }
    for (const panel of explorePanels) panel.hidden = panel.dataset.explorePanel !== tab.dataset.exploreTab;
  }
  for (const tab of exploreTabs) {
    tab.addEventListener("click", () => selectExploreTab(tab));
    tab.addEventListener("keydown", event => {
      const index = exploreTabs.indexOf(tab);
      let next;
      if (event.key === "ArrowRight") next = exploreTabs[(index + 1) % exploreTabs.length];
      if (event.key === "ArrowLeft") next = exploreTabs[(index + exploreTabs.length - 1) % exploreTabs.length];
      if (event.key === "Home") next = exploreTabs[0];
      if (event.key === "End") next = exploreTabs[exploreTabs.length - 1];
      if (!next) return;
      event.preventDefault();
      next.focus();
      selectExploreTab(next);
    });
  }
  for (const panel of explorePanels) panel.setAttribute("role", "tabpanel");
  selectExploreTab(exploreTabs[0]);
  document.querySelector(".catalog-explore-tabs").hidden = false;
}
