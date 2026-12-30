/* Devine Neuf — jeu de soirée trivia, 100 % hors-ligne, sans dépendance. */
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
const TEAM_COLORS = ["#ef476f", "#4cc9f0", "#06d6a0", "#ffd166"];
const TURN_SECONDS = 60;
const PTS_ANSWER = 10;
const PTS_ALL9 = 20;
const PTS_BOMB = -10;

const QUESTIONS = (window.DEVINE_NEUF_QUESTIONS || []).filter((q) =>
  q && q.theme && q.question && Array.isArray(q.reponses) && q.reponses.length >= 9);

/* ---------------- utilitaires ---------------- */
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function normalize(s) {
  return String(s).toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // accents
    .replace(/[’'`´]/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\b(le|la|les|l|un|une|du|de|des|d)\b/g, " ") // articles
    .replace(/\s+/g, " ").trim();
}
function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m || !n) return Math.max(m, n);
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}
function fuzzyEqual(guess, target) {
  const g = normalize(guess), t = normalize(target);
  if (!g) return false;
  if (g === t) return true;
  const max = Math.min(2, Math.floor(t.length / 5)); // tolérance : 1 faute < 10 car., 2 fautes ≥
  return levenshtein(g, t) <= max && g.length >= Math.max(3, t.length - max);
}

/* ---------------- état ---------------- */
const S = {
  screen: "home",
  teamCount: 2,
  rounds: 5,
  teams: [],        // {name, color, score, jokers:{indice,temps,passer}}
  round: 0,
  turnIndex: 0,
  deck: [],         // questions mélangées (indices), thème par thème
  turn: null,       // {teamIdx, q, gridAnswers, found:Set, bombHit, hint, timeLeft, over}
  lastTurn: null,   // résultat du dernier tour
  timerId: null,
};
const save = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/* ---------------- rendu ---------------- */
function render() {
  stopTimer();
  const app = $("#app");
  app.innerHTML = "";
  app.appendChild({ home: screenHome, setup: screenSetup, handoff: screenHandoff, play: screenPlay,
                    result: screenResult, scores: screenScores, final: screenFinal, rules: screenRules }[S.screen]());
}

function stopTimer() { if (S.timerId) { clearInterval(S.timerId); S.timerId = null; } }

function beep(freq, ms = 90, vol = 0.12) {
  try {
    S.ac = S.ac || new (window.AudioContext || window.webkitAudioContext)();
    const o = S.ac.createOscillator(), g = S.ac.createGain();
    o.frequency.value = freq; o.type = "sine";
    g.gain.setValueAtTime(vol, S.ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, S.ac.currentTime + ms / 1000);
    o.connect(g).connect(S.ac.destination);
    o.start(); o.stop(S.ac.currentTime + ms / 1000);
  } catch {}
}

/* ---------------- écrans ---------------- */
function screenHome() {
  const el = document.createElement("div");
  el.className = "screen";
  const best = save.get("dn_best", null);
  el.innerHTML = `
    <div class="logo">Devine <span class="nine">Neuf</span> 💣</div>
    <p class="tagline">Le quiz de soirée pass-and-play<br>9 réponses · 60 secondes · attention à la bombe !</p>
    <div class="stack grow">
      <button class="primary menu-btn" id="btn-play">Jouer</button>
      <button class="menu-btn" id="btn-rules">Règles</button>
      ${best ? `<p class="center muted">Record : <b>${esc(best.name)}</b> — ${best.score} pts</p>` : ""}
    </div>
    <div class="row wrap" style="justify-content:center">
      <span class="badge">🚫 sans pub</span><span class="badge">📴 100 % hors-ligne</span><span class="badge">🪶 ultra léger</span>
    </div>
    <footer>${QUESTIONS.length} questions intégrées · aucune connexion requise</footer>`;
  el.querySelector("#btn-play").onclick = () => { S.screen = "setup"; render(); };
  el.querySelector("#btn-rules").onclick = () => { S.screen = "rules"; render(); };
  return el;
}

