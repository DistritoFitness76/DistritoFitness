"use strict";
// Capa de base de datos. Funciona con dos destinos, con el mismo código:
//   - Turso (base de datos gratuita en internet, no se borra cuando el servidor se duerme)
//   - un archivo local (para pruebas o si el servidor tiene disco permanente)
const { createClient } = require("@libsql/client");
const fs = require("fs");
const path = require("path");

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS bookings (
     id           TEXT PRIMARY KEY,
     type         TEXT NOT NULL CHECK (type IN ('trial','single','plan')),
     plan_id      TEXT,
     plan_name    TEXT NOT NULL,
     weeks        INTEGER NOT NULL DEFAULT 0,
     name         TEXT NOT NULL,
     phone        TEXT NOT NULL,
     phone_key    TEXT NOT NULL,
     age          INTEGER NOT NULL,
     notes        TEXT NOT NULL DEFAULT '',
     base_total   INTEGER NOT NULL,
     discount     REAL NOT NULL DEFAULT 0,
     total        INTEGER NOT NULL,
     paid         INTEGER NOT NULL DEFAULT 0,
     paid_at      INTEGER,
     cancelled    INTEGER NOT NULL DEFAULT 0,
     manage_token TEXT NOT NULL UNIQUE,
     created_at   INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS sessions (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     booking_id TEXT NOT NULL REFERENCES bookings(id),
     date       TEXT NOT NULL,
     time       TEXT NOT NULL,
     attended   INTEGER NOT NULL DEFAULT 0,
     moved_from TEXT,
     active     INTEGER NOT NULL DEFAULT 1
   )`,
  // Una sola clase por horario: lo garantiza la base de datos, aunque dos personas reserven al mismo tiempo.
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_slot ON sessions(date, time) WHERE active = 1`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_booking ON sessions(booking_id)`,
  `CREATE INDEX IF NOT EXISTS idx_bookings_phone ON bookings(phone_key)`,
  `CREATE TABLE IF NOT EXISTS blocks (
     date TEXT NOT NULL,
     time TEXT NOT NULL,
     PRIMARY KEY (date, time)
   )`,
  `CREATE TABLE IF NOT EXISTS meta (
     key   TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`
];

const toObjects = (res) => res.rows.map((r) => {
  const o = {};
  res.columns.forEach((c, i) => { o[c] = r[i]; });
  return o;
});

const isLocalUrl = (u) => /^(https?|libsql|wss?):\/\/(127\.0\.0\.1|localhost)/.test(u);

// opciones: { tursoUrl, tursoToken }  o  { file }
async function openDb({ tursoUrl, tursoToken, file }) {
  let client, kind;
  if (tursoUrl) {
    if (!tursoToken && !isLocalUrl(tursoUrl)) throw new Error("Falta TURSO_AUTH_TOKEN (el token de tu base de datos Turso).");
    // https:// usa conexiones simples, más estables en servidores que se duermen
    client = createClient({ url: tursoUrl.replace(/^libsql:\/\//, "https://"), authToken: tursoToken || undefined });
    kind = "turso";
  } else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    client = createClient({ url: "file:" + file });
    kind = "file";
  }
  await client.batch(SCHEMA, "write");
  await client.execute({ sql: "INSERT OR IGNORE INTO meta (key, value) VALUES ('created_at', ?)", args: [String(Date.now())] });

  return {
    kind,
    get: async (sql, args = []) => toObjects(await client.execute({ sql, args }))[0],
    all: async (sql, args = []) => toObjects(await client.execute({ sql, args })),
    run: async (sql, args = []) => ({ changes: (await client.execute({ sql, args })).rowsAffected }),
    // varias instrucciones juntas: o se guardan todas o no se guarda ninguna
    batch: async (statements) => client.batch(statements, "write"),
    close: () => client.close()
  };
}
module.exports = { openDb };
