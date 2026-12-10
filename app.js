import { backend as db, isDemo } from "./backend.js";

const $app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (iso) => new Date(iso).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" });
const SEASON = { vinter: "Vinterdäck", sommar: "Sommardäck" };
const STATUS = { i_lager: "I lager", utlamnad: "Utlämnad" };
const COLORS = { Röd: "#c0392b", Orange: "#e07b00", Gul: "#e8c20a", Grön: "#2e8b57", Blå: "#2a62c9", Lila: "#7b4bb0", Rosa: "#e07aa6", Vit: "#f4f1e8", Svart: "#222222" };
const SWAP = { ny: "Ny", bytt: "Bytt", ej_bytt: "Ej bytt" };
const sw = (c) => `<span class="sw" style="background:${COLORS[c] || "#999"}"></span>`;
let user = null, me = null, isAdmin = false;
const ROLE = { owner: "Ägare", admin: "Admin", staff: "Personal" };
const slim = (a) => a.map(({ id, reg, row_id, status, label_color, swap_status, position, last_seen_at, flagged, season }) => ({ id, reg, row_id, status, label_color, swap_status, position, last_seen_at, flagged, season }));
/* Läs från nätet, men falla tillbaka på senast sparade kopian när det saknas uppkoppling. */
async function cached(key, fn) {
  try { const v = await fn(); try { localStorage.setItem("dh_c_" + key, JSON.stringify(v)); } catch {} return v; }
  catch (e) { const c = localStorage.getItem("dh_c_" + key); if (c) return JSON.parse(c); throw e; }
}
/* Kö för videor/granskningar som väntar på uppkoppling (IndexedDB). */
const idb = (() => {
  let p; const open = () => (p ||= new Promise((res, rej) => { const r = indexedDB.open("dh", 1); r.onupgradeneeded = () => r.result.createObjectStore("q", { keyPath: "id" }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const tx = async (mode, fn) => { const d = await open(); return new Promise((res, rej) => { const t = d.transaction("q", mode), rq = fn(t.objectStore("q")); t.oncomplete = () => res(rq && rq.result); t.onerror = () => rej(t.error); }); };
  return { put: (o) => tx("readwrite", (s) => s.put(o)), all: () => tx("readonly", (s) => s.getAll()), get: (id) => tx("readonly", (s) => s.get(id)), del: (id) => tx("readwrite", (s) => s.delete(id)) };
})();
let filters = { q: "", season: "", status: "i_lager", brand: "", row: "", swap: "", flag: "" };
let draft = null; // pågående registrering

// Vår/sommar (mars–sep): inlämnade däck är vinterdäck. Höst/vinter (okt–feb): sommardäck.
const suggestSeason = (d = new Date()) => (d.getMonth() >= 2 && d.getMonth() <= 8 ? "vinter" : "sommar");
const normPlate = (p) => p.toUpperCase().replace(/[^A-Z0-9]/g, "");

function toast(msg, err) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "show" + (err ? " err" : "");
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), 3200);
}
async function guard(fn) { try { return await fn(); } catch (e) { toast(e.message || "Något gick fel", true); } }

function compress(file, max = 1280) {
  return new Promise((resolve, reject) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = img.width * k; c.height = img.height * k;
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); resolve(c.toDataURL("image/jpeg", isDemo ? 0.6 : 0.75));
    };
    img.onerror = () => reject(new Error("Kunde inte läsa bilden"));
    img.src = url;
  });
}
function pickPhoto() {
  return new Promise((resolve) => {
    const i = document.createElement("input"); i.type = "file"; i.accept = "image/*"; i.capture = "environment";
    i.onchange = () => resolve(i.files[0] ? compress(i.files[0]) : null);
    i.click();
  });
}
function dialog(html) {
  const d = document.createElement("dialog"); d.innerHTML = html;
  document.body.appendChild(d); d.showModal();
  d.addEventListener("close", () => d.remove());
  return d;
}
const ic = (d) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${d}</svg>`;
const I = {
  mark: `<svg class="mark" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="44" fill="none" stroke="currentColor" stroke-width="9" stroke-dasharray="7.2 3.8"/><circle cx="50" cy="50" r="22" fill="none" stroke="currentColor" stroke-width="5"/></svg>`,
  hotel: ic('<rect x="3.5" y="4" width="17" height="16"/><path d="M3.5 10h17M3.5 15h17"/>'),
  cam: ic('<path d="M3.5 8h4l1.5-2.5h6L16.5 8h4v11.5h-17z"/><circle cx="12" cy="13.5" r="3.5"/>'),
  scan: ic('<path d="M4 8V4.5h3.5M16.5 4.5H20V8M20 16v3.5h-3.5M7.5 19.5H4V16M4 12h16"/>'),
  grid: ic('<path d="M4 6h16M4 12h16M4 18h16"/><path d="M8 4v4M8 10v4M8 16v4M16 4v4M16 10v4M16 16v4" opacity=".5"/>'),
  disk: ic('<path d="M12 3.5v11M7.5 10.5 12 15l4.5-4.5M4.5 19.5h15"/>'),
};
const nav = (on) => `<nav class="bottom">
  <a href="#/" class="${on === "hotel" ? "on" : ""}">${I.hotel}Hotellet</a>
  <a href="#/scan" class="${on === "scan" ? "on" : ""}">${I.scan}Skanna</a>
  <a href="#/new" class="${on === "new" ? "on" : ""}">${I.cam}Ta emot</a>
  ${isAdmin ? `<a href="#/setup" class="${on === "setup" ? "on" : ""}">${I.grid}Lager</a>` : ""}
  </nav>`;
const topbar = () => `<div class="topbar"><div class="brand">${I.mark}Däckhotellet</div>
  <button class="btn sec sm" id="logout">Logga ut</button></div>
  ${isDemo ? `<div class="banner">Demoläge – data sparas bara i den här webbläsaren. <label style="display:inline;margin:0 6px 0 10px">Testa roll</label><select id="demorole" style="width:auto;min-height:32px;font-size:14px;padding:0 24px 0 0">${Object.entries(ROLE).map(([k, v]) => `<option value="${k}" ${me?.role === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>` : ""}
  ${!navigator.onLine ? '<div class="banner">Du är offline. Skanningar sparas i kön och analyseras när du har nät.</div>' : ""}`;
const bindLogout = () => { document.getElementById("logout").onclick = () => db.signOut();
  document.getElementById("demorole")?.addEventListener("change", (e) => { localStorage.setItem("dh_role", e.target.value); location.hash = "#/"; location.reload(); }); };

/* ---------- Inloggning ---------- */
function viewLogin() {
  let mode = "in";
  const render = () => {
    $app.innerHTML = `<div class="brand big">${I.mark}Däckhotellet</div>
    <p class="muted">Logga in för att hantera däcklagret.</p>
    ${isDemo ? '<div class="banner">Demoläge – valfri e-post/lösenord fungerar.</div>' : ""}
    <form class="card" id="f">
      <label>E-post</label><input type="email" id="em" required autocomplete="email">
      <label>Lösenord</label><input type="password" id="pw" required minlength="6" autocomplete="${mode === "in" ? "current-password" : "new-password"}">
      <div class="stack" style="margin-top:18px">
        <button class="btn" type="submit">${mode === "in" ? "Logga in" : "Skapa konto"}</button>
        <button class="btn sec" type="button" id="sw">${mode === "in" ? "Skapa nytt konto" : "Jag har redan ett konto"}</button>
      </div>
      <div class="divider">eller</div>
      <button class="btn sec" type="button" id="g">Fortsätt med Google</button>
    </form>`;
    document.getElementById("sw").onclick = () => { mode = mode === "in" ? "up" : "in"; render(); };
    document.getElementById("g").onclick = () => guard(() => db.signInGoogle());
    document.getElementById("f").onsubmit = (e) => { e.preventDefault();
      guard(() => (mode === "in" ? db.signIn : db.signUp)(document.getElementById("em").value.trim(), document.getElementById("pw").value)); };
  };
  render();
}

/* ---------- Däckhotellet ---------- */
async function viewHotel() {
  $app.innerHTML = `${topbar()}<h1>Däckhotellet</h1>
  <div class="stats" id="stats"></div>
  <div id="onb"></div>
  <div class="sticky"><input id="q" type="search" placeholder="Sök regnummer eller hylla" value="${esc(filters.q)}" autocomplete="off">
  <div class="chips-f" id="rf"></div>
  <div class="chips-f" id="cf"></div>
  <select id="fb" aria-label="Däckmärke"><option value="">Alla märken</option></select></div>
  <div id="list" class="list"><div class="muted"><span class="spin"></span></div></div>${nav("hotel")}`;
  bindLogout();
  const [sets, rowDefs] = await Promise.all([guard(() => db.listSets()).then((x) => x || []), guard(() => db.listRows()).then((x) => x || [])]);
  const rowName = Object.fromEntries(rowDefs.map((r) => [r.id, r.name]));
  if (!rowDefs.length) document.getElementById("onb").innerHTML = `<div class="banner">Börja med att <a href="#/setup" style="text-decoration:underline">mappa lagret</a>: antal rader och rutten du går när du skannar.</div>`;
  const brands = [...new Set(sets.map((s) => s.brand).filter(Boolean))].sort();
  const fb = document.getElementById("fb");
  fb.innerHTML += brands.map((b) => `<option>${esc(b)}</option>`).join(""); fb.value = filters.brand;
  const inStock = sets.filter((s) => s.status === "i_lager");
  document.getElementById("stats").innerHTML = `<div><b>${inStock.length}</b>i lager</div>
    <div class="win"><b>${inStock.filter((s) => s.season === "vinter").length}</b>vinterdäck</div>
    <div class="sum"><b>${inStock.filter((s) => s.season === "sommar").length}</b>sommardäck</div>
    <div class="warn"><b>${inStock.filter((s) => s.swap_status === "ej_bytt").length}</b>ej bytta</div>`;
  const chipDefs = [["status", "i_lager", "I lager"], ["status", "utlamnad", "Utlämnade"], ["season", "vinter", "Vinter"], ["season", "sommar", "Sommar"], ["swap", "ej_bytt", "Ej bytta"], ["flag", "1", "Kontrollera"]];
  const paintChips = () => document.getElementById("cf").innerHTML = chipDefs.map(([k, v, l]) =>
    `<button class="fchip ${filters[k] === v ? "on" : ""}" data-k="${k}" data-v="${v}">${l}</button>`).join("");
  const paint = () => {
    paintChips();
    document.getElementById("rf").innerHTML = rowDefs.length ? [["", "Alla rader", inStock.length], ...rowDefs.map((r) => [r.id, r.name, inStock.filter((s) => s.row_id === r.id).length])]
      .map(([id, n, c]) => `<button class="fchip rowchip ${filters.row === id ? "on" : ""}" data-row="${id}">${esc(n)} <span>${c}</span></button>`).join("") : "";
    const q = filters.q.toLowerCase().replace(/\s/g, "");
    const rows = sets.filter((s) => (!q || s.reg.toLowerCase().includes(q) || s.storage_location.toLowerCase().replace(/\s/g, "").includes(q))
      && (!filters.row || s.row_id === filters.row) && (!filters.swap || s.swap_status === filters.swap) && (!filters.flag || s.flagged)
      && (!filters.season || s.season === filters.season) && (!filters.status || s.status === filters.status) && (!filters.brand || s.brand === filters.brand));
    if (filters.row) rows.sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9));
    document.getElementById("list").innerHTML = rows.length ? rows.map((s) => `
      <a class="card" href="#/set/${s.id}">
        <div class="item-top"><span class="plate">${esc(s.reg)}</span><span class="loc">${s.position ? `<small>${s.position}</small> ` : ""}${esc(rowName[s.row_id] || s.storage_location) || "–"}</span></div>
        <div class="tags"><span class="tag ${s.season}">${SEASON[s.season]}</span>
          <span class="tag ${s.status === "i_lager" ? "lager" : "ut"}">${STATUS[s.status]}</span>
          ${s.label_color ? `<span class="tag">${sw(s.label_color)}${s.label_color}</span>` : ""}
          ${s.swap_status === "ej_bytt" && s.status === "i_lager" ? `<span class="tag warn">Ej bytt</span>` : ""}${s.flagged ? `<span class="tag flag">Kontrollera</span>` : ""}
          ${s.brand ? `<span class="muted">${esc(s.brand)}</span>` : ""}</div></a>`).join("")
      : `<div class="empty"><p>${sets.length ? "Inga däckset matchar sökningen." : "Hotellet är tomt – dags att ta emot första däcken."}</p>
         ${sets.length ? "" : '<a class="btn" href="#/new">Ta emot däck</a>'}</div>`;
  };
  paint();
  document.getElementById("rf").onclick = (e) => { const b = e.target.closest(".rowchip"); if (b) { filters.row = b.dataset.row; paint(); } };
  document.getElementById("cf").onclick = (e) => { const b = e.target.closest(".fchip"); if (!b) return;
    filters[b.dataset.k] = filters[b.dataset.k] === b.dataset.v ? "" : b.dataset.v; paint(); };
  const bind = (id, k) => document.getElementById(id).oninput = (e) => { filters[k] = e.target.value; paint(); };
  bind("q", "q"); bind("fb", "brand");
}

