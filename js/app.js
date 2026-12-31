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
const SOLO_START = 60; // Mode solo : chrono global en secondes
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

// Normalisation d'une réponse tapée : minuscules, sans accents, sans ponctuation,
// apostrophes → espaces, articles/particules (le, la, les, l', un, une, du, de, des, d') retirés.
function normalizeAnswer(s) {
  return String(s).toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’'`´]/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\b(le|la|les|l|un|une|du|de|des|d)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

// Tolérance de faute de frappe par mot : 0 pour ≤ 4 lettres, 1 jusqu'à 9, 2 au-delà.
function wordTolerance(len) { return Math.min(2, Math.floor(len / 5)); }

// Un mot tapé correspond-il à un mot attendu (égalité ou petite faute de frappe) ?
function wordMatches(gWord, tWord) {
  if (!gWord || !tWord) return false;
  if (gWord === tWord) return true;
  const tol = wordTolerance(tWord.length);
  if (!tol) return false;
  return gWord.length >= Math.max(3, tWord.length - tol) && levenshtein(gWord, tWord) <= tol;
}

// Correspondance permissive :
//  - égalité (accents/casse/ponctuation/ articles ignorés) ou faute de frappe sur toute la réponse ;
//  - réponse en plusieurs mots : au moins un mot tapé correspond à un mot attendu
//    (ex. « Barack Obama » → « Obama »), à condition que ce mot pèse au moins 25 % du texte tapé ;
//  - réponse en un seul mot : il suffit qu'il corresponde à un mot de la réponse attendue
//    (ex. « Obama » pour « Barack Obama »).
function answerMatches(guess, target) {
  const g = normalizeAnswer(guess), t = normalizeAnswer(target);
  if (!g || !t) return false;
  if (g === t) return true;
  const tol = wordTolerance(t.length);
  if (tol && g.length >= Math.max(3, t.length - tol) && levenshtein(g, t) <= tol) return true;
  const gw = g.split(" "), tw = t.split(" ");
  if (gw.length === 1) return tw.some((w) => wordMatches(gw[0], w));
  const total = g.replace(/ /g, "").length;
  return gw.some((w) => w.length >= 3 && w.length >= 0.25 * total && tw.some((x) => wordMatches(w, x)));
}

const save = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/* ---------------- état ---------------- */
const S = {
  screen: "home",
  theme: "all",     // "all" | "sport" (mode « Spécial sport »)
  teamCount: 2,
  rounds: 5,
  teams: [],        // {name, color, score, bonuses:{x2, plus2, change}}
  round: 0,
  starter: 0,       // index de l'équipe qui commence chaque manche (tirage aléatoire)
  turnIndex: 0,
  deck: [],         // questions mélangées
  usedQuestions: new Set(), // textes de questions déjà posées cette partie (aucune répétition)
  turn: null,       // voir nextTurn()
  lastTurn: null,
  timerId: null,
  stats: null,      // statistiques de fin de partie (voir startGame)
  solo: null,       // état du mode solo (voir startSolo)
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
    soloIntro: screenSoloIntro, soloPlay: screenSoloPlay, soloFinal: screenSoloFinal,
  };
  app.appendChild(screens[S.screen]());
}

