/* Test de bout en bout via CDP (Chrome headless). Usage : BASE_URL=... node scripts/e2e.mjs */
import { spawn } from "node:child_process";

const PORT = 9333;
const chrome = spawn("google-chrome", [
  "--headless=new", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + PORT,
  "--window-size=390,844",
  "--user-data-dir=/tmp/user/1000/opencode/chrome-e2e-" + Date.now(), "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (path) => (await fetch(`http://127.0.0.1:${PORT}${path}`)).json();

async function main() {
  for (let i = 0; i < 40; i++) {
    try { await get("/json/version"); break; } catch { await sleep(300); }
  }
  const target = (await get("/json/list")).find((t) => t.type === "page");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let closing = false;
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onclose = () => { if (!closing) { console.error("CDP websocket closed"); chrome.kill(); process.exit(1); } };

  let id = 0;
  const pending = new Map();
  const pageErrors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") pageErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception) + " ← " + expr.slice(0, 100));
    return r.result?.result?.value;
  };
  const click = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const clickNth = (sel, n) => ev(`document.querySelectorAll(${JSON.stringify(sel)})[${n}].click()`);
  const text = (sel) => ev(`(document.querySelector(${JSON.stringify(sel)})?.textContent || "").trim()`);

  await send("Page.enable"); await send("Runtime.enable");
  const baseUrl = process.env.BASE_URL || "http://127.0.0.1:8650";
  await send("Page.navigate", { url: baseUrl + "/index.html" });
  await sleep(1200);

  const results = [];
  const check = (name, ok, extra = "") => { results.push(`${ok ? "OK  " : "FAIL"} ${name} ${extra}`); if (!ok) process.exitCode = 1; };

  /* ---------- 1. accueil + banque de questions ---------- */
  check("accueil", await ev(`!!document.querySelector(".logo")`));
  check("banque >= 200 questions", await ev(`window.DEVINE_NEUF_QUESTIONS.length >= 200`), String(await ev(`window.DEVINE_NEUF_QUESTIONS.length`)));
  const themeCounts = await ev(`(() => { const c = {}; window.DEVINE_NEUF_QUESTIONS.forEach(q => { c[q.theme] = (c[q.theme] || 0) + 1; }); return c; })()`);
  const themes = Object.keys(themeCounts);
  const sportCount = themeCounts.sport || 0;
  const nonSportCounts = themes.filter((t) => t !== "sport").map((t) => themeCounts[t]);
  const commonCount = nonSportCounts[0] || 0;
  check("10 thèmes présents", themes.length === 10, JSON.stringify(themeCounts));
  check("chaque thème >= 40 questions", Object.values(themeCounts).every((n) => n >= 40), JSON.stringify(themeCounts));
  check("chaque compte est un multiple de 10", Object.values(themeCounts).every((n) => n % 10 === 0), JSON.stringify(themeCounts));
  check("thèmes non-sport : même nombre de questions", nonSportCounts.every((n) => n === commonCount), JSON.stringify(themeCounts));
  check("sport >= nombre commun (50 ou 80)", sportCount >= commonCount, `sport=${sportCount}, autres=${commonCount}`);
  check("banque pondérée valide (12 réponses, points 1/2/5)", await ev(`window.DEVINE_NEUF_QUESTIONS.every(q => Array.isArray(q.reponses) && q.reponses.length === 12 &&
      q.reponses.every(r => typeof r.texte === "string" && r.texte.length > 0 && [1,2,5].includes(r.points)) &&
      q.reponses.some(r => r.points === 1) && q.reponses.some(r => r.points === 5))`));

  /* ---------- 1b. mute sur l'accueil ---------- */
  check("accueil : bouton mute présent", await ev(`!!document.querySelector("#btn-mute-home")`));
  await click("#btn-mute-home");
  check("accueil : mute ON → dn_muted=true + 🔇", await ev(`JSON.parse(localStorage.getItem("dn_muted")) === true && document.querySelector("#btn-mute-home").textContent === "🔇"`));
  await click("#btn-mute-home");
  check("accueil : mute OFF → dn_muted=false + 🔊", await ev(`JSON.parse(localStorage.getItem("dn_muted")) === false && document.querySelector("#btn-mute-home").textContent === "🔊"`));

  // Collecteur indépendant des questions affichées (pour vérifier l'absence de répétition).
  await ev(`(() => { window.__shown = []; const _s = setupTurnQuestion; setupTurnQuestion = function (t, q) { window.__shown.push(q.question); return _s(t, q); }; })()`);

  /* ---------- 2. réglage : 3 équipes ---------- */
  await click("#btn-play");
  await ev(`[...document.querySelectorAll("#seg-teams button")].find(b => b.textContent === "3").click()`);
  await ev(`(() => { const i = document.querySelectorAll("#teams-list input")[0]; i.value = "Les Champions"; i.dispatchEvent(new Event("input")); })()`);
  check("setup : 3 équipes", await ev(`document.querySelectorAll("#teams-list .team-row").length === 3`));
  await click("#btn-start");
  check("démarrage : équipe de départ aléatoire valide", await ev(`Number.isInteger(S.starter) && S.starter >= 0 && S.starter < S.teamCount`), String(await ev(`S.starter`)));
  // On force un départ déterministe (équipe 1) et deux questions avec bombe en tête de pioche,
  // pour que la suite scriptée reste reproductible malgré le tirage aléatoire.
  await ev(`(() => { const bs = QUESTIONS.filter(q => q.bombe); S.starter = 0; S.turnIndex = 0; S.usedQuestions = new Set(); S.deck = [...bs.slice(0, 2), ...S.deck.filter(q => q !== bs[0] && q !== bs[1])]; window.__shown = []; nextTurn(); })()`);

  /* ---------- 3. passation ---------- */
  check("handoff : équipe qui devine", (await text(".big-team")) === "Les Champions");
  check("handoff : mentionne l'équipe adverse", (await text(".explain")).toLowerCase().includes("adverse"));
  await click("#btn-go");

  /* ---------- 4. apparition de la question : les 3 boutons de bonus ---------- */
  check("question révélée : phase bonus", await ev(`S.turn.phase === "bonus" && !!document.querySelector(".screen.play.bonus-phase")`));
  check("question affichée en majuscules « Citez … »", await ev(`(() => { const el = document.querySelector(".question"); return getComputedStyle(el).textTransform === "uppercase" && /^citez 9/i.test(el.textContent); })()`));
  check("3 boutons de bonus : x2, +2, change", await ev(`(() => { const b = [...document.querySelectorAll(".bonus-btn .bonus-big")].map(e => e.textContent); return b.length === 3 && b[0] === "x2" && b[1] === "+2" && b[2] === "change"; })()`));
  check("note bonus reformulée", (await text(".bonus-note")) === "un seul bonus de score (x2 ou +2) par question · chaque bonus une seule fois par partie");
  check("les réponses ne sont pas encore affichées", await ev(`document.querySelectorAll(".ans").length === 0`));
  check("chrono à 60 mais pas encore lancé", await ev(`document.querySelector("#timer").textContent === "60" && S.timerId === null`));
  check("bouton confirmer « Sans bonus »", (await text("#confirm")).includes("Sans bonus"));
  const q1 = await text("#qtext");

  /* ---------- 4b. mute dans l'écran de jeu (sans re-render) ---------- */
  check("jeu : bouton mute présent", await ev(`!!document.querySelector("#btn-mute")`));
  await click("#btn-mute");
  check("jeu : mute ON → dn_muted=true + 🔇 (sans render)", await ev(`JSON.parse(localStorage.getItem("dn_muted")) === true && document.querySelector("#btn-mute").textContent === "🔇" && S.turn.phase === "bonus"`));
  await click("#btn-mute");
  check("jeu : mute OFF → dn_muted=false + 🔊", await ev(`JSON.parse(localStorage.getItem("dn_muted")) === false && document.querySelector("#btn-mute").textContent === "🔊"`));

  // sélection / désélection d'un bonus
  await click(`.bonus-btn[data-b="x2"]`);
  check("sélection x2 (surbrillance)", await ev(`S.turn.selectedBonus === "x2" && document.querySelector('.bonus-btn[data-b="x2"]').classList.contains("sel") && document.querySelector('.bonus-btn[data-b="x2"]').getAttribute("aria-pressed") === "true"`));
  check("confirmer affiche le bonus choisi", (await text("#confirm")).includes("x2"));
  await click(`.bonus-btn[data-b="x2"]`);
  check("re-clic désélectionne", await ev(`S.turn.selectedBonus === null && !document.querySelector('.bonus-btn[data-b="x2"]').classList.contains("sel")`));

  /* ---------- 5. « change » : nouvelle question, chrono 60, puis x2/+2 encore possibles ---------- */
  await click(`.bonus-btn[data-b="change"]`);
  check("confirmer affiche « change »", (await text("#confirm")).includes("change"));
  await click("#confirm");
  check("change : toujours en phase bonus", await ev(`S.turn.phase === "bonus"`));
  check("change : nouvelle question", (await text("#qtext")) !== q1);
  check("change : nouvelle bombe en bas de liste (à venir)", await ev(`!!S.turn.bomb && S.turn.q.bombe === S.turn.bomb.texte`));
  check("change : chrono remis à 60", await ev(`S.turn.timeLeft === 60 && document.querySelector("#timer").textContent === "60"`));
  check("change : bonus consommé et désactivé", await ev(`S.teams[0].bonuses.change === false && document.querySelector('.bonus-btn[data-b="change"]').disabled && document.querySelector('.bonus-btn[data-b="change"] .bonus-sub').textContent === "déjà utilisé"`));
  check("change : x2 et +2 toujours disponibles", await ev(`!document.querySelector('.bonus-btn[data-b="x2"]').disabled && !document.querySelector('.bonus-btn[data-b="plus2"]').disabled`));
  check("change : sélection remise à zéro", (await text("#confirm")).includes("Sans bonus"));

  /* ---------- 6. +2 : confirmé → chrono lancé, cartes +2, bombe inchangée ---------- */
  // Patch des vibrations AVANT d'entrer en phase de jeu.
  await ev(`window.navigator.vibrate = (p) => { (window.__vib = window.__vib || []).push(p); return true; }; window.__vib = [];`);
  await click(`.bonus-btn[data-b="plus2"]`);
  await click("#confirm");
  check("+2 confirmé : phase de jeu, chrono lancé", await ev(`S.turn.phase === "play" && S.timerId !== null && !document.querySelector("#bonus-panel")`));
  check("+2 confirmé : bonus consommé", await ev(`S.teams[0].bonuses.plus2 === false && S.turn.bonus === "plus2"`));
  check("+2 : chaque carte réponse gagne 2 pts", await ev(`S.turn.items.every(it => it.points === S.turn.q.reponses.find(r => r.texte === it.texte).points + 2)`));
  check("+2 : la bombe reste à -5", await ev(`S.turn.bomb ? S.turn.bomb.points === -5 : true`));
  check("+2 : étiquette bonus sur la carte", (await text(".q-block .tag")).includes("+2"));
  check("9 réponses affichées", await ev(`document.querySelectorAll(".ans:not(.bomb)").length === 9`));
  check("réponses en ordre alphabétique", await ev(`(() => { const t = [...document.querySelectorAll(".ans:not(.bomb) .txt")].map(e => e.textContent); const s = [...t].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" })); return JSON.stringify(t) === JSON.stringify(s); })()`));
  check("points affichés = points modifiés (+2)", await ev(`[...document.querySelectorAll(".ans:not(.bomb) .pts")].map(e => Number(e.textContent)).join() === S.turn.items.map(it => it.points).join()`));
  check("bombe en bas avec -5", await ev(`(() => { const rows = [...document.querySelectorAll(".ans")]; const last = rows[rows.length - 1]; return rows.length === 10 && last.classList.contains("bomb") && last.querySelector(".pts").textContent === "-5" && last.querySelector(".txt").textContent === S.turn.bomb.texte; })()`));

  /* ---------- 6b. haptiques : vibration au passage de 30, 10, 9, 8 ---------- */
  await ev(`S.turn.deadline = Date.now() + 30200`);
  await sleep(500);
  await ev(`S.turn.deadline = Date.now() + 10200`);
  // En sondant : 10, 9 et 8 sont franchis ~0.2 s / ~1.2 s / ~2.2 s après le décalage.
  let vib = [];
  for (let i = 0; i < 10; i++) {
    await sleep(300);
    vib = await ev(`window.__vib || []`);
    if (vib.filter((x) => x === 25).length >= 3) break;
  }
  check("haptiques : vibration à 30 puis 10/9/8", vib.includes(40) && vib.filter((x) => x === 25).length >= 3, JSON.stringify(vib));

  /* ---------- 7. toggle des réponses ---------- */
  await clickNth(".ans", 0);
  await sleep(220);
  check("clic : réponse sélectionnée (couleur)", await ev(`document.querySelectorAll(".ans")[0].classList.contains("selected") && document.querySelectorAll(".ans")[0].getAttribute("aria-pressed") === "true" && getComputedStyle(document.querySelectorAll(".ans")[0]).backgroundColor !== "rgb(255, 255, 255)"`));
  await clickNth(".ans", 0);
  check("re-clic : réponse désélectionnée", await ev(`!document.querySelectorAll(".ans")[0].classList.contains("selected")`));
  await click(`.ans.bomb`);
  await sleep(220);
  check("bombe cochéable (rouge)", await ev(`(() => { const b = document.querySelector(".ans.bomb"); return b.classList.contains("selected") && getComputedStyle(b).backgroundColor === "rgb(255, 77, 109)"; })()`));
  await click(`.ans.bomb`);
  await sleep(50);
  check("bombe décochéable", await ev(`!document.querySelector(".ans.bomb").classList.contains("selected")`));

  /* ---------- 8. fin du temps : reste sur l'écran, toujours cliquable ---------- */
  await clickNth(".ans", 0);
  await clickNth(".ans", 2);
  await ev(`S.turn.deadline = Date.now() + 250`);
  await sleep(800);
  check("temps écoulé : timeUp", await ev(`S.turn.timeUp === true`));
  check("temps écoulé : reste sur l'écran de jeu", await ev(`S.screen === "play" && !!document.querySelector(".screen.play")`));
  check("temps écoulé : chrono à 0 et note visible", await ev(`document.querySelector("#timer").textContent === "0" && document.querySelector(".screen.play").classList.contains("timeup") && getComputedStyle(document.querySelector(".timeup-note")).display !== "none"`));
  check("temps écoulé : bouton ⏭ prêt (pulse)", await ev(`document.querySelector("#next").classList.contains("ready")`));
  await clickNth(".ans", 4);
  check("temps écoulé : on peut encore cocher", await ev(`document.querySelectorAll(".ans")[4].classList.contains("selected")`));
  await clickNth(".ans", 0);
  check("temps écoulé : on peut encore décocher", await ev(`!document.querySelectorAll(".ans")[0].classList.contains("selected")`));
  const expected1 = await ev(`computeTurnPoints(S.turn)`);
  check("points du tour calculés", expected1 > 0, `(${expected1} pts)`);

  /* ---------- 9. validation ⏭ → écran résultat ---------- */
  await click("#next");
  check("⏭ : écran résultat", await ev(`S.screen === "result" && !!document.querySelector(".result-total")`));
  check("⏭ : total affiché = somme des points cochés", (await text(".result-total")) === `+${expected1} pts`, `(${await text(".result-total")})`);
  check("⏭ : score ajouté à l'équipe", await ev(`S.teams[0].score === ${expected1}`));
  check("résultat : étiquette du bonus", (await text(".tag")).toLowerCase().includes("+2"));
  check("résultat : réponses cochées en couleur, non cochées grisées", await ev(`document.querySelectorAll(".result .ans.selected").length === 2 && document.querySelectorAll(".result .ans.off").length === 8`));

  /* ---------- 10. équipe 2 : x2 (double tout, bombe incluse) ---------- */
  await click("#btn-next");
  check("passage équipe 2 (handoff)", await ev(`S.screen === "handoff" && S.turnIndex === 1`));
  check("handoff : nom équipe 2", (await text(".big-team")) === "Équipe 2");
  await click("#btn-go");
  check("équipe 2 : ses 3 bonus sont disponibles", await ev(`S.turn.phase === "bonus" && !document.querySelector(".bonus-btn[data-b='x2']").disabled && !document.querySelector(".bonus-btn[data-b='plus2']").disabled && !document.querySelector(".bonus-btn[data-b='change']").disabled`));
  await click(`.bonus-btn[data-b="x2"]`);
  await click("#confirm");
  check("x2 confirmé : phase de jeu, chrono lancé", await ev(`S.turn.phase === "play" && S.timerId !== null && S.turn.bonus === "x2"`));
  check("x2 : chaque carte réponse est doublée", await ev(`S.turn.items.every(it => it.points === S.turn.q.reponses.find(r => r.texte === it.texte).points * 2)`));
  check("x2 : la bombe est doublée aussi (-10)", await ev(`S.turn.bomb ? S.turn.bomb.points === -10 && document.querySelector(".ans.bomb .pts").textContent === "-10" : true`));
  const all2 = await ev(`document.querySelectorAll(".ans").length`);
  for (let k = 0; k < all2; k++) await clickNth(".ans", k);
  const exp2 = await ev(`computeTurnPoints(S.turn)`);
  await click("#next");
  check("équipe 2 : résultat", (await text(".result-total")) === `+${exp2} pts`, `(${exp2} pts)`);
  check("équipe 2 : x2 consommé pour toute la partie", await ev(`S.teams[1].bonuses.x2 === false && S.teams[1].bonuses.plus2 === true && S.teams[1].bonuses.change === true`));

  /* ---------- 11. équipe 3 : aucun bonus (confirmer sans sélection) ---------- */
  await click("#btn-next");
  check("passage équipe 3 (handoff)", await ev(`S.turnIndex === 2`));
  await click("#btn-go");
  await click("#confirm");
  check("sans bonus : chrono lancé sans modification", await ev(`S.turn.phase === "play" && S.turn.bonus === null && S.teams[2].bonuses.x2 && S.teams[2].bonuses.plus2 && S.teams[2].bonuses.change`));
  check("sans bonus : aucune étiquette bonus", await ev(`!document.querySelector(".q-block .tag")`));
  await clickNth(".ans", 0);
  await click("#next");

  /* ---------- 12. tableau des scores (nouveau visuel + pastilles bonus) ---------- */
  await click("#btn-next");
  check("fin de manche : tableau des scores", await ev(`S.screen === "scores"`));
  check("tableau : 3 lignes classées, leader en tête", await ev(`(() => {
    const rows = [...document.querySelectorAll(".rank-card .rank-row")];
    const pts = rows.map(r => parseInt(r.querySelector(".rank-pts").textContent, 10));
    return rows.length === 3 && rows[0].classList.contains("leader") && !rows[1].classList.contains("leader") && pts.every((p, i) => i === 0 || pts[i - 1] >= p) && S.teams.slice(0,3).every(t => pts.includes(t.score));
  })()`));
  check("tableau : badges de rang + barres colorées", await ev(`(() => {
    const rows = [...document.querySelectorAll(".rank-card .rank-row")];
    return rows.map(r => r.querySelector(".rank-badge").textContent).join() === "1,2,3" &&
      rows.every(r => r.querySelector(".rank-bar i") && r.querySelector(".rank-bar i").style.width !== "");
  })()`));
  check("tableau : pastilles bonus dispo (teal) vs utilisées (grisées)", await ev(`(() => {
    const rows = [...document.querySelectorAll(".rank-card .rank-row")];
    const chipsFor = (name) => {
      const row = rows.find(r => r.querySelector(".rank-name").textContent === name);
      return [...row.querySelectorAll(".cbonus")].map(c => ({ l: c.textContent.trim(), on: c.classList.contains("on") }));
    };
    const t0 = chipsFor("Les Champions"), t1 = chipsFor("Équipe 2"), t2 = chipsFor("Équipe 3");
    const labels = (a) => a.map(c => c.l).join(",");
    const st = (a, l) => a.find(c => c.l === l).on;
    return labels(t0) === "x2,+2,change" && labels(t1) === "x2,+2,change" && labels(t2) === "x2,+2,change"
      && st(t0, "x2") === true && st(t0, "+2") === false && st(t0, "change") === false
      && st(t1, "x2") === false && st(t1, "+2") === true && st(t1, "change") === true
      && st(t2, "x2") === true && st(t2, "+2") === true && st(t2, "change") === true;
  })()`));

  /* ---------- 13. manche suivante : bonus de l'équipe 1 = x2 seulement ---------- */
  await click("#btn-next");
  check("manche suivante : handoff équipe 1, manche 2", await ev(`S.screen === "handoff" && S.round === 1 && S.turnIndex === 0`));
  await click("#btn-go");
  check("équipe 1 : change et +2 désactivés, x2 disponible", await ev(`document.querySelector('.bonus-btn[data-b="change"]').disabled && document.querySelector('.bonus-btn[data-b="plus2"]').disabled && !document.querySelector('.bonus-btn[data-b="x2"]').disabled`));
  await click(`.bonus-btn[data-b="x2"]`);
  await click("#confirm");
  check("équipe 1 manche 2 : x2 appliqué", await ev(`S.turn.phase === "play" && S.turn.bonus === "x2" && S.teams[0].bonuses.x2 === false`));
  await click("#next");
  await click("#btn-next");
  check("équipe 2 manche 2 (handoff)", await ev(`S.screen === "handoff" && S.turnIndex === 1`));

  /* ---------- 14. fin de partie : podium + stats ---------- */
  await ev(`S.round = S.rounds - 1; S.turnIndex = 0; nextTurn()`);
  for (let idx = 0; idx < 3; idx++) {
    await click("#btn-go");
    await click("#confirm");
    if (idx === 0) await clickNth(".ans", 0);
    await click("#next");
    await sleep(40);
    await click("#btn-next");
  }
  check("fin de partie : écran podium", await ev(`S.screen === "final" && !!document.querySelector(".podium-stage")`));
  check("podium : 3 colonnes, vainqueur au centre (p1)", await ev(`(() => {
    const cols = [...document.querySelectorAll(".podium-stage .pcol")];
    const top = sortedTeams()[0];
    return cols.length === 3 && cols[1].classList.contains("p1") && cols[0].classList.contains("p2") && cols[2].classList.contains("p3") &&
      cols[1].querySelector(".pname").textContent === top.name && Number(cols[1].querySelector(".pblock .n").textContent) === top.score &&
      document.querySelector(".champ-name").textContent.includes(top.name);
  })()`));
  check("record sauvegardé", await ev(`(() => { const b = JSON.parse(localStorage.getItem("dn_best") || "null"); return !!b && typeof b.score === "number"; })()`));
  check("final : boutons Revanche / Nouvelle partie / Accueil", await ev(`!!document.querySelector("#btn-rematch") && !!document.querySelector("#btn-new") && !!document.querySelector("#btn-home")`));

  /* ---------- 14b. stats de fin de partie ---------- */
  check("final : carte « Stats de la partie » présente", await ev(`!!document.querySelector(".stats-card .stats-title")`));
  check("stats : nb de tours cohérent", await ev(`S.stats.turns === 7`), String(await ev(`S.stats.turns`)));
  check("stats : tuiles et nombres cohérents", await ev(`(() => {
    const st = S.stats;
    if (!document.querySelector(".stats-card")) return false;
    const tiles = [...document.querySelectorAll(".stats-card .stat")];
    const v = (label) => {
      const t = tiles.find(x => x.querySelector(".stat-l").textContent.toLowerCase().includes(label));
      return t ? t.querySelector(".stat-v").textContent.trim() : null;
    };
    const best = tiles.find(x => x.querySelector(".stat-l").textContent.toLowerCase().includes("meilleur tour"));
    return v("réponses trouvées") === st.found + " / " + st.possible
      && v("tours parfaits") === String(st.perfect)
      && v("bombes") === st.bombsTriggered + " / " + st.bombsShown
      && v("bonus") === st.bonusesUsed + " / " + st.bonusesTotal
      && !!best && best.querySelector(".stat-v").textContent.includes(st.best.team) && best.querySelector(".stat-v").textContent.includes(String(st.best.pts))
      && best.querySelector(".stat-q").textContent.length > 0;
  })()`), JSON.stringify(await ev(`S.stats`)));

  /* ---------- 14c. aucune question répétée dans la partie ---------- */
  check("aucune question répétée", await ev(`(() => { const a = window.__shown; return new Set(a).size === a.length && a.length > 0; })()`), String(await ev(`window.__shown.length`)) + " questions");

  /* ---------- 15. revanche : nouvelle partie, mêmes équipes ---------- */
  await click("#btn-rematch");
  check("revanche : nouvelle partie (handoff)", await ev(`S.screen === "handoff"`));
  check("revanche : scores remis à zéro", await ev(`S.teams.slice(0, S.teamCount).every(t => t.score === 0)`));
  check("revanche : bonus à nouveau disponibles", await ev(`S.teams.slice(0, S.teamCount).every(t => t.bonuses.x2 && t.bonuses.plus2 && t.bonuses.change)`));
  check("revanche : mêmes équipes", await ev(`(() => { const n = S.teams.slice(0, S.teamCount).map(t => t.name); return n.includes("Les Champions") && n.includes("Équipe 2") && n.includes("Équipe 3"); })()`));
  check("revanche : stats remises à zéro", await ev(`S.stats.turns === 0 && S.stats.found === 0`));
  check("revanche : équipe de départ aléatoire valide", await ev(`Number.isInteger(S.starter) && S.starter >= 0 && S.starter < S.teamCount`));

  /* ---------- 16. Mode solo ---------- */
  await ev(`localStorage.removeItem("dn_best_solo"); S.screen = "home"; render()`);
  await ev(`(() => { window.__soloShown = []; const _o = soloNextQuestion; soloNextQuestion = function () { const r = _o(); if (S.solo && S.solo.q) window.__soloShown.push(S.solo.q.question); return r; }; })()`);
  check("solo : bouton sur l'accueil + « à plusieurs »", await ev(`!!document.querySelector("#btn-solo") && (document.querySelector("#btn-play").textContent || "").includes("à plusieurs")`));
  await click("#btn-solo");
  check("solo : écran intro", await ev(`S.screen === "soloIntro" && !!document.querySelector("#btn-solo-go") && !!document.querySelector("#btn-solo-back")`));
  await click("#btn-solo-go");
  check("solo : play, score 0", await ev(`S.screen === "soloPlay" && !!S.solo && S.solo.score === 0 && S.solo.questionsDone === 0`));
  check("solo : question majuscules « Citez 9 »", await ev(`(() => { const el = document.querySelector(".question"); return /^citez 9/i.test(el.textContent) && getComputedStyle(el).textTransform === "uppercase"; })()`));
  check("solo : 9 slots vides + input", await ev(`document.querySelectorAll("#solo-grid .slot").length === 9 && document.querySelectorAll("#solo-grid .slot.found").length === 0 && !!document.querySelector("#solo-guess")`));

  const soloGuess = (txt) => ev(`(() => { const i = document.querySelector("#solo-guess"); i.value = ${JSON.stringify(txt)}; document.querySelector("#solo-form").dispatchEvent(new Event("submit", { cancelable: true })); })()`);

  // bonne réponse
  const aTxt = await ev(`S.solo.accepted[0].texte`);
  const aPts = await ev(`S.solo.accepted[0].points`);
  const dl0 = await ev(`S.solo.deadline`);
  await soloGuess(aTxt);
  check("solo : bonne réponse → 1 trouvée, slot 0 rempli", await ev(`S.solo.found.length === 1 && S.solo.totalFound === 1 && document.querySelectorAll("#solo-grid .slot.found").length === 1 && document.querySelectorAll("#solo-grid .slot")[0].textContent === ${JSON.stringify(aTxt)} && document.querySelectorAll("#solo-grid .slot")[0].classList.contains("found")`));
  check("solo : +2 s (deadline ≈ +2000)", await ev(`Math.abs(S.solo.deadline - (${dl0} + 2000)) < 500`));
  check("solo : chip score mise à jour", await ev(`Number(document.querySelector("#solo-score").textContent) === ${aPts}`), String(await ev(`document.querySelector("#solo-score").textContent`)));

  // doublon
  await soloGuess(aTxt);
  check("solo : doublon → « Déjà trouvé »", await ev(`(document.querySelector("#solo-feedback").textContent || "").includes("Déjà trouvé") && S.solo.found.length === 1`));

  // raté
  await soloGuess("zzzqqq");
  check("solo : raté → feedback + score inchangé", await ev(`(document.querySelector("#solo-feedback").textContent || "").includes("Raté") && S.solo.score === ${aPts} && S.solo.found.length === 1`));

  // accents / casse
  const accIdx = await ev(`S.solo.accepted.findIndex(a => !S.solo.found.includes(a) && /[À-ÿ]/.test(a.texte))`);
  const accTxt = accIdx >= 0 ? await ev(`S.solo.accepted[${accIdx}].texte`) : null;
  if (accTxt) {
    const accGuess = await ev(`normalizeAnswer(S.solo.accepted[${accIdx}].texte)`);
    await soloGuess(accGuess);
    check("solo : accents/casse tolérés", await ev(`S.solo.found.some(f => f.texte === ${JSON.stringify(accTxt)})`), `via « ${accGuess} »`);
  } else {
    check("solo : accents/casse (aucun accent trouvé → ignoré)", true);
  }

  // faute de frappe tolérée (réponse longue)
  const typo = await ev(`(() => { const a = S.solo.accepted.find(x => !S.solo.found.includes(x) && normalizeAnswer(x.texte).length >= 8); if (!a) return null; const n = normalizeAnswer(a.texte); const i = Math.max(1, Math.floor(n.length / 2)); const m = n.slice(0, i) + n.slice(i + 1); return { t: a.texte, g: m }; })()`);
  if (typo) {
    await soloGuess(typo.g);
    check("solo : faute de frappe tolérée", await ev(`S.solo.found.some(f => f.texte === ${JSON.stringify(typo.t)})`), `via « ${typo.g} »`);
  } else {
    check("solo : faute de frappe (aucune réponse >= 8 → ignoré)", true);
  }

  // Correspondance permissive (fonction pure).
  check("solo : « Obama » accepté pour « Barack Obama »", await ev(`answerMatches("Obama", "Barack Obama") && answerMatches("barack obama", "Barack Obama") && answerMatches("Obama", "Barack Hussein Obama") && answerMatches("barack", "Barack Obama")`));
  check("solo : plusieurs mots → un seul mot suffit (≥ 25 % du texte)", await ev(`answerMatches("le grand Barack Obama", "Barack Obama") && answerMatches("Barack Obama président", "Barack Obama")`));
  check("solo : mot < 25 % du texte tapé refusé", await ev(`!answerMatches("je pense vraiment que c est obama", "Barack Obama") && !answerMatches("je ne sais pas qui est obama", "Barack Obama") && !answerMatches("zzzqqq", "Barack Obama")`));

  // Préparer une question avec bombe pour la suivante, puis terminer la question courante (> 60 % des points).
  await ev(`(() => { const b = QUESTIONS.find(q => q.bombe && q.question !== S.solo.q.question && !S.usedQuestions.has(q.question)); if (b) S.deck.unshift(b); window.__soloBomb = b ? b.bombe : null; })()`);
  const bombTxt = await ev(`window.__soloBomb`);
  const preComplete = await ev(`({ s: S.solo.score, n: S.solo.found.length, dl: S.solo.deadline, q: S.solo.questionsDone, prog: S.solo.progress, thr: S.solo.threshold, total: S.solo.roundTotal })`);
  check("solo : barre de progression + marque à 60 %", await ev(`(() => { const mark = document.querySelector(".prog-mark"), track = document.querySelector("#solo-prog-track"), fill = document.querySelector("#solo-prog-fill"); if (!fill || !mark || !track) return false; const r = track.getBoundingClientRect(), m = mark.getBoundingClientRect(); const ratio = (m.left + m.width / 2 - r.left) / r.width; return Math.abs(ratio - 0.6) < 0.03 && track.textContent.includes("60") && getComputedStyle(fill).transitionDuration !== "0s"; })()`));
  check("solo : seuil = 60 % des points de la question", await ev(`Math.abs(S.solo.threshold - S.solo.roundTotal * 0.6) < 1e-9 && Math.abs(${preComplete.thr} - ${preComplete.total} * 0.6) < 1e-9`));
  await ev(`(() => { const f = document.querySelector("#solo-form"); const i = document.querySelector("#solo-guess"); let guard = 0; while (!S.solo.completed && guard++ < 15) { const a = S.solo.accepted.find(x => !S.solo.found.includes(x)); if (!a) break; i.value = a.texte; f.dispatchEvent(new Event("submit", { cancelable: true })); } })()`);
  const comp = await ev(`({ s: S.solo.score, dl: S.solo.deadline, q: S.solo.questionsDone, n: S.solo.found.length, prog: S.solo.progress, thr: S.solo.threshold, carry: S.solo.carry, foundPts: S.solo.foundPts, done: S.solo.completed })`);
  check("solo : manche réussie dès > 60 % des points (pas besoin des 9)", await ev(`S.solo.completed === true && S.solo.progress > S.solo.threshold && S.solo.foundPts + ${preComplete.prog} > ${preComplete.thr} && S.solo.questionsDone === ${preComplete.q + 1}`), String(await ev(`JSON.stringify({n:S.solo.found.length, prog:S.solo.progress, thr:S.solo.threshold})`)));
  check("solo : complétion au premier passage au-dessus de 60 %", await ev(`(() => { let p = ${preComplete.prog}; const f = S.solo.found.slice(${preComplete.n}); for (let k = 0; k < f.length - 1; k++) p += f[k].points; return p <= ${preComplete.thr} + 1e-9 && p + f[f.length - 1].points > ${preComplete.thr}; })()`));
  check("solo : +20 pts et +10 s à la manche", await ev(`S.solo.score === ${preComplete.s} + (${comp.foundPts} - ${preComplete.prog}) + 20 && Math.abs(S.solo.deadline - (${preComplete.dl} + 2000 * ${comp.n - preComplete.n} + 10000)) < 600`), String(await ev(`JSON.stringify({s:S.solo.score, q:S.solo.questionsDone, dl:S.solo.deadline})`)));
  check("solo : avance = moitié des points au-dessus de 60 %", await ev(`Math.abs(S.solo.carry - Math.round((${comp.prog} - ${comp.thr}) * 5) / 10) < 1e-9 && S.solo.carry > 0`), String(await ev(`S.solo.carry`)));
  check("solo : feedback « Plus de 60 % »", await ev(`(document.querySelector("#solo-feedback").textContent || "").includes("Plus de 60 %")`));
  check("solo : barre passée en mode dépassé", await ev(`document.querySelector("#solo-prog-fill").classList.contains("over")`));
  const qPrev = await ev(`S.solo.q.question`);
  await sleep(1500);
  check("solo : nouvelle question après la manche", await ev(`S.screen === "soloPlay" && S.solo.q.question !== ${JSON.stringify(qPrev)} && S.solo.found.length === 0 && S.solo.questionsDone === 1`));
  check("solo : avance conservée comme départ de la question suivante", await ev(`Math.abs(S.solo.headstart - ${comp.carry}) < 1e-9 && Math.abs(S.solo.progress - ${comp.carry}) < 1e-9 && S.solo.carry === 0 && (document.querySelector("#solo-prog-sub").textContent || "").includes("avance")`), String(await ev(`document.querySelector("#solo-prog-sub").textContent`)));
  check("solo : slots remis à zéro", await ev(`document.querySelectorAll("#solo-grid .slot.found").length === 0`));

  // tolérance « un mot suffit » en jeu (sur la question suivante)
  const part = await ev(`(() => { const a = S.solo.accepted.find(x => !S.solo.found.includes(x) && normalizeAnswer(x.texte).split(" ").length >= 2 && !S.solo.completed); if (!a) return null; const w = normalizeAnswer(a.texte).split(" ").filter(w => w.length >= 4).pop(); if (!w) return null; const same = S.solo.accepted.some(x => x.texte !== a.texte && normalizeAnswer(x.texte).split(" ").includes(w)); return { t: a.texte, w, unique: !same }; })()`);
  if (part && part.unique) {
    await soloGuess(part.w);
    check("solo : un seul mot d'une réponse multi-mots suffit (en jeu)", await ev(`S.solo.found.some(f => f.texte === ${JSON.stringify(part.t)})`), `via « ${part.w} »`);
  } else {
    check("solo : un seul mot d'une réponse multi-mots (pas de candidat unique → test fonction)", await ev(`answerMatches("obama", "Barack Obama")`));
  }

  if (bombTxt) {
    check("solo : prochaine question a une bombe", await ev(`typeof S.solo.bomb === "string" && S.solo.bomb.length > 0`));
    const s0 = await ev(`S.solo.score`), d0 = await ev(`S.solo.deadline`);
    await soloGuess(bombTxt);
    check("solo : bombe → -5 pts / -5 s", await ev(`S.solo.score === ${s0 - 5} && Math.abs(S.solo.deadline - (${d0} - 5000)) < 500 && S.solo.bombHit === true`), String(await ev(`S.solo.score`)));
    check("solo : feedback « BOMBE »", await ev(`(document.querySelector("#solo-feedback").textContent || "").includes("BOMBE")`));
    const s1 = await ev(`S.solo.score`), d1 = await ev(`S.solo.deadline`);
    await soloGuess(bombTxt);
    check("solo : bombe une seule fois", await ev(`S.solo.score === ${s1} && S.solo.deadline === ${d1}`));
  }

  check("solo : questions affichées toutes différentes", await ev(`(() => { const a = window.__soloShown || []; return a.length >= 2 && new Set(a).size === a.length; })()`), String(await ev(`window.__soloShown.length`)) + " questions");

  // mute en mode solo (sans re-render)
  check("solo : bouton mute présent", await ev(`!!document.querySelector("#btn-mute")`));
  const soloScoreMute = await ev(`S.solo.score`);
  await click("#btn-mute");
  check("solo : mute ON en place (même partie)", await ev(`JSON.parse(localStorage.getItem("dn_muted")) === true && document.querySelector("#btn-mute").textContent === "🔇" && S.screen === "soloPlay" && S.solo.score === ${soloScoreMute}`));
  await click("#btn-mute");
  check("solo : mute OFF", await ev(`JSON.parse(localStorage.getItem("dn_muted")) === false && document.querySelector("#btn-mute").textContent === "🔊"`));

  // abandon → écran final
  check("solo : bouton « Abandonner » présent", await ev(`!!document.querySelector("#btn-solo-giveup") && (document.querySelector("#btn-solo-giveup").textContent || "").toLowerCase().includes("abandonner")`));
  await click("#btn-solo-giveup");
  await sleep(150);
  check("solo : Abandonner → soloFinal + over", await ev(`S.screen === "soloFinal" && S.solo.over === true && !document.querySelector("#solo-form")`));
  check("solo : record sauvegardé localement", await ev(`(() => { const b = JSON.parse(localStorage.getItem("dn_best_solo")); return !!b && typeof b.score === "number" && typeof b.questions === "number"; })()`), String(await ev(`localStorage.getItem("dn_best_solo")`)));
  check("solo : boutons Rejouer / Accueil", await ev(`!!document.querySelector("#btn-solo-again") && !!document.querySelector("#btn-solo-home")`));
  const bestSolo = await ev(`JSON.parse(localStorage.getItem("dn_best_solo"))`);
  await click("#btn-solo-again");
  check("solo : Rejouer → nouvelle partie", await ev(`S.screen === "soloPlay" && S.solo.score === 0 && S.solo.questionsDone === 0 && S.solo.carry === 0 && S.solo.progress === 0 && S.solo.deadline > Date.now()`));
  // fin du chrono → écran final
  await ev(`S.solo.deadline = Date.now() + 250`);
  await sleep(700);
  check("solo : chrono 0 → soloFinal + over", await ev(`S.screen === "soloFinal" && S.solo.over === true`));
  await click("#btn-solo-home");
  check("solo : accueil affiche « Record solo »", await ev(`S.screen === "home" && document.body.textContent.includes("Record solo : " + ${bestSolo.score} + " pts · " + ${bestSolo.questions} + " question" + (${bestSolo.questions} === 1 ? "" : "s"))`));

  /* ---------- 17. Mode « Spécial sport » ---------- */
  // Collecteur des questions montrées pendant le test sport (texte + thème).
  await ev(`(() => { window.__sportShown = []; const _s = setupTurnQuestion; setupTurnQuestion = function (t, q) { window.__sportShown.push({ q: q.question, theme: q.theme }); return _s(t, q); }; })()`);
  check("sport : bouton #btn-sport sur l'accueil", await ev(`!!document.querySelector("#btn-sport")`));
  await click("#btn-sport");
  check("sport : #btn-sport → setup + theme=sport", await ev(`S.screen === "setup" && S.theme === "sport"`));
  check("sport : seg-theme[sport] actif, seg-theme[all] inactif", await ev(`document.querySelector('#seg-theme [data-theme="sport"]').classList.contains("on") && !document.querySelector('#seg-theme [data-theme="all"]').classList.contains("on")`));
  check("sport : bannière « Spécial sport »", await ev(`(document.querySelector(".banner").textContent || "").toLowerCase().includes("sport")`));

  await click("#btn-start");
  check("sport : deck 100 % sport", await ev(`S.deck.length > 0 && S.deck.every(q => q.theme === "sport")`));
  await ev(`S.starter = 0; S.turnIndex = 0; nextTurn()`);
  check("sport : question courante = sport", await ev(`S.turn.q && S.turn.q.theme === "sport"`));

  // Tour 1 (équipe 1) : bonus « change » → la question de remplacement doit rester sport.
  await click("#btn-go");
  await click(`.bonus-btn[data-b="change"]`);
  await click("#confirm");
  check("sport : change → remplacement toujours sport", await ev(`S.turn.phase === "bonus" && S.turn.q.theme === "sport"`));
  await click("#confirm");
  await click("#next");
  await click("#btn-next");

  // Tour 2 (équipe 2)
  await click("#btn-go");
  await click("#confirm");
  await click("#next");
  await click("#btn-next");

  // Tour 3 (équipe 3) → fin de manche
  await click("#btn-go");
  await click("#confirm");
  await click("#next");
  await click("#btn-next");
  check("sport : manche terminée → scores", await ev(`S.screen === "scores"`));
  check("sport : toutes les questions vues sont du sport", await ev(`window.__sportShown.length >= 4 && window.__sportShown.every(x => x.theme === "sport")`), JSON.stringify(await ev(`window.__sportShown.map(x => x.theme)`)));

  // Retour accueil → #btn-play doit repartir sur « tous les thèmes ».
  await ev(`S.screen = "home"; render()`);
  await click("#btn-play");
  check("sport : #btn-play → setup + theme=all", await ev(`S.screen === "setup" && S.theme === "all"`));
  await click("#btn-start");
  check("sport : deck multi-thèmes après #btn-play", await ev(`new Set(S.deck.map(q => q.theme)).size > 1`));

  // Le mode solo ignore S.theme : même après un état « sport », il puise dans toutes les questions.
  await ev(`S.theme = "sport"; S.screen = "home"; render()`);
  await click("#btn-solo");
  await click("#btn-solo-go");
  check("sport : solo ignore le thème (deck multi-thèmes)", await ev(`S.theme === "sport" && S.solo && new Set(S.deck.map(q => q.theme)).size > 1`));
  await ev(`S.screen = "home"; render()`);

  check("aucune erreur JS dans la page", pageErrors.length === 0, pageErrors.length ? "→ " + pageErrors.join(" | ") : "");

  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed}/${results.length} vérifications OK`);
  closing = true;
  await chrome.kill();
}

main().catch((e) => { console.error("E2E ERROR:", e.message); chrome.kill(); process.exit(1); });
