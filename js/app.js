/* Devine Neuf — jeu de soirée trivia, 100 % hors-ligne, sans dépendance.
   Principe : une équipe devine à voix haute, l'équipe adverse coche les réponses citées
   sur l'écran (liste de 9 réponses + bombe éventuelle) pendant 60 secondes. */
"use strict";

/* ---------------- données ---------------- */
const THEMES = {
  "geographie":       { label: "Géographie",        emoji: "🌍" },
  "histoire":         { label: "Histoire",          emoji: "🏛️" },
  "sport":            { label: "Sport",             emoji: "⚽" },
  "cinema":           { label: "Cinéma & séries",   emoji: "🎬" },
  "musique":          { label: "Musique",           emoji: "🎵" },
  "sciences":         { label: "Sciences & nature", emoji: "🔬" },
  "gastronomie":      { label: "Gastronomie",       emoji: "🍽️" },
  "marques":          { label: "Marques",           emoji: "🏷️" },
  "culture-generale": { label: "Culture générale",  emoji: "🎲" },
  "france":           { label: "France",            emoji: "🇫🇷" },
};
const TEAM_COLORS = ["#16c9b9", "#ffcb47", "#ff6b8b", "#6fc3ff"];
const TURN_SECONDS = 60;
const BOMB_POINTS = -5;
const HOME_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/></svg>`;
const NEXT_SVG = `<svg viewBox="0 0 44 24" fill="#fff"><path d="M4 3l14 9-14 9z"/><path d="M20 3l14 9-14 9z"/><rect x="36" y="3" width="4" height="18" rx="1.5"/></svg>`;

const QUESTIONS = (window.DEVINE_NEUF_QUESTIONS || []).filter((q) =>
  q && q.question && Array.isArray(q.reponses) &&
  q.reponses.filter((r) => r && typeof r.texte === "string" && [1, 2, 5].includes(r.points)).length >= 9);

/* ---------------- utilitaires ---------------- */
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const displayQuestion = (q) => String(q).replace(/^Cite\b/i, "Citez");
const plural = (n, s) => `${n} ${s}${n > 1 ? "s" : ""}`;

const save = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/* ---------------- état ---------------- */
const S = {
  screen: "home",
  teamCount: 2,
  rounds: 5,
  teams: [],        // {name, color, score}
  round: 0,
  turnIndex: 0,
  deck: [],         // questions mélangées
  turn: null,       // {teamIdx, q, items:[{texte, points, selected}], bomb:{texte, points, selected}|null, timeLeft, timeUp, over}
  lastTurn: null,
  timerId: null,
};

/* ---------------- rendu ---------------- */
function stopTimer() { if (S.timerId) { clearInterval(S.timerId); S.timerId = null; } }

function render() {
  stopTimer();
  const app = $("#app");
  app.innerHTML = "";
  const screens = {
    home: screenHome, rules: screenRules, setup: screenSetup, handoff: screenHandoff,
    play: screenPlay, result: screenResult, scores: screenScores, final: screenFinal,
  };
  app.appendChild(screens[S.screen]());
}

function beep(freq, ms = 80, vol = 0.1) {
  try {
    S.ac = S.ac || new (window.AudioContext || window.webkitAudioContext)();
    if (S.ac.state === "suspended") S.ac.resume();
    const o = S.ac.createOscillator(), g = S.ac.createGain();
    o.frequency.value = freq; o.type = "sine";
    g.gain.setValueAtTime(vol, S.ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, S.ac.currentTime + ms / 1000);
    o.connect(g).connect(S.ac.destination);
    o.start(); o.stop(S.ac.currentTime + ms / 1000);
  } catch {}
}

function banner(text) {
  return `<div class="topbar"><span></span><div class="banner">${esc(text)}</div><span></span></div>`;
}

/* ---------------- accueil ---------------- */
function screenHome() {
  const el = document.createElement("div");
  el.className = "screen";
  const best = save.get("dn_best", null);
  el.innerHTML = `
    <div class="logo">Devine <span class="nine">Neuf</span></div>
    <p class="tagline">Le quiz de soirée à deviner entre amis<br>9 réponses · 60 secondes · gare à la bombe 💣</p>
    <div class="stack grow">
      <button class="primary menu-btn" id="btn-play">Jouer</button>
      <button class="ghost menu-btn" id="btn-rules">Règles</button>
      ${best ? `<p class="center muted">Meilleur score : <b>${esc(best.name)}</b> — ${best.score} pts</p>` : ""}
    </div>
    <div class="badges">
      <span class="badge">📴 100 % hors-ligne</span><span class="badge">🚫 sans pub</span><span class="badge">🪶 ultra léger</span>
    </div>
    <footer class="center muted small">${QUESTIONS.length} questions · aucune connexion requise</footer>`;
  el.querySelector("#btn-play").onclick = () => { S.screen = "setup"; render(); };
  el.querySelector("#btn-rules").onclick = () => { S.screen = "rules"; render(); };
  return el;
}

/* ---------------- règles ---------------- */
function screenRules() {
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    ${banner("Règles")}
    <div class="card rules">
      <ol>
        <li>De <b>2 à 4 équipes</b> jouent à tour de rôle sur le même appareil.</li>
        <li><b>Une équipe devine à voix haute</b> ; l'équipe adverse tient l'appareil, lit la question et <b>coche les réponses</b> citées pendant <b>60 secondes</b>.</li>
        <li>Chaque réponse a une valeur selon sa rareté : <b>1 pt</b> (commune), <b>2 pts</b> (moyenne), <b>5 pts</b> (rare).</li>
        <li>💣 Parfois, une <b>bombe</b> se cache en bas de la liste : si l'équipe qui devine cite la réponse piège et que l'adversaire la coche, c'est <b>${BOMB_POINTS} pts</b> !</li>
        <li>Quand le temps est écoulé, on reste sur l'écran : on peut encore <b>cocher ou décocher</b>, puis valider avec <b>⏭</b>.</li>
        <li>Le bouton <b>⏭</b> permet aussi de valider avant la fin du chrono.</li>
        <li>Après chaque manche (toutes les équipes ont joué), un <b>tableau des scores</b> récapitule les points ; après ${"<span id=\"r-n\"></span>"} manches, l'équipe en tête gagne 🏆.</li>
      </ol>
      <div class="legend"><span>⭐ commune : 1 pt</span><span>⭐⭐ moyenne : 2 pts</span><span>⭐⭐⭐ rare : 5 pts</span><span>💣 bombe : ${BOMB_POINTS} pts</span></div>
    </div>
    <button class="primary menu-btn" id="btn-back">Retour</button>`;
  el.querySelector("#r-n").textContent = S.rounds;
  el.querySelector("#btn-back").onclick = () => { S.screen = "home"; render(); };
  return el;
}