/* ---------- Ta emot däck ---------- */
function viewNew() {
  draft ||= { photo: null, plates: [], season: suggestSeason(), autoSeason: true, location: localStorage.getItem("dh_loc") || "", comment: "", reading: false };
  const d = draft;
  const render = () => {
    $app.innerHTML = `${topbar()}<h1>Ta emot däck</h1>
    <div class="card">
      ${d.photo ? `<img class="preview" src="${d.photo}"><button class="btn sec sm" id="shot">Ta om foto</button>`
        : `<button class="photo-btn" id="shot">${I.cam}<span>Fota däckens etikett</span></button>`}
      ${d.reading ? `<p class="muted"><span class="spin"></span> Läser av registreringsnummer…</p>` : ""}
      <label>Registreringsnummer ${d.plates.length > 1 ? `(${d.plates.length} bilar – en post per bil)` : ""}</label>
      <div class="chips">${d.plates.map((p, i) => `<div class="chip">${esc(p)}<button data-rm="${i}" aria-label="Ta bort">×</button></div>`).join("")}</div>
      <div class="row"><input id="np" placeholder="Lägg till regnr" autocapitalize="characters" maxlength="8"><button class="btn sec" id="add" style="flex:0 0 100px">Lägg till</button></div>
      <label>Säsong – ${d.autoSeason ? "föreslagen utifrån datum" : "manuellt vald"}</label>
      <div class="seg"><button data-s="vinter" class="vinter ${d.season === "vinter" ? "on" : ""}">Vinterdäck</button>
        <button data-s="sommar" class="sommar ${d.season === "sommar" ? "on" : ""}">Sommardäck</button></div>
      <label>Lagerplats</label><input id="loc" placeholder="t.ex. Hylla B2" value="${esc(d.location)}">
      <label>Kommentar om slitage</label><textarea id="cm" placeholder="Mönsterdjup, skador…">${esc(d.comment)}</textarea>
      <div class="row" style="margin-top:18px"><button class="btn sec" id="savenext">Spara + nästa</button><button class="btn" id="save">Spara ${d.plates.length > 1 ? d.plates.length + " set" : "däckset"}</button></div>
    </div>${nav("new")}`;
    bindLogout();
    document.getElementById("shot").onclick = async () => {
      const img = await pickPhoto(); if (!img) return;
      d.photo = img; d.reading = true; render();
      await guard(async () => { const found = await db.readPlates(img);
        found.forEach((p) => { p = normPlate(p); if (p && !d.plates.includes(p)) d.plates.push(p); });
        if (!found.length) toast("Inget regnr hittades – skriv in manuellt", true); });
      d.reading = false; render();
    };
    const keep = () => { d.location = document.getElementById("loc").value; d.comment = document.getElementById("cm").value; };
    const add = () => { const el = document.getElementById("np"); const p = normPlate(el.value); if (p && !d.plates.includes(p)) d.plates.push(p); keep(); render(); };
    document.getElementById("add").onclick = add;
    document.getElementById("np").onkeydown = (e) => e.key === "Enter" && add();
    document.querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => { keep(); d.plates.splice(+b.dataset.rm, 1); render(); });
    document.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => { keep(); d.season = b.dataset.s; d.autoSeason = false; render(); });
    const doSave = (next) => { keep(); const typed = normPlate(document.getElementById("np").value);
      if (typed && !d.plates.includes(typed)) d.plates.push(typed);
      if (!d.plates.length) return toast("Ange minst ett registreringsnummer", true);
      guard(async () => {
        const path = d.photo ? await db.uploadPhoto(d.photo) : null;
        await db.createSets(d.plates.map((reg) => ({ reg, storage_location: d.location.trim(), season: d.season, comment: d.comment.trim() || null, photos: path ? [path] : [] })));
        toast(d.plates.length > 1 ? `${d.plates.length} däckset sparade` : "Däckset sparat"); localStorage.setItem("dh_loc", d.location.trim());
        draft = null; if (next) viewNew(); else location.hash = "#/";
      });
    };
    document.getElementById("save").onclick = () => doSave(false);
    document.getElementById("savenext").onclick = () => doSave(true);
  };
  render();
}