function beep(freq, ms = 80, vol = 0.1) {
  if (save.get("dn_muted", false)) return; // son coupé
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

// Vibration (indépendante du son). No-op si le navigateur ne le supporte pas.
function vibrate(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch {}
}

// Bascule 🔊/🔇 en place (sans re-render, pour préserver l'état en cours).
function wireMute(btn) {
  const muted = save.get("dn_muted", false);
  btn.textContent = muted ? "🔇" : "🔊";
  btn.setAttribute("aria-pressed", String(muted));
  btn.onclick = () => {
    const m = !save.get("dn_muted", false);
    save.set("dn_muted", m);
    btn.textContent = m ? "🔇" : "🔊";
    btn.setAttribute("aria-pressed", String(m));
  };
}

function banner(text) {
  return `<div class="topbar"><span></span><div class="banner">${esc(text)}</div><span></span></div>`;
}

// Pioche de questions selon le thème sélectionné (mode « Spécial sport » ou tous).
function questionPool() {
  return S.theme === "sport" ? QUESTIONS.filter((q) => q.theme === "sport") : QUESTIONS;
}

/* ---------------- accueil ---------------- */
function screenHome() {
  const el = document.createElement("div");
  el.className = "screen";
  const best = save.get("dn_best", null);
  const bestSolo = save.get("dn_best_solo", null);
  el.innerHTML = `
    <div class="home-mute"><button class="mute-btn" id="btn-mute-home" aria-label="Son" aria-pressed="false">🔊</button></div>
    <div class="logo">Devine <span class="nine">Neuf</span></div>
    <p class="tagline">Le quiz de soirée à deviner entre amis<br>9 réponses · 60 secondes · gare à la bombe 💣</p>
    <div class="stack grow">
      <button class="primary menu-btn" id="btn-play">Jouer à plusieurs</button>
      <button class="ghost menu-btn" id="btn-solo">👤 Mode solo</button>
      <button class="ghost menu-btn" id="btn-sport">⚽ Spécial sport</button>
      ${bestSolo ? `<p class="center muted">Record solo : ${bestSolo.score} pts · ${bestSolo.questions} question${bestSolo.questions === 1 ? "" : "s"}</p>` : ""}
      <button class="ghost menu-btn" id="btn-rules">Règles</button>
      ${best ? `<p class="center muted">Meilleur score : <b>${esc(best.name)}</b> — ${best.score} pts</p>` : ""}
    </div>
    <div class="badges">
      <span class="badge">📴 100 % hors-ligne</span><span class="badge">🚫 sans pub</span><span class="badge">🪶 ultra léger</span>
    </div>
    <footer class="center muted small">${QUESTIONS.length} questions · aucune connexion requise</footer>`;
  el.querySelector("#btn-play").onclick = () => { S.theme = "all"; S.screen = "setup"; render(); };
  el.querySelector("#btn-solo").onclick = () => { S.screen = "soloIntro"; render(); };
  el.querySelector("#btn-sport").onclick = () => { S.theme = "sport"; S.screen = "setup"; render(); };
  el.querySelector("#btn-rules").onclick = () => { S.screen = "rules"; render(); };
  wireMute(el.querySelector("#btn-mute-home"));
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
        <li>On sélectionne un bonus puis on <b>confirme</b> : x2, +2 ou aucun bonus lancent le chrono ; avec change, la question change et on peut encore choisir x2, +2 (ou rien). <b>Un seul bonus de score (x2 ou +2) par question</b>, et chaque bonus ne sert qu'une fois par partie.</li>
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
    ${banner(S.theme === "sport" ? "Spécial sport ⚽" : "Nouvelle partie")}
    <div class="card stack">
      <div>
        <label class="label">Thèmes</label>
        <div class="seg" id="seg-theme"></div>
        ${S.theme === "sport" ? `<p class="seg-note">Seules les questions ⚽ sport seront tirées.</p>` : ""}
      </div>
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

  const themeSeg = el.querySelector("#seg-theme");
  [["all", "Tous les thèmes"], ["sport", "⚽ Sport uniquement"]].forEach(([val, label]) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.dataset.theme = val;
    if (S.theme === val) b.classList.add("on");
    b.onclick = () => { S.theme = val; render(); };
    themeSeg.appendChild(b);
  });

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
  S.round = 0;
  S.starter = Math.floor(Math.random() * S.teamCount); // équipe de départ aléatoire
  S.turnIndex = S.starter;
  S.usedQuestions = new Set();
  S.stats = {
    turns: 0,
    found: 0,
    possible: 0,
    perfect: 0,
    bombsShown: 0,
    bombsTriggered: 0,
    best: null, // { team, pts, question }
    bonusesUsed: 0,
    bonusesTotal: S.teamCount * 3,
  };
  buildDeck();
  nextTurn();
}

