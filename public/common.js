"use strict";
// Utilidades compartidas por la página de clientes y el panel de administración.
(function () {
  const $ = (id) => document.getElementById(id);

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const k in (attrs || {})) {
      if (k === "class") el.className = attrs[k];
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), attrs[k]);
      else el.setAttribute(k, attrs[k]);
    }
    kids.forEach((c) => el.append(c));
    return el;
  }

  const pad = (n) => String(n).padStart(2, "0");
  const money = (n) => "$" + Number(n).toLocaleString("es-MX");
  const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(i); return o; };

  // Fechas como texto "YYYY-MM-DD" (sin zonas horarias: el servidor decide qué día es "hoy").
  const dow = (s) => new Date(s + "T00:00:00Z").getUTCDay();
  function addDays(s, n) { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  const mondayOf = (s) => addDays(s, -((dow(s) + 6) % 7));
  const fmt = (s, opts) => new Date(s + "T00:00:00Z").toLocaleDateString("es-MX", { ...opts, timeZone: "UTC" });
  const dayShort = (s) => fmt(s, { weekday: "short", day: "numeric", month: "short" });
  const dayLabel = (s) => fmt(s, { weekday: "long", day: "numeric", month: "long" });
  const DOW_SHORT = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

  const hhmm = (hr) => pad(hr) + ":00";
  function startLabel(t) { const hr = Number(t.slice(0, 2)); const h12 = hr % 12 === 0 ? 12 : hr % 12; return h12 + ":00 " + (hr >= 12 ? "pm" : "am"); }
  function timeLabel(t) { const hr = Number(t.slice(0, 2)); const h12 = hr % 12 === 0 ? 12 : hr % 12; return h12 + ":00–" + h12 + ":50 " + (hr >= 12 ? "pm" : "am"); }

  async function api(path, opts) {
    const o = opts || {};
    const res = await fetch(path, {
      method: o.method || "GET",
      headers: o.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      credentials: "same-origin"
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* sin cuerpo */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || "Algo salió mal. Inténtalo otra vez.");
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function chip(label, sub, pressed, disabled, onclick) {
    const b = h("button", { type: "button", class: "chip", "aria-pressed": String(pressed) }, label);
    if (sub) b.append(h("small", {}, sub));
    if (disabled) b.disabled = true;
    b.addEventListener("click", onclick);
    return b;
  }

  async function copyText(btn, text, doneLabel) {
    const orig = btn.textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = doneLabel || "Copiado"; setTimeout(() => { btn.textContent = orig; }, 1500); }
    catch (e) { btn.textContent = "Selecciona el texto para copiarlo"; }
  }

  window.DF = { $, h, pad, money, range, dow, addDays, mondayOf, dayShort, dayLabel, DOW_SHORT, hhmm, startLabel, timeLabel, api, chip, copyText };
})();
