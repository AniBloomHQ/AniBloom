import { REPOSITORY_URL } from "../api/config.js";

const DEFAULT_DONATION_URL = "https://buymeacoffee.com/mark475";

export function getDonationUrl() {
  try {
    const url = new URL(process.env.DONATION_URL?.trim() || DEFAULT_DONATION_URL);
    if (url.protocol === "https:" && url.hostname && !url.username && !url.password) return url.href.replaceAll("&", "&amp;");
  } catch {
    // Use the public donation page when the environment setting is invalid.
  }
  return DEFAULT_DONATION_URL;
}

export function renderSiteFooter({ showSubtitle = false } = {}) {
  return `<footer class="site-footer"><div class="container footer-inner">
    <div><div class="footer-brand"><img src="/assets/anibloom-icon.png" width="40" height="40" alt="">AniBloom</div>
      ${showSubtitle ? '<p class="footer-subtitle">Anime Discovery for Nuvio · Where anime blooms.</p>' : ""}</div>
    <nav class="footer-links" aria-label="Footer links">
      <a href="${REPOSITORY_URL}" target="_blank" rel="noopener noreferrer">Open Source</a>
      <a href="${getDonationUrl()}" target="_blank" rel="noopener noreferrer">Buy Me a Coffee</a>
      <a href="/privacy.html">Privacy and Data</a>
    </nav>
  </div></footer>`;
}
