import { firebaseConfig } from "./firebase-config.js";
import { parse, categorise, learnKey, CATEGORIES, CAT } from "./parser.js";

const SDK = "https://www.gstatic.com/firebasejs/10.12.2";
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const uidGen = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n, sign) => (sign && n > 0 ? "+" : n < 0 ? "−" : "") + "S$" + Math.abs(n).toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moneyShort = (n) => "S$" + Math.round(n).toLocaleString("en-SG");
const dayKey = (t) => { const d = new Date(t); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const monthKey = (t) => dayKey(t).slice(0, 7);
const fromDayKey = (k) => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d, 12).getTime(); };

// ---------- state ----------
let expenses = [];            // [{id, amount, note, category, type, date, createdAt}]
let settings = { budget: null, recurring: [], learned: {} };
let tray = store.get("vw-tray", []);   // drafts waiting for confirmation (this device)
let live = [];                // drafts parsed from the text box right now
let viewMonth = monthKey(Date.now());
let mode = null;              // "local" | "cloud"
let fb = null, uid = null, unsubs = [];

// ---------- data layer: same calls for this-device-only and Firebase ----------
const LOCAL_KEY = "vw-local";
const data = {
  async saveExpense(e) {
    if (mode === "cloud") return fb.setDoc(fb.doc(fb.db, "users", uid, "expenses", e.id), e);
    const i = expenses.findIndex((x) => x.id === e.id);
    if (i >= 0) expenses[i] = e; else expenses.push(e);
    persistLocal(); render();
  },
  async deleteExpense(id) {
    if (mode === "cloud") return fb.deleteDoc(fb.doc(fb.db, "users", uid, "expenses", id));
    expenses = expenses.filter((x) => x.id !== id);
    persistLocal(); render();
  },
  async saveSettings(patch) {
    settings = { ...settings, ...patch };
    if (mode === "cloud") return fb.setDoc(fb.doc(fb.db, "users", uid, "meta", "settings"), patch, { merge: true });
    persistLocal(); render();
  },
};
function persistLocal() { store.set(LOCAL_KEY, { expenses, settings }); }

// ---------- boot ----------
const configured = firebaseConfig && firebaseConfig.apiKey && !String(firebaseConfig.apiKey).startsWith("PASTE");
// (started at the bottom of this file, once everything below is defined)

function startLocal() {
  mode = "local";
  const saved = store.get(LOCAL_KEY, null);
  if (saved) { expenses = saved.expenses || []; settings = { ...settings, ...saved.settings }; }
  setSync("pending", "This device only");
  showApp();
}

