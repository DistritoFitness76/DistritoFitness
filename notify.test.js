"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("os");
const path = require("path");
const fs = require("fs");
const R = require("./rules");
const N = require("./notify");
const { createApp } = require("./server");

const NOW = new Date("2026-12-02T18:00:00Z");     // miércoles 2 dic 2026, 12:00 CDMX
let server, base, tg, tgPort, received = [], tgMode = "ok", cookie = "";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(25); } return false; }

before(async () => {
  R.setClock(() => NOW);
  // Telegram de mentira
  tg = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push({ url: req.url, body: JSON.parse(body || "{}") });
      if (tgMode === "500") { res.writeHead(500); return res.end("{}"); }
      if (tgMode === "badchat") { res.writeHead(400, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ ok: false, description: "Bad Request: chat not found" })); }
      res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, result: {} }));
    });
  });
  await new Promise((r) => tg.listen(0, "127.0.0.1", r));
  tgPort = tg.address().port;
  process.env.TELEGRAM_BOT_TOKEN = "TESTTOKEN";
  process.env.TELEGRAM_CHAT_ID = "111, 222";
  process.env.TELEGRAM_API_BASE = "http://127.0.0.1:" + tgPort;
  process.env.TELEGRAM_TIMEOUT_MS = "400";

  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "df76n-")), "t.sqlite");
  const app = await createApp({ file, adminPassword: "clave-de-prueba-123", rateLimit: false });
  await new Promise((r) => { server = app.listen(0, r); });
  base = "http://127.0.0.1:" + server.address().port;
  const l = await fetch(base + "/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "clave-de-prueba-123" }) });
  cookie = l.headers.get("set-cookie").split(";")[0];
});
after(() => { R.setClock(null); server.close(); tg.close(); delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_CHAT_ID; delete process.env.TELEGRAM_API_BASE; delete process.env.TELEGRAM_TIMEOUT_MS; });

async function api(p, { method = "GET", body, admin } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (admin) headers.Cookie = cookie;
  const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null; try { data = await res.json(); } catch (e) { /* sin cuerpo */ }
  return { status: res.status, data, res };
}
const person = (n, extra = {}) => ({ name: "Cliente " + n, phone: "55 9999 00" + String(10 + n), age: 30, ...extra });

test("una reserva nueva avisa a todos los chats con los datos importantes", async () => {
  received = []; N._reset(); tgMode = "ok";
  const r = await api("/api/bookings", { method: "POST", body: { ...person(1, { notes: "rodilla muy delicada" }), type: "plan", planId: "pro", weeks: 4, days: [1, 3, 5], time: "09:00", startWeek: "2026-12-07" } });
  assert.equal(r.status, 201);
  assert.ok(await until(() => received.length === 2), "debieron llegar 2 mensajes (2 chats)");
  assert.deepEqual(received.map((x) => x.body.chat_id).sort(), ["111", "222"]);
  assert.match(received[0].url, /^\/botTESTTOKEN\/sendMessage$/);
  const t = received[0].body.text;
  assert.match(t, /Nueva reserva/); assert.match(t, /Cliente 1/); assert.match(t, /55 9999 0011/);
  assert.match(t, /Plan PRO/); assert.match(t, /\$3,600/); assert.match(t, /12 clases/);
  assert.match(t, /lunes, miércoles, viernes a las 9:00 am/);
  assert.match(t, /\/admin/);
  assert.ok(!t.includes("rodilla"), "las notas (pueden ser de salud) no viajan en el aviso");
  assert.match(t, /notas/);
});

test("el aviso muestra el descuento y las clases sueltas y de prueba", async () => {
  received = []; N._reset();
  await api("/api/bookings", { method: "POST", body: { ...person(2, { age: 70 }), type: "single", date: "2026-12-10", time: "11:00" } });
  await api("/api/bookings", { method: "POST", body: { ...person(3), type: "trial", date: "2026-12-10", time: "12:00" } });
  assert.ok(await until(() => received.length === 4));
  const texts = received.map((x) => x.body.text);
  assert.ok(texts.some((t) => /Clase suelta · \$315 \(−10%\)/.test(t)));
  assert.ok(texts.some((t) => /Clase de prueba \(gratis\)/.test(t)));
});

