"use strict";
// Alertas al dueño por Telegram (gratis). Regla de oro: una alerta NUNCA puede romper ni retrasar una reserva.
// Si Telegram falla, solo se escribe una línea en el log del servidor.

const cfg = () => ({
  token: process.env.TELEGRAM_BOT_TOKEN || "",
  chats: (process.env.TELEGRAM_CHAT_ID || "").split(",").map((s) => s.trim()).filter(Boolean),
  base: (process.env.TELEGRAM_API_BASE || "https://api.telegram.org").replace(/\/$/, ""),
  timeout: Number(process.env.TELEGRAM_TIMEOUT_MS) || 8000
});
const isConfigured = () => { const c = cfg(); return !!(c.token && c.chats.length); };

// Tope contra spam: si alguien llenara el sitio de reservas falsas, no te llegan cientos de mensajes.
const MAX_PER_HOUR = 40;
let windowStart = 0, sent = 0, warned = false;
function reserveSlot() {
  const now = Date.now();
  if (now - windowStart > 3600 * 1000) { windowStart = now; sent = 0; warned = false; }
  if (sent < MAX_PER_HOUR) { sent++; return "ok"; }
  if (!warned) { warned = true; return "warn"; }
  return "drop";
}
const _reset = () => { windowStart = 0; sent = 0; warned = false; };

async function post(url, body, timeout) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
    let data = null;
    try { data = await res.json(); } catch (e) { /* sin cuerpo */ }
    if (res.ok && data && data.ok) return { ok: true };
    return { ok: false, error: (data && data.description) || ("Telegram respondió " + res.status), status: res.status };
  } catch (e) {
    return { ok: false, error: e && e.name === "AbortError" ? "Telegram tardó demasiado en responder" : "No se pudo conectar con Telegram", network: true };
  } finally { clearTimeout(t); }
}

// Envía el texto a todos los chats configurados (con un reintento si fue un fallo pasajero).
async function send(text) {
  const c = cfg();
  if (!c.token || !c.chats.length) return { ok: false, error: "Faltan TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID" };
  const url = c.base + "/bot" + c.token + "/sendMessage";
  const results = await Promise.all(c.chats.map(async (chat) => {
    const body = { chat_id: chat, text: String(text).slice(0, 4000), disable_web_page_preview: true };
    let r = await post(url, body, c.timeout);
    if (!r.ok && (r.network || r.status >= 500)) { await new Promise((ok) => setTimeout(ok, 800)); r = await post(url, body, c.timeout); }
    return r;
  }));
  const bad = results.find((r) => !r.ok);
  return bad ? { ok: false, error: bad.error } : { ok: true };
}

// Aviso "dispara y olvida": no espera a Telegram y nunca lanza errores.
function notify(text) {
  if (!isConfigured()) return;
  const slot = reserveSlot();
  if (slot === "drop") return;
  const msg = slot === "warn" ? "⚠️ Muchos avisos seguidos en la última hora. Para no llenarte el chat, los siguientes no se envían. Revisa el panel." : text;
  send(msg).then((r) => { if (!r.ok) console.error("[alertas] no se pudo enviar el aviso: " + r.error); }).catch(() => {});
}

// ---------- textos de los avisos ----------
const money = (n) => "$" + Number(n).toLocaleString("es-MX");
const fd = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const ft = (t) => { const h = Number(t.slice(0, 2)); return (h % 12 === 0 ? 12 : h % 12) + ":00 " + (h >= 12 ? "pm" : "am"); };
const dayName = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("es-MX", { weekday: "long", timeZone: "UTC" });

function bookingMessage(b, adminUrl) {
  const lines = ["🆕 Nueva reserva", b.name + " · " + b.age + " años", "📱 " + b.phone];
  if (b.type === "trial") lines.push("Clase de prueba (gratis)");
  else if (b.type === "single") lines.push("Clase suelta · " + money(b.total) + (b.discount ? " (−10%)" : ""));
  else lines.push(b.planName + " · " + (b.weeks === 4 ? "4 semanas" : "1 semana") + " · " + money(b.total) + (b.discount ? " (−10%)" : ""));
  const s = b.sessions;
  if (s.length <= 3) s.forEach((x) => lines.push("• " + fd(x.date) + " · " + ft(x.time)));
  else {
    lines.push(s.length + " clases · " + fd(s[0].date) + " → " + fd(s[s.length - 1].date));
    const days = [...new Set(s.map((x) => dayName(x.date)))];
    const sameTime = s.every((x) => x.time === s[0].time);
    lines.push(days.join(", ") + (sameTime ? " a las " + ft(s[0].time) : ""));
  }
  if (b.notes) lines.push("📝 Dejó notas (ábrelas en el panel)");
  if (adminUrl) lines.push("👉 " + adminUrl);
  return lines.join("\n");
}

function rescheduleMessage(who, from, toDate, toTime, adminUrl) {
  const lines = ["🔁 Cambio de horario", who.name + " · " + who.planName,
    "Antes: " + fd(from.date) + " · " + ft(from.time), "Ahora: " + fd(toDate) + " · " + ft(toTime)];
  if (adminUrl) lines.push("👉 " + adminUrl);
  return lines.join("\n");
}

module.exports = { isConfigured, send, notify, bookingMessage, rescheduleMessage, _reset };
