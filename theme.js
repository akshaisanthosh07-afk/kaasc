/* Light / dark switch shared by the landing and home pages.
   Dark is the default; the choice is remembered on this device (key "kaasc_theme").
   Each page applies the saved theme in an inline <head> script so it never flashes. */
(function () {
  const THEME_KEY = "kaasc_theme";
  const root = document.documentElement;
  const btn = document.getElementById("themeToggle");
  if (!btn) return;
  const meta = document.querySelector('meta[name="theme-color"]');
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let timer;

  const sync = () => {
    const light = root.getAttribute("data-theme") === "light";
    const label = light ? "Switch to dark mode" : "Switch to light mode";
    btn.setAttribute("aria-pressed", String(light));
    btn.setAttribute("aria-label", label);
    btn.title = label;
    if (meta) meta.setAttribute("content", light ? "#f3f8fc" : "#030b16");
  };

  btn.addEventListener("click", () => {
    const light = root.getAttribute("data-theme") !== "light";
    if (!reduceMotion) {
      root.classList.add("theme-anim");
      clearTimeout(timer);
      timer = setTimeout(() => root.classList.remove("theme-anim"), 450);
    }
    if (light) root.setAttribute("data-theme", "light");
    else root.removeAttribute("data-theme");
    try { localStorage.setItem(THEME_KEY, light ? "light" : "dark"); } catch {}
    sync();
  });
  sync();
})();