function screenRules() {
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    <h2>Règles du jeu</h2>
    <div class="card rules stack">
      <ol>
        <li>De <b>2 à 4 équipes</b> jouent à tour de rôle sur le même appareil (pass-and-play).</li>
        <li>À chaque tour, une question demande de trouver <b>9 réponses</b> en <b>60 secondes</b>.</li>
        <li>Tape tes réponses : le jeu valide celles qui correspondent (orthographe souple, accents ignorés). <b>+${PTS_ANSWER} pts</b> par réponse.</li>
        <li>Les <b>9 réponses affichées</b> ne sont pas les seules acceptées : d'autres bonnes réponses valident aussi !</li>
        <li>💣 Attention à la <b>bombe</b> : certaines questions cachent une réponse-piège. La citer coûte <b>${PTS_BOMB} pts</b>.</li>
        <li>Trouver les 9 réponses rapporte un bonus de <b>+${PTS_ALL9} pts</b>.</li>
        <li>Chaque équipe dispose de <b>3 jokers</b> pour toute la partie : 💡 indice, ⏱️ +20 s, ⏭️ passer la question.</li>
        <li>Après ${'<span id="r-n"></span>'} manches, l'équipe avec le plus de points gagne !</li>
      </ol>
      <p>Le jeu fonctionne entièrement hors-ligne, sans publicité ni compte.</p>
    </div>
    <button class="primary menu-btn" id="btn-back">Retour</button>`;
  el.querySelector("#r-n").textContent = S.rounds;
  el.querySelector("#btn-back").onclick = () => { S.screen = "home"; render(); };
  return el;
}

function screenSetup() {
  const el = document.createElement("div");
  el.className = "screen";
  if (!S.teams.length) {
    S.teams = [1, 2, 3, 4].map((i) => ({
      name: "Équipe " + i, color: TEAM_COLORS[i - 1],
      score: 0, jokers: { indice: true, temps: true, passer: true },
    }));
  }
  el.innerHTML = `
    <h2>Nouvelle partie</h2>
    <div class="card stack">
      <div>
        <label class="field">Nombre d'équipes (pass-and-play sur un appareil)</label>
        <div class="seg" id="seg-teams"></div>
      </div>
      <div class="teams-list" id="teams-list"></div>
      <div>
        <label class="field">Manches (chaque équipe joue à chaque manche)</label>
        <div class="seg" id="seg-rounds"></div>
      </div>
    </div>
    <button class="primary menu-btn" id="btn-start" ${QUESTIONS.length ? "" : "disabled"}>Commencer la partie</button>
    <button class="menu-btn" id="btn-back">Retour</button>`;
  if (!QUESTIONS.length) {
    const warn = document.createElement("p");
    warn.className = "muted center";
    warn.textContent = "Aucune question chargée — vérifie js/questions.js";
    el.insertBefore(warn, el.querySelector("#btn-start"));
  }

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
      <input type="text" maxlength="20" value="${esc(S.teams[i].name)}" aria-label="Nom de l'équipe ${i + 1}">`;
    row.querySelector("input").oninput = (e) => { S.teams[i].name = e.target.value.trim() || ("Équipe " + (i + 1)); };
    list.appendChild(row);
  }

  el.querySelector("#btn-start").onclick = startGame;
  el.querySelector("#btn-back").onclick = () => { S.screen = "home"; render(); };
  return el;
}

/* ---------------- partie ---------------- */
function startGame() {
  S.teams.forEach((t) => { t.score = 0; t.jokers = { indice: true, temps: true, passer: true }; });
  S.round = 0; S.turnIndex = 0;
  buildDeck();
  nextTurn(); // crée le premier tour et affiche l'écran de passation
}

function buildDeck() {
  // Un tirage équilibré : on mélange chaque thème, puis on alterne les thèmes.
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
  S.usedQuestions = new Set();
}