/* ---------------- réglage de la partie ---------------- */
function screenSetup() {
  const el = document.createElement("div");
  el.className = "screen";
  if (!S.teams.length) {
    S.teams = [1, 2, 3, 4].map((i) => ({ name: "Équipe " + i, color: TEAM_COLORS[i - 1], score: 0 }));
  }
  el.innerHTML = `
    ${banner("Nouvelle partie")}
    <div class="card stack">
      <div>
        <label class="label">Nombre d'équipes</label>
        <div class="seg" id="seg-teams"></div>
      </div>
      <div class="stack" id="teams-list"></div>
      <div>
        <label class="label">Manches (chaque équipe joue à chaque manche)</label>
        <div class="seg" id="seg-rounds"></div>
      </div>
    </div>
    ${QUESTIONS.length ? "" : `<p class="center muted">Aucune question chargée — vérifie js/questions.js</p>`}
    <button class="primary menu-btn" id="btn-start" ${QUESTIONS.length ? "" : "disabled"}>Commencer la partie</button>
    <button class="ghost menu-btn" id="btn-back">Retour</button>`;

  const drawSeg = (host, values, cur, cb) => {
    values.forEach((v) => {
      const b = document.createElement("button");
      b.textContent = v;
      if (v === cur) b.classList.add("on");
      b.onclick = () => { cb(v); render(); };
      host.appendChild(b);
    });
  };
  drawSeg(el.querySelector("#seg-teams"), [2, 3, 4], S.teamCount, (v) => { S.teamCount = v; });
  drawSeg(el.querySelector("#seg-rounds"), [3, 5, 7], S.rounds, (v) => { S.rounds = v; });

  const list = el.querySelector("#teams-list");
  for (let i = 0; i < S.teamCount; i++) {
    const row = document.createElement("div");
    row.className = "team-row";
    row.innerHTML = `<span class="team-dot" style="background:${S.teams[i].color}"></span>
      <input class="inp" type="text" maxlength="20" value="${esc(S.teams[i].name)}" aria-label="Nom de l'équipe ${i + 1}">`;
    row.querySelector("input").oninput = (e) => { S.teams[i].name = e.target.value.trim() || ("Équipe " + (i + 1)); };
    list.appendChild(row);
  }

  el.querySelector("#btn-start").onclick = startGame;
  el.querySelector("#btn-back").onclick = () => { S.screen = "home"; render(); };
  return el;
}

