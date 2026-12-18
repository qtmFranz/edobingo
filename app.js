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
const bidsCol = collection(gRef, "bids");
const marksCol = collection(gRef, "marks");

let game = null, gameLoaded = false;
let bids = {};   // "p0" -> {bids:{fIdx:amount}, done, at}
let marks = {};  // "f3" -> {n, lastAt}
let myDraft = null; // puntate locali in modifica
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
  budget: 100,
  size: 3,
  copies: 2,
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

onSnapshot(bidsCol, s => {
  bids = {}; s.forEach(d => bids[d.id] = d.data());
  render(true);
}, fail);

onSnapshot(marksCol, s => {
  marks = {}; s.forEach(d => marks[d.id] = d.data());
  render(true);
}, fail);

// ---------- utilità ----------
const nSaid = f => Math.max(0, marks["f" + f]?.n || 0);
const S = () => game.size * game.size;
const ms = t => t?.toMillis ? t.toMillis() : (typeof t === "number" ? t : Infinity);

function seeded(str) { // mulberry32 da hash della stringa
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = h << 13 | h >>> 19; }
  return () => { h |= 0; h = h + 0x6D2B79F5 | 0; let t = Math.imul(h ^ h >>> 15, 1 | h); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function shuffle(arr, rnd) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// Asta a buste chiuse: le puntate più alte vincono per prime.
// Ogni frase va al massimo a `copies` giocatori, ogni giocatore vince al massimo size² frasi.
function resolveAuction() {
  const cap = S(), K = game.copies, all = [];
  game.players.forEach((_, p) => {
    const b = bids["p" + p]; if (!b || !b.done) return;
    for (const [f, a] of Object.entries(b.bids || {})) if (a > 0 && +f < game.phrases.length) all.push({ p, f: +f, a, at: ms(b.at) });
  });
  all.sort((x, y) => y.a - x.a || x.at - y.at || x.p - y.p);
  const owners = {}, won = game.players.map(() => []);
  for (const x of all) {
    const o = owners[x.f] ||= [];
    if (o.length < K && won[x.p].length < cap) { o.push({ p: x.p, a: x.a }); won[x.p].push(x.f); }
  }
  const cards = {};
  won.forEach((w, p) => {
    const cells = w.slice(); while (cells.length < cap) cells.push(-1);
    cards[p] = shuffle(cells, seeded(game.title + "|" + game.players[p] + "|" + p));
  });
  return { owners, cards };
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

function setMe(p) { me = p; try { p === null ? localStorage.removeItem(LS) : localStorage.setItem(LS, String(p)); } catch { } myDraft = null; renderedKey = ""; render(); }

// ---------- render ----------
function render(dataOnly = false) {
  if (!gameLoaded) return;
  const app = $("app");
  if (!game) { $("title").textContent = "Edobingo"; $("phase").textContent = "Nuova partita"; $("tabs").innerHTML = ""; $("who").innerHTML = ""; if (renderedKey !== "new") { renderedKey = "new"; app.innerHTML = setupHTML(DEFAULT); bindSetup(); } renderFoot(); return; }

  $("title").textContent = game.title || "Edobingo";
  $("phase").textContent = { setup: "Fase 1 di 3: setup delle frasi", auction: "Fase 2 di 3: asta a buste chiuse", play: "Fase 3 di 3: si gioca!" }[game.phase] || "";
  if (me !== null && !(me < game.players.length)) me = null;
  $("who").innerHTML = me !== null && game.phase !== "setup" ? `Sei <b>${esc(game.players[me])}</b> <button class="ghost small" id="chg">cambia</button>` : "";
  $("chg")?.addEventListener("click", () => setMe(null));

  const tabs = game.phase === "play" ? [["frasi", "Frasi"], ["cartelle", "Cartelle"], ["asta", "Risultati asta"]] : [];
  if (tabs.length && !tabs.some(t => t[0] === tab)) tab = "frasi";
  $("tabs").innerHTML = tabs.map(([k, l]) => `<button class="${k === tab ? "on" : ""}" data-tab="${k}">${l}</button>`).join("");
  $("tabs").querySelectorAll("button").forEach(b => b.addEventListener("click", () => { tab = b.dataset.tab; render(); }));

  const key = game.phase + "|" + me + "|" + tab;
  if (game.phase === "setup") {
    // non ridisegnare il form mentre qualcuno scrive
    if (renderedKey !== key) { app.innerHTML = setupHTML(game); bindSetup(); }
  } else if (game.phase === "auction") {
    if (me === null) app.innerHTML = pickHTML();
    else if (renderedKey !== key) { app.innerHTML = auctionHTML(); bindAuction(); }
    if (me === null) bindPick();
    updateAuctionStatus();
  } else if (game.phase === "play") {
    app.innerHTML = tab === "cartelle" ? cardsHTML() : tab === "asta" ? resultsHTML() : phrasesHTML();
    bindPlay();
  }
  renderedKey = key;
  renderFoot();
}

// ----- setup -----
function setupHTML(g) {
  return `
  <h2>Prepara la partita</h2>
  <p class="muted">Scrivete le frasi tipiche, una per riga, e i nomi dei giocatori. Quando bloccate, frasi e giocatori non si possono più cambiare.</p>
  <label for="s-title">Nome della partita</label>
  <input id="s-title" value="${esc(g.title)}" maxlength="60">
  <div class="row">
    <div><label for="s-phrases">Frasi (una per riga)</label><textarea id="s-phrases" placeholder="Raga io stasera non bevo&#10;Ve l'avevo detto&#10;…">${esc(g.phrases.join("\n"))}</textarea></div>
    <div><label for="s-players">Giocatori (uno per riga)</label><textarea id="s-players" placeholder="Francesco&#10;…">${esc(g.players.join("\n"))}</textarea></div>
  </div>
  <div class="row">
    <div><label for="s-budget">Crediti a testa</label><input id="s-budget" type="number" min="1" max="10000" value="${esc(g.budget)}"></div>
    <div><label for="s-size">Cartella</label><select id="s-size">${[3, 4, 5].map(n => `<option value="${n}" ${n === +g.size ? "selected" : ""}>${n} × ${n}</option>`).join("")}</select></div>
    <div><label for="s-copies">Max cartelle per frase</label><input id="s-copies" type="number" min="1" max="20" value="${esc(g.copies)}"></div>
  </div>
  <div id="s-check"></div>
  <div class="row" style="margin-top:16px">
    <button class="ghost" id="s-save">Salva bozza</button>
    <button id="s-lock">Blocca tutto e apri l'asta</button>
  </div>`;
}
function readSetup() {
  const lines = id => [...new Set($(id).value.split("\n").map(s => s.trim()).filter(Boolean))];
  return {
    title: $("s-title").value.trim() || "Edobingo",
    phrases: lines("s-phrases").slice(0, 200),
    players: lines("s-players").slice(0, 40),
    budget: Math.max(1, Math.floor(+$("s-budget").value || 100)),
    size: +$("s-size").value || 3,
    copies: Math.max(1, Math.floor(+$("s-copies").value || 1)),
  };
}
function checkSetup() {
  const s = readSetup(), need = s.players.length * s.size * s.size, have = s.phrases.length * s.copies;
  let h = `<p class="muted">${s.phrases.length} frasi, ${s.players.length} giocatori, ${need} caselle in tutto, ${have} posti disponibili (frasi × max cartelle).</p>`;
  if (s.players.length < 2) h += `<p class="warn">Servono almeno 2 giocatori.</p>`;
  if (s.phrases.length < s.size * s.size) h += `<p class="warn">Servono almeno ${s.size * s.size} frasi per riempire una cartella.</p>`;
  else if (have < need) h += `<p class="warn">Non ci sono abbastanza posti per riempire tutte le cartelle: aggiungete frasi o alzate "max cartelle per frase". Si può giocare lo stesso, qualche casella resterà vuota.</p>`;
  $("s-check").innerHTML = h;
  return s.players.length >= 2 && s.phrases.length >= s.size * s.size;
}
function bindSetup() {
  ["s-title", "s-phrases", "s-players", "s-budget", "s-size", "s-copies"].forEach(id => $(id).addEventListener("input", checkSetup));
  checkSetup();
  $("s-save").addEventListener("click", () => setDoc(gRef, { ...readSetup(), phase: "setup" }, { merge: true }).then(() => toast("Bozza salvata"), fail));
  $("s-lock").addEventListener("click", async () => {
    if (!checkSetup()) return toast("Sistema prima gli avvisi");
    const b = $("s-lock");
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Sicuro? Poi non si cambia più"; return; }
    try {
      await clearSub();
      await setDoc(gRef, { ...readSetup(), phase: "auction", result: null, lockedAt: serverTimestamp() });
      toast("Frasi bloccate, asta aperta!");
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

// ----- asta -----
function draft() {
  if (!myDraft) { const b = bids["p" + me]; myDraft = { ...(b?.bids || {}) }; }
  return myDraft;
}
const spent = () => Object.values(draft()).reduce((s, a) => s + (+a || 0), 0);
function auctionHTML() {
  const d = draft();
  return `
  <div id="a-status"></div>
  <div class="budget">
    <div><span class="muted">Crediti rimasti</span><div class="big" id="a-left"></div></div>
    <button id="a-send">Consegna puntate</button>
  </div>
  <p class="muted">Metti crediti sulle frasi che secondo te dirà di più. Le puntate degli altri restano nascoste fino alla chiusura. Ogni frase va ai ${game.copies} che puntano di più, e vinci al massimo ${S()} frasi. A parità vince chi ha consegnato prima. Puoi riconsegnare finché l'asta è aperta.</p>
  <div class="list">${game.phrases.map((f, i) => `
    <div class="item"><div class="txt"><b>${esc(f)}</b></div>
    <input type="number" inputmode="numeric" min="0" step="1" data-f="${i}" aria-label="Puntata su ${esc(f)}" value="${d[i] ? esc(d[i]) : ""}" placeholder="0"></div>`).join("")}
  </div>
  <h2>Chiusura</h2>
  <p class="muted">Quando hanno consegnato tutti, chiunque può chiudere l'asta: vengono assegnate le frasi e create le cartelle.</p>
  <button class="ghost" id="a-close">Chiudi asta e crea le cartelle</button>`;
}
function updateLeft() {
  const left = game.budget - spent(), el = $("a-left"); if (!el) return;
  el.textContent = left; el.style.color = left < 0 ? "var(--pink)" : "";
  $("a-send").disabled = left < 0;
}
function bindAuction() {
  updateLeft();
  $("app").querySelectorAll("input[data-f]").forEach(inp => inp.addEventListener("input", () => {
    const v = Math.max(0, Math.floor(+inp.value || 0)); const d = draft();
    if (v) d[inp.dataset.f] = v; else delete d[inp.dataset.f];
    updateLeft();
  }));
  $("a-send").addEventListener("click", () => {
    if (spent() > game.budget) return toast("Hai superato il budget");
    setDoc(doc(bidsCol, "p" + me), { bids: draft(), done: true, at: serverTimestamp() }).then(() => toast("Puntate consegnate"), fail);
  });
  $("a-close").addEventListener("click", closeAuction);
}
function updateAuctionStatus() {
  const el = $("a-status"); if (!el && me !== null) return;
  const done = game.players.map((_, i) => !!bids["p" + i]?.done);
  const h = `<h2>Chi ha consegnato</h2><div class="chips">${game.players.map((p, i) => `<span class="chip ${done[i] ? "done" : ""}">${done[i] ? "✓ " : ""}${esc(p)}</span>`).join("")}</div>`;
  if (el) el.innerHTML = h;
  else $("app").insertAdjacentHTML("beforeend", h);
}
async function closeAuction() {
  const b = $("a-close"), missing = game.players.filter((_, i) => !bids["p" + i]?.done);
  if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = missing.length ? `Mancano ${missing.length} (${missing.join(", ")}). Chiudo lo stesso?` : "Sicuro? Si chiude per tutti"; return; }
  try {
    await updateDoc(gRef, { phase: "play", result: resolveAuction(), closedAt: serverTimestamp() });
    tab = "cartelle"; toast("Asta chiusa, ecco le cartelle!");
  } catch (e) { fail(e); }
}

// ----- partita -----
function ownersOf(f) { return (game.result?.owners?.[f] || []).map(o => game.players[o.p]).filter(Boolean); }
function phrasesHTML() {
  const order = game.phrases.map((f, i) => i);
  return `${me === null ? `<p class="muted">Non hai scelto chi sei (puoi anche solo segnare):</p><div class="chips">${game.players.map((p, i) => `<button class="ghost small" data-me="${i}">${esc(p)}</button>`).join("")}</div>` : ""}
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
  return `<h2>Classifica</h2>
  <div class="scroll"><table><thead><tr><th>#</th><th>Giocatore</th><th>Bingo</th><th>Punti</th><th>Caselle</th></tr></thead><tbody>
  ${rank.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(game.players[r.p])}${r.full ? " 🏆" : ""}</td><td>${r.bingo}</td><td>${r.points}</td><td>${r.marked}/${S()}</td></tr>`).join("")}
  </tbody></table></div>
  <p class="muted">Bingo = riga, colonna o diagonale completa. Punti = quante volte ha detto le tue frasi.</p>
  <h2>Cartelle</h2><div class="cards">${order.map(cardHTML).join("")}</div>`;
}
function resultsHTML() {
  const spentBy = game.players.map(() => 0), wonBy = game.players.map(() => 0);
  Object.values(game.result?.owners || {}).forEach(os => os.forEach(o => { spentBy[o.p] += o.a; wonBy[o.p]++; }));
  return `<h2>Chi ha speso cosa</h2>
  <div class="scroll"><table><thead><tr><th>Giocatore</th><th>Frasi vinte</th><th>Crediti spesi</th></tr></thead><tbody>
  ${game.players.map((p, i) => `<tr><td>${esc(p)}</td><td>${wonBy[i]}</td><td>${spentBy[i]} / ${game.budget}</td></tr>`).join("")}
  </tbody></table></div>
  <h2>Frase per frase</h2>
  <div class="list">${game.phrases.map((f, i) => {
    const os = game.result?.owners?.[i] || [];
    const all = game.players.map((p, pi) => ({ p, a: +(bids["p" + pi]?.bids?.[i] || 0) })).filter(x => x.a > 0).sort((a, b) => b.a - a.a);
    return `<div class="item"><div class="txt"><b>${esc(f)}</b><span class="sub">${os.length ? "Vinta da " + os.map(o => `${esc(game.players[o.p])} (${o.a})`).join(", ") : "Nessun vincitore"}${all.length ? " · puntate: " + all.map(x => `${esc(x.p)} ${x.a}`).join(", ") : ""}</span></div></div>`;
  }).join("")}</div>`;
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
  for (const col of [bidsCol, marksCol]) {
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
    <p class="muted">Ricominciare cancella puntate e frasi segnate per tutti e torna al setup (frasi e giocatori restano, così li potete modificare).</p>
    <label for="r-word">Scrivi RESET per confermare</label>
    <div class="row"><input id="r-word" autocomplete="off"><button class="ghost" id="r-go">Ricomincia da capo</button></div>
    ${game.phase === "play" ? `<p class="muted" style="margin-top:16px">Azzera solo le frasi segnate (le cartelle restano):</p><button class="ghost" id="r-marks">Azzera segni</button>` : ""}
  </details>`;
  $("r-go").addEventListener("click", async () => {
    if ($("r-word").value.trim().toUpperCase() !== "RESET") return toast("Scrivi RESET per confermare");
    try { await clearSub(); await updateDoc(gRef, { phase: "setup", result: null }); myDraft = null; toast("Si ricomincia"); } catch (e) { fail(e); }
  });
  $("r-marks")?.addEventListener("click", async () => {
    const b = $("r-marks");
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Sicuro? Tocca di nuovo"; return; }
    try { const s = await getDocs(marksCol); await Promise.all(s.docs.map(d => deleteDoc(d.ref))); toast("Segni azzerati"); b.textContent = "Azzera segni"; delete b.dataset.sure; } catch (e) { fail(e); }
  });
}