/* ---------- Detaljvy ---------- */
async function viewSet(id) {
  $app.innerHTML = `${topbar()}<div class="muted"><span class="spin"></span></div>${nav("hotel")}`; bindLogout();
  let s = await guard(() => db.getSet(id)); if (!s) return void (location.hash = "#/");
  const events = await guard(() => db.listEvents(id)) || [];
  const urls = await Promise.all((s.photos || []).map((p) => db.photoUrl(p)));
  const out = s.status === "utlamnad";
  const rowDefs = await db.listRows(); const rowOf = rowDefs.find((r) => r.id === s.row_id);
  $app.innerHTML = `${topbar()}<a href="#/" class="muted" style="text-decoration:none">← Hotellet</a>
  <div class="item-top" style="margin:10px 0"><span class="plate" style="font-size:30px">${esc(s.reg)}</span><span class="loc">${esc(s.storage_location) || "–"}</span></div>
  <div class="tags" style="margin:0 0 14px"><span class="tag ${s.season}">${SEASON[s.season]}</span><span class="tag ${out ? "ut" : "lager"}">${STATUS[s.status]}</span></div>
  ${out ? `<button class="btn" id="back">Lämna in igen</button>` : `<button class="btn" id="out">Markera som utlämnad</button>`}
  <h2>Plats och skanning</h2>
  <dl class="kv">
    <dt>Rad</dt><dd>${rowOf ? `${esc(rowOf.name)}${s.position ? `, plats ${s.position}` : ""}` : "Ej skannad"}</dd>
    <dt>Lappfärg</dt><dd>${s.label_color ? `${sw(s.label_color)}${s.label_color}` : "–"}</dd>
    <dt>Säsongsbyte</dt><dd>${s.swap_status ? SWAP[s.swap_status] : "–"}</dd>
    <dt>Senast sedd</dt><dd>${s.last_seen_at ? fmt(s.last_seen_at) : "–"}</dd>
  </dl>
  ${s.flagged ? `<div class="banner flagb"><b>Kontrollera:</b> ${esc(s.flag_reason || "Osäker avläsning")}<br><button class="btn sec sm" id="unflag" style="margin-top:10px">Markera som kontrollerad</button></div>` : ""}
  <h2>Information</h2>
  <form class="card" id="info">
    <label>Registreringsnummer</label><input name="reg" value="${esc(s.reg)}" autocapitalize="characters" maxlength="8">
    <label>Lagerplats</label><input name="storage_location" value="${esc(s.storage_location)}">
    <label>Däckmärke</label><input name="brand" value="${esc(s.brand)}" placeholder="t.ex. Nokian">
    <label>Dimension</label><input name="dimensions" value="${esc(s.dimensions)}" placeholder="205/55 R16">
    <label>Tillverkningsår (DOT)</label><input name="dot" value="${esc(s.dot)}" placeholder="t.ex. 2422 eller 2022" inputmode="numeric">
    <label>Kommentar om slitage</label><textarea name="comment">${esc(s.comment)}</textarea>
    <label>Säsong</label><div class="seg" id="seas"><button type="button" data-s="vinter" class="vinter ${s.season === "vinter" ? "on" : ""}">Vinter</button><button type="button" data-s="sommar" class="sommar ${s.season === "sommar" ? "on" : ""}">Sommar</button></div>
    <button class="btn" style="margin-top:16px">Spara ändringar</button>
  </form>
  <h2>Bilder</h2>
  <div class="photos">${urls.map((u) => `<a href="${u}" target="_blank"><img src="${u}" alt="Däckfoto"></a>`).join("")}</div>
  <button class="btn sec" id="addph" style="margin-top:10px">Lägg till foto</button>
  <h2>Historik</h2>
  <div class="timeline">${events.map((e) => `<div class="ev ${e.type}"><b>${{ in: "Inlämnad", out: "Utlämnad", scan: "Skannad" }[e.type]}</b> <span class="muted">${fmt(e.created_at)}</span>
    ${e.person ? `<div>Hämtad av: ${esc(e.person)}</div>` : ""}${e.note ? `<div class="muted">${esc(e.note)}</div>` : ""}</div>`).join("")}</div>
  ${isAdmin ? `<button class="btn sec" id="del" style="margin-top:40px;color:var(--bad);box-shadow:inset 0 0 0 1px var(--bad)">Ta bort däckset</button>` : ""}`;
  bindLogout();
  document.getElementById("del")?.addEventListener("click", () => { if (confirm(`Ta bort ${s.reg} och all historik? Det går inte att ångra.`)) guard(async () => { await db.deleteSet(id); toast("Däckset borttaget"); location.hash = "#/"; }); });
  document.getElementById("unflag")?.addEventListener("click", () => guard(async () => { await db.updateSet(id, { flagged: false, flag_reason: null }); viewSet(id); }));
  let season = s.season;
  document.querySelectorAll("#seas button").forEach((b) => b.onclick = () => { season = b.dataset.s;
    document.querySelectorAll("#seas button").forEach((x) => x.classList.toggle("on", x === b)); });
  document.getElementById("info").onsubmit = (e) => { e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target)); Object.keys(f).forEach((k) => (f[k] = f[k].trim() || (k === "storage_location" ? "" : null))); f.reg = normPlate(f.reg || "") || s.reg;
    guard(async () => { await db.updateSet(id, { ...f, season }); toast("Sparat"); viewSet(id); }); };
  document.getElementById("addph").onclick = async () => { const img = await pickPhoto(); if (!img) return;
    guard(async () => { const p = await db.uploadPhoto(img); await db.updateSet(id, { photos: [...(s.photos || []), p] }); toast("Foto sparat"); viewSet(id); }); };
  const ask = (title, personLabel, cb) => {
    const d = dialog(`<h1 style="font-size:22px">${title}</h1>
      <label>${personLabel}</label><input id="dp" autofocus>
      <label>Anteckning</label><textarea id="dn"></textarea>
      <div class="row" style="margin-top:16px"><button class="btn sec" id="dc">Avbryt</button><button class="btn" id="dok">Bekräfta</button></div>`);
    d.querySelector("#dc").onclick = () => d.close();
    d.querySelector("#dok").onclick = () => { const p = d.querySelector("#dp").value, n = d.querySelector("#dn").value; d.close(); guard(async () => { await cb(p, n); viewSet(id); }); };
  };
  document.getElementById("out")?.addEventListener("click", () => ask("Markera som utlämnad", "Vem hämtade ut däcken?", (p, n) => db.addEvent(id, "out", p, n)));
  document.getElementById("back")?.addEventListener("click", () => ask("Lämna in igen", "Inlämnad av (valfritt)", (p, n) => db.addEvent(id, "in", p, n)));
}