function buildDeck() {
  if (S.theme === "sport") {
    S.deck = shuffle(questionPool());
    return;
  }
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

// Tire une question non encore utilisée cette partie depuis `pool` (par défaut la
// pioche du thème courant). Si la pioche est vide, on la reconstruit à partir des
// questions restantes du pool (jamais de question répétée, jamais hors-thème).
function drawQuestion(pool = questionPool()) {
  if (!S.deck.length) {
    const unused = pool.filter((q) => !S.usedQuestions.has(q.question));
    if (unused.length) S.deck = shuffle(unused);
    else { S.usedQuestions.clear(); S.deck = shuffle(pool); } // cas extrême : tout a déjà été vu
  }
  const q = S.deck.shift();
  if (q) S.usedQuestions.add(q.question);
  return q;
}

function nextTurn() {
  const q = drawQuestion();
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
    S.stats.bonusesUsed++;
    const q = drawQuestion();      // jamais la même question qu'un tour précédent
    setupTurnQuestion(t, q);      // nouvelle question, chrono à 60 s, phase bonus conservée
    beep(440, 70, 0.07);
    render();
    return;
  }
  if (sel === "x2") {
    team.bonuses.x2 = false;
    S.stats.bonusesUsed++;
    t.items.forEach((it) => { it.points *= 2; });
    if (t.bomb) t.bomb.points *= 2;   // x2 s'applique aussi à la bombe (-5 → -10)
    t.bonus = "x2";
  } else if (sel === "plus2") {
    team.bonuses.plus2 = false;
    S.stats.bonusesUsed++;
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
        <p class="bonus-note">un seul bonus de score (x2 ou +2) par question · chaque bonus une seule fois par partie</p>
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
      <button class="mute-btn" id="btn-mute" aria-label="Son" aria-pressed="false">🔊</button>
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

  // Coupure du son : on ne relance PAS render() (on perdrait la sélection en cours).
  wireMute(el.querySelector("#btn-mute"));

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
    let lastLeft = Math.ceil(t.timeLeft);
    const tick = () => {
      if (t.over) return;
      t.timeLeft = Math.max(0, (t.deadline - Date.now()) / 1000);
      const left = Math.ceil(t.timeLeft);
      timerEl.textContent = left;
      timerFill.style.width = (t.timeLeft / TURN_SECONDS * 100) + "%";
      const low = t.timeLeft <= 10;
      timerEl.classList.toggle("low", low);
      timerBar.classList.toggle("low", low);
      if (left !== lastLeft) { // vibration seulement au franchissement de certains seuils
        lastLeft = left;
        if (left === 30) vibrate(40);
        else if (left === 10 || left === 9 || left === 8) vibrate(25);
      }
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

  // Statistiques de fin de partie.
  const found = t.items.filter((it) => it.selected).length;
  S.stats.turns++;
  S.stats.found += found;
  S.stats.possible += t.items.length;
  if (found === t.items.length) S.stats.perfect++;
  if (t.bomb) { S.stats.bombsShown++; if (t.bomb.selected) S.stats.bombsTriggered++; }
  if (!S.stats.best || t.pts > S.stats.best.pts) {
    S.stats.best = { team: S.teams[t.teamIdx].name, pts: t.pts, question: t.q.question };
  }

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
  const roundOver = nextIdx === S.starter;   // la manche se termine quand on revient à l'équipe de départ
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
      S.turnIndex = S.starter;   // la manche suivante repart à l'équipe de départ
      if (last) { saveScores(); S.screen = "final"; render(); }
      else { S.screen = "scores"; render(); }
    }
  };
  return el;
}

/* ---------------- scores & fin ---------------- */
function sortedTeams() { return S.teams.slice(0, S.teamCount).sort((a, b) => b.score - a.score); }

// Pastilles des 3 bonus restants de l'équipe : en couleur si dispo, grisée si utilisée.
function bonusChips(t) {
  return `<div class="rank-bonuses">
    ${BONUS_DEFS.map((b) => `<span class="cbonus ${t.bonuses[b.id] ? "on" : "off"}">${b.label}</span>`).join("")}
  </div>`;
}