async function bootFirebase() {
  const [appMod, authMod, fsMod] = await Promise.all([
    import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`),
  ]);
  const app = appMod.initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);
  let db;
  try { db = fsMod.initializeFirestore(app, { localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }) }); }
  catch { db = fsMod.getFirestore(app); }
  fb = { ...authMod, ...fsMod, auth, db };
  setSync("", "Connecting…");
  authMod.onAuthStateChanged(auth, (user) => {
    unsubs.forEach((u) => u()); unsubs = [];
    if (user) { uid = user.uid; mode = "cloud"; listen(); showApp(); }
    else { uid = null; mode = null; expenses = []; $("auth").hidden = false; $("app").hidden = true; $("tabs").hidden = true; setSync("", "Signed out"); }
  });
}

function listen() {
  let first = true;
  unsubs.push(fb.onSnapshot(fb.collection(fb.db, "users", uid, "expenses"), { includeMetadataChanges: true }, (snap) => {
    const m = snap.metadata;
    if (m.hasPendingWrites) setSync("pending", "Saving…");
    else if (m.fromCache) setSync("pending", "Offline · syncs when you reconnect");
    else setSync("live", "Synced");
    if (!first && snap.docChanges().length === 0) return;
    first = false;
    expenses = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    render();
    if (!m.fromCache) offerLocalMove();
  }));
  unsubs.push(fb.onSnapshot(fb.doc(fb.db, "users", uid, "meta", "settings"), (snap) => {
    settings = { budget: null, recurring: [], learned: {}, ...(snap.data() || {}) };
    addDueRecurring(); render();
  }));
}

// Entries made before sync was set up can move into the account once.
async function offerLocalMove() {
  const saved = store.get(LOCAL_KEY, null);
  if (!saved || !(saved.expenses || []).length) return;
  if (!confirm(`Move ${saved.expenses.length} entries saved on this device into your account?`)) return;
  const batch = fb.writeBatch(fb.db);
  saved.expenses.slice(0, 450).forEach((e) => batch.set(fb.doc(fb.db, "users", uid, "expenses", e.id), e));
  batch.set(fb.doc(fb.db, "users", uid, "meta", "settings"), {
    learned: { ...(saved.settings?.learned || {}), ...settings.learned },
    recurring: [...settings.recurring, ...(saved.settings?.recurring || []).filter((r) => !settings.recurring.some((x) => x.id === r.id))],
    ...(settings.budget == null && saved.settings?.budget ? { budget: saved.settings.budget } : {}),
  }, { merge: true });
  await batch.commit();
  store.del(LOCAL_KEY);
}

function setSync(state, text) { $("sync").className = "sync" + (state ? " " + state : ""); $("syncText").textContent = text; }
function msg(id, text, err) { const m = $(id); m.textContent = text; m.className = "msg" + (err ? " err" : ""); }

function showApp() {
  $("auth").hidden = true; $("app").hidden = false; $("tabs").hidden = false;
  addDueRecurring(); render(); renderAccount();
}

// ---------- sign in (username + password, as in the flashcards app) ----------
const USER_DOMAIN = "users.voice-wallet.app";
function toEmail(name) {
  name = name.trim().toLowerCase();
  if (name.includes("@")) return name;
  if (!/^[a-z0-9._-]{2,30}$/.test(name)) throw { code: "app/bad-username" };
  return name + "@" + USER_DOMAIN;
}
const toPassword = (pw) => (pw.length < 6 ? pw + "#vw-pin" : pw);
function authError(e) {
  const map = {
    "app/bad-username": "Use 2 to 30 letters or numbers for your username.",
    "auth/invalid-credential": "Wrong password for that username.",
    "auth/wrong-password": "Wrong password for that username.",
    "auth/email-already-in-use": "Wrong password for that username.",
    "auth/operation-not-allowed": "Sign-in is off. Turn on Email/Password under Authentication in the Firebase console.",
    "auth/network-request-failed": "No connection. Check your internet and try again.",
    "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
  };
  console.error(e);
  msg("authMsg", map[e.code] || "Couldn't sign in (" + (e.code || e.message || e) + ").", true);
}
$("auth").addEventListener("submit", async (e) => {
  e.preventDefault();
  let email; const password = $("password").value;
  try { email = toEmail($("username").value); } catch (err) { authError(err); return; }
  if (password.length < 4) { msg("authMsg", "Use a password with at least 4 characters.", true); return; }
  $("signIn").disabled = true; msg("authMsg", "Opening your wallet…");
  try { await fb.signInWithEmailAndPassword(fb.auth, email, toPassword(password)); msg("authMsg", ""); }
  catch (err) {
    if (["auth/invalid-credential", "auth/user-not-found", "auth/invalid-login-credentials"].includes(err.code)) {
      try { await fb.createUserWithEmailAndPassword(fb.auth, email, toPassword(password)); msg("authMsg", ""); }
      catch (err2) { authError(err2); }
    } else authError(err);
  }
  $("signIn").disabled = false;
});

// ---------- tabs ----------
let tab = "add";
$("tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tab]"); if (!b) return;
  tab = b.dataset.tab;
  document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x === b));
  document.querySelectorAll(".tab").forEach((s) => (s.hidden = s.id !== "tab-" + tab));
  render(); scrollTo(0, 0);
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-month]"); if (!b) return;
  const [y, m] = viewMonth.split("-").map(Number);
  viewMonth = monthKey(new Date(y, m - 1 + Number(b.dataset.month), 15).getTime());
  render();
});

// ---------- capture: speak or type ----------
const say = $("say");
say.value = store.get("vw-text", "");
let parseTimer;
say.addEventListener("input", () => {
  store.set("vw-text", say.value);
  clearTimeout(parseTimer);
  parseTimer = setTimeout(reparse, 250);
});
say.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); say.blur(); } });
function reparse() {
  live = parse(say.value, { learned: settings.learned }).map((d) => ({ ...d, id: uidGen(), suggested: d.category }));
  renderDrafts();
}

// iPhone home-screen apps can't use the browser's speech recognition reliably,
// so there the button opens the keyboard and you tap its 🎤 (Apple's dictation).
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const useSR = SR && !isIOS;
let rec = null;
$("mic").onclick = () => {
  if (!useSR) {
    say.focus();
    $("hint").textContent = "Tap the 🎤 on your keyboard and say what you spent. You can list several: “lunch 12, Grab 8, kopi 1.80”.";
    return;
  }
  if (rec) { rec.stop(); return; }
  rec = new SR();
  rec.lang = "en-SG"; rec.interimResults = true; rec.continuous = true;
  const before = say.value ? say.value.replace(/\s*$/, ", ") : "";
  rec.onresult = (ev) => {
    let text = "";
    for (const r of ev.results) text += r[0].transcript;
    say.value = before + text; store.set("vw-text", say.value); reparse();
  };
  rec.onerror = () => { $("hint").textContent = "Voice didn't start. Type instead, or use your keyboard's 🎤."; };
  rec.onend = () => { rec = null; $("mic").classList.remove("listening"); $("micLabel").textContent = "Tap to speak"; };
  rec.start();
  $("mic").classList.add("listening"); $("micLabel").textContent = "Listening… tap to stop";
};

// One-tap chips: the things you log most often.
function topChips() {
  const counts = new Map();
  for (const e of expenses.filter((x) => x.type !== "income" && x.date > Date.now() - 90 * 864e5)) {
    const k = e.note.toLowerCase() + "|" + e.amount;
    const c = counts.get(k) || { n: 0, e }; c.n++; counts.set(k, c); }
  return [...counts.values()].filter((c) => c.n >= 2).sort((a, b) => b.n - a.n).slice(0, 6).map((c) => c.e);
}
function renderChips() {
  const list = topChips();
  $("chips").innerHTML = list.map((e, i) => `<button class="chip" data-chip="${i}">${CAT[e.category]?.emoji || "📦"} ${esc(e.note)} <b>${money(e.amount)}</b></button>`).join("");
  $("chips").onclick = (ev) => {
    const b = ev.target.closest("[data-chip]"); if (!b) return;
    const e = list[Number(b.dataset.chip)];
    tray.push({ id: uidGen(), amount: e.amount, note: e.note, category: e.category, suggested: e.category, sure: true, type: e.type || "expense", date: Date.now() });
    saveTray(); renderDrafts();
  };
}

// ---------- drafts (the confirm step) ----------
function saveTray() { store.set("vw-tray", tray); }
function allDrafts() { return [...tray, ...live]; }
// Editing a draft fixes the parsed list in place, so retyping doesn't undo the edit.
function freezeLive() {
  if (!live.length) return;
  tray.push(...live); live = []; saveTray();
  say.value = ""; store.set("vw-text", "");
}
function findDraft(id) { return tray.find((d) => d.id === id) || live.find((d) => d.id === id); }

function renderDrafts() {
  const list = allDrafts();
  const today = dayKey(Date.now());
  $("drafts").innerHTML = list.length ? `<p class="section-label">Check, then confirm</p>` + list.map((d) => {
    const c = CAT[d.category] || CAT.other;
    const dk = dayKey(d.date);
    const dateLabel = dk === today ? "Today" : dk === dayKey(Date.now() - 864e5) ? "Yesterday" : new Date(d.date).toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short" });
    return `<div class="draft${d.sure ? "" : " unsure"}" data-id="${d.id}">
      <button class="cat-btn" data-act="cat" type="button"><span class="emo">${c.emoji}</span><span>${esc(c.name)}</span>${d.sure ? "" : `<em>check</em>`}</button>
      <input class="d-note" data-act="note" value="${esc(d.note)}" placeholder="What was it?">
      <div class="d-amt"><span>S$</span><input data-act="amount" type="number" inputmode="decimal" step="0.01" min="0" value="${d.amount.toFixed(2)}"></div>
      <label class="d-date">${dateLabel}<input data-act="date" type="date" value="${dk}"></label>
      ${d.recurring ? `<span class="tag">Recurring</span>` : ""}
      <button class="x" data-act="remove" type="button" aria-label="Remove">×</button>
    </div>`;
  }).join("") : "";
  const spend = list.filter((d) => d.type !== "income").reduce((s, d) => s + d.amount, 0);
  const inc = list.filter((d) => d.type === "income").reduce((s, d) => s + d.amount, 0);
  $("confirmBar").hidden = !list.length;
  $("confirm").textContent = `Confirm ${list.length > 1 ? "all " + list.length : ""} · ${money(spend || inc)}`;
  if (!say.value.trim()) $("hint").textContent = list.length ? "" : $("hint").textContent;
}
$("drafts").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  const id = b.closest(".draft").dataset.id;
  if (b.dataset.act === "remove") { freezeLive(); tray = tray.filter((d) => d.id !== id); saveTray(); renderDrafts(); }
  if (b.dataset.act === "cat") pickCategory(findDraft(id).category, (cat) => {
    freezeLive(); const d = findDraft(id); d.category = cat; d.sure = true; d.type = cat === "income" ? "income" : "expense"; saveTray(); renderDrafts();
  });
});
$("drafts").addEventListener("change", (e) => {
  const el = e.target; const act = el.dataset.act; if (!act) return;
  const id = el.closest(".draft").dataset.id;
  freezeLive(); const d = findDraft(id); if (!d) return;
  if (act === "note") {
    d.note = el.value.trim();
    if (d.category === d.suggested) { const c = categorise(d.note, settings.learned); d.category = d.suggested = c.category; d.sure = c.sure; }
  }
  if (act === "amount") d.amount = Math.max(0, Math.round(parseFloat(el.value || 0) * 100) / 100);
  if (act === "date" && el.value) d.date = fromDayKey(el.value);
  saveTray(); renderDrafts();
});

$("confirm").onclick = async () => {
  const list = allDrafts().filter((d) => d.amount > 0);
  if (!list.length) return;
  const learned = { ...settings.learned };
  let taught = false;
  const saved = list.map((d) => {
    // you corrected the category → remember it for next time
    if (d.category !== d.suggested && d.note) { learned[learnKey(d.note)] = d.category; taught = true; }
    return { id: uidGen(), amount: d.amount, note: d.note || CAT[d.category].name, category: d.category, type: d.type || "expense", date: d.date, createdAt: Date.now() };
  });
  tray = []; live = []; saveTray(); say.value = ""; store.set("vw-text", ""); $("hint").textContent = "";
  renderDrafts();
  for (const e of saved) data.saveExpense(e).catch(console.error);
  if (taught) data.saveSettings({ learned }).catch(console.error);
  toast(`Saved ${saved.length} ${saved.length === 1 ? "entry" : "entries"}`, () => saved.forEach((e) => data.deleteExpense(e.id)));
};
$("discard").onclick = () => { tray = []; live = []; saveTray(); say.value = ""; store.set("vw-text", ""); renderDrafts(); };

// ---------- recurring ----------
function addDueRecurring() {
  if (!mode) return;
  const now = new Date(); const mk = monthKey(now.getTime());
  const due = (settings.recurring || []).filter((r) => r.last !== mk && now.getDate() >= Math.min(r.day, daysIn(now)));
  if (!due.length) return;
  for (const r of due) tray.push({ id: uidGen(), amount: r.amount, note: r.note, category: r.category, suggested: r.category, sure: true, type: r.category === "income" ? "income" : "expense", date: new Date(now.getFullYear(), now.getMonth(), Math.min(r.day, daysIn(now)), 12).getTime(), recurring: true });
  saveTray();
  data.saveSettings({ recurring: settings.recurring.map((r) => (due.includes(r) ? { ...r, last: mk } : r)) });
}
const daysIn = (d) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();

$("recurringForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const r = { id: uidGen(), note: $("rNote").value.trim(), amount: Math.round(parseFloat($("rAmount").value) * 100) / 100, category: $("rCat").value, day: Math.min(31, Math.max(1, parseInt($("rDay").value, 10) || 1)) };
  if (!r.note || !(r.amount > 0)) return;
  // added after its day this month: wait for next month rather than adding it now
  if (new Date().getDate() >= r.day) r.last = monthKey(Date.now());
  data.saveSettings({ recurring: [...(settings.recurring || []), r] });
  e.target.reset(); $("rDay").value = 1;
});
$("rNote").addEventListener("change", () => { $("rCat").value = categorise($("rNote").value, settings.learned).category; });

// ---------- category picker ----------
let pickCb = null;
function pickCategory(current, cb) {
  pickCb = cb;
  $("catGrid").innerHTML = CATEGORIES.map((c) => `<button type="button" data-cat="${c.id}" class="${c.id === current ? "on" : ""}"><span>${c.emoji}</span>${esc(c.name)}</button>`).join("");
  $("catSheet").hidden = false;
}
$("catGrid").onclick = (e) => { const b = e.target.closest("[data-cat]"); if (!b) return; $("catSheet").hidden = true; pickCb && pickCb(b.dataset.cat); };
document.querySelectorAll(".sheet-back").forEach((s) => s.addEventListener("click", (e) => { if (e.target === s || e.target.closest("[data-close]")) s.hidden = true; }));

// ---------- edit a saved entry ----------
let editing = null;
function openEdit(id) {
  editing = { ...expenses.find((x) => x.id === id) };
  $("eAmount").value = editing.amount.toFixed(2); $("eNote").value = editing.note; $("eDate").value = dayKey(editing.date);
  paintEditCat(); $("editSheet").hidden = false;
}
function paintEditCat() { const c = CAT[editing.category] || CAT.other; $("eCat").innerHTML = `<span class="emo">${c.emoji}</span> ${esc(c.name)}`; }
$("eCat").onclick = () => pickCategory(editing.category, (cat) => { editing.category = cat; paintEditCat(); });
$("editForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const before = expenses.find((x) => x.id === editing.id);
  const updated = { ...editing, amount: Math.round(parseFloat($("eAmount").value) * 100) / 100, note: $("eNote").value.trim(), date: fromDayKey($("eDate").value), type: editing.category === "income" ? "income" : "expense" };
  data.saveExpense(updated);
  if (before && before.category !== updated.category && updated.note) data.saveSettings({ learned: { ...settings.learned, [learnKey(updated.note)]: updated.category } });
  $("editSheet").hidden = true;
});
$("eDelete").onclick = () => {
  const gone = expenses.find((x) => x.id === editing.id);
  data.deleteExpense(editing.id); $("editSheet").hidden = true;
  toast("Deleted", () => data.saveExpense(gone));
};

// ---------- toast with undo ----------
let toastTimer;
function toast(text, undo) {
  $("toastText").textContent = text; $("toast").hidden = false;
  $("toastUndo").hidden = !undo;
  $("toastUndo").onclick = () => { undo && undo(); $("toast").hidden = true; };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => ($("toast").hidden = true), 5000);
}

// ---------- render ----------
function inMonth(mk) { return expenses.filter((e) => monthKey(e.date) === mk); }
function spent(list) { return list.filter((e) => e.type !== "income").reduce((s, e) => s + e.amount, 0); }
function monthName(mk) { const [y, m] = mk.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString("en-SG", { month: "long", year: "numeric" }); }

function render() {
  if (!mode) return;
  document.querySelectorAll(".month-label").forEach((el) => (el.textContent = monthName(viewMonth)));
  document.querySelectorAll('[data-month="1"]').forEach((b) => (b.disabled = viewMonth >= monthKey(Date.now())));
  if (tab === "add") { renderStrip(); renderChips(); renderDrafts(); }
  if (tab === "history") renderHistory();
  if (tab === "insights") renderInsights();
  if (tab === "settings") renderSettings();
}

function renderStrip() {
  const mk = monthKey(Date.now()); const s = spent(inMonth(mk));
  const today = spent(expenses.filter((e) => dayKey(e.date) === dayKey(Date.now())));
  const b = settings.budget;
  const pct = b ? Math.min(100, (s / b) * 100) : 0;
  $("strip").innerHTML = `
    <div class="strip-row"><div><small>Today</small><b>${money(today)}</b></div><div><small>${new Date().toLocaleDateString("en-SG", { month: "long" })}</small><b>${money(s)}</b></div>
    ${b ? `<div><small>${s > b ? "Over budget" : "Left"}</small><b class="${s > b ? "over" : ""}">${money(Math.abs(b - s))}</b></div>` : ""}</div>
    ${b ? `<div class="bar"><i style="width:${pct}%" class="${s > b ? "over" : pct > 85 ? "warn" : ""}"></i></div>` : ""}`;
}

function renderHistory() {
  const q = $("search").value.trim().toLowerCase();
  const list = inMonth(viewMonth).filter((e) => !q || e.note.toLowerCase().includes(q) || (CAT[e.category]?.name || "").toLowerCase().includes(q))
    .sort((a, b) => b.date - a.date || b.createdAt - a.createdAt);
  if (!list.length) { $("history").innerHTML = `<p class="empty">${q ? "Nothing matches." : "No entries this month yet."}</p>`; return; }
  const groups = new Map();
  for (const e of list) { const k = dayKey(e.date); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
  $("history").innerHTML = [...groups].map(([k, items]) => `
    <div class="day"><div class="day-head"><span>${new Date(fromDayKey(k)).toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short" })}</span><span>${money(spent(items))}</span></div>
    ${items.map((e) => { const c = CAT[e.category] || CAT.other; return `<button class="entry" data-edit="${e.id}"><span class="emo">${c.emoji}</span><span class="what"><b>${esc(e.note)}</b><small>${esc(c.name)}</small></span><span class="amt${e.type === "income" ? " inc" : ""}">${e.type === "income" ? "+" : ""}${money(e.amount)}</span></button>`; }).join("")}</div>`).join("");
}
$("search").addEventListener("input", renderHistory);
$("history").addEventListener("click", (e) => { const b = e.target.closest("[data-edit]"); if (b) openEdit(b.dataset.edit); });

function renderInsights() {
  const list = inMonth(viewMonth);
  const [y, m] = viewMonth.split("-").map(Number);
  const prevMk = monthKey(new Date(y, m - 2, 15).getTime());
  const prev = inMonth(prevMk);
  const total = spent(list), income = list.filter((e) => e.type === "income").reduce((s, e) => s + e.amount, 0);
  const isNow = viewMonth === monthKey(Date.now());
  const days = isNow ? new Date().getDate() : new Date(y, m, 0).getDate();
  const byCat = {}, prevCat = {};
  list.filter((e) => e.type !== "income").forEach((e) => (byCat[e.category] = (byCat[e.category] || 0) + e.amount));
  prev.filter((e) => e.type !== "income").forEach((e) => (prevCat[e.category] = (prevCat[e.category] || 0) + e.amount));
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const max = cats.length ? cats[0][1] : 1;
  const prevTotal = spent(prev);
  const b = settings.budget;
  // biggest change vs last month, worth a sentence
  let note = "";
  if (prevTotal > 0 && cats.length) {
    const ch = cats.map(([c, v]) => [c, v - (prevCat[c] || 0)]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
    if (Math.abs(ch[1]) >= 20) note = `${CAT[ch[0]].emoji} ${CAT[ch[0]].name} is ${ch[1] > 0 ? "up" : "down"} ${moneyShort(Math.abs(ch[1]))} on ${monthName(prevMk).split(" ")[0]}${isNow ? " so far" : ""}.`;
  }
  const merchants = {};
  list.filter((e) => e.type !== "income").forEach((e) => { const k = e.note; merchants[k] = merchants[k] || { n: 0, v: 0 }; merchants[k].n++; merchants[k].v += e.amount; });
  const top = Object.entries(merchants).sort((a, b) => b[1].v - a[1].v).slice(0, 5);

  $("insights").innerHTML = !list.length ? `<p class="empty">No entries in ${monthName(viewMonth)}.</p>` : `
    <div class="tiles">
      <div class="tile"><small>Spent</small><b>${money(total)}</b>${prevTotal ? `<span class="delta">${total >= prevTotal ? "▲" : "▼"} ${moneyShort(Math.abs(total - prevTotal))} vs ${monthName(prevMk).split(" ")[0]}</span>` : ""}</div>
      <div class="tile"><small>Per day</small><b>${money(total / days)}</b></div>
      ${income ? `<div class="tile"><small>Income</small><b>${money(income)}</b></div><div class="tile"><small>Saved</small><b class="${income - total < 0 ? "over" : ""}">${money(income - total)}</b></div>` : ""}
    </div>
    ${b ? `<div class="panel"><div class="budget-head"><span>Budget ${moneyShort(b)}</span><span>${Math.round((total / b) * 100)}% used</span></div><div class="bar"><i style="width:${Math.min(100, (total / b) * 100)}%" class="${total > b ? "over" : total / b > 0.85 ? "warn" : ""}"></i></div></div>` : ""}
    ${note ? `<p class="callout">${esc(note)}</p>` : ""}
    <div class="panel"><h2>By category</h2>
      <div class="cats">${cats.map(([c, v]) => `<div class="cat-row" title="${esc(CAT[c].name)}: ${money(v)}${prevCat[c] ? " (last month " + money(prevCat[c]) + ")" : ""}">
        <span class="emo">${CAT[c].emoji}</span><span class="cname">${esc(CAT[c].name)}</span><span class="cval">${money(v)} <small>${Math.round((v / total) * 100)}%</small></span>
        <div class="cbar"><i style="width:${(v / max) * 100}%"></i></div></div>`).join("")}</div>
    </div>
    <div class="panel"><h2>Top spends</h2>${top.map(([k, o]) => `<div class="top-row"><span>${esc(k)}${o.n > 1 ? ` <small>×${o.n}</small>` : ""}</span><span>${money(o.v)}</span></div>`).join("")}</div>`;
}

function renderSettings() {
  if (document.activeElement !== $("budget")) $("budget").value = settings.budget || "";
  $("rCat").innerHTML = CATEGORIES.map((c) => `<option value="${c.id}">${c.emoji} ${esc(c.name)}</option>`).join("");
  $("recurringList").innerHTML = (settings.recurring || []).map((r) => `<div class="list-row"><span>${CAT[r.category]?.emoji || "📦"} ${esc(r.note)} <small>day ${r.day}</small></span><span>${money(r.amount)} <button class="x" data-rdel="${r.id}" aria-label="Remove">×</button></span></div>`).join("") || `<p class="muted small">None yet.</p>`;
  const learned = Object.entries(settings.learned || {});
  $("learnedList").innerHTML = learned.map(([k, c]) => `<div class="list-row"><span>“${esc(k)}” → ${CAT[c]?.emoji || ""} ${esc(CAT[c]?.name || c)}</span><button class="x" data-ldel="${esc(k)}" aria-label="Remove">×</button></div>`).join("") || `<p class="muted small">Nothing yet. Change a category on a draft and it shows up here.</p>`;
}
$("budget").addEventListener("change", () => { const v = parseFloat($("budget").value); data.saveSettings({ budget: v > 0 ? v : null }); });
$("recurringList").addEventListener("click", (e) => { const b = e.target.closest("[data-rdel]"); if (b) data.saveSettings({ recurring: settings.recurring.filter((r) => r.id !== b.dataset.rdel) }); });
$("learnedList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-ldel]"); if (!b) return;
  const learned = { ...settings.learned }; delete learned[b.dataset.ldel];
  if (mode === "cloud") { settings.learned = learned; fb.updateDoc(fb.doc(fb.db, "users", uid, "meta", "settings"), { learned }); render(); }
  else data.saveSettings({ learned });
});

function renderAccount() {
  $("accountPanel").innerHTML = mode === "cloud"
    ? `<h2>Account</h2><p class="muted">Signed in as <b>${esc((fb.auth.currentUser?.email || "").split("@")[0])}</b>. Your entries sync to your Firebase project.</p><button class="ghost" id="signOut" type="button">Sign out</button>`
    : `<h2>Sync</h2><p class="muted">Entries are saved on this iPhone only. To back them up and use other devices, connect a Firebase project (see the README). Anything saved here moves into your account the first time you sign in.</p>`;
  const so = $("signOut"); if (so) so.onclick = () => fb.signOut(fb.auth);
}

$("exportCsv").onclick = () => {
  const rows = [["Date", "Type", "Category", "Note", "Amount (SGD)"]].concat(
    [...expenses].sort((a, b) => a.date - b.date).map((e) => [dayKey(e.date), e.type || "expense", CAT[e.category]?.name || e.category, e.note, e.amount.toFixed(2)]));
  const csv = rows.map((r) => r.map((v) => /[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `wallet-${dayKey(Date.now())}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

// Recurring items fall due while the app sits open overnight, too.
document.addEventListener("visibilitychange", () => { if (!document.hidden && mode) { addDueRecurring(); render(); } });
if (say.value) reparse();

// ---------- start ----------
if (!configured) startLocal();
else bootFirebase().catch((e) => { console.error(e); setSync("", "Couldn't reach Firebase"); startLocal(); });