/* ---------- Säkerhetskopiering ---------- */
function viewBackup() {
  $app.innerHTML = `${topbar()}<a href="#/setup" class="muted" style="text-decoration:none">← Lager</a><h1 style="margin-top:12px">Säkerhetskopiering</h1>
  <div class="card"><h2 style="margin-top:0">Exportera</h2><p class="muted">Laddar ner alla däckset, historik och foton i en JSON-fil.</p>
    <button class="btn" id="exp">Ladda ner säkerhetskopia</button><p id="es" class="muted"></p></div>
  <div class="card"><h2 style="margin-top:0">Återställ</h2><p class="muted">Ersätter <b>all</b> nuvarande data med innehållet i en sparad säkerhetskopia.</p>
    <button class="btn sec" id="imp">Välj säkerhetskopia…</button><p id="is" class="muted"></p></div>${nav("setup")}`;
  bindLogout();
  document.getElementById("exp").onclick = () => guard(async () => {
    const st = document.getElementById("es"); st.textContent = "Samlar in data…";
    const sets = await db.listSets(); const out = [];
    for (const s of sets) {
      const photos = (await Promise.all((s.photos || []).map((p) => db.photoAsDataUrl(p)))).filter(Boolean);
      out.push({ ...s, photos, events: await db.listEvents(s.id) });
    }
    const blob = new Blob([JSON.stringify({ app: "dackhotellet", version: 2, exported_at: new Date().toISOString(), sets: out, rows: await db.listRows(), settings: await db.getSettings() })], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = `dackhotellet-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    st.textContent = `Exporterade ${out.length} däckset.`;
  });
  document.getElementById("imp").onclick = () => {
    const i = document.createElement("input"); i.type = "file"; i.accept = "application/json,.json";
    i.onchange = () => guard(async () => {
      const data = JSON.parse(await i.files[0].text());
      if (data.app !== "dackhotellet" || !Array.isArray(data.sets)) throw new Error("Ogiltig säkerhetskopia");
      if (!confirm(`Återställa ${data.sets.length} däckset? Nuvarande data raderas.`)) return;
      const st = document.getElementById("is"); st.textContent = "Återställer…";
      await db.wipeAll();
      await db.restoreMeta(data.rows || [], data.settings || null);
      for (const { events = [], photos = [], ...s } of data.sets) {
        s.photos = await Promise.all(photos.map((p) => db.uploadPhoto(p)));
        await db.restoreSet(s, events);
      }
      st.textContent = `Återställde ${data.sets.length} däckset.`; toast("Återställning klar");
    });
    i.click();
  };
}

/* ---------- Mappa lagret ---------- */
async function viewSetup() {
  const [rows, st] = await Promise.all([db.listRows(), db.getSettings()]);
  let list = rows.map((r) => ({ id: r.id, name: r.name })), color = st.current_color || "";
  const render = () => {
    $app.innerHTML = `${topbar()}<h1>Mappa lagret</h1>
    <h2>Säsong</h2>
    ${st.current_color ? `<div class="card"><div class="item-top"><span class="loc">${esc(st.season_name) || "Pågående säsong"}</span><span style="font-weight:500">${sw(st.current_color)}${st.current_color}</span></div>
      <p class="muted">Lappar med en äldre färg betyder att däcken inte har bytts.</p><button class="btn sec" id="ns" type="button">Starta ny säsong</button></div>`
    : `<div class="card"><p class="muted">Välj färgen på lapparna som sätts på när däcken har bytts den här säsongen. Gamla färger betyder att däcken inte har bytts.</p>
      <label>Säsong</label><input id="sn" placeholder="t.ex. Vinter 2026/27">
      <label>Lappfärg</label><div class="swatches">${Object.keys(COLORS).map((c) => `<button type="button" class="swb ${color === c ? "on" : ""}" data-c="${c}">${sw(c)}${c}</button>`).join("")}</div></div>`}
    <h2>Rader och rutt</h2>
    <div class="card"><p class="muted">Ordningen är rutten du går när du skannar. Börja i den ände där du brukar börja.</p>
      <div class="row"><input id="cnt" type="number" min="1" max="200" inputmode="numeric" placeholder="Antal rader" value="${list.length || ""}"><button class="btn sec" id="mk" style="flex:0 0 auto">Skapa rader</button></div>
      <div class="rrows">${list.map((r, i) => `<div class="rrow"><span class="n">${i + 1}</span><input data-i="${i}" value="${esc(r.name)}" aria-label="Radnamn">
        <button class="ib" data-up="${i}" aria-label="Flytta upp" ${i === 0 ? "disabled" : ""}>↑</button><button class="ib" data-dn="${i}" aria-label="Flytta ner" ${i === list.length - 1 ? "disabled" : ""}>↓</button><button class="ib" data-rm="${i}" aria-label="Ta bort rad">×</button></div>`).join("")}</div>
    </div>
    <button class="btn" id="sv" style="margin-top:24px">Spara lagret</button>
    <a class="card" href="#/team" style="margin-top:32px"><div class="item-top"><span class="loc">Team och behörigheter</span><span>→</span></div><p class="muted" style="margin:6px 0 0">Bjud in personal och styr vem som får göra vad.</p></a>
    <a class="card" href="#/backup"><div class="item-top"><span class="loc">Säkerhetskopiering</span><span>→</span></div><p class="muted" style="margin:6px 0 0">Ladda ner eller återställ all data.</p></a>${nav("setup")}`;
    bindLogout();
    const names = () => document.querySelectorAll(".rrow input").forEach((el) => (list[+el.dataset.i].name = el.value));
    document.querySelectorAll(".swb").forEach((b) => b.onclick = () => { names(); color = b.dataset.c; render(); });
    document.getElementById("ns")?.addEventListener("click", () => { let nc = "";
      const d = dialog(`<h1>Starta ny säsong</h1><p class="muted">Alla däckset i lager markeras som <b>ej bytta</b> tills de skannats med den nya färgen.</p>
        <label>Namn</label><input id="dn" placeholder="t.ex. Sommar 2027"><label>Ny lappfärg</label>
        <div class="swatches">${Object.keys(COLORS).filter((c) => c !== st.current_color).map((c) => `<button type="button" class="swb" data-c="${c}">${sw(c)}${c}</button>`).join("")}</div>
        <div class="row" style="margin-top:22px"><button class="btn sec" id="dc">Avbryt</button><button class="btn" id="dok">Starta</button></div>`);
      d.querySelectorAll(".swb").forEach((b) => b.onclick = () => { nc = b.dataset.c; d.querySelectorAll(".swb").forEach((x) => x.classList.toggle("on", x === b)); });
      d.querySelector("#dc").onclick = () => d.close();
      d.querySelector("#dok").onclick = () => { const nm = d.querySelector("#dn").value.trim(); if (!nm) return toast("Ge säsongen ett namn", true); if (!nc) return toast("Välj den nya lappfärgen", true);
        guard(async () => { await db.startSeason(nm, nc); d.close(); toast("Ny säsong startad"); viewSetup(); }); }; });
    document.getElementById("mk").onclick = () => { names(); const n = Math.max(1, Math.min(200, +document.getElementById("cnt").value || 0));
      if (!document.getElementById("cnt").value) return toast("Skriv hur många rader lagret har", true);
      list = Array.from({ length: n }, (_, i) => list[i] || { name: `Rad ${i + 1}` }); render(); };
    document.querySelectorAll("[data-up]").forEach((b) => b.onclick = () => { names(); const i = +b.dataset.up; [list[i - 1], list[i]] = [list[i], list[i - 1]]; render(); });
    document.querySelectorAll("[data-dn]").forEach((b) => b.onclick = () => { names(); const i = +b.dataset.dn; [list[i + 1], list[i]] = [list[i], list[i + 1]]; render(); });
    document.querySelectorAll(".rrow [data-rm]").forEach((b) => b.onclick = () => { names(); list.splice(+b.dataset.rm, 1); render(); });
    document.getElementById("sv").onclick = () => { names(); const sn = document.getElementById("sn")?.value.trim() ?? st.season_name;
      if (!list.length) return toast("Lägg till minst en rad", true);
      if (list.some((r) => !r.name.trim())) return toast("Alla rader behöver ett namn", true);
      guard(async () => { await db.saveSettings({ season_name: sn, current_color: color }); await db.saveRows(list.map((r) => ({ ...r, name: r.name.trim() }))); toast("Lagret sparat"); location.hash = "#/scan"; }); };
  };
  render();
}

/* ---------- Skanna: välj rad ---------- */
async function viewScanPick() {
  $app.innerHTML = `${topbar()}<h1>Skanna lagret</h1><div class="muted"><span class="spin"></span></div>${nav("scan")}`; bindLogout();
  const [rows, sets, st, allQueue] = await Promise.all([cached("rows", () => db.listRows()), cached("sets", async () => slim(await db.listSets())), cached("settings", () => db.getSettings()), idb.all().catch(() => [])]);
  const queue = allQueue.filter((q) => rows.some((r) => r.id === q.rowId));
  allQueue.filter((q) => !queue.includes(q)).forEach((q) => idb.del(q.id)); // rader som tagits bort
  const inStock = sets.filter((s) => s.status === "i_lager");
  $app.innerHTML = `${topbar()}<h1>Skanna lagret</h1>
  ${!rows.length ? `<div class="empty"><p>${isAdmin ? "Mappa lagret först: hur många rader det finns och i vilken ordning du går dem." : "Lagret är inte mappat än. Be en admin göra det."}</p>${isAdmin ? '<a class="btn" href="#/setup">Mappa lagret</a>' : ""}</div>` : `
  ${st.current_color ? `<p class="muted">Säsong ${esc(st.season_name) || ""} · lappfärg ${sw(st.current_color)}<b style="color:var(--ink)">${st.current_color}</b></p>` : `<div class="banner">Ingen lappfärg vald för säsongen.${isAdmin ? ' <a href="#/setup" style="text-decoration:underline">Välj färg</a>' : ""}</div>`}
  ${queue.length ? `<h2>Väntande videor</h2><div class="list one">${queue.map((q) => `<div class="card qrow"><a class="qmain" href="#/scan/${q.rowId}" data-q="${q.id}"><div class="item-top"><span class="loc">${esc(q.rowName)}</span><span class="tag ${q.items ? "lager" : "warn"}">${q.items ? "Klar att granska" : "Väntar på analys"}</span></div><p class="muted" style="margin:6px 0 0">${fmt(q.created)}</p></a><button class="btn sec sm" data-dq="${q.id}" style="margin-top:12px">Ta bort</button></div>`).join("")}</div>` : ""}
  <h2>Rader</h2><div class="list one">${rows.map((r, i) => { const rs = inStock.filter((s) => s.row_id === r.id); const last = rs.map((s) => s.last_seen_at).filter(Boolean).sort().pop();
    const todo = rs.filter((s) => s.swap_status === "ej_bytt").length, fl = rs.filter((s) => s.flagged).length;
    return `<a class="card" href="#/scan/${r.id}"><div class="item-top"><span class="loc"><small>${i + 1}</small> ${esc(r.name)}</span><span class="tag ${last ? "lager" : "ut"}">${last ? "Skannad " + new Date(last).toLocaleDateString("sv-SE") : "Ej skannad"}</span></div>
    <div class="tags"><span>${rs.length} set</span>${todo ? `<span class="tag warn">${todo} ej bytta</span>` : ""}${fl ? `<span class="tag flag">${fl} att kontrollera</span>` : ""}</div></a>`; }).join("")}</div>`}${nav("scan")}`;
  bindLogout();
  document.querySelectorAll("[data-q]").forEach((a) => a.addEventListener("click", () => sessionStorage.setItem("dh_resume", a.dataset.q)));
  document.querySelectorAll("[data-dq]").forEach((b) => b.onclick = async () => { if (confirm("Ta bort den väntande videon?")) { await idb.del(b.dataset.dq); viewScanPick(); } });
}

/* ---------- Skanna: en rad ---------- */
async function extractFrames(file, onProg, max = 36, size = 1024) {
  const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto";
  const url = URL.createObjectURL(file); v.src = url;
  await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error("Kunde inte läsa videon")); });
  if (!isFinite(v.duration)) { v.currentTime = 1e7; await new Promise((r) => (v.ontimeupdate = r)); v.currentTime = 0; await new Promise((r) => (v.onseeked = r)); }
  const dur = v.duration, n =Math.max(1, Math.min(max, Math.ceil(dur)));
  const k = Math.min(1, size / Math.max(v.videoWidth, v.videoHeight)); const c = document.createElement("canvas"); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
  const frames = [];
  for (let i = 0; i < n; i++) {
    v.currentTime = Math.min(Math.max(dur - 0.05, 0), ((i + 0.5) * dur) / n);
    await new Promise((r) => (v.onseeked = r));
    c.getContext("2d").drawImage(v, 0, 0, c.width, c.height); frames.push(c.toDataURL("image/jpeg", 0.72)); onProg(i + 1, n);
  }
  URL.revokeObjectURL(url); return frames;
}

async function viewScanRow(id) {
  $app.innerHTML = `${topbar()}<div class="muted"><span class="spin"></span></div>${nav("scan")}`; bindLogout();
  const [rows, sets, st] = await Promise.all([cached("rows", () => db.listRows()), cached("sets", async () => slim(await db.listSets())), cached("settings", () => db.getSettings())]);
  const row = rows.find((r) => r.id === id); if (!row) return void (location.hash = "#/scan");
  const next = rows[rows.indexOf(row) + 1];
  const byReg = {}; sets.forEach((s) => { if (!byReg[s.reg] || s.status === "i_lager") byReg[s.reg] = s; });
  const inRow = sets.filter((s) => s.row_id === id && s.status === "i_lager");
  let items = [], phase = "capture", busy = "", entry = null;
  const rid = sessionStorage.getItem("dh_resume"); sessionStorage.removeItem("dh_resume");
  if (rid) { entry = await idb.get(rid).catch(() => null); if (entry && entry.rowId !== id) entry = null; }
  const classify = (it) => { const ex = byReg[it.reg];
    if (st.current_color && it.color === st.current_color) return "bytt";
    if (ex && ex.label_color && it.color) return ex.label_color === it.color ? "ej_bytt" : "bytt";
    return "ny"; };
  const norm = (a) => a.map((x) => { const reg = normPlate(x.reg || ""), color = Object.keys(COLORS).find((c) => c.toLowerCase() === String(x.color || "").toLowerCase()) || "";
    const why = []; if (!reg || reg.length < 5) why.push("regnummer oläsligt"); if (!color) why.push("färg oklar"); if (x.confidence < 0.7) why.push("osäker avläsning"); if (x.note) why.push(x.note);
    return { reg, color, flag: why.length > 0, reason: why.join(", ") }; });
  const nextLapp = () => { const all = [...sets.map((s) => s.reg), ...items.map((i) => i.reg)]; const n = Math.max(0, ...all.map((r) => +(/^LAPP(\d+)$/.exec(r) || [0, 0])[1])); return "LAPP" + String(n + 1).padStart(3, "0"); };
  const analyze = async () => {
    if (!navigator.onLine) { toast("Ingen uppkoppling. Videon är sparad och analyseras när du har nät."); location.hash = "#/scan"; return; }
    let all = [], failed = null;
    for (let o = 0; o < entry.frames.length; o += 8) {
      busy = `AI läser av regnummer och färger (${Math.min(o + 10, entry.frames.length)}/${entry.frames.length})…`; render();
      try { all = all.concat(await db.scanFrames(entry.frames.slice(o, o + 10), Object.keys(COLORS))); } catch (e) { failed = e; break; }
    }
    if (failed) {
      if (isDemo) { toast(failed.message, true); await idb.del(entry.id); entry = null; busy = ""; phase = "review"; return render(); }
      toast("Analysen misslyckades. Videon ligger kvar i kön.", true); location.hash = "#/scan"; return;
    }
    const seen = new Set();
    items = norm(all).filter((x) => { if (!x.reg) return true; if (seen.has(x.reg)) return false; seen.add(x.reg); return true; });
    entry.items = items; await idb.put(entry); busy = ""; phase = "review"; render();
  };
  const render = () => {
    const head = `${topbar()}<a href="#/scan" class="muted" style="text-decoration:none">← Alla rader</a><h1 style="margin-top:12px">${esc(row.name)}</h1>`;
    if (phase === "capture") {
      $app.innerHTML = `${head}<p class="muted">Filma raden i lugn takt från första till sista däckset. Håll lapparna i bild. ${inRow.length ? `Här finns ${inRow.length} registrerade set.` : ""}</p>
      ${busy ? `<p><span class="spin"></span> <span id="bt">${busy}</span></p>` : `<button class="photo-btn" id="vid">${I.scan}<span>Filma raden</span></button>
      <div class="row" style="margin-top:12px"><button class="btn sec" id="man">Lägg in manuellt</button>${isDemo ? `<button class="btn sec" id="demo">Demo: exempeldata</button>` : ""}</div>`}${nav("scan")}`;
      if (busy) return;
      document.getElementById("vid").onclick = () => { const i = document.createElement("input"); i.type = "file"; i.accept = "video/*"; i.capture = "environment";
        i.onchange = () => i.files[0] && guard(async () => {
          busy = "Läser videon…"; render();
          const frames = await extractFrames(i.files[0], (a, n) => { const t = document.getElementById("bt"); if (t) t.textContent = `Plockar bildrutor ${a}/${n}…`; });
          entry = { id: crypto.randomUUID(), rowId: id, rowName: row.name, frames, items: null, created: new Date().toISOString() };
          await idb.put(entry); await analyze();
        }); i.click(); };
      document.getElementById("man").onclick = () => { phase = "review"; render(); };
      document.getElementById("demo")?.addEventListener("click", () => { items = [["ABC123", "Röd"], ["DEF456", st.current_color || "Grön"], ["GHJ789", "Röd"], ["KLM12N", st.current_color || "Grön"], ["", ""]].map(([reg, color]) => ({ reg, color, flag: !color || !reg, reason: !reg ? "regnummer oläsligt, färg oklar" : color ? "" : "färg oklar" })); phase = "review"; render(); });
      return;
    }
    const seenNow = new Set(items.map((i) => i.reg).filter(Boolean)), missing = inRow.filter((s) => !seenNow.has(s.reg));
    $app.innerHTML = `${head}<p class="muted">Kontrollera listan i den ordning däcken står. Tryck på en färg för att ange eller ändra lappens färg.</p>
    <div class="sitems">${items.map((it, i) => { const sts = it.reg && it.color ? classify(it) : null;
      return `<div class="sitem ${it.flag ? "flag" : ""}"><div class="l1"><span class="n">${i + 1}</span><input class="reg" data-i="${i}" value="${esc(it.reg)}" placeholder="Regnr" autocapitalize="characters" maxlength="8" aria-label="Registreringsnummer ${i + 1}">
      <button class="ib" data-rm="${i}" aria-label="Ta bort">×</button></div>
      <div class="l2"><div class="swatches mini">${Object.keys(COLORS).map((c) => `<button type="button" class="swb mini ${it.color === c ? "on" : ""}" data-col="${i}" data-c="${c}" aria-label="${c}" title="${c}">${sw(c)}</button>`).join("")}</div>
      <div class="l3">${sts ? `<span class="tag ${sts === "ej_bytt" ? "warn" : sts === "bytt" ? "lager" : ""}">${SWAP[sts]}</span>` : ""}${it.flag ? `<span class="tag flag">${esc(it.reason || "Kontrollera")}</span>` : ""}</div></div></div>`; }).join("") || `<p class="muted">Inga däckset hittades. Lägg till dem nedan.</p>`}</div>
    <div class="row" style="margin-top:12px"><button class="btn sec" id="addit">Lägg till däckset</button><button class="btn sec" id="nolabel">Däck utan lapp</button></div>
    ${missing.length ? `<div class="banner flagb" style="margin-top:20px"><b>${missing.length} registrerade set syntes inte:</b> ${missing.map((m) => esc(m.reg)).join(", ")}. De flaggas för kontroll.</div>` : ""}
    <div class="row" style="margin-top:24px"><button class="btn sec" id="again">Filma om</button><button class="btn" id="save">Spara ${esc(row.name)}</button></div>${nav("scan")}`;
    bindLogout();
    const grab = () => document.querySelectorAll(".sitem .reg").forEach((el) => { items[+el.dataset.i].reg = normPlate(el.value); });
    const settle = (it) => { if (!it.nolabel && it.reg.length >= 5 && it.color) { it.flag = false; it.reason = ""; } };
    const focusReg = (i) => document.querySelectorAll(".sitem .reg")[i]?.focus();
    document.querySelectorAll(".sitem .reg").forEach((el) => { el.onchange = () => { grab(); settle(items[+el.dataset.i]); render(); };
      el.onkeydown = (e) => { if (e.key !== "Enter") return; e.preventDefault(); grab(); const i = +el.dataset.i; if (i === items.length - 1 && items[i].reg) items.push({ reg: "", color: "", flag: true, reason: "ifylls manuellt" }); render(); focusReg(i + 1); }; });
    document.querySelectorAll("[data-col]").forEach((el) => el.onclick = () => { grab(); const it = items[+el.dataset.col]; it.color = it.color === el.dataset.c ? "" : el.dataset.c; settle(it); render(); });
    document.querySelectorAll(".sitem [data-rm]").forEach((b) => b.onclick = () => { grab(); items.splice(+b.dataset.rm, 1); render(); });
    document.getElementById("addit").onclick = () => { grab(); items.push({ reg: "", color: "", flag: true, reason: "ifylls manuellt" }); render(); focusReg(items.length - 1); };
    document.getElementById("nolabel").onclick = () => { grab(); items.push({ reg: nextLapp(), color: "", flag: true, nolabel: true, reason: "Saknar lapp – identifiera och byt namn senare" }); render(); };
    document.getElementById("again").onclick = async () => { if (entry) await idb.del(entry.id); entry = null; items = []; phase = "capture"; render(); };
    document.getElementById("save").onclick = async () => { grab(); const bad = items.filter((i) => !i.reg); if (bad.length && !confirm(`${bad.length} däckset saknar regnummer och hoppas över. Fortsätta?`)) return;
      if (entry) { entry.items = items; await idb.put(entry).catch(() => {}); }
      if (!navigator.onLine) { entry ||= { id: crypto.randomUUID(), rowId: id, rowName: row.name, frames: [], items, created: new Date().toISOString() }; entry.items = items; await idb.put(entry);
        toast("Du är offline. Granskningen är sparad i kön, spara den när du har nät."); location.hash = "#/scan"; return; }
      guard(async () => {
        const list = items.filter((i) => i.reg), now = new Date().toISOString(), seen = new Set();
        for (const [i, it] of list.entries()) {
          const ex = byReg[it.reg], status = it.color ? classify(it) : (ex?.swap_status || "ny"), moved = ex && ex.row_id && ex.row_id !== id;
          const patch = { row_id: id, position: i + 1, label_color: it.color || null, swap_status: status, flagged: !!it.flag || !it.color, flag_reason: it.flag || !it.color ? it.reason || "Färg saknas" : null, last_seen_at: now, storage_location: row.name };
          if (ex && ex.status === "utlamnad") { patch.flagged = true; patch.flag_reason = "Är markerad som utlämnad men står i lager"; }
          const note = `${row.name}, plats ${i + 1}${it.color ? `, lapp ${it.color}` : ""} – ${SWAP[status]}${moved ? " (flyttad)" : ""}`;
          if (ex) { await db.updateSet(ex.id, patch); await db.logEvent(ex.id, "scan", note); seen.add(ex.id); }
          else { const [ns] = await db.createSets([{ reg: it.reg, season: suggestSeason(), comment: null, photos: [], ...patch }], `Registrerad vid skanning: ${note}`); seen.add(ns.id); }
        }
        for (const m of inRow.filter((s) => !seen.has(s.id))) await db.updateSet(m.id, { flagged: true, flag_reason: `Saknades vid skanning av ${row.name}` });
        if (entry) await idb.del(entry.id);
        localStorage.removeItem("dh_c_sets");
        toast(`${row.name}: ${list.length} set sparade`); location.hash = next ? `#/scan/${next.id}` : "#/scan";
      }); };
  };
  render();
  if (entry) { if (entry.items) { items = entry.items; phase = "review"; render(); } else analyze(); }
}

