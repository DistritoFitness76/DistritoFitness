"use strict";
const express = require("express");
const path = require("path");
const crypto = require("crypto");
const { openDb } = require("./db");
const R = require("./rules");

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => { throw new HttpError(400, msg); };

const clean = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const newBookingId = () => "b" + crypto.randomBytes(6).toString("hex");
const newToken = () => crypto.randomBytes(18).toString("base64url");
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();

function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (v.reset < t) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    const now = Date.now(), h = hits.get(req.ip);
    if (!h || h.reset < now) { hits.set(req.ip, { count: 1, reset: now + windowMs }); return next(); }
    if (++h.count > max) return res.status(429).json({ error: "Demasiados intentos. Espera unos minutos e inténtalo otra vez." });
    next();
  };
}

function createApp({ dbPath, adminPassword, secret, rateLimit = true }) {
  if (!adminPassword) throw new Error("Falta ADMIN_PASSWORD");
  const db = openDb(dbPath);
  const lim = (max, ms) => (rateLimit ? limiter(max, ms) : (req, res, next) => next());
  const key = secret ? sha(secret) : sha("df76:" + adminPassword);

  // ---------- consultas ----------
  const q = {
    busySession: db.prepare("SELECT 1 FROM sessions WHERE active = 1 AND date = ? AND time = ? AND id != ?"),
    busyBlock: db.prepare("SELECT 1 FROM blocks WHERE date = ? AND time = ?"),
    taken: db.prepare("SELECT date, time FROM sessions WHERE active = 1 AND date BETWEEN ? AND ?"),
    blocked: db.prepare("SELECT date, time FROM blocks WHERE date BETWEEN ? AND ?"),
    insBooking: db.prepare(`INSERT INTO bookings (id,type,plan_id,plan_name,weeks,name,phone,phone_key,age,notes,base_total,discount,total,manage_token,created_at)
                            VALUES (@id,@type,@plan_id,@plan_name,@weeks,@name,@phone,@phone_key,@age,@notes,@base_total,@discount,@total,@manage_token,@created_at)`),
    insSession: db.prepare("INSERT INTO sessions (booking_id, date, time) VALUES (?, ?, ?)"),
    trialByPhone: db.prepare("SELECT 1 FROM bookings WHERE phone_key = ? AND type = 'trial' AND cancelled = 0"),
    byToken: db.prepare("SELECT * FROM bookings WHERE manage_token = ? AND cancelled = 0"),
    byId: db.prepare("SELECT * FROM bookings WHERE id = ?"),
    sessionsOf: db.prepare("SELECT * FROM sessions WHERE booking_id = ? AND active = 1 ORDER BY date, time"),
    sessionById: db.prepare("SELECT * FROM sessions WHERE id = ? AND active = 1"),
    moveSession: db.prepare("UPDATE sessions SET date = ?, time = ?, moved_from = ? WHERE id = ?"),
    allBookings: db.prepare("SELECT * FROM bookings WHERE cancelled = 0 ORDER BY created_at DESC"),
    allSessions: db.prepare("SELECT * FROM sessions WHERE active = 1 ORDER BY date, time"),
    bookedRange: db.prepare(`SELECT s.id, s.date, s.time, s.attended, b.name, b.type
                             FROM sessions s JOIN bookings b ON b.id = s.booking_id
                             WHERE s.active = 1 AND b.cancelled = 0 AND s.date BETWEEN ? AND ?`),
    sessionAtSlot: db.prepare("SELECT 1 FROM sessions WHERE active = 1 AND date = ? AND time = ?"),
    addBlock: db.prepare("INSERT OR IGNORE INTO blocks (date, time) VALUES (?, ?)"),
    delBlock: db.prepare("DELETE FROM blocks WHERE date = ? AND time = ?"),
    setAttended: db.prepare("UPDATE sessions SET attended = ? WHERE id = ? AND active = 1"),
    setPaid: db.prepare("UPDATE bookings SET paid = ?, paid_at = ? WHERE id = ? AND cancelled = 0"),
    cancelBooking: db.prepare("UPDATE bookings SET cancelled = 1 WHERE id = ?"),
    cancelSessions: db.prepare("UPDATE sessions SET active = 0 WHERE booking_id = ?")
  };
  const isBusy = (date, time, exceptSessionId = 0) =>
    !!q.busySession.get(date, time, exceptSessionId) || !!q.busyBlock.get(date, time);

  const sessionOut = (s) => ({ id: s.id, date: s.date, time: s.time, attended: !!s.attended, movedFrom: s.moved_from || null });
  const bookingOut = (b, sessions) => ({
    id: b.id, type: b.type, planId: b.plan_id, planName: b.plan_name, weeks: b.weeks,
    name: b.name, phone: b.phone, age: b.age, notes: b.notes,
    baseTotal: b.base_total, discount: b.discount, total: b.total,
    paid: !!b.paid, paidAt: b.paid_at, createdAt: b.created_at,
    sessions: sessions.map(sessionOut)
  });

  // ---------- app ----------
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", process.env.TRUST_PROXY === "0" ? false : 1);
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"
    });
    next();
  });
  app.use(express.json({ limit: "20kb" }));
  // Nunca guardar en caché las respuestas de la API (que el navegador siempre pida datos frescos).
  app.use("/api", (req, res, next) => { res.set("Cache-Control", "no-store"); next(); });

  // ---------- público ----------
  app.get("/healthz", (req, res) => res.json({ ok: true }));
  app.get("/api/config", (req, res) => res.json(R.publicConfig()));

  app.get("/api/availability", (req, res) => {
    const today = R.nowLocal().date;
    let from = R.validDate(req.query.from) ? req.query.from : R.addDays(today, 1);
    let to = R.validDate(req.query.to) ? req.query.to : R.addDays(today, 90);
    if (to > R.addDays(from, 120)) to = R.addDays(from, 120);
    const busy = new Set();
    q.taken.all(from, to).forEach((r) => busy.add(r.date + " " + r.time));
    q.blocked.all(from, to).forEach((r) => busy.add(r.date + " " + r.time));
    res.json({ busy: [...busy] });
  });

  app.post("/api/bookings", lim(20, 60 * 60 * 1000), (req, res) => {
    const b = req.body || {};
    const type = b.type;
    if (!["trial", "single", "plan"].includes(type)) bad("Elige una opción para reservar.");
    const name = clean(b.name, 60), phone = clean(b.phone, 30), notes = clean(b.notes, 300);
    const age = Number.parseInt(b.age, 10);
    const digits = phone.replace(/\D/g, "");
    if (!name) bad("Escribe tu nombre.");
    if (digits.length < 8 || digits.length > 15) bad("Escribe un WhatsApp o teléfono válido para poder contactarte.");
    if (!Number.isInteger(age) || age < 1 || age > 110) bad("Escribe tu edad.");

    const now = R.nowLocal();
    let planId = null, weeks = 0, planName, sessions = [];
    if (type === "plan") {
      const plan = R.PLANS[b.planId];
      if (!plan) bad("Elige un plan.");
      planId = plan.id; planName = plan.name; weeks = Number(b.weeks);
      if (![1, 4].includes(weeks)) bad("Elige pagar por semana o por mes.");
      const days = Array.isArray(b.days) ? [...new Set(b.days.map(Number))].sort((x, y) => x - y) : [];
      if (days.length !== plan.perWeek || days.some((d) => !Number.isInteger(d) || d < 1 || d > 5)) bad("Elige " + plan.perWeek + " días a la semana.");
      const start = b.startWeek;
      if (!R.validDate(start) || R.dow(start) !== 1 || start <= now.date || start > R.addDays(now.date, 7 * R.MAX_START_WEEKS)) bad("Elige una semana de inicio válida.");
      for (let w = 0; w < weeks; w++) for (const d of days) sessions.push({ date: R.addDays(start, w * 7 + (d - 1)), time: b.time });
    } else {
      planName = type === "trial" ? "Clase de prueba" : "Clase suelta";
      if (!R.validDate(b.date) || b.date <= now.date || b.date > R.addDays(now.date, R.MAX_BOOKING_DAYS)) bad("Elige un día válido.");
      sessions = [{ date: b.date, time: b.time }];
    }
    for (const s of sessions) if (!R.slotValid(s.date, s.time)) bad("Ese horario no existe. Elige otra hora.");

    const phoneKey = digits.slice(-10);
    const price = R.pricing(type, planId, weeks, age);
    const id = newBookingId(), token = newToken();

    const tx = db.transaction(() => {
      if (type === "trial" && q.trialByPhone.get(phoneKey)) throw new HttpError(409, "Ya usaste tu clase de prueba con este número.");
      for (const s of sessions) if (isBusy(s.date, s.time)) throw new HttpError(409, "Alguien acaba de apartar uno de esos horarios. Elige otro.");
      q.insBooking.run({
        id, type, plan_id: planId, plan_name: planName, weeks, name, phone, phone_key: phoneKey, age, notes,
        base_total: price.base, discount: price.discount, total: price.total, manage_token: token, created_at: Date.now()
      });
      for (const s of sessions) q.insSession.run(id, s.date, s.time);
    });
    try { tx(); } catch (e) {
      if (e && e.code === "SQLITE_CONSTRAINT_UNIQUE") throw new HttpError(409, "Alguien acaba de apartar uno de esos horarios. Elige otro.");
      throw e;
    }
    const row = q.byId.get(id);
    res.status(201).json({ ok: true, manageToken: token, booking: bookingOut(row, q.sessionsOf.all(id)) });
  });

  // ---- reagendar: reglas ----
  function allowedDatesFor(booking, session, now) {
    if (booking.type === "plan") {
      const mon = R.mondayOf(session.date);
      return [0, 1, 2, 3, 4].map((i) => R.addDays(mon, i)).filter((d) => d > now.date);
    }
    const out = [];
    for (let i = 1; i <= R.SINGLE_RESCHEDULE_DAYS; i++) { const d = R.addDays(now.date, i); const w = R.dow(d); if (w >= 1 && w <= 5) out.push(d); }
    return out;
  }
  const canMove = (session, now) => R.startMs(session.date, session.time) - now.ms >= R.RESCHEDULE_MIN_HOURS * 3600 * 1000;

  function doReschedule(booking, session, date, time, admin) {
    const now = R.nowLocal();
    if (booking.cancelled || !session.active) bad("Esa clase ya no está activa.");
    if (session.attended) bad("Esa clase ya se tomó.");
    if (!R.slotValid(date, time)) bad("Ese horario no existe. Elige otra hora.");
    if (date === session.date && time === session.time) bad("Elige un horario distinto al actual.");
    if (admin) {
      if (R.startMs(date, time) <= now.ms) bad("Elige un horario que todavía no haya pasado.");
    } else {
      if (!canMove(session, now)) throw new HttpError(403, "Faltan menos de 24 horas, así que ya no se puede reagendar esta clase.");
      if (!allowedDatesFor(booking, session, now).includes(date)) bad("Ese día no está disponible para esta clase. Elige otro.");
    }
    if (isBusy(date, time, session.id)) throw new HttpError(409, "Ese horario ya no está disponible. Elige otro.");
    try { q.moveSession.run(date, time, session.date + " " + session.time, session.id); } catch (e) {
      if (e && e.code === "SQLITE_CONSTRAINT_UNIQUE") throw new HttpError(409, "Ese horario ya no está disponible. Elige otro.");
      throw e;
    }
  }

  app.post("/api/my", lim(120, 60 * 60 * 1000), (req, res) => {
    const tokens = Array.isArray(req.body && req.body.tokens) ? req.body.tokens.slice(0, 30).map((t) => String(t).slice(0, 64)) : [];
    const now = R.nowLocal();
    const out = [];
    for (const t of tokens) {
      const b = q.byToken.get(t);
      if (!b) continue;
      const sessions = q.sessionsOf.all(b.id)
        .filter((s) => !s.attended && R.startMs(s.date, s.time) > now.ms)
        .map((s) => {
          const ok = canMove(s, now);
          return { ...sessionOut(s), canReschedule: ok, allowedDates: ok ? allowedDatesFor(b, s, now) : [] };
        });
      out.push({ token: t, id: b.id, type: b.type, planName: b.plan_name, name: b.name, sessions });
    }
    res.json({ bookings: out });
  });

  app.post("/api/my/reschedule", lim(60, 60 * 60 * 1000), (req, res) => {
    const { token, sessionId, date, time } = req.body || {};
    const booking = q.byToken.get(String(token || ""));
    if (!booking) throw new HttpError(404, "No encontramos esa reserva.");
    const session = q.sessionById.get(Number(sessionId));
    if (!session || session.booking_id !== booking.id) throw new HttpError(404, "No encontramos esa clase.");
    db.transaction(() => doReschedule(booking, session, date, time, false))();
    res.json({ ok: true });
  });

  // ---------- administración ----------
  const sign = (exp) => exp + "." + crypto.createHmac("sha256", key).update(String(exp)).digest("hex");
  function isAdmin(req) {
    const m = /(?:^|;\s*)df_admin=([^;]+)/.exec(req.headers.cookie || "");
    if (!m) return false;
    const [exp, sig] = m[1].split(".");
    if (!exp || !sig || Number(exp) < Date.now()) return false;
    const good = sign(exp).split(".")[1];
    return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
  }
  const requireAdmin = (req, res, next) => {
    if (!isAdmin(req)) return res.status(401).json({ error: "Inicia sesión." });
    if (req.method !== "GET" && !req.is("application/json")) return res.status(415).json({ error: "Formato no válido." });
    next();
  };

  app.post("/api/admin/login", lim(8, 10 * 60 * 1000), (req, res) => {
    const pass = String((req.body && req.body.password) || "");
    if (!crypto.timingSafeEqual(sha(pass), sha(adminPassword))) return res.status(401).json({ error: "Contraseña incorrecta." });
    const exp = Date.now() + 7 * 24 * 3600 * 1000;
    res.append("Set-Cookie", "df_admin=" + sign(exp) + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" + 7 * 24 * 3600 + (req.secure ? "; Secure" : ""));
    res.json({ ok: true });
  });
  app.post("/api/admin/logout", (req, res) => {
    res.append("Set-Cookie", "df_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
    res.json({ ok: true });
  });
  // Dónde se están guardando los datos y desde cuándo. Sirve para detectar si el servidor los está borrando.
  const startedAt = Date.now();
  function storageInfo() {
    const meta = db.prepare("SELECT value FROM meta WHERE key = 'created_at'").get();
    const first = db.prepare("SELECT MIN(created_at) AS m FROM bookings").get().m;
    const createdAt = Math.min(Number(meta.value), first || Infinity);
    const dir = process.env.DATA_DIR || "";
    const onRender = process.env.RENDER === "true";
    const permanent = /^\/var\/data(\/|$)/.test(dir) || process.env.PERSISTENT_STORAGE === "1";
    return { startedAt, createdAt, warn: onRender && !permanent };
  }
  app.get("/api/admin/me", (req, res) => {
    const admin = isAdmin(req);
    res.json(admin ? { admin, storage: storageInfo() } : { admin });
  });

  function loadBookings() {
    const sessions = {};
    q.allSessions.all().forEach((s) => { (sessions[s.booking_id] = sessions[s.booking_id] || []).push(s); });
    return q.allBookings.all().map((b) => bookingOut(b, sessions[b.id] || []));
  }

  app.get("/api/admin/bookings", requireAdmin, (req, res) => res.json({ bookings: loadBookings() }));

  // Resumen: base de clientes y ganancias por semana
  app.get("/api/admin/summary", requireAdmin, (req, res) => {
    const bookings = loadBookings();
    const groups = {};
    const keyOf = (b) => { const d = b.phone.replace(/\D/g, ""); return d.length >= 8 ? "p" + d.slice(-10) : "n" + b.name.toLowerCase(); };
    bookings.forEach((b) => { (groups[keyOf(b)] = groups[keyOf(b)] || []).push(b); });
    const clients = Object.values(groups).map((list) => {
      list.sort((x, y) => x.createdAt - y.createdAt);
      const last = list[list.length - 1];
      const c = { name: last.name, phone: last.phone, edad: last.age, paquetes: 0, tomadas: 0, quedan: 0, pagado: 0, porCobrar: 0, ultima: "" };
      list.forEach((b) => {
        const att = b.sessions.filter((s) => s.attended).length;
        c.tomadas += att;
        if (b.type !== "trial") {
          if (b.type === "plan") c.paquetes++;
          c.quedan += b.sessions.length - att;
          if (b.paid) c.pagado += b.total; else c.porCobrar += b.total;
        }
        b.sessions.forEach((s) => { if (s.attended && s.date > c.ultima) c.ultima = s.date; });
      });
      return c;
    });
    const weeks = {};
    bookings.forEach((b) => {
      if (b.type === "trial" || !b.paid || !b.total) return;
      const w = R.mondayOf(R.dateOfMs(b.paidAt || b.createdAt));
      weeks[w] = weeks[w] || { week: w, sum: 0, n: 0 };
      weeks[w].sum += b.total; weeks[w].n++;
    });
    const cur = R.mondayOf(R.nowLocal().date);
    if (!weeks[cur]) weeks[cur] = { week: cur, sum: 0, n: 0 };
    res.json({
      today: R.nowLocal().date, currentWeek: cur, clients,
      earnings: Object.values(weeks).sort((a, b) => (a.week < b.week ? 1 : -1)),
      totals: {
        cobrado: clients.reduce((n, c) => n + c.pagado, 0),
        porCobrar: clients.reduce((n, c) => n + c.porCobrar, 0),
        clientes: clients.length,
        clases: clients.reduce((n, c) => n + c.tomadas, 0)
      }
    });
  });

  app.post("/api/admin/bookings/:id/paid", requireAdmin, (req, res) => {
    const paid = !!(req.body && req.body.paid);
    const r = q.setPaid.run(paid ? 1 : 0, paid ? Date.now() : null, req.params.id);
    if (!r.changes) throw new HttpError(404, "No encontramos esa reserva.");
    res.json({ ok: true });
  });
  app.post("/api/admin/bookings/:id/cancel", requireAdmin, (req, res) => {
    const b = q.byId.get(req.params.id);
    if (!b) throw new HttpError(404, "No encontramos esa reserva.");
    db.transaction(() => { q.cancelBooking.run(b.id); q.cancelSessions.run(b.id); })();
    res.json({ ok: true });
  });
  app.post("/api/admin/sessions/:id/attended", requireAdmin, (req, res) => {
    const r = q.setAttended.run(req.body && req.body.attended ? 1 : 0, Number(req.params.id));
    if (!r.changes) throw new HttpError(404, "No encontramos esa clase.");
    res.json({ ok: true });
  });
  app.post("/api/admin/sessions/:id/reschedule", requireAdmin, (req, res) => {
    const session = q.sessionById.get(Number(req.params.id));
    if (!session) throw new HttpError(404, "No encontramos esa clase.");
    const booking = q.byId.get(session.booking_id);
    db.transaction(() => doReschedule(booking, session, req.body && req.body.date, req.body && req.body.time, true))();
    res.json({ ok: true });
  });

  app.get("/api/admin/calendar", requireAdmin, (req, res) => {
    const from = R.validDate(req.query.from) ? req.query.from : R.nowLocal().date;
    const to = R.validDate(req.query.to) ? req.query.to : R.addDays(from, 6);
    res.json({
      booked: q.bookedRange.all(from, to).map((r) => ({ sessionId: r.id, date: r.date, time: r.time, name: r.name, type: r.type, attended: !!r.attended })),
      blocked: q.blocked.all(from, to)
    });
  });
  app.post("/api/admin/blocks", requireAdmin, (req, res) => {
    const { date, time, block } = req.body || {};
    if (!R.slotValid(date, time)) bad("Ese horario no existe.");
    if (block) {
      if (q.sessionAtSlot.get(date, time)) throw new HttpError(409, "Ahí hay una clase reservada. Cancela o reagenda la reserva primero.");
      q.addBlock.run(date, time);
    } else q.delBlock.run(date, time);
    res.json({ ok: true });
  });
  app.post("/api/admin/blocks/day", requireAdmin, (req, res) => {
    const { date, block } = req.body || {};
    if (!R.validDate(date)) bad("Fecha no válida.");
    const hours = R.HOURS[R.dow(date)] || [];
    db.transaction(() => {
      hours.forEach((h) => {
        const t = String(h).padStart(2, "0") + ":00";
        if (block) { if (!q.sessionAtSlot.get(date, t)) q.addBlock.run(date, t); } else q.delBlock.run(date, t);
      });
    })();
    res.json({ ok: true });
  });

  // ---------- páginas ----------
  // Solo estos archivos se publican (los demás, como server.js o la base de datos, nunca se envían).
  const PAGES = new Set(["index.html", "admin.html", "style.css", "common.js", "client.js", "admin.js"]);
  const sendPage = (name) => (req, res) => res.sendFile(path.join(__dirname, name), { maxAge: "5m" });
  app.get("/", sendPage("index.html"));
  app.get("/admin", sendPage("admin.html"));
  app.get("/:file", (req, res, next) => (PAGES.has(req.params.file) ? sendPage(req.params.file)(req, res) : next()));

  app.use("/api", (req, res) => res.status(404).json({ error: "No encontrado." }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err && err.type === "entity.parse.failed") return res.status(400).json({ error: "Datos no válidos." });
    console.error(err);
    res.status(500).json({ error: "Algo salió mal. Inténtalo otra vez." });
  });

  app.locals.db = db;
  return app;
}

module.exports = { createApp };

if (require.main === module) {
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword || adminPassword.length < 8) {
    console.error("Define ADMIN_PASSWORD (mínimo 8 caracteres) antes de iniciar. Ver README.md.");
    process.exit(1);
  }
  const dataDir = process.env.DATA_DIR || path.join(__dirname, "data");
  let app;
  try {
    app = createApp({ dbPath: path.join(dataDir, "reservas.sqlite"), adminPassword, secret: process.env.SESSION_SECRET });
  } catch (e) {
    console.error("No pude abrir la base de datos en " + dataDir + ": " + e.message);
    console.error("Si usas un disco de Render, revisa que el Mount Path del disco y la variable DATA_DIR sean iguales (por ejemplo /var/data).");
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log("Distrito Fitness 76 escuchando en el puerto " + port + " (zona horaria: " + R.TZ + ")"));
}
