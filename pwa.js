/* Installable app: registers the service worker (sw.js) and runs the
   "Install app" button on the welcome page, if the page has one. */
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => { /* site still works without it */ });
  });
}

(() => {
  const btn = document.getElementById("installBtn");
  const hint = document.getElementById("installHint");
  if (!btn) return;

  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  if (standalone) return; // already opened as the app

  // iPhone and iPad have no install prompt: show how to add it from Safari's Share menu
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (isIOS) {
    btn.hidden = false;
    btn.addEventListener("click", () => {
      hint.textContent = /CriOS|FxiOS|EdgiOS/.test(ua)
        ? "Open this page in Safari, tap Share, then Add to Home Screen."
        : "Tap the Share button below, then Add to Home Screen.";
      hint.hidden = false;
    });
    return;
  }

  // Android and desktop Chrome/Edge: the browser offers its own install prompt
  let promptEvent = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    promptEvent = e;
    btn.hidden = false;
  });
  btn.addEventListener("click", async () => {
    if (!promptEvent) return;
    promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    promptEvent = null;
    if (outcome === "accepted") btn.hidden = true;
  });
  window.addEventListener("appinstalled", () => {
    btn.hidden = true;
    hint.hidden = true;
  });
})();