/* ---------- Team och behörigheter ---------- */
async function viewTeam() {
  const [members, pending] = await Promise.all([db.listMembers(), me.role === "owner" ? db.listPending().catch(() => []) : []]); let code = "";
  const render = () => {
    $app.innerHTML = `${topbar()}<a href="#/setup" class="muted" style="text-decoration:none">← Lager</a><h1 style="margin-top:12px">Team</h1>
    ${pending.length ? `<h2>Väntar på godkännande</h2><div class="rrows">${pending.map((p) => `<div class="rrow"><span class="mem"><b>${esc(p.email)}</b></span><button class="btn sm" data-ap="${p.user_id}" style="flex:0 0 auto">Godkänn</button></div>`).join("")}</div>` : ""}
    <h2>Medlemmar</h2><div class="rrows">${members.map((m) => `<div class="rrow member"><span class="mem"><b>${esc(m.email)}</b>${m.email === me.email ? ' <span class="muted">(du)</span>' : ""}</span>
      ${m.role === "owner" || m.email === me.email ? `<span class="tag">${ROLE[m.role]}</span>` : `<select data-role="${m.user_id}" aria-label="Roll"><option value="staff" ${m.role === "staff" ? "selected" : ""}>Personal</option><option value="admin" ${m.role === "admin" ? "selected" : ""}>Admin</option></select><button class="ib" data-rm="${m.user_id}" aria-label="Ta bort">×</button>`}</div>`).join("")}</div>
    <h2>Bjud in</h2><div class="card"><p class="muted">Skapa en kod och ge den till personen. Hen skapar ett konto, väljer <i>Gå med via kod</i> och hamnar i er verkstad. Koden gäller i 7 dagar och kan användas en gång.</p>
      <div class="row"><select id="ir"><option value="staff">Personal</option><option value="admin">Admin</option></select><button class="btn" id="ic" style="flex:0 0 auto">Skapa kod</button></div>
      ${code ? `<div class="code">${esc(code)}</div>` : ""}</div>
    <h2>Vem får göra vad</h2><div class="card"><dl class="kv"><dt>Personal</dt><dd>Registrera, skanna, lämna ut, redigera däckset</dd><dt>Admin</dt><dd>Allt ovan, samt ta bort, mappa lager, ny säsong, säkerhetskopia och team</dd><dt>Ägare</dt><dd>Som admin, kan inte tas bort</dd></dl></div>${nav("setup")}`;
    bindLogout();
    document.querySelectorAll("[data-role]").forEach((el) => el.onchange = () => guard(async () => { await db.setRole(el.dataset.role, el.value); toast("Roll uppdaterad"); }));
    document.querySelectorAll(".member [data-rm]").forEach((b) => b.onclick = () => { if (confirm("Ta bort personen från verkstaden?")) guard(async () => { await db.removeMember(b.dataset.rm); viewTeam(); }); });
    document.querySelectorAll("[data-ap]").forEach((b) => b.onclick = () => guard(async () => { await db.approveUser(b.dataset.ap); toast("Godkänt"); viewTeam(); }));
    document.getElementById("ic").onclick = () => guard(async () => { code = await db.createInvite(document.getElementById("ir").value); render(); });
  };
  render();
}

