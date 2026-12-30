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
  const baseUrl = process.env.BASE_URL || "http://127.0.0.1:8642";
  await send("Page.navigate", { url: baseUrl + "/index.html" });
  await sleep(1200);

  const results = [];
  const check = (name, ok, extra = "") => { results.push(`${ok ? "OK  " : "FAIL"} ${name} ${extra}`); if (!ok) process.exitCode = 1; };

  /* ---------- 1. accueil + banque de questions ---------- */
  check("accueil", await ev(`!!document.querySelector(".logo")`));
  check("200 questions", await ev(`window.DEVINE_NEUF_QUESTIONS.length === 200`));
  const themeCounts = await ev(`(() => { const c = {}; window.DEVINE_NEUF_QUESTIONS.forEach(q => { c[q.theme] = (c[q.theme] || 0) + 1; }); return c; })()`);
  check("20 questions par thème (10 thèmes)", Object.keys(themeCounts).length === 10 && Object.values(themeCounts).every((n) => n === 20), JSON.stringify(themeCounts));
  check("banque pondérée valide (12 réponses, points 1/2/5)", await ev(`window.DEVINE_NEUF_QUESTIONS.every(q => Array.isArray(q.reponses) && q.reponses.length === 12 &&
      q.reponses.every(r => typeof r.texte === "string" && r.texte.length > 0 && [1,2,5].includes(r.points)) &&
      q.reponses.some(r => r.points === 1) && q.reponses.some(r => r.points === 5))`));

  /* ---------- 2. réglage : 3 équipes ---------- */
  await click("#btn-play");
  await ev(`[...document.querySelectorAll("#seg-teams button")].find(b => b.textContent === "3").click()`);
  await ev(`(() => { const i = document.querySelectorAll("#teams-list input")[0]; i.value = "Les Champions"; i.dispatchEvent(new Event("input")); })()`);
  check("setup : 3 équipes", await ev(`document.querySelectorAll("#teams-list .team-row").length === 3`));
  await click("#btn-start");
  // Force deux questions avec bombe en tête de pioche (question initiale + question de « change »).
  await ev(`(() => { const bs = QUESTIONS.filter(q => q.bombe); S.deck = [...bs.slice(0, 2), ...S.deck.filter(q => q !== bs[0] && q !== bs[1])]; nextTurn(); })()`);

  /* ---------- 3. passation ---------- */
  check("handoff : équipe qui devine", (await text(".big-team")) === "Les Champions");
  check("handoff : mentionne l'équipe adverse", (await text(".explain")).toLowerCase().includes("adverse"));
  await click("#btn-go");

  /* ---------- 4. apparition de la question : les 3 boutons de bonus ---------- */
  check("question révélée : phase bonus", await ev(`S.turn.phase === "bonus" && !!document.querySelector(".screen.play.bonus-phase")`));
  check("question affichée en majuscules « Citez … »", await ev(`(() => { const el = document.querySelector(".question"); return getComputedStyle(el).textTransform === "uppercase" && /^citez 9/i.test(el.textContent); })()`));
  check("3 boutons de bonus : x2, +2, change", await ev(`(() => { const b = [...document.querySelectorAll(".bonus-btn .bonus-big")].map(e => e.textContent); return b.length === 3 && b[0] === "x2" && b[1] === "+2" && b[2] === "change"; })()`));
  check("les réponses ne sont pas encore affichées", await ev(`document.querySelectorAll(".ans").length === 0`));
  check("chrono à 60 mais pas encore lancé", await ev(`document.querySelector("#timer").textContent === "60" && S.timerId === null`));
  check("bouton confirmer « Sans bonus »", (await text("#confirm")).includes("Sans bonus"));
  const q1 = await text("#qtext");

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
  await click(`.bonus-btn[data-b="plus2"]`);
  await click("#confirm");
  check("+2 confirmé : phase de jeu, chrono lancé", await ev(`S.turn.phase === "play" && S.timerId !== null && !document.querySelector("#bonus-panel")`));
  check("+2 confirmé : bonus consommé", await ev(`S.teams[0].bonuses.plus2 === false && S.turn.bonus === "plus2"`));
  check("+2 : chaque carte réponse gagne 2 pts", await ev(`S.turn.items.every(it => it.points === S.turn.q.reponses.find(r => r.texte === it.texte).points + 2)`));
  check("+2 : la bombe reste à -5", await ev(`S.turn.bomb.points === -5 && S.turn.bomb.points === S.turn.bomb.points`));
  check("+2 : étiquette bonus sur la carte", (await text(".q-block .tag")).includes("+2"));
  check("9 réponses affichées", await ev(`document.querySelectorAll(".ans:not(.bomb)").length === 9`));
  check("réponses en ordre alphabétique", await ev(`(() => { const t = [...document.querySelectorAll(".ans:not(.bomb) .txt")].map(e => e.textContent); const s = [...t].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" })); return JSON.stringify(t) === JSON.stringify(s); })()`));
  check("points affichés = points modifiés (+2)", await ev(`[...document.querySelectorAll(".ans:not(.bomb) .pts")].map(e => Number(e.textContent)).join() === S.turn.items.map(it => it.points).join()`));
  check("bombe en bas avec -5", await ev(`(() => { const rows = [...document.querySelectorAll(".ans")]; const last = rows[rows.length - 1]; return rows.length === 10 && last.classList.contains("bomb") && last.querySelector(".pts").textContent === "-5" && last.querySelector(".txt").textContent === S.turn.bomb.texte; })()`));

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

  /* ---------- 12. tableau des scores (nouveau visuel) ---------- */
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

  /* ---------- 14. fin de partie : podium ---------- */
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
  check("final : boutons Rejouer / Accueil", await ev(`!!document.querySelector("#btn-again") && !!document.querySelector("#btn-home")`));
  await click("#btn-again");
  check("rejouer : retour au réglage", await ev(`S.screen === "setup"`));

  check("aucune erreur JS dans la page", pageErrors.length === 0, pageErrors.length ? "→ " + pageErrors.join(" | ") : "");

  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed}/${results.length} vérifications OK`);
  closing = true;
  await chrome.kill();
}

main().catch((e) => { console.error("E2E ERROR:", e.message); chrome.kill(); process.exit(1); });