/* ---------------- tirage & tours ---------------- */
function startGame() {
  S.teams.slice(0, S.teamCount).forEach((t) => { t.score = 0; });
  S.round = 0; S.turnIndex = 0;
  buildDeck();
  nextTurn();
}

function buildDeck() {
  // Tirage équilibré : on mélange chaque thème puis on alterne les thèmes.
  const byTheme = {};
  Object.keys(THEMES).forEach((t) => {
    const qs = QUESTIONS.filter((q) => q.theme === t);
    if (qs.length) byTheme[t] = shuffle(qs);
  });
  const themeOrder = shuffle(Object.keys(byTheme));
  const deck = [];
  let more = true;
  while (more) {
    more = false;
    for (const t of themeOrder) {
      const q = byTheme[t].pop();
      if (q) { deck.push(q); more = true; }
    }
  }
  S.deck = shuffle(deck);
}

function nextTurn() {
  const q = S.deck.shift() || shuffle(QUESTIONS)[0];
  // 9 réponses tirées parmi les 12, affichées par ordre alphabétique (comme dans le jeu).
  const picked = shuffle(q.reponses).slice(0, 9);
  const items = picked
    .map((r) => ({ texte: r.texte, points: r.points, selected: false }))
    .sort((a, b) => a.texte.localeCompare(b.texte, "fr", { sensitivity: "base" }));
  S.turn = {
    teamIdx: S.turnIndex,
    q,
    items,
    bomb: q.bombe ? { texte: q.bombe, points: BOMB_POINTS, selected: false } : null,
    timeLeft: TURN_SECONDS,
    timeUp: false,
    over: false,
  };
  S.screen = "handoff";
  render();
}

function computeTurnPoints(t) {
  let pts = t.items.reduce((s, it) => s + (it.selected ? it.points : 0), 0);
  if (t.bomb && t.bomb.selected) pts += t.bomb.points;
  return pts;
}