/* ---------- Skapa eller gå med i verkstad ---------- */
function viewOnboard() {
  $app.innerHTML = `<div class="brand big">${I.mark}Däckhotellet</div><p class="muted">Du tillhör ingen verkstad än.</p>
  <div class="card"><h2 style="margin-top:0">Skapa verkstad</h2><label>Namn</label><input id="sn" placeholder="t.ex. Bergs Däck"><button class="btn" id="mk" style="margin-top:20px">Skapa verkstad</button></div>
  <div class="card"><h2 style="margin-top:0">Gå med via kod</h2><label>Inbjudningskod</label><input id="cd" autocapitalize="characters" maxlength="8"><button class="btn sec" id="jn" style="margin-top:20px">Gå med</button></div>
  <button class="btn sec sm" id="logout" style="margin-top:12px">Logga ut</button>`;
  bindLogout();
  const done = async () => { localStorage.removeItem("dh_c_me"); await boot(); };
  document.getElementById("mk").onclick = () => { const n = document.getElementById("sn").value.trim(); if (!n) return toast("Ange ett namn", true); guard(async () => { await db.createShop(n); await done(); }); };
  document.getElementById("jn").onclick = () => { const c = document.getElementById("cd").value.trim(); if (!c) return toast("Ange koden", true); guard(async () => { await db.joinShop(c); await done(); }); };
}

