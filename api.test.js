"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const R = require("./rules");
const os = require("os");
const path = require("path");
const fs = require("fs");
const { createApp } = require("./server");

// Miércoles 2 de diciembre de 2026, 12:00 hora de Ciudad de México.
const NOW = new Date("2026-12-02T18:00:00Z");
let server, base, cookie = "";

before(async () => {
  R.setClock(() => NOW);
  // Por defecto prueba con un archivo local. Con TEST_TURSO_URL prueba contra un servidor libSQL/Turso (HTTP).
  const where = process.env.TEST_TURSO_URL
    ? { tursoUrl: process.env.TEST_TURSO_URL }
    : { file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "df76-")), "t.sqlite") };
  const app = await createApp({ ...where, adminPassword: "clave-de-prueba-123", rateLimit: false });
  await new Promise((r) => { server = app.listen(0, r); });
  base = "http://127.0.0.1:" + server.address().port;
});
after(() => { R.setClock(null); server.close(); });

async function api(path, { method = "GET", body, admin } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (admin) headers.Cookie = cookie;
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch (e) { /* sin cuerpo */ }
  return { status: res.status, data, res };
}
const person = (n, extra = {}) => ({ name: "Cliente " + n, phone: "55 1234 56" + String(10 + n), age: 30, ...extra });

test("config expone planes, horarios y la fecha de hoy del negocio", async () => {
  const { data } = await api("/api/config");
  assert.equal(data.today, "2026-12-02");
  assert.equal(data.plans.length, 3);
  assert.deepEqual(data.hours["5"], [7, 8, 9, 10, 11, 12]);
  assert.equal(data.hours["1"].at(-1), 19);
});

test("plan básico por mes: 2 días x 4 semanas = 8 clases, $2,600, misma hora", async () => {
  const { status, data } = await api("/api/bookings", { method: "POST", body: { ...person(1), type: "plan", planId: "basico", weeks: 4, days: [1, 3], time: "08:00", startWeek: "2026-12-07" } });
  assert.equal(status, 201);
  assert.equal(data.booking.total, 2600);
  assert.equal(data.booking.sessions.length, 8);
  assert.ok(data.booking.sessions.every((s) => s.time === "08:00"));
  assert.equal(data.booking.sessions[0].date, "2026-12-07");
  assert.equal(data.booking.sessions[1].date, "2026-12-09");
  assert.equal(data.booking.sessions[7].date, "2026-12-30");
  assert.ok(data.manageToken.length >= 20);
});

test("no se puede reservar un horario ya ocupado", async () => {
  const { status, data } = await api("/api/bookings", { method: "POST", body: { ...person(2), type: "single", date: "2026-12-07", time: "08:00" } });
  assert.equal(status, 409);
  assert.match(data.error, /apartar/);
});

test("la disponibilidad muestra los horarios ocupados sin datos personales", async () => {
  const { data } = await api("/api/availability?from=2026-12-07&to=2026-12-08");
  assert.ok(data.busy.includes("2026-12-07 08:00"));
  assert.equal(JSON.stringify(data).includes("Cliente"), false);
});

test("descuento del 10% solo si la edad es mayor a 60", async () => {
  const a = await api("/api/bookings", { method: "POST", body: { ...person(3, { age: 61 }), type: "plan", planId: "pro", weeks: 1, days: [1, 2, 3], time: "10:00", startWeek: "2026-12-14" } });
  assert.equal(a.status, 201);
  assert.equal(a.data.booking.baseTotal, 1050);
  assert.equal(a.data.booking.total, 945);
  const b = await api("/api/bookings", { method: "POST", body: { ...person(4, { age: 60 }), type: "single", date: "2026-12-10", time: "11:00" } });
  assert.equal(b.data.booking.total, 350);
  const c = await api("/api/bookings", { method: "POST", body: { ...person(5, { age: 70 }), type: "single", date: "2026-12-10", time: "12:00" } });
  assert.equal(c.data.booking.total, 315);
});

