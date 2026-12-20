/* Gallery tab of the dashboard: upload team and event photos, choose the home page slideshow,
   edit captions and albums, delete photos. Photos go to the club's Google Drive through Apps Script.
   Uses globals from admin.js ($, getKey, currentTab) and common.js (callApi, escapeHtml, toast, photoUrl, DEMO_MODE). */
(() => {
  const MAX_EDGE = DEMO_MODE ? 1100 : 2000; // longest side after shrinking (demo photos live in browser storage)
  const QUALITY = DEMO_MODE ? 0.7 : 0.82;
  const HERO_MAX = 8;
  const DEFAULT_ALBUMS = Array.isArray(CONFIG.GALLERY_ALBUMS) ? CONFIG.GALLERY_ALBUMS : ["Team", "Matches"];

  const gal = {
    loaded: false, loading: false, photos: [], album: "",
    queue: [],        // { key, file, url, caption, hero, state: "ready" | "working" | "done" | "failed", error }
    uploading: false, editing: null, deleteArmed: false,
  };
  let qKey = 0;

  const errMsg = (err) => (err.message === "Failed to fetch" ? "Network error. Check your connection." : err.message);
  const scriptOld = (msg) => /unknown action/i.test(msg);
  const OLD_SCRIPT = "Update the Google Apps Script code to switch on the gallery (see README).";
  const imgTag = (p, w, alt = "") =>
    `<img src="${escapeHtml(photoUrl(p, w))}" data-fallback="${escapeHtml(photoFallbackUrl(p, w))}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer"${p.w && p.h ? ` width="${p.w}" height="${p.h}"` : ""} />`;

  function albums() {
    const seen = new Map();
    for (const p of gal.photos) seen.set(p.album, (seen.get(p.album) || 0) + 1);
    return seen;
  }

  /* ---------- Loading ---------- */
  async function load({ silent = false } = {}) {
    const key = getKey();
    if (gal.loading || !key) return false;
    gal.loading = true;
    if (!gal.loaded) renderLoading();
    try {
      const res = await callApi({ action: "gallery", key });
      if (!res.ok) throw new Error(res.error || "Could not load the gallery.");
      gal.photos = res.photos || [];
      gal.loaded = true;
      render();
      return true;
    } catch (err) {
      const msg = errMsg(err);
      if (/admin key/i.test(msg)) { toast(msg, "error"); $("logoutBtn").click(); return false; }
      if (!silent) toast(scriptOld(msg) ? OLD_SCRIPT : msg, "error");
      if (!gal.loaded) {
        $("galGrid").innerHTML = "";
        $("galEmpty").hidden = false;
        $("galEmptyTitle").textContent = "Couldn't load the gallery";
        $("galEmptyText").textContent = scriptOld(msg) ? OLD_SCRIPT + " Then press Refresh." : msg + " Press Refresh to try again.";
        $("galSync").textContent = "Not loaded";
      }
      return false;
    } finally {
      gal.loading = false;
    }
  }

  /* ---------- Photos grid ---------- */
  function render() {
    $("galSync").textContent = (DEMO_MODE ? "Demo photos on this device" : "Saved in the club's Google Drive")
      + ` · ${gal.photos.length} ${gal.photos.length === 1 ? "photo" : "photos"}`;
    const counts = albums();
    if (gal.album && !counts.has(gal.album)) gal.album = "";
    $("galAlbums").innerHTML = [["", "All", gal.photos.length], ...[...counts].map(([a, n]) => [a, a, n])]
      .map(([v, t, n]) => `<button type="button" class="seg-chip" data-album="${escapeHtml(v)}" aria-pressed="${gal.album === v}">${escapeHtml(t)} <span>${n}</span></button>`).join("");

    const shown = gal.photos.filter((p) => !gal.album || p.album === gal.album);
    const heroes = gal.photos.filter((p) => p.hero).length;
    $("galCount").textContent = heroes ? `${heroes} in slideshow` : "No slideshow photos yet";
    $("galEmpty").hidden = shown.length > 0;
    if (!shown.length) {
      $("galEmptyTitle").textContent = "No photos yet";
      $("galEmptyText").textContent = "Add team and event photos above. They'll show in the gallery on the home page.";
    }
    $("galGrid").innerHTML = shown.map((p) => `
      <figure class="gcard${p.hero ? " is-hero" : ""}" data-id="${escapeHtml(p.id)}">
        <button type="button" class="gcard-img" data-edit="${escapeHtml(p.id)}" aria-label="Edit ${escapeHtml(p.caption || "photo")}">${imgTag(p, 600)}</button>
        <button type="button" class="gcard-star" data-hero="${escapeHtml(p.id)}" aria-pressed="${p.hero}"
          title="${p.hero ? "Remove from the home page slideshow" : "Show in the home page slideshow"}" aria-label="${p.hero ? "In slideshow" : "Add to slideshow"}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>
        </button>
        <figcaption><strong>${escapeHtml(p.caption || "No caption")}</strong><small>${escapeHtml(p.album)}</small></figcaption>
      </figure>`).join("");
    fillAlbumHints();
  }

  function renderLoading() {
    $("galEmpty").hidden = true;
    $("galGrid").innerHTML = Array.from({ length: 6 }, () => `<div class="gcard sk-card"></div>`).join("");
  }

  function fillAlbumHints() {
    const names = [...new Set([...albums().keys(), ...DEFAULT_ALBUMS])];
    $("gupAlbumList").innerHTML = names.map((a) => `<option value="${escapeHtml(a)}"></option>`).join("");
    const current = $("gupAlbum").value.trim();
    $("gupAlbumChips").innerHTML = names.slice(0, 10).map((a) =>
      `<button type="button" class="seg-chip sm" data-pick-album="${escapeHtml(a)}" aria-pressed="${a === current}">${escapeHtml(a)}</button>`).join("");
  }

  $("galAlbums").addEventListener("click", (e) => {
    const b = e.target.closest("[data-album]");
    if (!b) return;
    gal.album = b.dataset.album;
    render();
  });

  $("galGrid").addEventListener("click", async (e) => {
    const star = e.target.closest("[data-hero]");
    if (star) {
      const p = gal.photos.find((x) => x.id === star.dataset.hero);
      if (!p) return;
      const on = !p.hero;
      if (on && gal.photos.filter((x) => x.hero).length >= HERO_MAX) {
        toast(`The slideshow shows the ${HERO_MAX} newest starred photos. Older starred ones are skipped.`, "info");
      }
      p.hero = on;
      render();
      try {
        const res = await callApi({ action: "updatePhoto", key: getKey(), photo: { id: p.id, hero: on } });
        if (!res.ok) throw new Error(res.error || "Could not save.");
        toast(on ? "Added to the home page slideshow" : "Removed from the slideshow", "success");
      } catch (err) {
        p.hero = !on;
        render();
        toast(scriptOld(errMsg(err)) ? OLD_SCRIPT : errMsg(err), "error");
      }
      return;
    }
    const edit = e.target.closest("[data-edit]");
    if (edit) openEdit(gal.photos.find((x) => x.id === edit.dataset.edit));
  });

  $("galRefresh").addEventListener("click", async () => {
    $("galRefresh").disabled = true;
    if (await load()) toast("Gallery updated", "success");
    $("galRefresh").disabled = false;
  });

  /* ---------- Upload queue ---------- */
  const drop = $("gupDrop");
  $("gupFiles").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));

  function addFiles(files) {
    const images = [...(files || [])].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
    if (!images.length) return toast("Choose photo files (JPG, PNG or phone photos).", "error");
    for (const file of images) {
      gal.queue.push({ key: ++qKey, file, url: URL.createObjectURL(file), caption: "", hero: false, state: "ready", error: "" });
    }
    renderQueue();
    if (!$("gupAlbum").value.trim()) $("gupAlbum").focus();
  }

  function renderQueue() {
    const q = gal.queue;
    $("gupBatch").hidden = !q.length;
    drop.classList.toggle("compact", q.length > 0);
    $("gupQueue").innerHTML = q.map((it) => `
      <li class="gq gq-${it.state}" data-key="${it.key}">
        <div class="gq-thumb"><img src="${it.url}" alt="" />
          <span class="gq-state" aria-hidden="true">${it.state === "working" ? '<span class="gq-spin"></span>' : it.state === "done" ? "✓" : it.state === "failed" ? "!" : ""}</span>
        </div>
        <div class="gq-body">
          <input type="text" class="gq-cap" maxlength="120" placeholder="Caption (optional)" value="${escapeHtml(it.caption)}" aria-label="Caption for ${escapeHtml(it.file.name)}" ${it.state === "ready" || it.state === "failed" ? "" : "disabled"} />
          <div class="gq-row">
            <label class="gq-hero"><input type="checkbox" class="gq-herobox" ${it.hero ? "checked" : ""} ${it.state === "done" || it.state === "working" ? "disabled" : ""} /> Slideshow</label>
            <small class="gq-msg">${it.state === "failed" ? escapeHtml(it.error) : it.state === "done" ? "Uploaded" : it.state === "working" ? "Uploading…" : escapeHtml(it.file.name)}</small>
          </div>
        </div>
        ${it.state === "working" ? "" : `<button type="button" class="gq-x" aria-label="Remove ${escapeHtml(it.file.name)}" title="Remove">×</button>`}
      </li>`).join("");
    const left = q.filter((it) => it.state === "ready" || it.state === "failed").length;
    const btn = $("gupUpload");
    btn.disabled = gal.uploading || !left;
    btn.classList.toggle("loading", gal.uploading);
    btn.querySelector(".btn-label").textContent = gal.uploading ? "Uploading…" : left ? `Upload ${left} ${left === 1 ? "photo" : "photos"}` : "All uploaded";
    $("gupClear").disabled = gal.uploading;
    $("gupClear").textContent = left ? "Clear" : "Done";
  }

  $("gupQueue").addEventListener("input", (e) => {
    const li = e.target.closest(".gq");
    const it = li && gal.queue.find((x) => x.key === Number(li.dataset.key));
    if (!it) return;
    if (e.target.classList.contains("gq-cap")) it.caption = e.target.value;
  });
  $("gupQueue").addEventListener("change", (e) => {
    const li = e.target.closest(".gq");
    const it = li && gal.queue.find((x) => x.key === Number(li.dataset.key));
    if (it && e.target.classList.contains("gq-herobox")) it.hero = e.target.checked;
  });
  $("gupQueue").addEventListener("click", (e) => {
    const x = e.target.closest(".gq-x");
    if (!x) return;
    const key = Number(x.closest(".gq").dataset.key);
    const it = gal.queue.find((q) => q.key === key);
    if (it) URL.revokeObjectURL(it.url);
    gal.queue = gal.queue.filter((q) => q.key !== key);
    renderQueue();
  });
  $("gupClear").addEventListener("click", () => {
    gal.queue.forEach((it) => URL.revokeObjectURL(it.url));
    gal.queue = [];
    renderQueue();
  });
  $("gupAlbumChips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-pick-album]");
    if (!b) return;
    $("gupAlbum").value = b.dataset.pickAlbum;
    $("gupAlbum").closest(".field").classList.remove("is-invalid");
    fillAlbumHints();
  });
  $("gupAlbum").addEventListener("input", () => { $("gupAlbum").closest(".field").classList.remove("is-invalid"); fillAlbumHints(); });

  /** Shrinks a photo to MAX_EDGE on its longest side and returns { data: base64 JPEG, w, h }. */
  async function shrink(file) {
    let src, close = () => {};
    try {
      src = await createImageBitmap(file, { imageOrientation: "from-image" });
      close = () => src.close();
    } catch {
      src = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("This photo format can't be opened here. Try a JPG."));
        img.src = URL.createObjectURL(file);
      });
    }
    const sw = src.width, sh = src.height;
    const scale = Math.min(1, MAX_EDGE / Math.max(sw, sh));
    const w = Math.round(sw * scale), h = Math.round(sh * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // transparent PNGs get a white background
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, 0, 0, w, h);
    close();
    let quality = QUALITY, blob;
    for (let i = 0; i < 3; i++) {
      blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", quality));
      if (!blob) throw new Error("This photo could not be prepared.");
      if (blob.size < (DEMO_MODE ? 250000 : 1500000)) break;
      quality -= 0.12;
    }
    const data = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(",")[1]);
      fr.onerror = () => reject(new Error("This photo could not be read."));
      fr.readAsDataURL(blob);
    });
    return { data, w, h };
  }

  $("gupUpload").addEventListener("click", async () => {
    const album = $("gupAlbum").value.replace(/\s+/g, " ").trim();
    if (!album) {
      $("gupAlbum").closest(".field").classList.add("is-invalid");
      $("gupAlbum").focus();
      return toast("Choose or type an album first, e.g. Team or Keezhillam Cup.", "error");
    }
    const todo = gal.queue.filter((it) => it.state === "ready" || it.state === "failed");
    if (!todo.length) return;
    gal.uploading = true;
    let ok = 0, failed = 0;
    for (const it of todo) {
      it.state = "working";
      it.error = "";
      renderQueue();
      $("gupStatus").textContent = `Uploading ${ok + failed + 1} of ${todo.length}…`;
      try {
        const img = await shrink(it.file);
        const res = await callApi({
          action: "uploadPhoto", key: getKey(),
          photo: { data: img.data, w: img.w, h: img.h, album, caption: it.caption.trim(), hero: it.hero },
        });
        if (!res.ok) throw new Error(res.error || "Upload failed.");
        gal.photos.unshift(res.photo);
        it.state = "done";
        ok++;
      } catch (err) {
        const msg = errMsg(err);
        it.state = "failed";
        it.error = scriptOld(msg) ? "Script needs updating (see README)" : msg;
        failed++;
        if (/admin key/i.test(msg)) break;
      }
      renderQueue();
    }
    gal.uploading = false;
    renderQueue();
    render();
    $("gupStatus").textContent = failed ? `${ok} uploaded, ${failed} failed. Fix and try again.` : `${ok} ${ok === 1 ? "photo" : "photos"} uploaded to “${album}”.`;
    if (ok) toast(`${ok} ${ok === 1 ? "photo" : "photos"} added to the gallery`, "success");
    if (failed && !ok) toast(todo.find((t) => t.error)?.error || "Upload failed", "error");
    // clear finished ones after a moment so the next batch starts clean
    if (!failed) setTimeout(() => {
      if (gal.uploading) return;
      gal.queue.filter((it) => it.state === "done").forEach((it) => URL.revokeObjectURL(it.url));
      gal.queue = gal.queue.filter((it) => it.state !== "done");
      renderQueue();
    }, 2500);
  });

  /* ---------- Edit dialog ---------- */
  const dlg = $("photoDialog");
  function openEdit(p) {
    if (!p) return;
    gal.editing = p;
    gal.deleteArmed = false;
    $("pdImg").src = photoUrl(p, 900);
    $("pdImg").dataset.fallback = photoFallbackUrl(p, 900);
    delete $("pdImg").dataset.triedFallback;
    $("pdCaption").value = p.caption;
    $("pdAlbum").value = p.album;
    $("pdHero").checked = p.hero;
    $("pdError").textContent = "";
    $("pdDelete").textContent = "Delete this photo";
    $("pdDelete").classList.remove("armed");
    setBusy(false);
    dlg.showModal();
  }
  function setBusy(on, label) {
    $("pdSave").disabled = on;
    $("pdSave").classList.toggle("loading", on);
    $("pdSave").querySelector(".btn-label").textContent = on ? label || "Saving…" : "Save";
    $("pdDelete").disabled = on;
  }
  $("pdCancel").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

  $("photoForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const p = gal.editing;
    if (!p) return;
    const change = { id: p.id, caption: $("pdCaption").value.trim(), album: $("pdAlbum").value.replace(/\s+/g, " ").trim() || "Club", hero: $("pdHero").checked };
    setBusy(true);
    try {
      const res = await callApi({ action: "updatePhoto", key: getKey(), photo: change });
      if (!res.ok) throw new Error(res.error || "Could not save.");
      Object.assign(p, change);
      dlg.close();
      render();
      toast("Photo updated", "success");
    } catch (err) {
      $("pdError").textContent = scriptOld(errMsg(err)) ? OLD_SCRIPT : errMsg(err);
    } finally {
      setBusy(false);
    }
  });

  $("pdDelete").addEventListener("click", async () => {
    const p = gal.editing;
    if (!p) return;
    if (!gal.deleteArmed) {
      gal.deleteArmed = true;
      $("pdDelete").textContent = "Tap again to delete from the website and Drive";
      $("pdDelete").classList.add("armed");
      return;
    }
    setBusy(true, "Deleting…");
    try {
      const res = await callApi({ action: "deletePhoto", key: getKey(), id: p.id });
      if (!res.ok) throw new Error(res.error || "Could not delete.");
      gal.photos = gal.photos.filter((x) => x.id !== p.id);
      dlg.close();
      render();
      toast("Photo deleted", "success");
    } catch (err) {
      $("pdError").textContent = errMsg(err);
    } finally {
      setBusy(false);
    }
  });

  /* ---------- Wiring to the dashboard ---------- */
  window.addEventListener("admin:tab", (e) => {
    if (e.detail !== "gallery") return;
    if (!gal.loaded) load();
    fillAlbumHints();
  });
  window.addEventListener("admin:logout", () => {
    gal.queue.forEach((it) => URL.revokeObjectURL(it.url));
    Object.assign(gal, { loaded: false, photos: [], queue: [], album: "" });
    $("galGrid").innerHTML = "";
    renderQueue();
    if (dlg.open) dlg.close();
    $("galSync").textContent = "Loading…";
  });
  // Don't lose photos chosen but not uploaded yet
  window.addEventListener("beforeunload", (e) => {
    if (gal.uploading || gal.queue.some((it) => it.state === "ready")) { e.preventDefault(); e.returnValue = ""; }
  });
  if (currentTab === "gallery" && getKey()) { load(); fillAlbumHints(); }
})();