function rankRow(t, i, final, maxPts, withBonuses = false) {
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
      ${withBonuses ? bonusChips(t) : ""}
      <div class="rank-bar"><i style="width:${pct}%; background:${t.color}"></i></div>
    </div>
    <span class="rank-pts">${t.score}<small> pts</small></span>
  </div>`;
}

function rankRows(final) {
  const sorted = sortedTeams();
  const maxPts = Math.max(1, ...sorted.map((t) => t.score));
  return sorted.map((t, i) => rankRow(t, i, final, maxPts, true)).join("");
}

function screenScores() {
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    ${banner("Scores")}
    <p class="center muted">Après la manche ${S.round + 1} / ${S.rounds}</p>
    <div class="card rank-card">${rankRows(false)}</div>
    <button class="primary menu-btn" id="btn-next">Manche suivante ▶</button>`;
  el.querySelector("#btn-next").onclick = () => { S.round++; S.turnIndex = S.starter; nextTurn(); };
  return el;
}

// Carte « Stats de la partie » : petites tuiles de stats de fin.
function statsCard() {
  const st = S.stats;
  if (!st || !st.turns) return "";
  const best = st.best
    ? `<div class="stat stat-best">
         <span class="stat-l">Meilleur tour</span>
         <span class="stat-v">${esc(st.best.team)} · ${st.best.pts > 0 ? "+" : ""}${st.best.pts}</span>
         <span class="stat-q">${esc(displayQuestion(st.best.question))}</span>
       </div>`
    : "";
  return `<div class="card stats-card">
    <h3 class="stats-title">Stats de la partie</h3>
    <div class="stats-grid">
      <div class="stat"><span class="stat-l">Réponses trouvées</span><span class="stat-v">${st.found} / ${st.possible}</span></div>
      <div class="stat"><span class="stat-l">Tours parfaits 9/9</span><span class="stat-v">${st.perfect}</span></div>
      <div class="stat"><span class="stat-l">Bombes déclenchées</span><span class="stat-v">${st.bombsTriggered} / ${st.bombsShown}</span></div>
      <div class="stat"><span class="stat-l">Bonus utilisés</span><span class="stat-v">${st.bonusesUsed} / ${st.bonusesTotal}</span></div>
      ${best}
    </div>
  </div>`;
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
    ${statsCard()}
    <button class="primary menu-btn" id="btn-rematch">🔁 Revanche</button>
    <button class="ghost menu-btn" id="btn-new">Nouvelle partie</button>
    <button class="ghost menu-btn" id="btn-home">Accueil</button>`;
  el.querySelector("#btn-rematch").onclick = () => { startGame(); };
  el.querySelector("#btn-new").onclick = () => { S.screen = "setup"; render(); };
  el.querySelector("#btn-home").onclick = () => { S.screen = "home"; render(); };
  return el;
}

function saveScores() {
  const best = save.get("dn_best", null);
  const top = sortedTeams()[0];
  if (!best || top.score > best.score) save.set("dn_best", { name: top.name, score: top.score });
}

/* ---------------- mode solo ---------------- */
function screenSoloIntro() {
  const el = document.createElement("div");
  el.className = "screen";
  const best = save.get("dn_best_solo", null);
  el.innerHTML = `
    ${banner("Mode solo")}
    <div class="card rules">
      <p>Tape les réponses au clavier : accents, majuscules, petites fautes et réponses partielles sont tolérés (par exemple « Obama » pour « Barack Obama »). Chaque bonne réponse rapporte ses points — 1, 2 ou 5 — et +2 s. Dès que tu dépasses <b>60 % des points de la question</b> : +20 pts et +10 s, puis question suivante. Chaque point au-dessus de 60 % est divisé par deux et gardé comme avance pour la question suivante. Réponse piège 💣 : -5 pts et -5 s. Le chrono démarre à 60 s ; la partie s'arrête à 0 (ou si tu abandonnes).</p>
    </div>
    ${best ? `<p class="center muted">Record solo : ${best.score} pts · ${best.questions} question${best.questions === 1 ? "" : "s"}</p>` : ""}
    <button class="primary menu-btn" id="btn-solo-go">C'est parti !</button>
    <button class="ghost menu-btn" id="btn-solo-back">Retour</button>`;
  el.querySelector("#btn-solo-go").onclick = startSolo;
  el.querySelector("#btn-solo-back").onclick = () => { S.screen = "home"; render(); };
  return el;
}

function startSolo() {
  S.usedQuestions = new Set();
  S.deck = shuffle(QUESTIONS);
  S.solo = {
    score: 0, questionsDone: 0, totalFound: 0, over: false,
    deadline: Date.now() + SOLO_START * 1000, timeLeft: SOLO_START,
    carry: 0,   // avance (en points) acquise à la question précédente
  };
  soloNextQuestion();
}

const fmtPts = (n) => Number.isInteger(n) ? String(n) : n.toFixed(1).replace(".", ",");

function soloNextQuestion() {
  const so = S.solo;
  const q = drawQuestion(QUESTIONS);   // le mode solo reste sur toutes les questions
  so.q = q;
  so.accepted = q.reponses;   // les 12 réponses acceptées { texte, points }
  so.found = [];
  so.bombHit = false;
  so.bomb = q.bombe || null;
  so.roundTotal = q.reponses.reduce((n, r) => n + r.points, 0);
  so.threshold = so.roundTotal * 0.6;   // il faut STRICTEMENT plus de 60 % des points
  so.headstart = so.carry || 0;         // avance conservée de la question précédente
  so.carry = 0;
  so.foundPts = 0;
  so.progress = so.headstart;
  so.completed = false;
  S.screen = "soloPlay";
  render();
}

function screenSoloPlay() {
  const so = S.solo;
  const el = document.createElement("div");
  el.className = "screen play";
  const initSlots = Math.max(9, so.found.length);
  const initPct = Math.max(0, Math.min(100, so.progress / so.roundTotal * 100));
  const initSub = `${fmtPts(so.progress)} / ${fmtPts(so.roundTotal)} pts` +
    (so.headstart > 0 ? ` · dont ${fmtPts(so.headstart)} pt${so.headstart > 1 ? "s" : ""} d'avance` : ` · objectif ${fmtPts(so.threshold)} pts`);
  el.innerHTML = `
    <div class="topbar">
      <button class="home-btn" id="btn-solo-quit" aria-label="Quitter la partie">${HOME_SVG}</button>
      <div class="banner">Solo</div>
      <button class="mute-btn" id="btn-mute" aria-label="Son" aria-pressed="false">🔊</button>
    </div>
    <div class="board" id="board">
      <div class="q-block">
        <h2 class="question">${esc(displayQuestion(so.q.question))}</h2>
      </div>
      <div class="solo-chips">
        <span class="solo-chip">Score : <b id="solo-score">${so.score}</b> pts</span>
        <span class="solo-chip">Questions : <b id="solo-questions">${so.questionsDone}</b></span>
        <span class="solo-chip">Trouvées : <b id="solo-found">${so.found.length}</b></span>
        <button type="button" class="solo-chip solo-giveup" id="btn-solo-giveup">🏳️ Abandonner</button>
      </div>
      <div class="timer-row">
        <span class="timer-num" id="timer">${Math.ceil(Math.max(0, (so.deadline - Date.now()) / 1000))}</span>
        <div class="timerbar" id="timerbar"><i id="timerfill"></i></div>
      </div>
      <div class="solo-progress" id="solo-progress">
        <div class="prog-head">
          <span>Objectif : plus de 60 %</span>
          <b id="solo-prog-pct">${Math.floor(initPct + 1e-9)} %</b>
        </div>
        <div class="prog-track" id="solo-prog-track">
          <i class="prog-fill" id="solo-prog-fill" style="width:${initPct}%"></i>
          <span class="prog-mark" aria-hidden="true"><em>60</em></span>
        </div>
        <div class="prog-sub" id="solo-prog-sub">${initSub}</div>
      </div>
      <div class="solo-grid${initSlots > 9 ? " many" : ""}" id="solo-grid">${Array.from({ length: initSlots }, () => `<div class="slot"></div>`).join("")}</div>
      <form class="guessform" id="solo-form">
        <input class="inp" type="text" id="solo-guess" autocomplete="off" autocapitalize="words" placeholder="Tape une réponse…" enterkeyhint="send" aria-label="Ta réponse">
        <button type="submit" class="primary">OK</button>
      </form>
      <div class="feedback" id="solo-feedback" aria-live="polite"></div>
    </div>`;

  el.querySelector("#btn-solo-quit").onclick = () => {
    if (window.confirm("Quitter la partie en cours ?")) { stopTimer(); S.screen = "home"; render(); }
  };
  el.querySelector("#btn-solo-giveup").onclick = () => { soloEnd(); };
  wireMute(el.querySelector("#btn-mute"));

  const form = el.querySelector("#solo-form");
  const input = el.querySelector("#solo-guess");
  const grid = el.querySelector("#solo-grid");
  const scoreChip = el.querySelector("#solo-score");
  const questionsChip = el.querySelector("#solo-questions");
  const foundChip = el.querySelector("#solo-found");
  const feedbackEl = el.querySelector("#solo-feedback");
  const timerEl = el.querySelector("#timer");
  const timerBar = el.querySelector("#timerbar");
  const timerFill = el.querySelector("#timerfill");
  const progFill = el.querySelector("#solo-prog-fill");
  const progPct = el.querySelector("#solo-prog-pct");
  const progSub = el.querySelector("#solo-prog-sub");

  const updateChips = () => {
    scoreChip.textContent = so.score;
    questionsChip.textContent = so.questionsDone;
    foundChip.textContent = so.found.length;
  };
  const updateProgress = () => {
    const pct = Math.max(0, Math.min(100, so.progress / so.roundTotal * 100));
    progFill.style.width = pct + "%";
    progFill.classList.toggle("over", so.progress > so.threshold);
    progPct.textContent = Math.floor(pct + 1e-9) + " %";
    const pl = (n) => n > 1 ? "s" : "";
    progSub.textContent = `${fmtPts(so.progress)} / ${fmtPts(so.roundTotal)} pts` +
      (so.headstart > 0 ? ` · dont ${fmtPts(so.headstart)} pt${pl(so.headstart)} d'avance` : "") +
      (so.completed
        ? ` · +${fmtPts(so.carry)} pt${pl(so.carry)} d'avance pour la suite`
        : ` · objectif ${fmtPts(so.threshold)} pts`);
  };
  const setFeedback = (cls, msg) => {
    feedbackEl.className = "feedback " + cls;
    feedbackEl.textContent = msg;
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (so.over || input.disabled) return;
    const guess = input.value.trim();
    if (!guess) return;

    // 1. résolution : égalité exacte d'abord (une nouvelle réponse exacte prime sur une
    //    correspondance approximative avec une réponse déjà trouvée), puis tolérance.
    const fresh = so.accepted.filter((x) => !so.found.includes(x));
    const gExact = normalizeAnswer(guess);
    let a = fresh.find((x) => normalizeAnswer(x.texte) === gExact) || null;
    let already = a ? null : (so.found.find((x) => normalizeAnswer(x.texte) === gExact) || null);
    if (!a && !already) {
      a = fresh.find((x) => answerMatches(guess, x.texte)) || null;
      if (!a) already = so.found.find((x) => answerMatches(guess, x.texte)) || null;
    }
    if (already) { setFeedback("bad", "Déjà trouvé !"); beep(220, 120); input.value = ""; input.focus(); return; }

    // 2. bonne réponse (non encore trouvée)
    if (a) {
      so.found.push(a);
      so.totalFound++;
      so.score += a.points;
      so.foundPts += a.points;
      so.progress = so.headstart + so.foundPts;
      so.deadline += 2000;
      beep(660, 80);
      setFeedback("ok", `✔ ${a.texte} · +${a.points} pt${a.points > 1 ? "s" : ""} · +2 s`);
      while (grid.children.length < Math.max(9, so.found.length)) {
        const d = document.createElement("div");
        d.className = "slot";
        grid.appendChild(d);
      }
      if (grid.children.length > 9) grid.classList.add("many");
      const slot = grid.children[so.found.length - 1];
      slot.textContent = a.texte;
      slot.classList.add("found");
      updateChips();
      updateProgress();
      // Plus de 60 % des points de la question (strictement) : manche réussie.
      if (so.progress > so.threshold) {
        so.completed = true;
        so.carry = Math.round((so.progress - so.threshold) * 5) / 10; // moitié de l'excédent, arrondi au dixième
        so.score += 20;
        so.deadline += 10000;
        so.questionsDone++;
        setFeedback("ok", `🎉 Plus de 60 % ! +20 pts · +10 s · +${fmtPts(so.carry)} pt${so.carry > 1 ? "s" : ""} d'avance`);
        beep(880, 120);
        input.disabled = true;
        updateChips();
        updateProgress();
        const qAtEnd = so.q;
        setTimeout(() => {
          if (so.over || S.screen !== "soloPlay" || so.q !== qAtEnd) return;
          soloNextQuestion();
        }, 1200);
      }
      input.value = "";
      input.focus();
      return;
    }

    // 3. réponse piège 💣 (une fois par question)
    if (so.bomb && !so.bombHit && answerMatches(guess, so.bomb)) {
      so.bombHit = true;
      so.score -= 5;
      so.deadline -= 5000;
      beep(110, 350, 0.2);
      setFeedback("bad", `💣 BOMBE ! « ${so.bomb} » — -5 pts et -5 s`);
      updateChips();
      input.value = "";
      input.focus();
      return;
    }

    // 4. raté
    setFeedback("bad", "✖ Raté…");
    beep(220, 120);
    input.value = "";
    input.focus();
  });

  input.focus();

  let lastBeep = null;
  let lastLeft = Math.ceil(Math.max(0, (so.deadline - Date.now()) / 1000));
  const tick = () => {
    if (so.over) return;
    so.timeLeft = Math.max(0, (so.deadline - Date.now()) / 1000);
    const left = Math.ceil(so.timeLeft);
    timerEl.textContent = left;
    timerFill.style.width = Math.min(100, so.timeLeft / SOLO_START * 100) + "%";
    const low = so.timeLeft <= 10;
    timerEl.classList.toggle("low", low);
    timerBar.classList.toggle("low", low);
    if (left !== lastLeft) {
      lastLeft = left;
      if (left === 30) vibrate(40);
      else if (left === 10 || left === 9 || left === 8) vibrate(25);
    }
    if (low && left !== lastBeep && left > 0) { lastBeep = left; beep(880, 50, 0.06); }
    if (so.timeLeft <= 0) { soloEnd(); return; }
  };
  S.timerId = setInterval(tick, 100);
  tick();

  return el;
}