test("precios por semana y por mes de los tres planes", () => {
  assert.equal(R.pricing("plan", "basico", 1, 30).total, 700);
  assert.equal(R.pricing("plan", "basico", 4, 30).total, 2600);
  assert.equal(R.pricing("plan", "pro", 1, 30).total, 1050);
  assert.equal(R.pricing("plan", "pro", 4, 30).total, 3600);
  assert.equal(R.pricing("plan", "intensivo", 1, 30).total, 1400);
  assert.equal(R.pricing("plan", "intensivo", 4, 30).total, 4400);
  assert.equal(R.pricing("plan", "intensivo", 4, 61).total, 3960);
  assert.equal(R.pricing("trial", null, 0, 70).total, 0);
});

test("horarios: lun-jue 7am a 8pm, viernes 7am a 1pm, sin fines de semana", async () => {
  assert.equal(R.slotValid("2026-12-07", "19:00"), true);   // lunes 7 pm
  assert.equal(R.slotValid("2026-12-07", "20:00"), false);  // lunes 8 pm no
  assert.equal(R.slotValid("2026-12-07", "06:00"), false);
  assert.equal(R.slotValid("2026-12-11", "07:00"), true);   // viernes 7 am
  assert.equal(R.slotValid("2026-12-11", "12:00"), true);
  assert.equal(R.slotValid("2026-12-11", "13:00"), false);  // viernes 1 pm no
  assert.equal(R.slotValid("2026-12-12", "09:00"), false);  // sábado
  assert.equal(R.slotValid("2026-12-13", "09:00"), false);  // domingo
  const r = await api("/api/bookings", { method: "POST", body: { ...person(6), type: "single", date: "2026-12-11", time: "14:00" } });
  assert.equal(r.status, 400);
});

