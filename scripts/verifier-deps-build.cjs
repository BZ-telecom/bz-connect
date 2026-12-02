// Verifie que les outils de build (electron-builder, Capacitor CLI, node-gyp)
// fonctionnent avec les versions de tar et minimatch installees.
// Usage : node scripts/verifier-deps-build.cjs   (depuis la racine du projet)
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createRequire } = require("module");

const root = process.cwd();
const nm = path.join(root, "node_modules");
let erreurs = 0;

function pkgVersionFrom(file, name) {
  let dir = path.dirname(file);
  while (dir !== path.dirname(dir)) {
    const p = path.join(dir, "package.json");
    if (fs.existsSync(p)) {
      try {
        const j = JSON.parse(fs.readFileSync(p, "utf8"));
        if (j.name === name) return `${j.version} (${path.relative(root, dir)})`;
      } catch {}
    }
    dir = path.dirname(dir);
  }
  return "?";
}

function walk(dir, out) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    if (e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(c|m)?js$/.test(e.name)) out.push(p);
  }
  return out;
}

function scan(pkgDir, dep) {
  const files = walk(pkgDir, []);
  const imports = [];
  const members = new Set();
  const reImp = new RegExp(`(require\\(|from |import\\()\\s*["']${dep}(/[^"']*)?["']`);
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    if (!reImp.test(src)) continue;
    src.split(/\r?\n/).forEach((l, i) => {
      if (reImp.test(l)) imports.push(`${path.relative(pkgDir, f)}:${i + 1}: ${l.trim().slice(0, 160)}`);
    });
    // Noms de variables lies a l'import, puis membres utilises (tar.x, (0, tar_1.extract), ...)
    const vars = new Set();
    const reVar = new RegExp(`(?:const|let|var)\\s+([\\w$]+)\\s*=\\s*(?:[\\w$.]+\\(\\s*)?require\\(["']${dep}["']\\)`, "g");
    let m;
    while ((m = reVar.exec(src))) vars.add(m[1]);
    const reStar = new RegExp(`import\\s+\\*\\s+as\\s+([\\w$]+)\\s+from\\s+["']${dep}["']`, "g");
    while ((m = reStar.exec(src))) vars.add(m[1]);
    const reNamed = new RegExp(`(?:import\\s*\\{([^}]*)\\}\\s*from\\s*["']${dep}["']|(?:const|let|var)\\s*\\{([^}]*)\\}\\s*=\\s*require\\(["']${dep}["']\\))`, "g");
    while ((m = reNamed.exec(src))) {
      (m[1] || m[2]).split(",").map((s) => s.trim().split(/\s+as\s+|\s*:\s*/)[0]).filter(Boolean).forEach((n) => members.add(n));
    }
    for (const v of vars) {
      const reMem = new RegExp(`\\b${v.replace(/\$/g, "\\$")}\\.([A-Za-z_$][\\w$]*)(?:\\.([A-Za-z_$][\\w$]*))?`, "g");
      while ((m = reMem.exec(src))) members.add(m[1] === "default" && m[2] ? "default." + m[2] : m[1]);
    }
  }
  // "tar.gz", "tar.xz"... dans des chaines (extensions de fichiers) ne sont pas des appels
  const ext = new Set(["gz", "xz", "bz2", "lz", "zst", "7z", "br"]);
  return { imports, members: [...members].filter((n) => n !== "default" && n !== "__esModule" && !(dep === "tar" && ext.has(n))) };
}

async function check(consumer, dep, fnTest) {
  const pkgDir = path.join(nm, ...consumer.split("/"));
  console.log(`\n### ${consumer} -> ${dep}`);
  if (!fs.existsSync(pkgDir)) { console.log("  (non installe)"); return; }
  const { imports, members } = scan(pkgDir, dep);
  if (!imports.length) console.log("  aucune importation trouvee");
  imports.slice(0, 12).forEach((l) => console.log("  " + l));
  if (imports.length > 12) console.log(`  ... (${imports.length - 12} autres)`);
  console.log("  membres utilises : " + (members.join(", ") || "(aucun detecte)"));
  const req = createRequire(path.join(pkgDir, "package.json"));
  let mod;
  try {
    const resolved = req.resolve(dep);
    console.log("  version resolue : " + pkgVersionFrom(resolved, dep));
    mod = req(dep);
  } catch (e) {
    erreurs++;
    console.log("  ERREUR chargement : " + e.message.split("\n")[0]);
    return;
  }
  // Interop TypeScript/tslib : x.default vaut le module lui-meme s'il n'est pas marque __esModule
  const viaDefault = mod && mod.__esModule ? mod.default : mod;
  const manquants = members.filter((n) =>
    n.startsWith("default.") ? !viaDefault || viaDefault[n.slice(8)] === undefined : mod[n] === undefined,
  );
  if (manquants.length) { erreurs++; console.log("  ERREUR membres absents : " + manquants.join(", ")); }
  else console.log("  membres presents : OK");
  try { await fnTest(mod); console.log("  test fonctionnel : OK"); }
  catch (e) { erreurs++; console.log("  ERREUR test fonctionnel : " + e.message.split("\n")[0]); }
}

// Teste les trois facons dont les outils appellent tar (toutes asynchrones) :
// create/extract avec fichier (electron-builder, Capacitor), extract en flux (node-gyp).
async function testTar(tar) {
  const { pipeline } = require("stream/promises");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bz-tar-"));
  try {
    const src = path.join(tmp, "src");
    fs.mkdirSync(path.join(src, "d"), { recursive: true });
    fs.writeFileSync(path.join(src, "d", "a.txt"), "bonjour");
    const file = path.join(tmp, "t.tgz");
    await tar.create({ gzip: true, portable: true, file, cwd: src, prefix: "p" }, ["d"]);
    const dst1 = path.join(tmp, "dst1");
    fs.mkdirSync(dst1);
    await tar.extract({ file, cwd: dst1, strip: 1 });
    if (fs.readFileSync(path.join(dst1, "d", "a.txt"), "utf8") !== "bonjour") throw new Error("extract fichier");
    const dst2 = path.join(tmp, "dst2");
    fs.mkdirSync(dst2);
    await pipeline(fs.createReadStream(file), tar.extract({ strip: 1, cwd: dst2, filter: () => true, onwarn: () => {} }));
    if (fs.readFileSync(path.join(dst2, "d", "a.txt"), "utf8") !== "bonjour") throw new Error("extract flux");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function testMinimatch(mm) {
  const fn = typeof mm === "function" ? mm : mm.minimatch;
  if (typeof fn !== "function") throw new Error("fonction minimatch absente");
  if (!fn("out/a/b.js", "**/*.js")) throw new Error("motif **/*.js non reconnu");
  if (fn("out/a/b.map", "**/*.js")) throw new Error("faux positif");
  if (!fn("node_modules/x/README.md", "!**/*.js", { dot: true })) throw new Error("negation non reconnue");
  const C = mm.Minimatch || fn.Minimatch;
  if (C && !new C("**/*.node", { dot: true }).match("a/b/c.node")) throw new Error("Minimatch.match");
}

(async () => {
  console.log("Node " + process.version + " - " + new Date().toISOString());
  await check("app-builder-lib", "tar", testTar);
  await check("@capacitor/cli", "tar", testTar);
  await check("node-gyp", "tar", testTar);
  await check("app-builder-lib", "minimatch", testMinimatch);
  await check("@electron/universal", "minimatch", testMinimatch);
  console.log(`\nRESULTAT : ${erreurs === 0 ? "OK" : erreurs + " erreur(s)"}`);
  process.exitCode = erreurs ? 1 : 0;
})();
