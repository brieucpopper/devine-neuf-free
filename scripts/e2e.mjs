/* Test de bout en bout via CDP (Chrome headless). Usage : node scripts/e2e.mjs */
import { spawn } from "node:child_process";

const PORT = 9333;
const chrome = spawn("google-chrome", [
  "--headless=new", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + PORT,
  "--user-data-dir=/tmp/user/1000/opencode/chrome-e2e-" + Date.now(), "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (path) => (await fetch(`http://127.0.0.1:${PORT}${path}`)).json();

async function main() {
  for (let i = 0; i < 30; i++) {
    try { await get("/json/version"); break; } catch { await sleep(300); }
  }
  const target = (await get("/json/list")).find((t) => t.type === "page");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let closing = false;
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onclose = () => { if (!closing) { console.error("CDP websocket closed"); chrome.kill(); process.exit(1); } };

  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception) + " ← " + expr.slice(0, 80));
    return r.result?.result?.value;
  };

  await sleep(500);
  await send("Page.enable"); await send("Runtime.enable");
  const baseUrl = process.env.BASE_URL || "http://127.0.0.1:8642";
  await send("Page.navigate", { url: baseUrl + "/index.html" });
  await sleep(1200);

  const results = [];
  const check = (name, ok, extra = "") => { results.push(`${ok ? "OK " : "FAIL"} ${name} ${extra}`); if (!ok) process.exitCode = 1; };

  // 1. écran d'accueil
  check("accueil", await ev(`!!document.querySelector(".logo")`));
  check("100 questions", await ev(`window.DEVINE_NEUF_QUESTIONS.length === 100`));

  // 2. setup : 3 équipes
  await ev(`document.getElementById("btn-play").click()`);
  await ev(`[...document.querySelectorAll("#seg-teams button")].find(b=>b.textContent==="3").click()`);
  await ev(`document.querySelectorAll("#teams-list input")[0].value="Les Champions";
           document.querySelectorAll("#teams-list input")[0].dispatchEvent(new Event("input"));`);
  check("setup 3 équipes", await ev(`document.querySelectorAll("#teams-list .team-row").length === 3`));
  await ev(`document.getElementById("btn-start").click()`);

  // 3. handoff -> jeu
  check("handoff", await ev(`!!document.querySelector(".big-team")`));
  await ev(`document.getElementById("btn-go").click()`);
  check("écran de jeu", await ev(`!!document.querySelector(".grid") && document.querySelectorAll(".grid .slot").length === 9`));
  check("chrono 60 s", await ev(`document.getElementById("timer").textContent === "60"`));

  // 4. jouer : soumettre des réponses. On récupère les réponses valides depuis l'état.
  const answers = await ev(`S.turn.accepted`);
  const bomb = await ev(`S.turn.q.bombe`);
  // une bonne réponse
  const type = (txt) => ev(`(() => { const i=document.getElementById("guess"); i.value=${JSON.stringify(txt)};
    document.getElementById("form").dispatchEvent(new Event("submit", {cancelable:true})); })()`);
  await type(answers[0]);
  check("bonne réponse validée", await ev(`S.turn.found.size === 1`));
  check("slot rempli", await ev(`document.querySelectorAll(".grid .slot.found").length === 1`));
  // accent + article : réponse tolérante
  const accented = answers[1].normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/(.)/g, (c, i, s) => i % 2 ? c.toUpperCase() : c).replace(/\s+/g, "  ");
  await type("  " + accented + " ");
  check("matching souple (casse/accents/espaces)", await ev(`S.turn.found.size === 2`));
  // déjà trouvé
  await type(answers[0]);
  check("doublon refusé", await ev(`S.turn.found.size === 2`));
  // réponse fausse
  await type("Zzzqqq wwwww");
  check("fausse réponse sans pénalité", await ev(`S.turn.found.size === 2`));
  // bombe
  if (bomb) {
    await type(bomb);
    check("bombe détectée", await ev(`S.turn.bombHit === true`));
  } else check("question sans bombe", true);

  // 5. joker indice
  await ev(`[...document.querySelectorAll(".jokers button")][0].click()`);
  check("joker indice révélé", await ev(`!!S.turn.hint || S.turn.found.size >= 9`));
  // joker temps
  await ev(`[...document.querySelectorAll(".jokers button")][1].click()`);
  check("joker +20 s", await ev(`S.turn.timeLeft > 60`));
  // terminer le tour
  await ev(`document.getElementById("btn-end").click()`);
  const pts = await ev(`S.lastTurn.pts`);
  const expected = await ev(`S.lastTurn.found.size * 10 + (S.lastTurn.found.size >= 9 ? 20 : 0) + (S.lastTurn.bombHit ? -10 : 0)`);
  check("calcul des points", pts === expected, `(${pts} pts)`);
  check("écran résultat", await ev(`!!document.querySelector(".delta")`));
  check("bonus 9 réponses si complet", pts === expected);

  // 6. équipe suivante -> handoff
  await ev(`document.getElementById("btn-next").click()`);
  check("passage à l'équipe 2", await ev(`S.turnIndex === 1 && !!document.querySelector(".big-team")`));

  // 7. complet : toutes les réponses d'un tour
  await ev(`document.getElementById("btn-go").click()`);
  const all = await ev(`S.turn.accepted.slice(0, 9)`);
  for (const a of all) await type(a);
  await sleep(1400); // l'auto-fin du tour a 900 ms de délai
  check("tour complet -> écran résultat", await ev(`S.screen === "result" && S.lastTurn.found.size === 9`));
  check("bonus les-9 appliqué", await ev(`S.lastTurn.pts === 110`));

  // 8. fin de manche -> tableau des scores
  await ev(`document.getElementById("btn-next").click()`); // équipe 3
  await ev(`document.getElementById("btn-go").click()`);
  await ev(`document.getElementById("btn-end").click()`);
  await ev(`document.getElementById("btn-next").click()`);
  check("tableau des scores", await ev(`S.screen === "scores" && document.querySelectorAll(".score-table tr").length === 3`),
    `(screen=${await ev(`S.screen`)}, rows=${await ev(`document.querySelectorAll(".score-table tr").length`)})`);

  // 9. rapide : simuler la fin de partie
  await ev(`S.round = S.rounds - 1; S.turnIndex = 0; nextTurn();`);
  check("retour au handoff", await ev(`S.screen === "handoff"`));
  console.log(results.join("\n"));
  closing = true;
  await chrome.kill();
}

main().catch((e) => { console.error("E2E ERROR:", e.message); chrome.kill(); process.exit(1); });
