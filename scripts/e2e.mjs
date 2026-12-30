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
  check("100 questions", await ev(`window.DEVINE_NEUF_QUESTIONS.length === 100`));
  check("banque pondérée valide (12 réponses, points 1/2/5)", await ev(`(() => {
    const qs = window.DEVINE_NEUF_QUESTIONS;
    return qs.every(q => Array.isArray(q.reponses) && q.reponses.length === 12 &&
      q.reponses.every(r => typeof r.texte === "string" && r.texte.length > 0 && [1,2,5].includes(r.points)) &&
      q.reponses.some(r => r.points === 1) && q.reponses.some(r => r.points === 5));
  })()`));

  /* ---------- 2. réglage : 3 équipes ---------- */
  await click("#btn-play");
  await ev(`[...document.querySelectorAll("#seg-teams button")].find(b => b.textContent === "3").click()`);
  await ev(`(() => { const i = document.querySelectorAll("#teams-list input")[0]; i.value = "Les Champions"; i.dispatchEvent(new Event("input")); })()`);
  check("setup : 3 équipes", await ev(`document.querySelectorAll("#teams-list .team-row").length === 3`));
  await click("#btn-start");
  // Force une question avec bombe pour couvrir ce cas de manière déterministe.
  await ev(`if (!S.turn.bomb) { S.deck.unshift(QUESTIONS.find(q => q.bombe)); nextTurn(); }`);

  /* ---------- 3. passation ---------- */
  check("handoff : équipe qui devine", (await text(".big-team")) === "Les Champions");
  check("handoff : mentionne l'équipe adverse", (await text(".explain")).toLowerCase().includes("adverse"));
  await click("#btn-go");

  /* ---------- 4. écran de jeu ---------- */
  check("écran de jeu", await ev(`!!document.querySelector(".screen.play")`));
  check("question affichée en majuscules « Citez … »", await ev(`(() => {
    const el = document.querySelector(".question");
    return getComputedStyle(el).textTransform === "uppercase" && /^citez 9/i.test(el.textContent);
  })()`));
  check("bannière = nom de l'équipe", (await text(".banner")) === "Les Champions");
  check("9 réponses affichées", await ev(`document.querySelectorAll(".ans:not(.bomb)").length === 9`));
  check("réponses en ordre alphabétique", await ev(`(() => {
    const t = [...document.querySelectorAll(".ans:not(.bomb) .txt")].map(e => e.textContent);
    const s = [...t].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }));
    return JSON.stringify(t) === JSON.stringify(s);
  })()`));
  check("points affichés par réponse (1/2/5)", await ev(`(() => {
    const p = [...document.querySelectorAll(".ans:not(.bomb) .pts")].map(e => Number(e.textContent));
    return p.length === 9 && p.every(x => [1,2,5].includes(x));
  })()`));
  check("bombe en bas (si présente) avec -5", await ev(`(() => {
    const rows = [...document.querySelectorAll(".ans")];
    const last = rows[rows.length - 1];
    return last.classList.contains("bomb") && last.querySelector(".pts").textContent === "-5" &&
      last.querySelector(".txt").textContent === S.turn.bomb.texte &&
      getComputedStyle(last.querySelector(".txt")).textTransform === "uppercase";
  })()`));
  check("chrono démarré (60 visible)", (await text("#timer")) === "60");
  check("barre de temps présente", await ev(`!!document.querySelector(".timerbar > i")`));

  /* ---------- 5. toggle des réponses ---------- */
  await clickNth(".ans", 0);
  await sleep(220); // laisse la transition CSS (120 ms) se terminer
  check("clic : réponse sélectionnée (couleur)", await ev(`document.querySelectorAll(".ans")[0].classList.contains("selected") && document.querySelectorAll(".ans")[0].getAttribute("aria-pressed") === "true"`));
  check("couleur sélectionnée différente", await ev(`getComputedStyle(document.querySelectorAll(".ans")[0]).backgroundColor !== "rgb(255, 255, 255)"`), `(${await ev(`getComputedStyle(document.querySelectorAll(".ans")[0]).backgroundColor`)})`);
  await clickNth(".ans", 0);
  check("re-clic : réponse désélectionnée", await ev(`!document.querySelectorAll(".ans")[0].classList.contains("selected")`));
  if (await ev(`!!S.turn.bomb`)) {
    await click(`.ans.bomb`);
    await sleep(220);
    check("bombe cochéable (rouge)", await ev(`(() => { const b = document.querySelector(".ans.bomb"); return b.classList.contains("selected") && getComputedStyle(b).backgroundColor === "rgb(255, 77, 109)"; })()`));
    await click(`.ans.bomb`);
    await sleep(50);
    check("bombe décochéable", await ev(`!document.querySelector(".ans.bomb").classList.contains("selected")`));
  }

  /* ---------- 6. fin du temps : reste sur l'écran, toujours cliquable ---------- */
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
  check("points du tour calculés (2 + 5 ou autres)", expected1 > 0, `(${expected1} pts)`);

  /* ---------- 7. validation ⏭ → écran résultat ---------- */
  await click("#next");
  check("⏭ : écran résultat", await ev(`S.screen === "result" && !!document.querySelector(".result-total")`));
  check("⏭ : total affiché = somme des points cochés", (await text(".result-total")) === `+${expected1} pts`, `(${await text(".result-total")})`);
  check("⏭ : score ajouté à l'équipe", await ev(`S.teams[0].score === ${expected1}`));
  check("résultat : réponses cochées en couleur, non cochées grisées", await ev(`(() => {
    const sel = document.querySelectorAll(".result .ans.selected").length;
    const off = document.querySelectorAll(".result .ans.off").length;
    return sel === 2 && off === (S.turn.bomb ? 8 : 7);
  })()`));

  /* ---------- 8. tour suivant : équipe 2 ---------- */
  await click("#btn-next");
  check("passage équipe 2 (handoff)", await ev(`S.screen === "handoff" && S.turnIndex === 1`));
  check("handoff : nom équipe 2", (await text(".big-team")) === "Équipe 2");

  /* ---------- 9. fin de manche → tableau des scores ---------- */
  for (const idx of [1, 2]) {
    await click("#btn-go");
    const all = await ev(`document.querySelectorAll(".ans").length`);
    for (let k = 0; k < all; k++) await clickNth(".ans", k);
    const exp = await ev(`computeTurnPoints(S.turn)`);
    await click("#next");
    check(`équipe ${idx + 1} : résultat`, (await text(".result-total")) === `+${exp} pts`, `(${exp} pts)`);
    await click("#btn-next");
  }
  check("fin de manche : tableau des scores", await ev(`S.screen === "scores"`));
  check("tableau : 3 équipes, triées par score", await ev(`(() => {
    const rows = [...document.querySelectorAll(".score-table tr")];
    const pts = rows.map(r => parseInt(r.querySelector(".pts").textContent, 10));
    return rows.length === 3 && pts.every((p, i) => i === 0 || pts[i - 1] >= p) && S.teams.slice(0,3).every(t => pts.includes(t.score));
  })()`));

  /* ---------- 10. manche suivante puis fin de partie ---------- */
  await click("#btn-next");
  check("manche suivante : handoff équipe 1, manche 2", await ev(`S.screen === "handoff" && S.round === 1 && S.turnIndex === 0`));
  await ev(`S.round = S.rounds - 1; S.turnIndex = 0; nextTurn()`);
  for (let idx = 0; idx < 3; idx++) {
    await click("#btn-go");
    if (idx === 0) { await clickNth(".ans", 0); } // une équipe marque au moins 1 point
    await click("#next");
    await sleep(50);
    await click("#btn-next");
  }
  check("fin de partie : podium", await ev(`S.screen === "final" && !!document.querySelector(".podium .winner")`));
  check("final : tableau complet + rejouer", await ev(`document.querySelectorAll(".score-table tr").length === 3 && !!document.querySelector("#btn-again")`));
  check("record sauvegardé", await ev(`(() => { const b = JSON.parse(localStorage.getItem("dn_best") || "null"); return !!b && typeof b.score === "number"; })()`));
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
