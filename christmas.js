/* Christmas look for the welcome page: snowfall, a string of lights, a Santa hat on the crest
   and a seasonal greeting. Switched by CHRISTMAS_THEME in config.js ("auto" = 1 Dec – 6 Jan). */
(function () {
  const setting = typeof CONFIG !== "undefined" ? CONFIG.CHRISTMAS_THEME : "auto";
  const now = new Date();
  const m = now.getMonth(), d = now.getDate();
  const inSeason = m === 11 || (m === 0 && d <= 6);
  if (setting === false || setting === "off" || (setting !== true && setting !== "on" && !inSeason)) return;

  const land = document.querySelector(".land");
  if (!land) return;
  document.body.classList.add("xmas");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const svgNS = "http://www.w3.org/2000/svg";

  /* ---------- Greeting: Christmas until the 25th, then New Year ---------- */
  const eyebrow = land.querySelector(".eyebrow");
  if (eyebrow) {
    const newYear = m === 0 || d > 25;
    const text = newYear ? `Happy New Year ${m === 0 ? now.getFullYear() : now.getFullYear() + 1}` : "Merry Christmas";
    const dot = eyebrow.querySelector(".live-dot");
    eyebrow.textContent = "";
    if (dot) eyebrow.append(dot);
    eyebrow.append(text);
  }

  /* ---------- Santa hat on the crest (moves with the crest) ---------- */
  const crest = land.querySelector(".hero-crest");
  const img = crest && crest.querySelector("img");
  if (img) {
    const wrap = document.createElement("span");
    wrap.className = "xmas-crest";
    img.replaceWith(wrap);
    wrap.append(img);
    wrap.insertAdjacentHTML("beforeend", `
      <svg class="xmas-hat" viewBox="0 0 120 96" aria-hidden="true">
        <path class="hat-red" d="M14 74C22 40 48 12 84 12c16 0 26 10 28 26-8-8-18-10-26-6 6 12 10 26 10 40Z"/>
        <path class="hat-shade" d="M86 32c6 12 10 26 10 40l-14 2c0-14-2-28-8-40 4-2 8-3 12-2Z"/>
        <rect class="hat-fur" x="4" y="66" width="104" height="22" rx="11" transform="rotate(-4 56 77)"/>
        <circle class="hat-fur" cx="110" cy="42" r="10"/>
      </svg>`);
  }

  /* ---------- String of lights along the top ---------- */
  const lights = document.createElementNS(svgNS, "svg");
  lights.setAttribute("class", "xmas-lights");
  lights.setAttribute("aria-hidden", "true");
  land.prepend(lights);
  const colors = ["red", "gold", "green", "sky"];
  function drawLights() {
    const w = Math.max(320, window.innerWidth);
    const swag = w < 640 ? 110 : 160;
    const n = Math.ceil(w / swag);
    const step = w / n;
    let wire = `M0 4`;
    let bulbs = "";
    let k = 0;
    for (let i = 0; i < n; i++) {
      const x0 = i * step, x1 = x0 + step;
      wire += ` Q${x0 + step / 2} 30 ${x1} 4`;
      // three bulbs hanging on each swag (quadratic curve points at t = .25, .5, .75)
      for (const t of [0.25, 0.5, 0.75]) {
        const x = x0 + step * t;
        const y = 4 * (1 - t) ** 2 + 30 * 2 * t * (1 - t) + 4 * t ** 2;
        const c = colors[k % colors.length];
        const delay = ((k * 0.37) % 2.4).toFixed(2);
        bulbs += `<g class="bulb b-${c}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})" style="animation-delay:${delay}s">
          <rect x="-2.5" y="-1" width="5" height="4" rx="1" class="cap"/>
          <ellipse cx="0" cy="9" rx="4.5" ry="7" class="glass"/></g>`;
        k++;
      }
    }
    lights.setAttribute("viewBox", `0 0 ${w} 44`);
    lights.innerHTML = `<path class="wire" d="${wire}"/>${bulbs}`;
  }
  drawLights();
  let resizeTimer;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(drawLights, 150); });

  /* ---------- Snowfall ---------- */
  if (reduceMotion) return;
  const canvas = document.createElement("canvas");
  canvas.className = "xmas-snow";
  canvas.setAttribute("aria-hidden", "true");
  land.append(canvas);
  const ctx = canvas.getContext("2d");
  let flakes = [], W = 0, H = 0, raf = 0, last = 0;

  function size() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = land.clientWidth; H = land.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.min(140, Math.round((W * H) / 11000));
    while (flakes.length < count) flakes.push(makeFlake(true));
    flakes.length = count;
  }
  function makeFlake(anywhere) {
    const r = Math.random() * 2.2 + 0.8;
    return {
      x: Math.random() * W, y: anywhere ? Math.random() * H : -8,
      r, vy: 18 + r * 14 + Math.random() * 10,          // px per second: bigger flakes fall faster
      sway: Math.random() * 1.5 + 0.5, phase: Math.random() * Math.PI * 2,
      a: 0.35 + Math.random() * 0.5,
    };
  }
  function frame(t) {
    const dt = Math.min(0.05, (t - (last || t)) / 1000);
    last = t;
    ctx.clearRect(0, 0, W, H);
    const light = document.documentElement.getAttribute("data-theme") === "light";
    const rgb = light ? "125, 170, 205" : "255, 255, 255";
    for (const f of flakes) {
      f.phase += dt * f.sway;
      f.y += f.vy * dt;
      f.x += Math.sin(f.phase) * 12 * dt;
      if (f.y > H + 8) Object.assign(f, makeFlake(false));
      if (f.x < -8) f.x = W + 8; else if (f.x > W + 8) f.x = -8;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${rgb}, ${f.a})`;
      ctx.fill();
    }
    raf = requestAnimationFrame(frame);
  }
  function start() { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }
  size();
  window.addEventListener("resize", size);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  if (!document.hidden) start();
})();
