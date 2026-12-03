// Copia de seguridad de todo lo guardado, en un archivo JSON.
// Uso:  node backup.js [carpeta-destino]
// Funciona igual con Turso (si defines TURSO_DATABASE_URL y TURSO_AUTH_TOKEN) o con el archivo local.
// Tip: también puedes descargar la misma copia desde el panel (Clientes -> "Descargar copia de seguridad").
const path = require("path");
const fs = require("fs");
const { openDb } = require("./db");

(async () => {
  const dataDir = process.env.DATA_DIR || path.join(__dirname, "data");
  const outDir = process.argv[2] || path.join(dataDir, "backups");
  const db = await openDb({ tursoUrl: process.env.TURSO_DATABASE_URL, tursoToken: process.env.TURSO_AUTH_TOKEN, file: path.join(dataDir, "reservas.sqlite") });
  const data = {
    exportedAt: new Date().toISOString(),
    bookings: await db.all("SELECT * FROM bookings ORDER BY created_at"),
    sessions: await db.all("SELECT * FROM sessions ORDER BY date, time"),
    blocks: await db.all("SELECT * FROM blocks ORDER BY date, time")
  };
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace("T", "-").replace(":", "");
  const dest = path.join(outDir, "reservas-" + stamp + ".json");
  fs.writeFileSync(dest, JSON.stringify(data, null, 2));
  console.log("Copia creada: " + dest + " (" + data.bookings.length + " reservas, " + data.blocks.length + " horas bloqueadas)");
  const old = fs.readdirSync(outDir).filter((f) => /^reservas-.*\.json$/.test(f)).sort().reverse().slice(30);
  old.forEach((f) => fs.unlinkSync(path.join(outDir, f)));
  db.close();
})().catch((e) => { console.error("No se pudo crear la copia:", e.message); process.exit(1); });