/* ---------------- passation ---------------- */
function screenHandoff() {
  const team = S.teams[S.turn.teamIdx];
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    <div class="handoff">
      <span class="chip">Manche ${S.round + 1} / ${S.rounds}</span>
      <div class="muted">L'équipe qui devine</div>
      <div class="big-team">${esc(team.name)}</div>
      <p class="explain">Passe l'appareil à <span class="who">l'équipe adverse 🕵️</span><br>
        Elle lit la question à voix haute et coche les réponses que<br><b>${esc(team.name)}</b> cite à voix haute.</p>
      <button class="primary menu-btn" id="btn-go">C'est parti !</button>
    </div>`;
  el.querySelector("#btn-go").onclick = () => { S.screen = "play"; render(); };
  return el;
}

/* ---------------- écran de jeu ---------------- */
function screenPlay() {
  const t = S.turn, team = S.teams[t.teamIdx];
  const el = document.createElement("div");
  el.className = "screen play";

  const rowsHtml = t.items.map((it, i) =>
    `<button type="button" class="ans" data-i="${i}" aria-pressed="false"><span class="txt">${esc(it.texte)}</span><span class="pts">${it.points}</span></button>`
  ).join("");
  const bombHtml = t.bomb
    ? `<button type="button" class="ans bomb" data-i="b" aria-pressed="false"><span class="bomb-ico" aria-hidden="true">💣</span><span class="txt">${esc(t.bomb.texte)}</span><span class="pts">${t.bomb.points}</span></button>`
    : "";

  el.innerHTML = `
    <div class="topbar">
      <button class="home-btn" id="btn-home" aria-label="Quitter la partie">${HOME_SVG}</button>
      <div class="banner">${esc(team.name)}</div>
      <span></span>
    </div>
    <div class="board" id="board">
      <div class="q-block"><h2 class="question">${esc(displayQuestion(t.q.question))}</h2></div>
      <div class="timer-row">
        <span class="timer-num" id="timer">${Math.ceil(t.timeLeft)}</span>
        <div class="timerbar" id="timerbar"><i id="timerfill"></i></div>
      </div>
      <div class="timeup-note">⏰ Temps écoulé ! Cochez ou décochez encore, puis validez avec ⏭</div>
      <div class="answers" id="answers">${rowsHtml}${bombHtml}</div>
    </div>
    <div class="play-foot">
      <button class="next-btn" id="next" aria-label="Valider le tour" title="Valider le tour">${NEXT_SVG}</button>
    </div>`;

  const answers = el.querySelector("#answers");
  const nextBtn = el.querySelector("#next");
  const timerEl = el.querySelector("#timer");
  const timerBar = el.querySelector("#timerbar");
  const timerFill = el.querySelector("#timerfill");

  const syncRow = (btn, item) => {
    btn.classList.toggle("selected", item.selected);
    btn.setAttribute("aria-pressed", item.selected ? "true" : "false");
  };

  // L'équipe adverse coche / décoche les réponses : toujours actif, même temps écoulé.
  answers.addEventListener("click", (e) => {
    const btn = e.target.closest(".ans");
    if (!btn || t.over) return;
    const item = btn.dataset.i === "b" ? t.bomb : t.items[Number(btn.dataset.i)];
    if (!item) return;
    item.selected = !item.selected;
    syncRow(btn, item);
    beep(item.selected ? 520 : 392, 45, 0.05);
  });

  el.querySelector("#btn-home").onclick = () => {
    if (window.confirm("Quitter la partie en cours ?")) { stopTimer(); S.screen = "home"; render(); }
  };
  nextBtn.onclick = endTurn;

  const timeUpUi = () => {
    stopTimer();
    t.timeLeft = 0; t.timeUp = true;
    el.classList.add("timeup");
    timerEl.textContent = "0";
    timerEl.classList.remove("low");
    timerBar.classList.remove("low");
    timerFill.style.width = "0%";
    nextBtn.classList.add("ready");
  };

  if (t.timeUp || t.timeLeft <= 0) {
    timeUpUi();
  } else {
    t.deadline = Date.now() + t.timeLeft * 1000;
    let lastBeep = null;
    const tick = () => {
      if (t.over) return;
      t.timeLeft = Math.max(0, (t.deadline - Date.now()) / 1000);
      const left = Math.ceil(t.timeLeft);
      timerEl.textContent = left;
      timerFill.style.width = (t.timeLeft / TURN_SECONDS * 100) + "%";
      const low = t.timeLeft <= 10;
      timerEl.classList.toggle("low", low);
      timerBar.classList.toggle("low", low);
      if (low && left !== lastBeep && left > 0) { lastBeep = left; beep(880, 50, 0.06); }
      if (t.timeLeft <= 0) timeUpUi();
    };
    S.timerId = setInterval(tick, 100);
    tick();
  }
  return el;
}

/* ---------------- fin de tour ---------------- */
function endTurn() {
  const t = S.turn;
  if (!t || t.over) return;
  t.over = true;
  stopTimer();
  t.pts = computeTurnPoints(t);
  S.teams[t.teamIdx].score += t.pts;
  S.lastTurn = t;
  S.screen = "result";
  render();
}

function resultRow(item, isBomb) {
  return `<div class="ans ${item.selected ? "selected" : "off"}${isBomb ? " bomb" : ""}">
    ${isBomb ? `<span class="bomb-ico" aria-hidden="true">💣</span>` : ""}
    <span class="txt">${esc(item.texte)}</span><span class="pts">${item.points}</span></div>`;
}

function screenResult() {
  const t = S.lastTurn, team = S.teams[t.teamIdx];
  const rows = t.items.map((it) => resultRow(it, false)).join("") + (t.bomb ? resultRow(t.bomb, true) : "");
  const nextIdx = (t.teamIdx + 1) % S.teamCount;
  const roundOver = nextIdx === 0;
  const last = S.round === S.rounds - 1;
  const label = !roundOver ? "Équipe suivante ▶" : last ? "Résultats finaux 🏆" : "Tableau des scores ▶";

  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    ${banner(team.name)}
    <div class="result-total ${t.pts < 0 ? "neg" : ""}">${t.pts > 0 ? "+" : ""}${t.pts} pts</div>
    <div class="board result" id="board">
      <div class="answers">${rows}</div>
    </div>
    <button class="primary menu-btn" id="btn-next">${label}</button>`;

  el.querySelector("#btn-next").onclick = () => {
    if (!roundOver) {
      S.turnIndex = nextIdx;
      nextTurn();
    } else {
      S.turnIndex = 0;
      if (last) { saveScores(); S.screen = "final"; render(); }
      else { S.screen = "scores"; render(); }
    }
  };
  return el;
}

