const goTop = document.createElement("button");
goTop.type = "button";
goTop.className = "site-go-top";
goTop.setAttribute("aria-label", "Back to top");
goTop.title = "Back to top";
goTop.hidden = true;
goTop.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 12l6-6 6 6M12 6v14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Back to top</span>';
document.body.append(goTop);

function updateGoTop() {
  goTop.hidden = window.scrollY < Math.min(300, window.innerHeight / 2);
}
window.addEventListener("scroll", updateGoTop, { passive: true });
window.addEventListener("resize", updateGoTop);
updateGoTop();
goTop.addEventListener("click", () => window.scrollTo({ top: 0,
  behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }));
