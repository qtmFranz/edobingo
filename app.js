import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  getFirestore, doc, collection, onSnapshot, setDoc, updateDoc, deleteDoc,
  getDocs, increment, serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { firebaseConfig } from "./config.js";

// ---------- stato ----------
const G = (new URLSearchParams(location.search).get("g") || "main").replace(/[^\w-]/g, "") || "main";
const db = getFirestore(initializeApp(firebaseConfig));
const gRef = doc(db, "games", G);
const marksCol = collection(gRef, "marks");

let game = null, gameLoaded = false;
let marks = {};  // "f3" -> {n, lastAt}
let tab = "";
let renderedKey = "";

const LS = "edobingo-me-" + G;
let me = null;
try { const v = localStorage.getItem(LS); me = v === null ? null : +v; } catch { }

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const toast = msg => { const t = $("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2200); };
const fail = e => { console.error(e); toast("Errore: " + (e.code || e.message || e)); };

const DEFAULT = {
  title: "Edobingo",
  phrases: [],
  players: [],
  size: 3,
  phase: "setup",
};

// ---------- sottoscrizioni ----------
const loadTimer = setTimeout(() => { if (!gameLoaded) $("app").innerHTML = `<p class="warn">Non riesco a raggiungere il database. Controlla la connessione o le regole di Firestore.</p>`; }, 10000);

onSnapshot(gRef, s => {
  clearTimeout(loadTimer);
  gameLoaded = true;
  game = s.exists() ? { ...DEFAULT, ...s.data() } : null;
  render();
}, e => { clearTimeout(loadTimer); fail(e); $("app").innerHTML = `<p class="warn">Errore del database: ${esc(e.code)}. Controlla le regole di Firestore.</p>`; });

onSnapshot(marksCol, s => {
  marks = {}; s.forEach(d => marks[d.id] = d.data());
  render(true);
}, fail);

// ---------- utilità ----------
const nSaid = f => Math.max(0, marks["f" + f]?.n || 0);
const S = () => game.size * game.size;

function seeded(str) { // mulberry32 da hash della stringa
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = h << 13 | h >>> 19; }
  return () => { h |= 0; h = h + 0x6D2B79F5 | 0; let t = Math.imul(h ^ h >>> 15, 1 | h); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function shuffle(arr, rnd) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// Cartelle a caso dal pool: ogni cartella ha frasi diverse tra loro,
// e si pescano prima le frasi usate meno, così sono distribuite in modo equo.
function dealCards(g) {
  const cap = g.size * g.size, used = g.phrases.map(() => 0), cards = {};
  g.players.forEach((_, p) => {
    const pick = shuffle(g.phrases.map((_, i) => i), Math.random)
      .sort((a, b) => used[a] - used[b]).slice(0, cap);
    pick.forEach(f => used[f]++);
    cards[p] = shuffle(pick, Math.random);
  });
  return { cards };
}

function cardStats(cells) {
  const n = game.size, on = cells.map(f => f >= 0 && nSaid(f) > 0);
  const lines = [];
  for (let i = 0; i < n; i++) { lines.push([...Array(n)].map((_, j) => i * n + j)); lines.push([...Array(n)].map((_, j) => j * n + i)); }
  lines.push([...Array(n)].map((_, j) => j * n + j)); lines.push([...Array(n)].map((_, j) => j * n + (n - 1 - j)));
  const bingo = lines.filter(l => l.every(i => on[i])).length;
  const full = on.every(Boolean);
  const points = cells.reduce((s, f) => s + (f >= 0 ? nSaid(f) : 0), 0);
  const marked = on.filter(Boolean).length;
  return { on, bingo, full, points, marked };
}

function setMe(p) { me = p; try { p === null ? localStorage.removeItem(LS) : localStorage.setItem(LS, String(p)); } catch { } renderedKey = ""; render(); }

// ---------- render ----------
function render(dataOnly = false) {
  if (!gameLoaded) return;
  const app = $("app");
  if (!game) { $("title").textContent = "Edobingo"; $("phase").textContent = "Nuova partita"; $("tabs").innerHTML = ""; $("who").innerHTML = ""; if (renderedKey !== "new") { renderedKey = "new"; app.innerHTML = setupHTML(DEFAULT); bindSetup(); } renderFoot(); return; }

  if (game.phase === "auction") game.phase = "setup"; // partite create con la vecchia versione
  $("title").textContent = game.title || "Edobingo";
  $("phase").textContent = { setup: "Fase 1 di 2: setup delle frasi", play: "Fase 2 di 2: si gioca!" }[game.phase] || "";
  if (me !== null && !(me < game.players.length)) me = null;
  $("who").innerHTML = me !== null && game.phase !== "setup" ? `Sei <b>${esc(game.players[me])}</b> <button class="ghost small" id="chg">cambia</button>` : "";
  $("chg")?.addEventListener("click", () => setMe(null));

  const tabs = game.phase === "play" ? [["frasi", "Frasi"], ["cartelle", "Cartelle"]] : [];
  if (tabs.length && !tabs.some(t => t[0] === tab)) tab = "frasi";
  $("tabs").innerHTML = tabs.map(([k, l]) => `<button class="${k === tab ? "on" : ""}" data-tab="${k}">${l}</button>`).join("");
  $("tabs").querySelectorAll("button").forEach(b => b.addEventListener("click", () => { tab = b.dataset.tab; render(); }));

  const key = game.phase + "|" + me + "|" + tab;
  if (game.phase === "setup") {
    // non ridisegnare il form mentre qualcuno scrive
    if (renderedKey !== key) { app.innerHTML = setupHTML(game); bindSetup(); }
  } else if (game.phase === "play") {
    app.innerHTML = tab === "cartelle" ? cardsHTML() : phrasesHTML();
    bindPlay();
  }
  renderedKey = key;
  renderFoot();
}

// ----- setup -----
function setupHTML(g) {
  return `
  <h2>Prepara la partita</h2>
  <p class="muted">Scrivete le frasi tipiche, una per riga, e i nomi dei giocatori. Quando bloccate, ognuno riceve una cartella con frasi pescate a caso dal pool, e frasi e giocatori non si cambiano più.</p>
  <label for="s-title">Nome della partita</label>
  <input id="s-title" value="${esc(g.title)}" maxlength="60">
  <div class="row">
    <div><label for="s-phrases">Frasi (una per riga)</label><textarea id="s-phrases" placeholder="Raga io stasera non bevo&#10;Ve l'avevo detto&#10;…">${esc(g.phrases.join("\n"))}</textarea></div>
    <div><label for="s-players">Giocatori (uno per riga)</label><textarea id="s-players" placeholder="Francesco&#10;…">${esc(g.players.join("\n"))}</textarea></div>
  </div>
  <div class="row">
    <div><label for="s-size">Cartella</label><select id="s-size">${[3, 4, 5].map(n => `<option value="${n}" ${n === +g.size ? "selected" : ""}>${n} × ${n}</option>`).join("")}</select></div>
  </div>
  <div id="s-check"></div>
  <div class="row" style="margin-top:16px">
    <button class="ghost" id="s-save">Salva bozza</button>
    <button id="s-lock">Blocca e distribuisci le cartelle</button>
  </div>`;
}
function readSetup() {
  const lines = id => [...new Set($(id).value.split("\n").map(s => s.trim()).filter(Boolean))];
  return {
    title: $("s-title").value.trim() || "Edobingo",
    phrases: lines("s-phrases").slice(0, 200),
    players: lines("s-players").slice(0, 40),
    size: +$("s-size").value || 3,
  };
}
function checkSetup() {
  const s = readSetup(), cap = s.size * s.size;
  let h = `<p class="muted">${s.phrases.length} frasi, ${s.players.length} giocatori, ${cap} caselle a cartella.</p>`;
  if (s.players.length < 1) h += `<p class="warn">Aggiungi almeno un giocatore.</p>`;
  if (s.phrases.length < cap) h += `<p class="warn">Servono almeno ${cap} frasi per riempire una cartella ${s.size}×${s.size}.</p>`;
  else if (s.phrases.length < cap + 3 && s.players.length > 1) h += `<p class="muted">Con così poche frasi in più le cartelle saranno quasi uguali: aggiungetene qualcuna per renderle diverse.</p>`;
  $("s-check").innerHTML = h;
  return s.players.length >= 1 && s.phrases.length >= cap;
}
function bindSetup() {
  ["s-title", "s-phrases", "s-players", "s-size"].forEach(id => $(id).addEventListener("input", checkSetup));
  checkSetup();
  $("s-save").addEventListener("click", () => setDoc(gRef, { ...readSetup(), phase: "setup" }, { merge: true }).then(() => toast("Bozza salvata"), fail));
  $("s-lock").addEventListener("click", async () => {
    if (!checkSetup()) return toast("Sistema prima gli avvisi");
    const b = $("s-lock");
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Sicuro? Poi non si cambia più"; return; }
    try {
      await clearSub();
      const g = readSetup();
      await setDoc(gRef, { ...g, phase: "play", result: dealCards(g), lockedAt: serverTimestamp() });
      tab = "cartelle"; toast("Cartelle distribuite!");
    } catch (e) { fail(e); }
  });
}

// ----- scelta giocatore -----
function pickHTML() {
  return `<h2>Chi sei?</h2><p class="muted">Scegli il tuo nome. Su questo telefono resterai tu finché non premi "cambia".</p>
  <div class="chips">${game.players.map((p, i) => `<button class="ghost" data-me="${i}">${esc(p)}</button>`).join("")}</div>
  ${game.phase === "play" ? `<p class="muted">Puoi anche solo guardare e segnare le frasi senza sceglierti.</p>` : ""}`;
}
function bindPick() { $("app").querySelectorAll("[data-me]").forEach(b => b.addEventListener("click", () => setMe(+b.dataset.me))); }

// ----- partita -----
function ownersOf(f) { const c = game.result?.cards || {}; return game.players.filter((_, p) => (c[p] || []).includes(+f)); }
const pickBar = () => me === null ? `<p class="muted">Chi sei? Così la tua cartella va in cima (puoi anche solo guardare e segnare).</p><div class="chips">${game.players.map((p, i) => `<button class="ghost small" data-me="${i}">${esc(p)}</button>`).join("")}</div>` : "";
function phrasesHTML() {
  const order = game.phrases.map((f, i) => i);
  return `${pickBar()}
  <h2>L'ha detta?</h2><p class="muted">Premi quando la dice. Ogni volta conta, anche se la ripete.</p>
  <div class="list">${order.map(i => {
    const n = nSaid(i), own = ownersOf(i), mine = me !== null && own.includes(game.players[me]);
    return `<div class="item ${n ? "said" : ""}"><div class="txt"><b>${esc(game.phrases[i])}</b>
      <span class="sub">${own.length ? "Di " + own.map(esc).join(", ") : "Di nessuno"}${mine ? " · è tua!" : ""}</span></div>
      <div class="count" aria-label="Detta ${n} volte">${n}</div>
      <button class="ghost small" data-minus="${i}" ${n ? "" : "disabled"} aria-label="Togli uno">−1</button>
      <button data-plus="${i}">Detta!</button></div>`;
  }).join("")}</div>`;
}
function cardHTML(p) {
  const cells = game.result?.cards?.[p] || [], st = cardStats(cells), n = game.size;
  return `<div class="card ${p === me ? "mine" : ""}">
    <h3><span>${esc(game.players[p])}</span>${st.full ? `<span class="badge">CARTELLA PIENA</span>` : st.bingo ? `<span class="badge">BINGO${st.bingo > 1 ? " ×" + st.bingo : ""}</span>` : ""}</h3>
    <div class="sub muted">${st.points} punti · ${st.marked}/${cells.length} caselle</div>
    <div class="grid" style="grid-template-columns:repeat(${n},minmax(0,1fr))">${cells.map((f, i) => f < 0
      ? `<div class="cell empty">vuota</div>`
      : `<div class="cell ${st.on[i] ? "on" : ""}" data-n="${st.on[i] ? "×" + nSaid(f) : ""}">${esc(game.phrases[f])}</div>`).join("")}</div></div>`;
}
function cardsHTML() {
  const ps = game.players.map((_, p) => ({ p, ...cardStats(game.result?.cards?.[p] || []) }));
  const rank = ps.slice().sort((a, b) => (b.full - a.full) || (b.bingo - a.bingo) || (b.points - a.points) || (b.marked - a.marked));
  const order = me !== null ? [me, ...game.players.map((_, i) => i).filter(i => i !== me)] : game.players.map((_, i) => i);
  return `${pickBar()}<h2>Classifica</h2>
  <div class="scroll"><table><thead><tr><th>#</th><th>Giocatore</th><th>Bingo</th><th>Punti</th><th>Caselle</th></tr></thead><tbody>
  ${rank.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(game.players[r.p])}${r.full ? " 🏆" : ""}</td><td>${r.bingo}</td><td>${r.points}</td><td>${r.marked}/${S()}</td></tr>`).join("")}
  </tbody></table></div>
  <p class="muted">Bingo = riga, colonna o diagonale completa. Punti = quante volte ha detto le frasi della tua cartella.</p>
  <h2>Cartelle</h2><div class="cards">${order.map(cardHTML).join("")}</div>`;
}
function bindPlay() {
  bindPick();
  $("app").querySelectorAll("[data-plus]").forEach(b => b.addEventListener("click", () => {
    const f = b.dataset.plus;
    setDoc(doc(marksCol, "f" + f), { n: increment(1), lastAt: serverTimestamp() }, { merge: true })
      .then(() => toast("Segnata: " + game.phrases[f]), fail);
  }));
  $("app").querySelectorAll("[data-minus]").forEach(b => b.addEventListener("click", () => {
    const f = b.dataset.minus; if (nSaid(f) <= 0) return;
    setDoc(doc(marksCol, "f" + f), { n: increment(-1) }, { merge: true }).catch(fail);
  }));
}

// ----- opzioni / reset -----
async function clearSub() {
  for (const col of [marksCol]) {
    const s = await getDocs(col);
    await Promise.all(s.docs.map(d => deleteDoc(d.ref)));
  }
}
function renderFoot() {
  const f = $("foot");
  if (f.dataset.k === (game?.phase || "new")) return;
  f.dataset.k = game?.phase || "new";
  if (!game || game.phase === "setup") { f.innerHTML = `<p class="muted">Partita: ${esc(G)}. Per una partita separata aggiungi <b>?g=nome</b> al link.</p>`; return; }
  f.innerHTML = `<details><summary>Opzioni</summary>
    <p class="muted">Ricominciare cancella cartelle e frasi segnate per tutti e torna al setup (frasi e giocatori restano, così li potete modificare).</p>
    <label for="r-word">Scrivi RESET per confermare</label>
    <div class="row"><input id="r-word" autocomplete="off"><button class="ghost" id="r-go">Ricomincia da capo</button></div>
    ${game.phase === "play" ? `<p class="muted" style="margin-top:16px">Azzera solo le frasi segnate (le cartelle restano):</p><button class="ghost" id="r-marks">Azzera segni</button>` : ""}
  </details>`;
  $("r-go").addEventListener("click", async () => {
    if ($("r-word").value.trim().toUpperCase() !== "RESET") return toast("Scrivi RESET per confermare");
    try { await clearSub(); await updateDoc(gRef, { phase: "setup", result: null }); toast("Si ricomincia"); } catch (e) { fail(e); }
  });
  $("r-marks")?.addEventListener("click", async () => {
    const b = $("r-marks");
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Sicuro? Tocca di nuovo"; return; }
    try { const s = await getDocs(marksCol); await Promise.all(s.docs.map(d => deleteDoc(d.ref))); toast("Segni azzerati"); b.textContent = "Azzera segni"; delete b.dataset.sure; } catch (e) { fail(e); }
  });
}