/* ---------------- scores & fin ---------------- */
function screenScores() {
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    ${banner("Scores")}
    <p class="center muted">Après la manche ${S.round + 1} / ${S.rounds}</p>
    <div class="card">${scoreTable(false)}</div>
    <button class="primary menu-btn" id="btn-next">Manche suivante ▶</button>`;
  el.querySelector("#btn-next").onclick = () => { S.round++; S.turnIndex = 0; nextTurn(); };
  return el;
}

function screenFinal() {
  const sorted = S.teams.slice(0, S.teamCount).sort((a, b) => b.score - a.score);
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    <div class="podium">
      <div class="cup">🏆</div>
      <div class="winner">${esc(sorted[0].name)} remporte la partie !</div>
      <div class="score">${plural(sorted[0].score, "point")}</div>
    </div>
    <div class="card">${scoreTable(true)}</div>
    <button class="primary menu-btn" id="btn-again">Rejouer</button>
    <button class="ghost menu-btn" id="btn-home">Accueil</button>`;
  el.querySelector("#btn-again").onclick = () => { S.screen = "setup"; render(); };
  el.querySelector("#btn-home").onclick = () => { S.screen = "home"; render(); };
  return el;
}

function scoreTable(final) {
  const sorted = S.teams.slice(0, S.teamCount).sort((a, b) => b.score - a.score);
  const medals = ["🥇", "🥈", "🥉", "4️⃣"];
  return `<table class="score-table"><tbody>${sorted.map((t, i) =>
    `<tr><td class="medal">${final ? medals[i] : ""}</td>
      <td><span class="team-dot" style="background:${t.color}"></span>${esc(t.name)}</td>
      <td class="pts">${plural(t.score, "point")}</td></tr>`).join("")}</tbody></table>`;
}

function saveScores() {
  const best = save.get("dn_best", null);
  const top = S.teams.slice(0, S.teamCount).sort((a, b) => b.score - a.score)[0];
  if (!best || top.score > best.score) save.set("dn_best", { name: top.name, score: top.score });
}

/* ---------------- démarrage ---------------- */
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
render();