function soloEnd() {
  if (S.solo.over) return;
  S.solo.over = true;
  stopTimer();
  const best = save.get("dn_best_solo", null);
  const isRecord = !best || S.solo.score > best.score;
  if (isRecord) save.set("dn_best_solo", { score: S.solo.score, questions: S.solo.questionsDone });
  S.solo.best = isRecord ? S.solo.score : (best ? best.score : S.solo.score);
  S.solo.isRecord = isRecord;
  S.screen = "soloFinal";
  render();
}

function screenSoloFinal() {
  const so = S.solo;
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    ${banner("Solo")}
    <div class="result-total${so.score < 0 ? " neg" : ""}">${so.score} pts</div>
    <div class="card stats-card">
      <div class="stats-grid">
        <div class="stat"><span class="stat-l">Questions terminées</span><span class="stat-v">${so.questionsDone}</span></div>
        <div class="stat"><span class="stat-l">Réponses trouvées</span><span class="stat-v">${so.totalFound}</span></div>
        <div class="stat stat-best"><span class="stat-l">Record</span><span class="stat-v">${so.best} pts</span>${so.isRecord ? `<span class="stat-q">🏆 Nouveau record !</span>` : ""}</div>
      </div>
    </div>
    <button class="primary menu-btn" id="btn-solo-again">Rejouer</button>
    <button class="ghost menu-btn" id="btn-solo-home">Accueil</button>`;
  el.querySelector("#btn-solo-again").onclick = startSolo;
  el.querySelector("#btn-solo-home").onclick = () => { S.screen = "home"; render(); };
  return el;
}

/* ---------------- démarrage ---------------- */
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
render();