function nextTurn() {
  const t = S.turn = {
    teamIdx: S.turnIndex,
    q: S.deck.shift() || shuffle(QUESTIONS)[0],
    gridAnswers: [],
    found: new Set(),
    bombHit: false,
    hint: null,
    timeLeft: TURN_SECONDS,
    over: false,
  };
  const rep = shuffle(t.q.reponses);
  t.gridAnswers = rep.slice(0, 9);
  t.accepted = rep;
  t.usedIndice = false;
  S.screen = "handoff";
  render();
}

function screenHandoff() {
  const team = S.teams[S.turn.teamIdx];
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    <div class="handoff">
      <span class="chip">Manche ${S.round + 1} / ${S.rounds}</span>
      <div class="muted passe">Passe l'appareil à</div>
      <div class="big-team" style="color:${team.color}">${esc(team.name)}</div>
      <p class="muted passe">Les autres équipes : détournez les yeux ! 🙈</p>
      <button class="primary menu-btn" id="btn-go" style="max-width:280px">C'est parti !</button>
    </div>`;
  el.querySelector("#btn-go").onclick = () => { S.screen = "play"; render(); };
  return el;
}

/* ---------------- écran de jeu ---------------- */
function screenPlay() {
  const t = S.turn, team = S.teams[t.teamIdx];
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    <div class="play-head">
      <span class="team-dot" style="background:${team.color}"></span>
      <span class="team-name" style="color:${team.color}">${esc(team.name)}</span>
      <span class="turn-meta">Manche ${S.round + 1}/${S.rounds}</span>
      <span class="timer" id="timer">${t.timeLeft}</span>
    </div>
    <div class="timerbar" id="timerbar"><div id="timerfill" style="width:100%"></div></div>
    <div class="row"><span class="chip">${(THEMES[t.q.theme] || {}).emoji || "🎲"} ${(THEMES[t.q.theme] || {}).label || t.q.theme}</span></div>
    <h2 class="question">${esc(t.q.question)}</h2>
    <div class="grid" id="grid"></div>
    <form class="guessform" id="form">
      <input type="text" id="guess" autocomplete="off" autocapitalize="words" placeholder="Tape une réponse…" enterkeyhint="send">
      <button type="submit" class="primary">OK</button>
    </form>
    <div class="feedback" id="feedback"></div>
    <div class="jokers" id="jokers"></div>
    <button class="danger menu-btn" id="btn-end">Terminer le tour</button>`;

  const grid = el.querySelector("#grid");
  t.gridAnswers.forEach((_, i) => {
    const s = document.createElement("div");
    s.className = "slot";
    s.innerHTML = `<span class="num">${i + 1}</span>`;
    grid.appendChild(s);
  });

  const fb = el.querySelector("#feedback");
  let fbTimer = null;
  const showFb = (msg, cls, ms = 1600) => {
    fb.textContent = msg; fb.className = "feedback " + cls;
    clearTimeout(fbTimer);
    if (ms) fbTimer = setTimeout(() => { fb.textContent = ""; fb.className = "feedback"; }, ms);
  };

  const refreshGrid = () => {
    [...grid.children].forEach((s, i) => {
      const ans = t.gridAnswers[i];
      if (t.found.has(normalize(ans))) { s.classList.add("found"); s.innerHTML = esc(ans); }
      else if (t.hint && normalize(t.hint) === normalize(ans)) { s.classList.add("hint"); s.innerHTML = esc(ans); }
    });
  };

  // jokers
  const jokersEl = el.querySelector("#jokers");
  const jokerDefs = [
    { id: "indice", label: "💡 Indice" },
    { id: "temps",  label: "⏱️ +20 s" },
    { id: "passer", label: "⏭️ Passer" },
  ];
  jokerDefs.forEach((j) => {
    const b = document.createElement("button");
    b.textContent = j.label;
    b.disabled = !team.jokers[j.id];
    b.onclick = () => useJoker(j.id);
    jokersEl.appendChild(b);
  });
  const refreshJokers = () => [...jokersEl.children].forEach((b, i) => { b.disabled = !team.jokers[jokerDefs[i].id]; });

  function useJoker(id) {
    if (t.over || !team.jokers[id]) return;
    if (id === "indice") {
      const left = t.gridAnswers.filter((a) => !t.found.has(normalize(a)));
      if (!left.length) return;
      t.hint = left[Math.floor(Math.random() * left.length)];
      showFb("💡 Indice : la réponse " + t.hint + " est affichée en jaune — tape-la pour marquer !", "ok", 2500);
    } else if (id === "temps") {
      t.timeLeft += 20;
      showFb("⏱️ +20 secondes !", "ok");
    } else if (id === "passer") {
      const fresh = S.deck.shift();
      if (!fresh) { showFb("Plus aucune question de réserve !", "bad"); return; }
      t.q = fresh;
      const rep = shuffle(fresh.reponses);
      t.gridAnswers = rep.slice(0, 9); t.accepted = rep;
      t.found = new Set(); t.bombHit = false; t.hint = null; t.usedIndice = false;
      [...grid.children].forEach((s, i) => { s.className = "slot"; s.innerHTML = `<span class="num">${i + 1}</span>`; });
      el.querySelector(".question").textContent = fresh.question;
      el.querySelector(".chip").innerHTML =
        `${(THEMES[fresh.theme] || {}).emoji || "🎲"} ${(THEMES[fresh.theme] || {}).label || fresh.theme}`;
      showFb("⏭️ Nouvelle question !", "ok");
    }
    team.jokers[id] = false;
    refreshJokers(); refreshGrid();
  }

  // saisie
  const input = el.querySelector("#guess");
  el.querySelector("#form").onsubmit = (e) => {
    e.preventDefault();
    if (t.over) return;
    const guess = input.value;
    if (!guess.trim()) return;
    input.value = "";
    const g = normalize(guess);

    if (t.q.bombe && !t.bombHit && fuzzyEqual(guess, t.q.bombe)) {
      t.bombHit = true;
      beep(110, 350, 0.2);
      showFb("💣 BOMBE ! « " + t.q.bombe + " » était un piège : " + PTS_BOMB + " pts", "bomb", 2600);
      checkEnd();
      return;
    }
    const match = t.accepted.find((a) => !t.found.has(normalize(a)) && fuzzyEqual(guess, a));
    if (match) {
      const isNew = !t.found.has(normalize(match));
      if (isNew) {
        t.found.add(normalize(match));
        beep(660, 80);
        showFb("✔ " + match + (t.found.size >= 9 ? " — LES 9 ! +Bonus" : " (+10)"), "ok");
        refreshGrid();
        checkEnd();
      }
    } else if (t.found.has(g)) {
      showFb("Déjà trouvé !", "bad", 900);
    } else {
      beep(220, 120);
      showFb("✖ Raté…", "bad", 1100);
    }
  };

  el.querySelector("#btn-end").onclick = () => endTurn();

  // chrono
  const timerEl = el.querySelector("#timer"), bar = el.querySelector("#timerbar"), fill = el.querySelector("#timerfill");
  const tick = () => {
    if (t.over) return;
    t.timeLeft -= 0.25;
    const left = Math.max(0, Math.ceil(t.timeLeft));
    timerEl.textContent = left;
    fill.style.width = Math.max(0, (t.timeLeft / TURN_SECONDS) * 100) + "%";
    const low = t.timeLeft <= 10;
    timerEl.classList.toggle("low", low);
    bar.classList.toggle("low", low);
    if (low && Number.isInteger(t.timeLeft) && t.timeLeft > 0) beep(880, 60, 0.08);
    if (t.timeLeft <= 0) endTurn();
  };
  S.timerId = setInterval(tick, 250);

  input.focus();
  return el;
}