test("validaciones: pasado, hoy, datos incompletos, plan con días incorrectos", async () => {
  const bodies = [
    { ...person(7), type: "single", date: "2026-12-02", time: "18:00" },                 // hoy
    { ...person(7), type: "single", date: "2026-12-01", time: "09:00" },                 // pasado
    { ...person(7), name: "", type: "single", date: "2026-12-08", time: "09:00" },       // sin nombre
    { ...person(7), phone: "123", type: "single", date: "2026-12-08", time: "09:00" },   // teléfono corto
    { ...person(7), age: 0, type: "single", date: "2026-12-08", time: "09:00" },         // edad
    { ...person(7), type: "plan", planId: "pro", weeks: 4, days: [1, 2], time: "09:00", startWeek: "2026-12-14" },     // pro requiere 3 días
    { ...person(7), type: "plan", planId: "basico", weeks: 4, days: [1, 2], time: "09:00", startWeek: "2026-12-09" },  // no es lunes
    { ...person(7), type: "plan", planId: "basico", weeks: 3, days: [1, 2], time: "09:00", startWeek: "2026-12-14" },  // semanas inválidas
    { ...person(7), type: "plan", planId: "nope", weeks: 4, days: [1, 2], time: "09:00", startWeek: "2026-12-14" }
  ];
  for (const body of bodies) {
    const r = await api("/api/bookings", { method: "POST", body });
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test("la clase de prueba es gratis y solo una por teléfono", async () => {
  const body = { ...person(8), type: "trial", date: "2026-12-08", time: "09:00" };
  const a = await api("/api/bookings", { method: "POST", body });
  assert.equal(a.status, 201);
  assert.equal(a.data.booking.total, 0);
  const b = await api("/api/bookings", { method: "POST", body: { ...body, time: "10:00" } });
  assert.equal(b.status, 409);
  assert.match(b.data.error, /prueba/);
});

test("reagendar un plan: solo dentro de la misma semana y con 24 h de aviso", async () => {
  const created = await api("/api/bookings", { method: "POST", body: { ...person(9), type: "plan", planId: "basico", weeks: 1, days: [2, 4], time: "17:00", startWeek: "2026-12-14" } });
  const token = created.data.manageToken;
  const my = await api("/api/my", { method: "POST", body: { tokens: [token] } });
  const s = my.data.bookings[0].sessions[0];           // martes 15 de diciembre 5 pm
  assert.equal(s.date, "2026-12-15");
  assert.equal(s.canReschedule, true);
  assert.deepEqual(s.allowedDates, ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]);
  // otra semana: no
  let r = await api("/api/my/reschedule", { method: "POST", body: { token, sessionId: s.id, date: "2026-12-22", time: "17:00" } });
  assert.equal(r.status, 400);
  // misma semana pero en un horario que ya tiene otro cliente (Cliente 1, lunes 14 a las 8): no
  r = await api("/api/my/reschedule", { method: "POST", body: { token, sessionId: s.id, date: "2026-12-14", time: "08:00" } });
  assert.equal(r.status, 409);
});

test("reagendar un plan dentro de la misma semana funciona y libera el horario viejo", async () => {
  const created = await api("/api/bookings", { method: "POST", body: { ...person(10), type: "plan", planId: "basico", weeks: 1, days: [1, 3], time: "18:00", startWeek: "2026-12-21" } });
  const token = created.data.manageToken;
  const my = await api("/api/my", { method: "POST", body: { tokens: [token] } });
  const s = my.data.bookings[0].sessions[0];           // lunes 21, 6 pm
  const r = await api("/api/my/reschedule", { method: "POST", body: { token, sessionId: s.id, date: "2026-12-23", time: "09:00" } });
  assert.equal(r.status, 200);
  const av = await api("/api/availability?from=2026-12-21&to=2026-12-23");
  assert.ok(!av.data.busy.includes("2026-12-21 18:00"), "el horario viejo debe quedar libre");
  assert.ok(av.data.busy.includes("2026-12-23 09:00"), "el nuevo debe quedar ocupado");
  const after = await api("/api/my", { method: "POST", body: { tokens: [token] } });
  assert.ok(after.data.bookings[0].sessions.some((x) => x.movedFrom === "2026-12-21 18:00"));
});

test("clase suelta se puede mover a cualquier día (hasta 28 días), no más lejos", async () => {
  const created = await api("/api/bookings", { method: "POST", body: { ...person(11), type: "single", date: "2026-12-16", time: "07:00" } });
  const token = created.data.manageToken;
  const s = (await api("/api/my", { method: "POST", body: { tokens: [token] } })).data.bookings[0].sessions[0];
  assert.ok(s.allowedDates.length > 15);
  let r = await api("/api/my/reschedule", { method: "POST", body: { token, sessionId: s.id, date: "2027-02-10", time: "07:00" } });
  assert.equal(r.status, 400);
  r = await api("/api/my/reschedule", { method: "POST", body: { token, sessionId: s.id, date: "2026-12-29", time: "07:00" } });
  assert.equal(r.status, 200);
});

test("con menos de 24 horas no se puede reagendar", async () => {
  const created = await api("/api/bookings", { method: "POST", body: { ...person(12), type: "single", date: "2026-12-03", time: "11:00" } }); // jueves 11 am
  const token = created.data.manageToken;
  R.setClock(() => new Date("2026-12-02T18:00:00Z")); // miércoles 12:00 -> faltan 23 h
  const s = (await api("/api/my", { method: "POST", body: { tokens: [token] } })).data.bookings[0].sessions[0];
  assert.equal(s.canReschedule, false);
  const r = await api("/api/my/reschedule", { method: "POST", body: { token, sessionId: s.id, date: "2026-12-10", time: "11:00" } });
  assert.equal(r.status, 403);
  assert.match(r.data.error, /24 horas/);
  // justo 24 h antes sí
  R.setClock(() => new Date("2026-12-02T17:00:00Z")); // miércoles 11:00 -> faltan 24 h exactas
  const s2 = (await api("/api/my", { method: "POST", body: { tokens: [token] } })).data.bookings[0].sessions[0];
  assert.equal(s2.canReschedule, true);
  R.setClock(() => NOW);
});

test("un token no sirve para clases de otra persona", async () => {
  const a = await api("/api/bookings", { method: "POST", body: { ...person(13), type: "single", date: "2026-12-17", time: "07:00" } });
  const b = await api("/api/bookings", { method: "POST", body: { ...person(14), type: "single", date: "2026-12-17", time: "08:00" } });
  const sa = (await api("/api/my", { method: "POST", body: { tokens: [a.data.manageToken] } })).data.bookings[0].sessions[0];
  const r = await api("/api/my/reschedule", { method: "POST", body: { token: b.data.manageToken, sessionId: sa.id, date: "2026-12-18", time: "07:00" } });
  assert.equal(r.status, 404);
  const bad = await api("/api/my", { method: "POST", body: { tokens: ["token-falso"] } });
  assert.equal(bad.data.bookings.length, 0);
});

// ---------- administración ----------
test("la API nunca se guarda en caché y el panel informa desde cuándo hay datos", async () => {
  const av = await api("/api/availability");
  assert.equal(av.res.headers.get("cache-control"), "no-store");
  assert.equal((await api("/api/admin/me")).data.storage, undefined);
});

test("el panel de administración exige contraseña", async () => {
  assert.equal((await api("/api/admin/bookings")).status, 401);
  assert.equal((await api("/api/admin/login", { method: "POST", body: { password: "mal" } })).status, 401);
  const ok = await api("/api/admin/login", { method: "POST", body: { password: "clave-de-prueba-123" } });
  assert.equal(ok.status, 200);
  cookie = ok.res.headers.get("set-cookie").split(";")[0];
  const flags = ok.res.headers.get("set-cookie");
  assert.match(flags, /HttpOnly/);
  assert.match(flags, /SameSite=Strict/);
  assert.equal((await api("/api/admin/bookings", { admin: true })).status, 200);
  const me = (await api("/api/admin/me", { admin: true })).data;
  assert.equal(me.admin, true);
  assert.equal(typeof me.storage.createdAt, "number");
  assert.equal(me.storage.warn, false);   // fuera de Render no hay aviso
  // una cookie alterada no sirve
  const tampered = cookie.replace(/.$/, (c) => (c === "a" ? "b" : "a"));
  const res = await fetch(base + "/api/admin/bookings", { headers: { Cookie: tampered } });
  assert.equal(res.status, 401);
  // los clientes (sin cookie) no ven datos
  assert.equal((await api("/api/admin/summary")).status, 401);
});

test("admin: marcar pagado, asistencia, ganancias por semana y base de clientes", async () => {
  const list = (await api("/api/admin/bookings", { admin: true })).data.bookings;
  const b = list.find((x) => x.name === "Cliente 1");
  assert.equal(b.sessions.length, 8);
  assert.equal((await api("/api/admin/bookings/" + b.id + "/paid", { method: "POST", body: { paid: true }, admin: true })).status, 200);
  assert.equal((await api("/api/admin/sessions/" + b.sessions[0].id + "/attended", { method: "POST", body: { attended: true }, admin: true })).status, 200);
  const sum = (await api("/api/admin/summary", { admin: true })).data;
  const c = sum.clients.find((x) => x.name === "Cliente 1");
  assert.equal(c.pagado, 2600);
  assert.equal(c.tomadas, 1);
  assert.equal(c.quedan, 7);
  assert.equal(c.paquetes, 1);
  assert.equal(c.ultima, "2026-12-07");
  const week = sum.earnings.find((w) => w.week === "2026-11-30"); // lunes de la semana actual
  assert.equal(week.sum, 2600);
  assert.equal(sum.currentWeek, "2026-11-30");
  assert.ok(sum.totals.porCobrar > 0);
  // la clase de prueba no suma dinero
  const t = sum.clients.find((x) => x.name === "Cliente 8");
  assert.equal(t.pagado + t.porCobrar, 0);
});

test("admin: cancelar libera los horarios", async () => {
  const b = (await api("/api/admin/bookings", { admin: true })).data.bookings.find((x) => x.name === "Cliente 1");
  assert.equal((await api("/api/admin/bookings/" + b.id + "/cancel", { method: "POST", body: {}, admin: true })).status, 200);
  const av = await api("/api/availability?from=2026-12-07&to=2026-12-07");
  assert.ok(!av.data.busy.includes("2026-12-07 08:00"));
  const again = await api("/api/bookings", { method: "POST", body: { ...person(15), type: "single", date: "2026-12-07", time: "08:00" } });
  assert.equal(again.status, 201);
});

test("admin: bloquear un horario, un día completo, y no bloquear clases reservadas", async () => {
  let r = await api("/api/admin/blocks", { method: "POST", body: { date: "2026-12-08", time: "15:00", block: true }, admin: true });
  assert.equal(r.status, 200);
  let book = await api("/api/bookings", { method: "POST", body: { ...person(16), type: "single", date: "2026-12-08", time: "15:00" } });
  assert.equal(book.status, 409);
  // ahí hay una clase reservada (Cliente 15, lunes 7 dic 8:00)
  r = await api("/api/admin/blocks", { method: "POST", body: { date: "2026-12-07", time: "08:00", block: true }, admin: true });
  assert.equal(r.status, 409);
  // día completo
  r = await api("/api/admin/blocks/day", { method: "POST", body: { date: "2026-12-09", block: true }, admin: true });
  assert.equal(r.status, 200);
  const av = await api("/api/availability?from=2026-12-09&to=2026-12-09");
  assert.ok(av.data.busy.includes("2026-12-09 07:00") && av.data.busy.includes("2026-12-09 19:00"));
  // desbloquear
  await api("/api/admin/blocks", { method: "POST", body: { date: "2026-12-08", time: "15:00", block: false }, admin: true });
  book = await api("/api/bookings", { method: "POST", body: { ...person(16), type: "single", date: "2026-12-08", time: "15:00" } });
  assert.equal(book.status, 201);
  // el calendario del admin muestra reservas con nombre y bloqueos
  const cal = (await api("/api/admin/calendar?from=2026-12-07&to=2026-12-11", { admin: true })).data;
  assert.ok(cal.booked.some((x) => x.name === "Cliente 15"));
  assert.ok(cal.blocked.some((x) => x.date === "2026-12-09"));
});

test("admin puede mover una clase aunque falten menos de 24 h o sea de otra semana", async () => {
  const b = (await api("/api/admin/bookings", { admin: true })).data.bookings.find((x) => x.name === "Cliente 9");
  const s = b.sessions[0]; // plan básico, martes 15
  const r = await api("/api/admin/sessions/" + s.id + "/reschedule", { method: "POST", body: { date: "2026-12-29", time: "19:00" }, admin: true });
  assert.equal(r.status, 200);
  // y el panel exige JSON (protección extra contra formularios de otros sitios)
  const res = await fetch(base + "/api/admin/blocks", { method: "POST", headers: { Cookie: cookie, "Content-Type": "text/plain" }, body: "{}" });
  assert.equal(res.status, 415);
});

test("dos reservas al mismo tiempo: solo una se queda con el horario", async () => {
  const make = (n) => api("/api/bookings", { method: "POST", body: { ...person(n), type: "single", date: "2026-12-18", time: "09:00" } });
  const results = await Promise.all([make(20), make(21), make(22), make(23)]);
  const ok = results.filter((r) => r.status === 201).length;
  assert.equal(ok, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 3);
});
