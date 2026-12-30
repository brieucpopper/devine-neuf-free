/* Devine Neuf — jeu de soirée trivia, 100 % hors-ligne, sans dépendance.
   Principe : une équipe devine à voix haute, l'équipe adverse coche les réponses citées
   sur l'écran (liste de 9 réponses + bombe éventuelle) pendant 60 secondes.
   Bonus par équipe, une fois chacun par partie : x2, +2, change. */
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
const BONUS_DEFS = [
  { id: "x2",     label: "x2",     name: "Points doublés",      sub: "bombe incluse" },
  { id: "plus2",  label: "+2",     name: "+2 par réponse",      sub: "bombe inchangée" },
  { id: "change", label: "change", name: "Changer de question", sub: "chrono à 60 s" },
];
const newBonuses = () => ({ x2: true, plus2: true, change: true });

const QUESTIONS = (window.DEVINE_NEUF_QUESTIONS || []).filter((q) =>
  q && q.question && Array.isArray(q.reponses) &&
  q.reponses.filter((r) => r && typeof r.texte === "string" && [1, 2, 5].includes(r.points)).length >= 9);

/* ---------------- utilitaires ---------------- */
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const displayQuestion = (q) => String(q).replace(/^Cite\b/i, "Citez");

const save = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/* ---------------- état ---------------- */
const S = {
  screen: "home",
  teamCount: 2,
  rounds: 5,
  teams: [],        // {name, color, score, bonuses:{x2, plus2, change}}
  round: 0,
  turnIndex: 0,
  deck: [],         // questions mélangées
  turn: null,       // voir nextTurn()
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
        <li>💣 Parfois, une <b>bombe</b> se cache en bas de la liste : si l'adversaire la coche, c'est <b>${BOMB_POINTS} pts</b>.</li>
        <li>🎁 Chaque équipe dispose de <b>3 bonus</b>, chacun utilisable <b>une seule fois par partie</b>, proposés à l'apparition de chaque question : <b>x2</b> (toutes les cartes doublées, bombe incluse), <b>+2</b> (chaque réponse gagne 2 pts, la bombe reste à ${BOMB_POINTS}), <b>change</b> (nouvelle question, chrono remis à 60 s).</li>
        <li>On sélectionne un bonus puis on <b>confirme</b> : x2, +2 ou aucun bonus lancent le chrono ; avec change, la question change et on peut encore choisir x2, +2 (ou rien). <b>Jamais x2 et +2 sur la même question.</b></li>
        <li>Quand le temps est écoulé, on reste sur l'écran : on peut encore <b>cocher ou décocher</b>, puis valider avec <b>⏭</b>. Le bouton <b>⏭</b> permet aussi de valider avant la fin du chrono.</li>
        <li>Après chaque manche, <b>tableau des scores</b> ; après ${"<span id=\"r-n\"></span>"} manches, l'équipe en tête gagne 🏆.</li>
      </ol>
      <div class="legend"><span>commune : 1 pt</span><span>moyenne : 2 pts</span><span>rare : 5 pts</span><span>💣 bombe : ${BOMB_POINTS} pts</span></div>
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
    S.teams = [1, 2, 3, 4].map((i) => ({ name: "Équipe " + i, color: TEAM_COLORS[i - 1], score: 0, bonuses: newBonuses() }));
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
  S.teams.slice(0, S.teamCount).forEach((t) => { t.score = 0; t.bonuses = newBonuses(); });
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

// Prépare la question d'un tour : 9 réponses tirées parmi les 12, en ordre alphabétique,
// + la bombe éventuelle. Remet le chrono à 60 s.
function setupTurnQuestion(t, q) {
  const picked = shuffle(q.reponses).slice(0, 9);
  t.q = q;
  t.items = picked
    .map((r) => ({ texte: r.texte, points: r.points, selected: false }))
    .sort((a, b) => a.texte.localeCompare(b.texte, "fr", { sensitivity: "base" }));
  t.bomb = q.bombe ? { texte: q.bombe, points: BOMB_POINTS, selected: false } : null;
  t.timeLeft = TURN_SECONDS;
  t.timeUp = false;
}

function nextTurn() {
  const q = S.deck.shift() || shuffle(QUESTIONS)[0];
  S.turn = {
    teamIdx: S.turnIndex,
    q: null, items: [], bomb: null,
    phase: "bonus",          // "bonus" : la question est révélée, on choisit un bonus ; "play" : chrono lancé
    selectedBonus: null,
    bonus: null,             // "x2" | "plus2" | null
    timeLeft: TURN_SECONDS, timeUp: false, over: false,
  };
  setupTurnQuestion(S.turn, q);
  S.screen = "handoff";
  render();
}

function computeTurnPoints(t) {
  let pts = t.items.reduce((s, it) => s + (it.selected ? it.points : 0), 0);
  if (t.bomb && t.bomb.selected) pts += t.bomb.points;
  return pts;
}

/* ---------------- bonus ---------------- */
// Appelé quand l'équipe adverse confirme son choix dans le panneau de bonus.
function confirmBonus() {
  const t = S.turn, team = S.teams[t.teamIdx];
  if (!t || t.phase !== "bonus") return;
  const sel = t.selectedBonus;

  if (sel === "change") {
    team.bonuses.change = false;
    t.selectedBonus = null;
    const q = S.deck.shift() || shuffle(QUESTIONS)[0];
    setupTurnQuestion(t, q);      // nouvelle question, chrono à 60 s, phase bonus conservée
    beep(440, 70, 0.07);
    render();
    return;
  }
  if (sel === "x2") {
    team.bonuses.x2 = false;
    t.items.forEach((it) => { it.points *= 2; });
    if (t.bomb) t.bomb.points *= 2;   // x2 s'applique aussi à la bombe (-5 → -10)
    t.bonus = "x2";
  } else if (sel === "plus2") {
    team.bonuses.plus2 = false;
    t.items.forEach((it) => { it.points += 2; });   // +2 sur chaque carte réponse, pas sur la bombe
    t.bonus = "plus2";
  }
  t.phase = "play";           // lance le chrono (render → screenPlay démarre le timer)
  t.selectedBonus = null;
  render();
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
  const isBonus = t.phase === "bonus";
  const el = document.createElement("div");
  el.className = "screen play" + (isBonus ? " bonus-phase" : "");

  const bonusTag = t.bonus ? `<span class="tag">Bonus ${t.bonus === "x2" ? "x2" : "+2"}</span>` : "";

  const rowsHtml = t.items.map((it, i) =>
    `<button type="button" class="ans" data-i="${i}" aria-pressed="false"><span class="txt">${esc(it.texte)}</span><span class="pts">${it.points}</span></button>`
  ).join("");
  const bombHtml = t.bomb
    ? `<button type="button" class="ans bomb" data-i="b" aria-pressed="false"><span class="bomb-ico" aria-hidden="true">💣</span><span class="txt">${esc(t.bomb.texte)}</span><span class="pts">${t.bomb.points}</span></button>`
    : "";

  // Phase bonus : les 3 boutons remplacent la liste des réponses sous la question.
  const bonusPanel = isBonus ? `
      <div class="bonus-panel" id="bonus-panel">
        <p class="bonus-title">Choisis un bonus pour <b>${esc(team.name)}</b></p>
        <p class="bonus-note">un seul par question · chaque bonus une seule fois par partie</p>
        <div class="bonus-list" role="group" aria-label="Bonus">
          ${BONUS_DEFS.map((b) => {
            const ok = team.bonuses[b.id];
            const sel = t.selectedBonus === b.id;
            return `<button type="button" class="bonus-btn${sel ? " sel" : ""}" data-b="${b.id}" aria-pressed="${sel}" ${ok ? "" : "disabled"}>
              <span class="bonus-big">${b.label}</span>
              <span class="bonus-name">${b.name}</span>
              <span class="bonus-sub">${ok ? b.sub : "déjà utilisé"}</span>
            </button>`;
          }).join("")}
        </div>
      </div>` : `<div class="answers" id="answers">${rowsHtml}${bombHtml}</div>`;

  let footHtml;
  if (isBonus) {
    const sel = t.selectedBonus;
    const label = sel === "x2" ? "Valider x2 — lancer le chrono ▶"
      : sel === "plus2" ? "Valider +2 — lancer le chrono ▶"
      : sel === "change" ? "Valider change — nouvelle question ▶"
      : "Sans bonus — lancer le chrono ▶";
    footHtml = `<div class="play-foot stretch"><button class="primary menu-btn" id="confirm">${label}</button></div>`;
  } else {
    footHtml = `<div class="play-foot"><button class="next-btn" id="next" aria-label="Valider le tour" title="Valider le tour">${NEXT_SVG}</button></div>`;
  }

  el.innerHTML = `
    <div class="topbar">
      <button class="home-btn" id="btn-home" aria-label="Quitter la partie">${HOME_SVG}</button>
      <div class="banner">${esc(team.name)}</div>
      <span></span>
    </div>
    <div class="board" id="board">
      <div class="q-block">
        <h2 class="question" id="qtext">${esc(displayQuestion(t.q.question))}</h2>
        ${bonusTag}
      </div>
      <div class="timer-row">
        <span class="timer-num" id="timer">${Math.ceil(t.timeLeft)}</span>
        <div class="timerbar" id="timerbar"><i id="timerfill"></i></div>
      </div>
      <div class="timeup-note">⏰ Temps écoulé ! Cochez ou décochez encore, puis validez avec ⏭</div>
      ${bonusPanel}
    </div>
    ${footHtml}`;

  el.querySelector("#btn-home").onclick = () => {
    if (window.confirm("Quitter la partie en cours ?")) { stopTimer(); S.screen = "home"; render(); }
  };

  /* ----- phase bonus : sélection d'un bonus puis confirmation ----- */
  if (isBonus) {
    el.querySelectorAll(".bonus-btn").forEach((b) => {
      b.onclick = () => {
        if (b.disabled) return;
        t.selectedBonus = t.selectedBonus === b.dataset.b ? null : b.dataset.b;
        beep(520, 40, 0.05);
        render();
      };
    });
    el.querySelector("#confirm").onclick = confirmBonus;
    return el;
  }

  /* ----- phase de jeu : liste cliquable + chrono ----- */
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
  if (!t || t.over || t.phase !== "play") return;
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
  const bonusTag = t.bonus ? `<span class="tag self-center">Bonus ${t.bonus === "x2" ? "x2 — bombe incluse" : "+2 — réponses seulement"}</span>` : "";

  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    ${banner(team.name)}
    ${bonusTag}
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
function sortedTeams() { return S.teams.slice(0, S.teamCount).sort((a, b) => b.score - a.score); }

function rankRow(t, i, final, maxPts) {
  const medals = ["🥇", "🥈", "🥉", "4️⃣"];
  const pct = Math.max(0, t.score) / maxPts * 100;
  return `<div class="rank-row${i === 0 ? " leader" : ""}">
    <span class="rank-badge">${final ? medals[i] : i + 1}</span>
    <div class="rank-main">
      <div class="rank-line">
        <span class="team-dot" style="background:${t.color}"></span>
        <span class="rank-name">${esc(t.name)}</span>
        ${i === 0 ? `<span class="crown" aria-hidden="true">👑</span>` : ""}
      </div>
      <div class="rank-bar"><i style="width:${pct}%; background:${t.color}"></i></div>
    </div>
    <span class="rank-pts">${t.score}<small> pts</small></span>
  </div>`;
}

function rankRows(final) {
  const sorted = sortedTeams();
  const maxPts = Math.max(1, ...sorted.map((t) => t.score));
  return sorted.map((t, i) => rankRow(t, i, final, maxPts)).join("");
}

function screenScores() {
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    ${banner("Scores")}
    <p class="center muted">Après la manche ${S.round + 1} / ${S.rounds}</p>
    <div class="card rank-card">${rankRows(false)}</div>
    <button class="primary menu-btn" id="btn-next">Manche suivante ▶</button>`;
  el.querySelector("#btn-next").onclick = () => { S.round++; S.turnIndex = 0; nextTurn(); };
  return el;
}

function screenFinal() {
  const sorted = sortedTeams();
  const maxPts = Math.max(1, ...sorted.map((t) => t.score));
  // Ordre visuel du podium : 2e à gauche, 1er au centre, 3e à droite.
  const podium = [[1, "🥈", "p2"], [0, "🥇", "p1"], [2, "🥉", "p3"]].filter(([i]) => sorted[i]).map(([i, medal, cls]) => {
    const t = sorted[i];
    return `<div class="pcol ${cls}">
      <div class="pmedal">${medal}</div>
      <div class="pname">${esc(t.name)}</div>
      <div class="pblock" style="--c:${t.color}"><span class="n">${t.score}</span><span class="u">pts</span></div>
    </div>`;
  }).join("");

  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    <div class="champ">
      <div class="cup">🏆</div>
      <div class="champ-name">${esc(sorted[0].name)} remporte la partie !</div>
    </div>
    <div class="podium-stage">${podium}</div>
    ${sorted.length > 3 ? `<div class="card rank-card">${rankRow(sorted[3], 3, true, maxPts)}</div>` : ""}
    <button class="primary menu-btn" id="btn-again">Rejouer</button>
    <button class="ghost menu-btn" id="btn-home">Accueil</button>`;
  el.querySelector("#btn-again").onclick = () => { S.screen = "setup"; render(); };
  el.querySelector("#btn-home").onclick = () => { S.screen = "home"; render(); };
  return el;
}

function saveScores() {
  const best = save.get("dn_best", null);
  const top = sortedTeams()[0];
  if (!best || top.score > best.score) save.set("dn_best", { name: top.name, score: top.score });
}

/* ---------------- démarrage ---------------- */
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
render();
