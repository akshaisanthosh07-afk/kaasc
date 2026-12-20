/* Home page photos: the hero slideshow (photos starred in the dashboard), the Gallery section
   with album filters, and the full-screen photo viewer. Photos arrive with the public `home`
   data that home.js loads; home.js fires "home:data" whenever that data changes.
   Uses $, view and reduceMotion from home.js, and photoUrl / photoFallbackUrl / escapeHtml from common.js. */
(() => {
  const HERO_MAX = 8;
  const HERO_MS = 7000;   // time on each slideshow photo
  const PAGE = 12;        // photos shown before "Show more"
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const fit = (cssPx) => Math.min(2000, Math.ceil((cssPx * dpr) / 200) * 200); // round so the browser cache is reused

  const g = { photos: [], album: "", limit: PAGE, list: [], heroKey: "", gridKey: "" };

  /* ================= Hero slideshow ================= */
  const hero = $("top");
  const hs = { el: null, dots: null, slides: [], i: 0, timer: null, photos: [] };

  function buildHero(photos) {
    const key = photos.map((p) => p.id).join(",");
    if (key === g.heroKey) return;
    g.heroKey = key;
    clearTimeout(hs.timer);
    hs.el?.remove();
    hs.dots?.remove();
    hs.el = hs.dots = null;
    hs.slides = [];
    hs.photos = photos;
    hero.classList.toggle("has-slides", photos.length > 0);
    if (!photos.length) return;

    hs.el = document.createElement("div");
    hs.el.className = "hero-slides";
    hs.el.setAttribute("aria-hidden", "true");
    const w = fit(Math.max(window.innerWidth, window.innerHeight * 1.4));
    hs.el.innerHTML = photos.map((p, n) =>
      `<div class="hs-slide kb-${n % 4}"><img alt="" decoding="async" referrerpolicy="no-referrer" data-src="${escapeHtml(photoUrl(p, w))}" data-fallback="${escapeHtml(photoFallbackUrl(p, w))}" /></div>`).join("");
    hero.prepend(hs.el);
    hs.slides = [...hs.el.children];

    if (photos.length > 1) {
      hs.dots = document.createElement("div");
      hs.dots.className = "hero-dots";
      hs.dots.setAttribute("role", "group");
      hs.dots.setAttribute("aria-label", "Slideshow photos");
      hs.dots.innerHTML = photos.map((p, n) =>
        `<button type="button" aria-label="Photo ${n + 1} of ${photos.length}${p.caption ? ": " + escapeHtml(p.caption) : ""}"><span></span></button>`).join("");
      hero.append(hs.dots);
      hs.dots.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (b) show([...hs.dots.children].indexOf(b), true);
      });
    }
    hs.i = -1;
    show(0);
  }

  /** Loads a slide's photo; resolves once it can be shown (or after a few seconds regardless). */
  function ready(slide) {
    const img = slide.querySelector("img");
    if (!img.getAttribute("src")) img.src = img.dataset.src;
    if (img.complete && img.naturalWidth) return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = (ok) => { clearTimeout(t); resolve(ok); };
      const t = setTimeout(() => done(false), 8000);
      img.addEventListener("load", () => done(true), { once: true });
      img.addEventListener("error", () => { if (img.dataset.triedFallback) done(false); }, { once: false });
    });
  }

  async function show(n, manual) {
    if (!hs.slides.length) return;
    clearTimeout(hs.timer);
    n = (n + hs.slides.length) % hs.slides.length;
    const target = hs.slides[n];
    const ok = await ready(target);
    if (target !== hs.slides[n]) return; // the slideshow was rebuilt meanwhile
    if (ok || n === 0) {
      hs.slides.forEach((s, k) => s.classList.toggle("on", k === n));
      // restart the slow zoom on the photo coming in
      if (!reduceMotion) { target.classList.remove("kb"); void target.offsetWidth; target.classList.add("kb"); }
      if (ok) hero.classList.add("slides-ready");
      hs.i = n;
      hs.dots && [...hs.dots.children].forEach((d, k) => d.setAttribute("aria-current", k === n ? "true" : "false"));
    }
    if (hs.slides.length > 1) {
      ready(hs.slides[(n + 1) % hs.slides.length]); // fetch the next one while this one shows
      if (!reduceMotion || manual) schedule();
    }
  }
  function schedule() {
    clearTimeout(hs.timer);
    if (reduceMotion || hs.slides.length < 2) return;
    hs.timer = setTimeout(() => { if (!document.hidden && heroVisible) show(hs.i + 1); else schedule(); }, HERO_MS);
  }

  // Pause while the hero is scrolled away or the tab is hidden
  let heroVisible = true;
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([e]) => { heroVisible = e.isIntersecting; }).observe(hero);
  }

  // Gentle depth: the photo drifts a little against the mouse
  if (!reduceMotion && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    let raf = 0;
    hero.addEventListener("pointermove", (e) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const r = hero.getBoundingClientRect();
        hero.style.setProperty("--px", ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
        hero.style.setProperty("--py", ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
      });
    });
    hero.addEventListener("pointerleave", () => { hero.style.setProperty("--px", 0); hero.style.setProperty("--py", 0); });
  }

  /* ================= Gallery grid ================= */
  const section = $("gallery");
  const grid = $("galGrid");
  const fadeIn = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("in"); fadeIn.unobserve(e.target); }
    }), { rootMargin: "0px 0px -40px 0px", threshold: 0.05 })
    : null;

  function albumList() {
    const seen = new Map();
    g.photos.forEach((p) => seen.set(p.album, (seen.get(p.album) || 0) + 1));
    return [...seen];
  }

  function renderGallery() {
    const has = g.photos.length > 0;
    section.hidden = !has;
    document.querySelectorAll("[data-gallery-link]").forEach((a) => (a.hidden = !has));
    if (!has) { grid.innerHTML = ""; g.gridKey = ""; return; }

    const albums = albumList();
    if (g.album && !albums.some(([a]) => a === g.album)) g.album = "";
    $("galleryCount").textContent = g.photos.length;
    const chips = $("galAlbums");
    chips.hidden = albums.length < 2;
    chips.innerHTML = [["", "All", g.photos.length], ...albums.map(([a, n]) => [a, a, n])]
      .map(([v, t, n]) => `<button type="button" class="gal-chip" data-album="${escapeHtml(v)}" aria-pressed="${g.album === v}">${escapeHtml(t)}<span>${n}</span></button>`).join("");

    g.list = g.photos.filter((p) => !g.album || p.album === g.album);
    const shown = g.list.slice(0, g.limit);
    const key = g.album + "|" + shown.map((p) => p.id + p.caption + p.album).join(",");
    if (key !== g.gridKey) {
      g.gridKey = key;
      const w = fit(Math.min(560, window.innerWidth));
      grid.innerHTML = shown.map((p, n) => `
        <button type="button" class="gi" data-i="${n}" style="--d:${(n % 6) * 60}ms" aria-label="Open photo${p.caption ? ": " + escapeHtml(p.caption) : ""}">
          <img src="${escapeHtml(photoUrl(p, w))}" data-fallback="${escapeHtml(photoFallbackUrl(p, w))}" alt="${escapeHtml(p.caption || p.album + " photo")}"
            loading="lazy" decoding="async" referrerpolicy="no-referrer"${p.w && p.h ? ` width="${p.w}" height="${p.h}"` : ""} />
          <span class="gi-cap"><strong>${escapeHtml(p.caption || p.album)}</strong>${p.caption ? `<small>${escapeHtml(p.album)}</small>` : ""}</span>
          <span class="gi-zoom" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg></span>
        </button>`).join("");
      grid.querySelectorAll(".gi").forEach((el) => {
        const img = el.querySelector("img");
        const loaded = () => el.classList.add("loaded");
        if (img.complete && img.naturalWidth) loaded(); else img.addEventListener("load", loaded, { once: true });
        if (fadeIn && !reduceMotion) fadeIn.observe(el); else el.classList.add("in");
      });
    }
    const more = $("galMore");
    const left = g.list.length - shown.length;
    more.hidden = g.list.length <= PAGE;
    more.textContent = left > 0 ? `Show ${Math.min(left, PAGE * 2)} more photos` : "Show fewer";
  }

  $("galAlbums").addEventListener("click", (e) => {
    const b = e.target.closest("[data-album]");
    if (!b || b.dataset.album === g.album) return;
    g.album = b.dataset.album;
    g.limit = PAGE;
    renderGallery();
  });
  $("galMore").addEventListener("click", () => {
    const fewer = g.limit >= g.list.length;
    g.limit = fewer ? PAGE : g.limit + PAGE * 2;
    renderGallery();
    if (fewer) section.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth" });
  });
  grid.addEventListener("click", (e) => {
    const b = e.target.closest(".gi");
    if (b) openViewer(Number(b.dataset.i), b);
  });

  /* ================= Photo viewer ================= */
  const lb = $("lightbox");
  const lbImg = $("lbImg");
  const v = { i: 0, from: null, token: 0 };
  const big = () => fit(Math.max(window.innerWidth, window.innerHeight));

  function openViewer(i, from) {
    v.from = from;
    lb.showModal();
    document.documentElement.classList.add("lb-open");
    go(i, 0);
  }
  function go(i, dir) {
    const n = g.list.length;
    if (!n) return;
    v.i = (i + n) % n;
    const p = g.list[v.i];
    const token = ++v.token;
    lb.classList.add("loading");
    lbImg.classList.remove("in", "from-l", "from-r");
    if (dir) lbImg.classList.add(dir > 0 ? "from-r" : "from-l");
    lbImg.alt = p.caption || p.album + " photo";
    delete lbImg.dataset.triedFallback;
    lbImg.dataset.fallback = photoFallbackUrl(p, big());
    const done = () => {
      if (token !== v.token) return;
      lb.classList.remove("loading");
      requestAnimationFrame(() => lbImg.classList.add("in"));
    };
    lbImg.onload = done;
    lbImg.onerror = () => { if (lbImg.dataset.triedFallback || !lbImg.dataset.fallback) done(); };
    lbImg.src = photoUrl(p, big());
    if (lbImg.complete && lbImg.naturalWidth) done();
    $("lbCap").textContent = p.caption || p.album;
    $("lbAlbum").textContent = p.caption ? p.album : "";
    $("lbCount").textContent = `${v.i + 1} / ${n}`;
    $("lbPrev").hidden = $("lbNext").hidden = n < 2;
    // warm up the neighbours so next / previous feel instant
    [1, -1].forEach((d) => { if (n > 1) new Image().src = photoUrl(g.list[(v.i + d + n) % n], big()); });
  }
  function closeViewer() { if (lb.open) lb.close(); }
  lb.addEventListener("close", () => {
    document.documentElement.classList.remove("lb-open");
    lbImg.removeAttribute("src");
    // return focus to the photo that was opened (or the one now shown, if it's on the page)
    const tile = grid.querySelector(`.gi[data-i="${v.i}"]`) || v.from;
    tile?.focus({ preventScroll: true });
  });
  $("lbClose").addEventListener("click", closeViewer);
  $("lbPrev").addEventListener("click", () => go(v.i - 1, -1));
  $("lbNext").addEventListener("click", () => go(v.i + 1, 1));
  lb.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") { e.preventDefault(); go(v.i + 1, 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(v.i - 1, -1); }
  });
  // A click on the dark area around the photo closes the viewer
  $("lbStage").addEventListener("click", (e) => { if (e.target === e.currentTarget && !swipe.moved) closeViewer(); });

  // Swipe left / right for the next photo, down to close
  const swipe = { x: 0, y: 0, on: false, moved: false };
  const stage = $("lbStage");
  stage.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    Object.assign(swipe, { x: e.clientX, y: e.clientY, on: true, moved: false });
  });
  stage.addEventListener("pointermove", (e) => {
    if (!swipe.on) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) swipe.moved = true;
    if (!swipe.moved || e.pointerType === "mouse") return;
    const down = Math.abs(dy) > Math.abs(dx) && dy > 0;
    lbImg.style.transition = "none";
    lbImg.style.transform = down ? `translateY(${dy}px) scale(${Math.max(0.85, 1 - dy / 1500)})` : `translateX(${dx}px)`;
    lb.style.setProperty("--fade", down ? Math.max(0.35, 1 - dy / 400) : 1);
  });
  const endSwipe = (e) => {
    if (!swipe.on) return;
    swipe.on = false;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    lbImg.style.transition = "";
    lbImg.style.transform = "";
    lb.style.removeProperty("--fade");
    if (!swipe.moved) return;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(v.i + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
    else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) closeViewer();
    setTimeout(() => (swipe.moved = false), 0);
  };
  stage.addEventListener("pointerup", endSwipe);
  stage.addEventListener("pointercancel", endSwipe);

  /* ================= Data ================= */
  function update(d) {
    const photos = (d && Array.isArray(d.gallery) ? d.gallery : []).filter((p) => p && (p.file || p.src));
    g.photos = photos;
    buildHero(photos.filter((p) => p.hero).slice(0, HERO_MAX));
    renderGallery();
    if (lb.open && !g.list.length) closeViewer();
  }
  window.addEventListener("home:data", (e) => update(e.detail));
  if (view.data) update(view.data); // home.js may have drawn the saved copy before this script loaded
  document.addEventListener("visibilitychange", () => { if (!document.hidden) schedule(); });

  // Opening home.html#gallery: wait for the photos, then land on the section
  if (location.hash === "#gallery") {
    const land = () => { if (!section.hidden) section.scrollIntoView(); };
    window.addEventListener("home:data", land, { once: true });
    land();
  }
})();