function checkEnd() {
  if (S.turn.found.size >= 9) setTimeout(() => { if (!S.turn.over) endTurn(); }, 900);
}

function endTurn() {
  const t = S.turn;
  if (t.over) return;
  t.over = true;
  stopTimer();
  t.timeLeft = Math.max(0, t.timeLeft);
  t.pts = t.found.size * PTS_ANSWER + (t.found.size >= 9 ? PTS_ALL9 : 0) + (t.bombHit ? PTS_BOMB : 0);
  S.teams[t.teamIdx].score += t.pts;
  S.lastTurn = t;
  S.screen = "result";
  render();
}

/* ---------------- résultat de tour ---------------- */
function screenResult() {
  const t = S.lastTurn, team = S.teams[t.teamIdx];
  const el = document.createElement("div");
  el.className = "screen";
  const foundNorm = new Set([...t.found]);
  const slots = t.gridAnswers.map((a) =>
    foundNorm.has(normalize(a))
      ? `<div class="slot found">${esc(a)}</div>`
      : `<div class="slot missed"><span class="num"></span>${esc(a)}</div>`).join("");
  const nextTeamIdx = (t.teamIdx + 1) % S.teamCount;
  const isRoundOver = nextTeamIdx === 0;
  const isLastRound = S.round === S.rounds - 1;

  el.innerHTML = `
    <h2 class="center" style="color:${team.color}">${esc(team.name)}</h2>
    <div class="delta ${t.pts >= 0 ? "plus" : "minus"}">${t.pts >= 0 ? "+" : ""}${t.pts} pts</div>
    <div class="card">
      <div class="grid">${slots}</div>
      ${t.q.bombe ? `<p class="center" style="color:${t.bombHit ? "var(--red)" : "var(--muted)"}; margin-bottom:0">
        💣 Piège : « ${esc(t.q.bombe)} » ${t.bombHit ? "— attrapé !" : "— évité !"}</p>` : ""}
    </div>
    <button class="primary menu-btn" id="btn-next">${isRoundOver ? (isLastRound ? "Résultats finaux 🏆" : "Tableau des scores") : "Passe l'appareil →"}</button>`;
  el.querySelector("#btn-next").onclick = () => {
    S.turnIndex = nextTeamIdx;
    S.screen = isRoundOver ? "scores" : "handoff";
    if (S.screen === "handoff") { nextTurn(); return; }
    if (isRoundOver && isLastRound) { S.screen = "final"; saveScores(); }
    render();
  };
  return el;
}

