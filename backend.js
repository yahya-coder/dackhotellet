import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

export const isDemo = !SUPABASE_URL || !SUPABASE_ANON_KEY;
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

/* ---------- Supabase ---------- */
async function makeSupabase() {
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2.120.0");
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const BUCKET = "tire-photos";
  const urlCache = new Map();
  const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  let me = null;
  const shopId = async () => (me || (await api.getMe()))?.shop_id;
  const dataUrlToBlob = async (d) => (await fetch(d)).blob();
  const blobToDataUrl = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });

  const api = {
    name: "supabase",
    onAuth(cb) { sb.auth.getSession().then(({ data }) => cb(data.session?.user ?? null)); sb.auth.onAuthStateChange((_e, s) => cb(s?.user ?? null)); },
    async signIn(email, password) { check(await sb.auth.signInWithPassword({ email, password })); },
    async signUp(email, password) {
      const d = check(await sb.auth.signUp({ email, password }));
      if (!d.session) check(await sb.auth.signInWithPassword({ email, password }));
    },
    async signInGoogle() { check(await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } })); },
    async signOut() { me = null; await sb.auth.signOut(); },
    async listSets() { return check(await sb.from("tire_sets").select("*").order("created_at", { ascending: false })); },
    async getSet(id) { return check(await sb.from("tire_sets").select("*").eq("id", id).single()); },
    async createSets(rows, firstEvent) {
      const sets = check(await sb.from("tire_sets").insert(rows).select());
      check(await sb.from("tire_events").insert(sets.map((s) => ({ tire_set_id: s.id, type: "in", note: firstEvent || null }))));
      return sets;
    },
    async updateSet(id, patch) { return check(await sb.from("tire_sets").update(patch).eq("id", id).select().single()); },
    async listEvents(id) { return check(await sb.from("tire_events").select("*").eq("tire_set_id", id).order("created_at", { ascending: false })); },
    async addEvent(id, type, person, note) {
      check(await sb.from("tire_events").insert({ tire_set_id: id, type, person: person || null, note: note || null }));
      return check(await sb.from("tire_sets").update({ status: type === "out" ? "utlamnad" : "i_lager" }).eq("id", id).select().single());
    },
    async uploadPhoto(dataUrl) {
      const path = `${await shopId()}/${uid()}.jpg`;
      const { error } = await sb.storage.from(BUCKET).upload(path, await dataUrlToBlob(dataUrl), { contentType: "image/jpeg" });
      if (error) throw new Error(error.message);
      return path;
    },
    async photoUrl(path) {
      if (urlCache.has(path)) return urlCache.get(path);
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 300);
      if (error) return "";
      urlCache.set(path, data.signedUrl);
      return data.signedUrl;
    },
    async photoAsDataUrl(path) {
      const { data, error } = await sb.storage.from(BUCKET).download(path);
      return error ? null : blobToDataUrl(data);
    },
    async readPlates(dataUrl) {
      return (await this.scanFrames([dataUrl], [])).map((i) => i.reg).filter(Boolean);
    },
    async listRows() { return check(await sb.from("warehouse_rows").select("*").order("route_order")); },
    async saveRows(rows) {
      const keep = new Set(rows.map((r) => r.id).filter(Boolean));
      const gone = (await this.listRows()).filter((r) => !keep.has(r.id)).map((r) => r.id);
      if (gone.length) check(await sb.from("warehouse_rows").delete().in("id", gone));
      return check(await sb.from("warehouse_rows").upsert(rows.map((r, i) => ({ id: r.id || uid(), name: r.name, route_order: i }))).select());
    },
    async getSettings() { const { data } = await sb.from("app_settings").select("*").maybeSingle(); return data || { season_name: "", current_color: "" }; },
    async saveSettings(s) { check(await sb.from("app_settings").upsert({ shop_id: await shopId(), season_name: s.season_name || "", current_color: s.current_color || "" })); },
    async logEvent(id, type, note) { check(await sb.from("tire_events").insert({ tire_set_id: id, type, note: note || null })); },
    async scanFrames(frames, palette) {
      const { data, error } = await sb.functions.invoke("scan-row", { body: { frames, palette } });
      if (error) throw new Error("AI-avläsningen misslyckades"); return data.items || [];
    },
    async restoreMeta(rows, settings) {
      const strip = ({ user_id, shop_id, ...r }) => r;
      if (rows.length) check(await sb.from("warehouse_rows").insert(rows.map(strip)));
      if (settings) await this.saveSettings(settings);
    },
    async wipeAll() {
      const sets = await this.listSets();
      const paths = sets.flatMap((s) => s.photos || []);
      if (paths.length) await sb.storage.from(BUCKET).remove(paths);
      check(await sb.from("tire_events").delete().not("id", "is", null));
      check(await sb.from("tire_sets").delete().not("id", "is", null));
      check(await sb.from("warehouse_rows").delete().not("id", "is", null));
    },
    async restoreSet(set, events) {
      const strip = ({ user_id, shop_id, ...r }) => r;
      check(await sb.from("tire_sets").insert(strip(set)));
      if (events.length) check(await sb.from("tire_events").insert(events.map(strip)));
    },
    async deleteSet(id) {
      const s = await this.getSet(id);
      if (s.photos?.length) await sb.storage.from(BUCKET).remove(s.photos);
      check(await sb.from("tire_sets").delete().eq("id", id));
    },
    async startSeason(season_name, current_color) {
      await this.saveSettings({ season_name, current_color });
      check(await sb.from("tire_sets").update({ swap_status: "ej_bytt" }).eq("status", "i_lager"));
    },
    async getMe() {
      const { data: { user } } = await sb.auth.getUser();
      const { data } = await sb.from("shop_members").select("shop_id, role, shops(name)").eq("user_id", user.id).maybeSingle();
      me = data ? { shop_id: data.shop_id, role: data.role, shop_name: data.shops?.name || "", email: user.email } : null;
      return me;
    },
    async myApproval() { return check(await sb.rpc("my_approval")); },
    async listPending() { return check(await sb.rpc("list_pending")); },
    async approveUser(uid) { check(await sb.rpc("approve_user", { uid })); },
    async tokenInfo(t, action) {
      const r = await fetch(`${SUPABASE_URL}/functions/v1/approve-user`, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY }, body: JSON.stringify({ t, action }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || "Fel"); return j;
    },
    async createShop(name) { check(await sb.rpc("create_shop", { shop_name: name })); },
    async joinShop(code) { check(await sb.rpc("accept_invite", { invite_code: code })); },
    async listMembers() { return check(await sb.from("shop_members").select("*").order("created_at")); },
    async setRole(user_id, role) { check(await sb.from("shop_members").update({ role }).eq("user_id", user_id)); },
    async removeMember(user_id) { check(await sb.from("shop_members").delete().eq("user_id", user_id)); },
    async createInvite(role) { return check(await sb.rpc("create_invite", { invite_role: role })); },
  };
  return api;
}

