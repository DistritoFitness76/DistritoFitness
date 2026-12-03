const Database = require("better-sqlite3");
const fs = require("fs");
const path = require("path");

function openDb(file) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS bookings (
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
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id TEXT NOT NULL REFERENCES bookings(id),
      date       TEXT NOT NULL,
      time       TEXT NOT NULL,
      attended   INTEGER NOT NULL DEFAULT 0,
      moved_from TEXT,
      active     INTEGER NOT NULL DEFAULT 1
    );
    -- Una sola clase por horario: lo garantiza la base de datos, aunque dos personas reserven al mismo tiempo.
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_slot ON sessions(date, time) WHERE active = 1;
    CREATE INDEX IF NOT EXISTS idx_sessions_booking ON sessions(booking_id);
    CREATE INDEX IF NOT EXISTS idx_bookings_phone ON bookings(phone_key);
    CREATE TABLE IF NOT EXISTS meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS blocks (
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      PRIMARY KEY (date, time)
    );
  `);
  db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('created_at', ?)").run(String(Date.now()));
  return db;
}
module.exports = { openDb };