/* ---------- Väntar på godkännande ---------- */
function viewPending() {
  $app.innerHTML = `<div class="brand big">${I.mark}Däckhotellet</div>
  <div class="card"><h2 style="margin-top:0">Väntar på godkännande</h2><p class="muted">Ditt konto (${esc(user.email || "")}) måste godkännas av ägaren innan du kan använda appen. Du får tillgång så fort det är godkänt.</p>
  <button class="btn" id="chk">Kontrollera igen</button></div><button class="btn sec sm" id="logout" style="margin-top:12px">Logga ut</button>`;
  bindLogout();
  document.getElementById("chk").onclick = () => guard(async () => { await boot(); if (approval !== "approved") toast("Fortfarande inte godkänt"); });
}

/* ---------- Godkänn via länk i mejl (ingen inloggning krävs) ---------- */
async function viewApprove(t) {
  $app.innerHTML = `<div class="brand big">${I.mark}Däckhotellet</div><div class="card" id="ap"><p class="muted">Läser…</p></div>`;
  const box = document.getElementById("ap");
  try {
    const i = await db.tokenInfo(t, "info");
    if (i.status === "approved") { box.innerHTML = `<h2 style="margin-top:0">Redan godkänt</h2><p class="muted">${esc(i.email)} har tillgång.</p>`; return; }
    box.innerHTML = `<h2 style="margin-top:0">Godkänn konto?</h2><p>${esc(i.email)}</p><p class="muted">Personen får skapa eller gå med i en verkstad. Känner du inte igen kontot, stäng sidan.</p><button class="btn" id="ok">Godkänn</button>`;
    document.getElementById("ok").onclick = () => guard(async () => { await db.tokenInfo(t, "approve"); box.innerHTML = `<h2 style="margin-top:0">Godkänt</h2><p class="muted">${esc(i.email)} kan nu logga in och använda appen.</p>`; });
  } catch (e) { box.innerHTML = `<h2 style="margin-top:0">Ogiltig länk</h2><p class="muted">${esc(e.message)}</p>`; }
}