/* ---------- Lokalt demoläge ---------- */
function makeLocal() {
  const K = "dh_demo";
  const load = () => JSON.parse(localStorage.getItem(K) || '{"sets":[],"events":[]}');
  const save = (d) => { try { localStorage.setItem(K, JSON.stringify(d)); } catch { throw new Error("Lagringsutrymmet är fullt"); } };
  const listeners = [];
  const emit = (u) => listeners.forEach((f) => f(u));
  return {
    name: "local",
    onAuth(cb) { listeners.push(cb); cb(JSON.parse(localStorage.getItem("dh_user") || "null")); },
    async signIn(email) { const u = { email }; localStorage.setItem("dh_user", JSON.stringify(u)); emit(u); },
    async signUp(email) { return this.signIn(email); },
    async signInGoogle() { return this.signIn("demo@google.local"); },
    async signOut() { localStorage.removeItem("dh_user"); emit(null); },
    async listSets() { return load().sets.sort((a, b) => b.created_at.localeCompare(a.created_at)); },
    async getSet(id) { return load().sets.find((s) => s.id === id); },
    async createSets(rows, note) {
      const d = load();
      const sets = rows.map((r) => ({ id: uid(), status: "i_lager", photos: [], created_at: now(), ...r }));
      d.sets.push(...sets);
      sets.forEach((s) => d.events.push({ id: uid(), tire_set_id: s.id, type: "in", person: null, note: note || null, created_at: now() }));
      save(d);
      return sets;
    },
    async updateSet(id, patch) { const d = load(); const s = d.sets.find((x) => x.id === id); Object.assign(s, patch); save(d); return s; },
    async listEvents(id) { return load().events.filter((e) => e.tire_set_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at)); },
    async addEvent(id, type, person, note) {
      const d = load();
      d.events.push({ id: uid(), tire_set_id: id, type, person: person || null, note: note || null, created_at: now() });
      const s = d.sets.find((x) => x.id === id);
      s.status = type === "out" ? "utlamnad" : "i_lager";
      save(d);
      return s;
    },
    async uploadPhoto(dataUrl) { return dataUrl; },
    async photoUrl(p) { return p; },
    async photoAsDataUrl(p) { return p; },
    async readPlates() { throw new Error("AI-avläsning kräver Supabase – ange registreringsnummer manuellt i demoläget"); },
    async listRows() { return (load().rows || []).sort((a, b) => a.route_order - b.route_order); },
    async saveRows(rows) { const d = load(); d.rows = rows.map((r, i) => ({ id: r.id || uid(), name: r.name, route_order: i })); save(d);
      const ids = new Set(d.rows.map((r) => r.id)); d.sets.forEach((s) => { if (s.row_id && !ids.has(s.row_id)) s.row_id = null; }); save(d); return d.rows; },
    async getSettings() { return load().settings || { season_name: "", current_color: "" }; },
    async saveSettings(s) { const d = load(); d.settings = { season_name: s.season_name || "", current_color: s.current_color || "" }; save(d); },
    async logEvent(id, type, note) { const d = load(); d.events.push({ id: uid(), tire_set_id: id, type, person: null, note: note || null, created_at: now() }); save(d); },
    async scanFrames() { throw new Error("AI-avläsning kräver Supabase – lägg till däcken manuellt i demoläget"); },
    async restoreMeta(rows, settings) { const d = load(); d.rows = rows; if (settings) d.settings = settings; save(d); },
    async wipeAll() { const d = load(); save({ sets: [], events: [], rows: [], settings: null, members: d.members }); },
    async restoreSet(set, events) { const d = load(); d.sets.push(set); d.events.push(...events); save(d); },
    async deleteSet(id) { const d = load(); d.sets = d.sets.filter((s) => s.id !== id); d.events = d.events.filter((e) => e.tire_set_id !== id); save(d); },
    async startSeason(name, color) { await this.saveSettings({ season_name: name, current_color: color }); const d = load(); d.sets.forEach((s) => { if (s.status === "i_lager") s.swap_status = "ej_bytt"; }); save(d); },
    async getMe() { return { shop_id: "demo", role: localStorage.getItem("dh_role") || "owner", shop_name: "Demoverkstad", email: JSON.parse(localStorage.getItem("dh_user") || "{}").email }; },
    async createShop() {}, async joinShop() {},
    async myApproval() { return "approved"; }, async listPending() { return []; }, async approveUser() {}, async tokenInfo() { throw new Error("Kräver Supabase"); },
    async listMembers() { const d = load(); return d.members || [{ user_id: "me", email: JSON.parse(localStorage.getItem("dh_user") || "{}").email || "du", role: "owner" }, { user_id: "u2", email: "kollega@exempel.se", role: "staff" }]; },
    async setRole(id, role) { const d = load(); d.members = await this.listMembers(); d.members.find((m) => m.user_id === id).role = role; save(d); },
    async removeMember(id) { const d = load(); d.members = (await this.listMembers()).filter((m) => m.user_id !== id); save(d); },
    async createInvite() { return uid().slice(0, 8).toUpperCase(); },
  };
}

export const backend = isDemo ? makeLocal() : await makeSupabase();