test("cuando un cliente reagenda también llega un aviso", async () => {
  const c = await api("/api/bookings", { method: "POST", body: { ...person(4), type: "single", date: "2026-12-16", time: "07:00" } });
  const token = c.data.manageToken;
  const s = (await api("/api/my", { method: "POST", body: { tokens: [token] } })).data.bookings[0].sessions[0];
  received = []; N._reset();
  const r = await api("/api/my/reschedule", { method: "POST", body: { token, sessionId: s.id, date: "2026-12-17", time: "08:00" } });
  assert.equal(r.status, 200);
  assert.ok(await until(() => received.length === 2));
  const t = received[0].body.text;
  assert.match(t, /Cambio de horario/); assert.match(t, /Cliente 4/); assert.match(t, /Antes:/); assert.match(t, /Ahora:/);
});

test("si Telegram falla (error 500) la reserva se guarda igual", async () => {
  received = []; N._reset(); tgMode = "500";
  const r = await api("/api/bookings", { method: "POST", body: { ...person(5), type: "single", date: "2026-12-11", time: "11:00" } });
  assert.equal(r.status, 201);
  const list = (await api("/api/admin/bookings", { admin: true })).data.bookings;
  assert.ok(list.some((b) => b.name === "Cliente 5"), "la reserva debe estar guardada");
  tgMode = "ok";
  await wait(1300);          // el servidor reintenta una vez: se espera a que termine para no mezclar pruebas
});

test("si Telegram no responde, la reserva no se retrasa ni se pierde", async () => {
  N._reset();
  const old = process.env.TELEGRAM_API_BASE;
  process.env.TELEGRAM_API_BASE = "http://127.0.0.1:1";      // nada escucha ahí
  const t0 = Date.now();
  const r = await api("/api/bookings", { method: "POST", body: { ...person(6), type: "single", date: "2026-12-11", time: "10:00" } });
  assert.equal(r.status, 201);
  assert.ok(Date.now() - t0 < 1500, "la respuesta no debe esperar a Telegram");
  process.env.TELEGRAM_API_BASE = old;
});

test("el panel muestra si las alertas están activas y permite probarlas", async () => {
  const me = (await api("/api/admin/me", { admin: true })).data;
  assert.equal(me.alerts.telegram, true);
  assert.equal((await api("/api/admin/test-alert", { method: "POST", body: {} })).status, 401);   // sin sesión no se puede
  received = []; N._reset();
  const ok = await api("/api/admin/test-alert", { method: "POST", body: {}, admin: true });
  assert.equal(ok.data.ok, true);
  assert.ok(received.length === 2 && /Prueba de alertas/.test(received[0].body.text));
  tgMode = "badchat";
  const bad = await api("/api/admin/test-alert", { method: "POST", body: {}, admin: true });
  assert.equal(bad.data.ok, false);
  assert.match(bad.data.error, /chat not found/);          // el error de Telegram se le muestra al dueño
  tgMode = "ok";
});

test("tope anti-spam: no más de 40 avisos por hora", async () => {
  received = []; N._reset(); tgMode = "ok";
  process.env.TELEGRAM_CHAT_ID = "111";
  for (let i = 0; i < 45; i++) N.notify("aviso " + i);
  await wait(600);
  assert.equal(received.length, 41, "40 avisos + 1 mensaje que explica el tope");
  assert.match(received[40].body.text, /Muchos avisos seguidos/);
  process.env.TELEGRAM_CHAT_ID = "111, 222";
});

test("sin configurar no se envía nada y el panel lo indica", async () => {
  const keep = { t: process.env.TELEGRAM_BOT_TOKEN, c: process.env.TELEGRAM_CHAT_ID };
  delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_CHAT_ID;
  received = []; N._reset();
  const r = await api("/api/bookings", { method: "POST", body: { ...person(7), type: "single", date: "2026-12-14", time: "15:00" } });
  assert.equal(r.status, 201);
  await wait(300);
  assert.equal(received.length, 0);
  assert.equal((await api("/api/admin/me", { admin: true })).data.alerts.telegram, false);
  process.env.TELEGRAM_BOT_TOKEN = keep.t; process.env.TELEGRAM_CHAT_ID = keep.c;
});
