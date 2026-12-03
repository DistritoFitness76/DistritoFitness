// Copia segura de la base de datos (funciona aunque el servidor esté en uso).
// Uso:  node scripts/backup.js [carpeta-destino]
// Crea  <destino>/reservas-AAAA-MM-DD-HHMM.sqlite  y conserva las últimas 30 copias.
const path = require("path");
const fs = require("fs");
const Database = require("better-sqlite3");

const dataDir = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const src = path.join(dataDir, "reservas.sqlite");
const outDir = process.argv[2] || path.join(dataDir, "backups");
if (!fs.existsSync(src)) { console.error("No encuentro la base de datos en " + src); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });

const stamp = new Date().toISOString().slice(0, 16).replace("T", "-").replace(":", "");
const dest = path.join(outDir, "reservas-" + stamp + ".sqlite");
const db = new Database(src, { readonly: true });
db.backup(dest).then(() => {
  db.close();
  console.log("Copia creada: " + dest);
  const old = fs.readdirSync(outDir).filter((f) => /^reservas-.*\.sqlite$/.test(f)).sort().reverse().slice(30);
  old.forEach((f) => fs.unlinkSync(path.join(outDir, f)));
}).catch((e) => { console.error("No se pudo crear la copia:", e.message); process.exit(1); });