/* ---------- Router ---------- */
function route() {
  const ap = location.hash.match(/^#\/approve\/(\w+)/);
  if (ap) return viewApprove(ap[1]);
  if (!user) return viewLogin();
  if (approval !== "approved") return viewPending();
  if (!me) return viewOnboard();
  const h = location.hash.replace(/^#/, "") || "/";
  if (!isAdmin && ["/setup", "/backup", "/team"].includes(h)) { location.hash = "#/"; return; }
  if (h.startsWith("/set/")) return viewSet(h.slice(5));
  if (h === "/new") return viewNew();
  if (h === "/setup") return viewSetup();
  if (h === "/team") return viewTeam();
  if (h === "/scan") return viewScanPick();
  if (h.startsWith("/scan/")) return viewScanRow(h.slice(6));
  if (h === "/backup") return viewBackup();
  viewHotel();
}
let approval = "approved";
async function boot() {
  approval = user ? await db.myApproval().catch(() => "approved") : "approved";
  me = user && approval === "approved" ? await cached("me", () => db.getMe()).catch(() => null) : null;
  isAdmin = !!me && me.role !== "staff";
  route();
}
window.addEventListener("hashchange", route);
window.addEventListener("online", async () => { const n = (await idb.all().catch(() => [])).length; if (n) toast(`Uppkoppling tillbaka. ${n} väntande i kön, öppna Skanna.`); });
// Vid utloggning: rensa allt som sparats om kunder/däck på enheten (delade telefoner/surfplattor)
const wipeLocal = () => { for (const k of Object.keys(localStorage)) if (k.startsWith("dh_c_")) localStorage.removeItem(k); caches?.keys().then((ks) => ks.forEach((k) => caches.delete(k))).catch(() => {}); };
db.onAuth((u) => { if (!u) wipeLocal(); user = u; boot(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
