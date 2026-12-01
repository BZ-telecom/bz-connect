// Vérification complète du projet, à lancer avant un build ou un envoi sur GitHub :
//   npm run check
// 1. TypeScript (types de l'app)            3. ESLint (si installé : npm install)
// 2. Syntaxe des fichiers Electron et tests  4. Tests de la passerelle push
// 5. Inclusions de index.html (src/views)
// S'arrête avec le code 1 si une étape échoue, pour qu'un script de build puisse s'y fier.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const results = [];

function step(label, fn) {
  process.stdout.write(`\n=== ${label}\n`);
  let ok;
  try {
    ok = fn();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    ok = false;
  }
  results.push({ label, ok });
}

// Lance Node lui-même (pas de shell : fonctionne pareil sous Windows, Mac et Linux)
const node = (args, cwd = root) => spawnSync(process.execPath, args, { cwd, stdio: "inherit" }).status === 0;
const bin = (pkg, file) => {
  const p = path.join(root, "node_modules", pkg, file);
  return fs.existsSync(p) ? p : undefined;
};
const files = (dir, ext) => {
  const full = path.join(root, dir);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full).filter((f) => f.endsWith(ext)).map((f) => path.join(dir, f));
};

step("TypeScript", () => {
  const tsc = bin("typescript", "bin/tsc");
  if (!tsc) throw new Error("TypeScript introuvable : lance « npm install »");
  return node([tsc, "--noEmit"]);
});

step("Syntaxe Electron et tests", () => {
  const list = [...files("electron", ".cjs"), ...files("tests", ".cjs"), ...files("scripts", ".mjs")];
  const bad = list.filter((f) => !node(["--check", f]));
  console.log(`${list.length - bad.length}/${list.length} fichiers valides`);
  return bad.length === 0;
});

step("ESLint", () => {
  const eslint = bin("eslint", "bin/eslint.js");
  if (!eslint) {
    console.log("ESLint pas encore installé : lance « npm install » (étape ignorée)");
    return true;
  }
  return node([eslint, "."]);
});

step("Tests de la passerelle push", () => node(["--test"], path.join(root, "push-gateway")));

step("Inclusions de index.html", () => {
  const missing = [];
  const scan = (file, depth = 0) => {
    const html = fs.readFileSync(file, "utf8");
    for (const [, inc] of html.matchAll(/<!-- @include ([\w./-]+\.html) -->/g)) {
      const target = path.join(root, "src", inc);
      if (!fs.existsSync(target)) missing.push(`${path.relative(root, file)} → src/${inc}`);
      else if (depth < 5) scan(target, depth + 1);
    }
  };
  scan(path.join(root, "index.html"));
  missing.forEach((m) => console.error(`Fichier manquant : ${m}`));
  if (!missing.length) console.log("Toutes les inclusions existent");
  return missing.length === 0;
});

console.log("\n=== Résultat");
for (const r of results) console.log(`${r.ok ? "OK    " : "ÉCHEC "} ${r.label}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
