/* Fusionne et valide data/questions/*.json -> js/questions.js (sans dépendance). */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = "data/questions";
const OUT = "js/questions.js";
const THEMES = new Set(["geographie", "histoire", "sport", "cinema", "musique", "sciences", "gastronomie", "marques", "culture-generale", "france"]);
const POINTS = new Set([1, 2, 5]);

const norm = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
const errors = [];
const all = [];
const files = readdirSync(DIR).filter((f) => f.endsWith(".json"));

for (const f of files) {
  let data;
  try {
    data = JSON.parse(readFileSync(join(DIR, f), "utf8"));
  } catch (e) {
    errors.push(`${f}: JSON invalide (${e.message})`);
    continue;
  }
  const localKeys = new Set();
  data.forEach((q, i) => {
    const id = `${f}#${i}`;
    if (q.theme !== f.replace(".json", "")) errors.push(`${id}: thème "${q.theme}" != nom du fichier`);
    if (!THEMES.has(q.theme)) errors.push(`${id}: thème inconnu "${q.theme}"`);
    if (typeof q.question !== "string" || q.question.length < 10) errors.push(`${id}: question invalide`);
    if (!Array.isArray(q.reponses) || q.reponses.length < 10) errors.push(`${id}: ${q.reponses?.length ?? 0} réponses (10 minimum attendu)`);
    const keys = new Set();
    for (const r of q.reponses || []) {
      if (!r || typeof r.texte !== "string" || !r.texte.trim()) { errors.push(`${id}: réponse sans texte`); continue; }
      if (!POINTS.has(r.points)) errors.push(`${id}: "${r.texte}" a des points invalides (${r.points}) — attendu 1, 2 ou 5`);
      const k = norm(r.texte);
      if (keys.has(k)) errors.push(`${id}: doublon de réponse "${r.texte}"`);
      keys.add(k);
    }
    if (q.bombe && keys.has(norm(q.bombe))) errors.push(`${id}: la bombe fait partie des réponses`);
    if (q.difficulte && ![1, 2, 3].includes(q.difficulte)) errors.push(`${id}: difficulté invalide`);
    const kq = norm(q.question);
    if (localKeys.has(kq)) errors.push(`${id}: question en double dans le fichier`);
    localKeys.add(kq);
    all.push({
      theme: q.theme, question: q.question,
      reponses: (q.reponses || []).map((r) => ({ texte: r.texte, points: r.points })),
      bombe: q.bombe || null, difficulte: q.difficulte || 2,
    });
  });
}

// doublons globaux
const seen = new Map();
all.forEach((q, i) => {
  const k = norm(q.question);
  if (seen.has(k)) errors.push(`question en double : "${q.question}" (${seen.get(k)} et #${i})`);
  else seen.set(k, i);
});

if (errors.length) {
  console.error("ERREURS DE VALIDATION :");
  errors.forEach((e) => console.error("  - " + e));
  process.exit(1);
}

const header = `/* Généré par scripts/build-questions.mjs — ne pas éditer à la main. */\nwindow.DEVINE_NEUF_QUESTIONS = `;
writeFileSync(OUT, header + JSON.stringify(all) + ";\n");

const byTheme = {};
const pts = { 1: 0, 2: 0, 5: 0 };
all.forEach((q) => {
  byTheme[q.theme] = (byTheme[q.theme] || 0) + 1;
  q.reponses.forEach((r) => { pts[r.points]++; });
});
const bombs = all.filter((q) => q.bombe).length;
console.log(`OK : ${all.length} questions écrites dans ${OUT}`);
console.log("Par thème :", JSON.stringify(byTheme));
console.log(`Bombes : ${bombs} · réponses par points :`, JSON.stringify(pts));