/* ---------------- tableau des scores / fin ---------------- */
function screenScores() {
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    <h2 class="center">Scores — après la manche ${S.round + 1}</h2>
    <div class="card">${scoreTable()}</div>
    <button class="primary menu-btn" id="btn-next">Manche suivante ▶</button>`;
  el.querySelector("#btn-next").onclick = () => {
    S.round++; S.turnIndex = 0;
    nextTurn();
  };
  return el;
}

function screenFinal() {
  const sorted = S.teams.slice(0, S.teamCount).sort((a, b) => b.score - a.score);
  const medals = ["🥇", "🥈", "🥉", "4️⃣"];
  const el = document.createElement("div");
  el.className = "screen";
  el.innerHTML = `
    <div class="podium">
      <div>${medals[0]} 🎉</div>
      <div class="first" style="color:${sorted[0].color}">${esc(sorted[0].name)} gagne !</div>
      <div class="muted">${sorted[0].score} points</div>
    </div>
    <div class="card">${scoreTable(true)}</div>
    <button class="primary menu-btn" id="btn-again">Rejouer</button>
    <button class="menu-btn" id="btn-home">Accueil</button>`;
  el.querySelector("#btn-again").onclick = () => { S.screen = "setup"; render(); };
  el.querySelector("#btn-home").onclick = () => { S.screen = "home"; render(); };
  return el;
}

function scoreTable(final) {
  const sorted = S.teams.slice(0, S.teamCount).sort((a, b) => b.score - a.score);
  const medals = ["🥇", "🥈", "🥉", " "];
  return `<table class="score-table"><tbody>${sorted.map((t, i) =>
    `<tr><td>${final ? medals[i] : ""}</td>
      <td><span class="team-dot" style="background:${t.color};display:inline-block;vertical-align:-3px;margin-right:8px"></span>${esc(t.name)}</td>
      <td class="pts">${t.score} pts</td></tr>`).join("")}</tbody></table>`;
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
