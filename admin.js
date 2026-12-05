"use strict";
(async function () {
  const { $, h, money, range, dow, addDays, mondayOf, dayShort, dayLabel, DOW_SHORT, hhmm, startLabel, timeLabel, api, chip, copyText } = DF;

  let cfg, bookings = [], summary = null, cal = { booked: [], blocked: [] }, calWeek = null, busy = new Set();
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento */ } }
  };
  const savedView = store.get("df76_admin_view");
  let view = ["list", "att", "agenda"].includes(savedView) ? savedView : "list", reschedOpen = false;
  let peopleFilter = "", clientSort = { key: "name", dir: 1 };

  // ---------- acceso ----------
  async function showLogin() { $("panel").classList.add("hidden"); $("login-view").classList.remove("hidden"); $("pw").focus(); }
  function renderStorage(st) {
    const box = $("storage-note"); box.replaceChildren();
    if (!st) return;
    if (st.warn) {
      box.append(h("div", { class: "warn", style: "margin:12px 0" },
        h("b", {}, "⚠️ Tus datos no están en un lugar permanente. "),
        "Se guardan dentro del servidor y se borrarán cuando se duerma, se reinicie o lo actualices. Solución gratis: conecta una base de datos Turso. En Render: Environment → agrega TURSO_DATABASE_URL y TURSO_AUTH_TOKEN."));
    }
    const where = st.kind === "turso" ? "Datos guardados en Turso (base de datos externa), no se borran si el servidor se duerme." : "Datos guardados en el servidor.";
    box.append(h("div", { class: "hint", style: "margin:8px 0 0" },
      where + " Desde: " + new Date(st.createdAt).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" }) +
      " · Si esta fecha cambia sola, se están borrando los datos."));
  }
  function renderAlerts(al) {
    const box = $("storage-note");
    if (!al) return;
    if (al.telegram) {
      const out = h("span", { style: "margin-left:8px" });
      const btn = h("button", { type: "button", class: "ghost", style: "padding:4px 10px;margin-left:8px" }, "Enviar prueba");
      btn.addEventListener("click", async () => {
        out.textContent = "Enviando…";
        try {
          const r = await call("/api/admin/test-alert", { method: "POST", body: {} });
          out.textContent = r.ok ? "Enviada. Revisa tu Telegram ✓" : "No se pudo enviar: " + r.error;
        } catch (e) { out.textContent = "No se pudo enviar: " + e.message; }
      });
      box.append(h("div", { class: "hint", style: "margin:8px 0 0" }, "🔔 Alertas por Telegram activas: te avisan cuando alguien agenda.", btn, out));
    } else {
      box.append(h("div", { class: "warn", style: "margin:12px 0" }, h("b", {}, "🔕 Sin alertas. "),
        "Conecta Telegram para que te avisen cada vez que alguien agende: en Render, Environment, agrega TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID."));
    }
  }
  async function showPanel() {
    $("login-view").classList.add("hidden"); $("panel").classList.remove("hidden");
    api("/api/admin/me").then((m) => { renderStorage(m.storage); renderAlerts(m.alerts); }).catch(() => {});
    await setView(view);
  }
  async function doLogin() {
    $("login-err").textContent = "";
    try { await api("/api/admin/login", { method: "POST", body: { password: $("pw").value } }); $("pw").value = ""; await showPanel(); }
    catch (e) { $("login-err").textContent = e.message; }
  }
  $("login-btn").addEventListener("click", doLogin);
  $("pw").addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });
  $("logout").addEventListener("click", async () => { try { await api("/api/admin/logout", { method: "POST", body: {} }); } catch (e) {} showLogin(); });

  // Si la sesión caduca, vuelve a la pantalla de acceso.
  async function call(path, opts) {
    try { return await api(path, opts); }
    catch (e) { if (e.status === 401) { showLogin(); } throw e; }
  }

  // ---------- datos ----------
  async function loadBusy() { try { busy = new Set((await api("/api/availability?from=" + cfg.today + "&to=" + addDays(cfg.today, 120))).busy); } catch (e) {} }
  async function refresh() {
    if (view === "list") { bookings = (await call("/api/admin/bookings")).bookings; renderList(); }
    if (view === "att") { summary = await call("/api/admin/summary"); renderClients(); }
    if (view === "agenda") { await loadCal(); renderCal(); }
  }
  async function loadCal() {
    const r = await call("/api/admin/calendar?from=" + calWeek + "&to=" + addDays(calWeek, 4));
    cal = r;
  }
  const attCount = (b) => b.sessions.filter((s) => s.attended).length;

  // ---------- Reservas ----------
  function renderList() {
    if (reschedOpen) return;
    const box = $("list"); box.replaceChildren();
    if (!bookings.length) { box.append(h("div", { class: "empty" }, "Todavía no hay reservas.")); return; }
    const today = cfg.today;
    bookings.forEach((b) => {
      const total = b.sessions.length, done = attCount(b);
      const first = b.sessions[0], last = b.sessions[total - 1];
      const item = h("div", { class: "item" },
        h("div", { class: "top" },
          h("span", { class: "who" }, b.name, b.paid ? h("span", { class: "tag paid" }, "Pagado") : h("span", { class: "tag" }, b.type === "trial" ? "Prueba" : "Por cobrar")),
          h("span", { class: "sub" }, b.type === "trial" ? "Gratis" : money(b.total) + (b.discount ? " (−10%)" : ""))
        ),
        h("div", { class: "sub" }, b.phone + " · " + b.age + " años · " + b.planName + (b.type === "plan" ? " · " + (b.weeks === 4 ? "4 semanas" : "1 semana") : "")),
        total ? h("div", { class: "sub" }, total + (total === 1 ? " clase" : " clases") + " · " + dayShort(first.date) + (total > 1 ? " al " + dayShort(last.date) : "") + " · " + startLabel(first.time)) : ""
      );
      if (total) item.append(h("div", { class: "prog" },
        "Han venido " + done + " de " + total + " · " + (total - done === 0 ? "Completó todas sus clases" : "Faltan " + (total - done)),
        h("div", { class: "track" }, h("div", { class: "fill", style: "width:" + Math.round(100 * done / total) + "%" }))
      ));
      if (b.notes) item.append(h("div", { class: "note" }, b.notes));

      const det = h("details", {}, h("summary", {}, "Ver clases y asistencia"));
      const ul = h("ul", { style: "list-style:none;padding-left:0" });
      b.sessions.forEach((s) => {
        const cb = h("input", { type: "checkbox" }); cb.checked = s.attended;
        cb.addEventListener("change", async () => { try { await call("/api/admin/sessions/" + s.id + "/attended", { method: "POST", body: { attended: cb.checked } }); await refresh(); } catch (e) { cb.checked = !cb.checked; } });
        const li = h("li", {}, dayShort(s.date) + " · " + timeLabel(s.time), h("label", {}, cb, "Vino"));
        if (s.movedFrom) li.append(h("span", { class: "sub" }, " · reagendada (antes " + dayShort(s.movedFrom.split(" ")[0]) + ")"));
        if (!s.attended && s.date < today) li.append(h("span", { class: "late" }, " · No asistió"));
        if (!s.attended && s.date >= today) {
          const rb = h("button", { type: "button", class: "ghost", style: "margin-left:8px;padding:3px 10px" }, "Reagendar");
          const slot = h("div");
          rb.addEventListener("click", async () => {
            if (slot.childNodes.length) { slot.replaceChildren(); reschedOpen = false; return; }
            await loadBusy();
            reschedOpen = true;
            slot.append(reschedulePanel(s, () => { reschedOpen = false; refresh(); }));
          });
          li.append(rb, slot);
        }
        ul.append(li);
      });
      det.append(ul); item.append(det);

      const acts = h("div", { class: "acts" });
      if (b.type !== "trial") {
        const paid = h("input", { type: "checkbox" }); paid.checked = b.paid;
        paid.addEventListener("change", async () => { try { await call("/api/admin/bookings/" + b.id + "/paid", { method: "POST", body: { paid: paid.checked } }); await refresh(); } catch (e) { paid.checked = !paid.checked; } });
        acts.append(h("label", {}, paid, "Pagado"));
      }
      const todaySes = b.sessions.find((s) => s.date === today && !s.attended);
      if (todaySes) {
        const vino = h("button", { type: "button", class: "ghost" }, "Vino hoy (" + startLabel(todaySes.time) + ")");
        vino.addEventListener("click", async () => { await call("/api/admin/sessions/" + todaySes.id + "/attended", { method: "POST", body: { attended: true } }); refresh(); });
        acts.append(vino);
      }
      const cancel = h("button", { type: "button", class: "linkbtn" }, "Cancelar reserva");
      let armed = false;
      cancel.addEventListener("click", async () => {
        if (!armed) { armed = true; cancel.textContent = "Toca otra vez para cancelar"; setTimeout(() => { armed = false; cancel.textContent = "Cancelar reserva"; }, 3500); return; }
        await call("/api/admin/bookings/" + b.id + "/cancel", { method: "POST", body: {} }); refresh();
      });
      acts.append(cancel); item.append(acts);
      box.append(item);
    });
  }

  function reschedulePanel(s, onClose) {
    const days = [];
    for (let i = 0; days.length < 30; i++) { const d = addDays(cfg.today, i); if (dow(d) >= 1 && dow(d) <= 5) days.push(d); }
    let nd = days[0], nt = null, working = false;
    const msg = h("div", { class: "err", role: "alert" });
    const body = h("div");
    async function confirmMove() {
      msg.textContent = ""; working = true; draw();
      try { await call("/api/admin/sessions/" + s.id + "/reschedule", { method: "POST", body: { date: nd, time: nt } }); onClose(); }
      catch (e) { working = false; await loadBusy(); nt = null; draw(); msg.textContent = e.message; }
    }
    function draw() {
      body.replaceChildren();
      body.append(h("div", { class: "hint", style: "margin:0 0 8px" }, "Clase actual: " + dayShort(s.date) + " · " + startLabel(s.time) + ". Como administradora puedes mover la clase a cualquier día, aunque falten menos de 24 horas."));
      const sel = h("select", { "aria-label": "Nuevo día" });
      days.forEach((d) => { const o = h("option", { value: d }, dayLabel(d)); if (d === nd) o.selected = true; sel.append(o); });
      sel.addEventListener("change", () => { nd = sel.value; nt = null; msg.textContent = ""; draw(); });
      const chips = h("div", { class: "chips", style: "margin-top:10px" });
      cfg.hours[dow(nd)].forEach((hr) => {
        const t = hhmm(hr), free = !busy.has(nd + " " + t);
        chips.append(chip(startLabel(t), free ? "" : "Ocupado", nt === t, !free, () => { nt = t; msg.textContent = ""; draw(); }));
      });
      const ok = h("button", { type: "button", class: "cta" }, working ? "Guardando…" : "Confirmar cambio");
      ok.disabled = !nt || working;
      ok.addEventListener("click", confirmMove);
      const no = h("button", { type: "button", class: "ghost" }, "Cancelar");
      no.addEventListener("click", () => onClose());
      body.append(sel, chips, h("div", { class: "row", style: "margin-top:12px" }, ok, no), msg);
    }
    draw();
    return h("div", { class: "resched" }, body);
  }

  // ---------- Clientes (base de datos) ----------
  const CLIENT_COLS = [
    { key: "name", label: "Cliente", num: false }, { key: "phone", label: "WhatsApp", num: false },
    { key: "edad", label: "Edad", num: true }, { key: "paquetes", label: "Paquetes", num: true },
    { key: "tomadas", label: "Clases tomadas", num: true }, { key: "quedan", label: "Le quedan", num: true },
    { key: "pagado", label: "Pagado", num: true }, { key: "porCobrar", label: "Por cobrar", num: true },
    { key: "ultima", label: "Última clase", num: false }
  ];
  function renderClients() {
    if (!summary) return;
    const st = $("stats"); st.replaceChildren();
    const t = summary.totals;
    [["Total cobrado", money(t.cobrado), ""], ["Por cobrar", money(t.porCobrar), t.porCobrar ? "red" : ""], ["Clientes", String(t.clientes), ""], ["Clases tomadas", String(t.clases), ""]]
      .forEach(([label, val, cls]) => st.append(h("div", { class: "stat " + cls }, h("b", {}, val), h("span", {}, label))));

    const earn = $("earn"); earn.replaceChildren();
    const weeks = summary.earnings.slice(0, 12);
    const max = Math.max(1, ...weeks.map((w) => w.sum));
    weeks.forEach((w) => {
      earn.append(h("div", { class: "earnrow" },
        h("div", {}, h("b", {}, "Semana del " + dayShort(w.week)), w.week === summary.currentWeek ? h("span", { class: "tag" }, "Esta semana") : ""),
        h("div", { class: "amt" }, money(w.sum)),
        h("div", { class: "sub" }, w.n + (w.n === 1 ? " pago" : " pagos")),
        h("div", { class: "track" }, h("div", { class: "fill", style: "width:" + Math.round(100 * w.sum / max) + "%" }))
      ));
    });

    const q = peopleFilter.trim().toLowerCase(), qd = q.replace(/\D/g, "");
    const rows = summary.clients.filter((c) => !q || c.name.toLowerCase().includes(q) || (qd && (c.phone || "").replace(/\D/g, "").includes(qd)));
    const { key, dir } = clientSort;
    rows.sort((x, y) => {
      const a = x[key], b = y[key];
      const r = typeof a === "number" ? a - b : String(a).localeCompare(String(b));
      return r * dir || x.name.localeCompare(y.name);
    });
    const box = $("att-list"); box.replaceChildren();
    if (!rows.length) { box.append(h("div", { class: "empty" }, q ? "No encontré a nadie con ese nombre o teléfono." : "Todavía no hay clientes.")); return; }
    const tbl = h("table", { class: "db" });
    const head = h("tr");
    CLIENT_COLS.forEach((col) => {
      const b = h("button", { type: "button" }, col.label + (clientSort.key === col.key ? (clientSort.dir === 1 ? " ▲" : " ▼") : ""));
      b.addEventListener("click", () => { clientSort = { key: col.key, dir: clientSort.key === col.key ? -clientSort.dir : (col.num ? -1 : 1) }; renderClients(); });
      head.append(h("th", { class: col.num ? "n" : "" }, b));
    });
    tbl.append(head);
    rows.forEach((c) => tbl.append(h("tr", {},
      h("td", {}, h("b", {}, c.name)), h("td", {}, c.phone || ""),
      h("td", { class: "n" }, c.edad ? String(c.edad) : "—"), h("td", { class: "n" }, String(c.paquetes)),
      h("td", { class: "n" }, String(c.tomadas)), h("td", { class: "n" }, String(c.quedan)),
      h("td", { class: "n" }, money(c.pagado)), h("td", { class: "n" + (c.porCobrar ? " red" : "") }, money(c.porCobrar)),
      h("td", {}, c.ultima ? dayShort(c.ultima) : "—")
    )));
    box.append(tbl);
    $("p-copy").onclick = () => {
      const lines = [CLIENT_COLS.map((x) => x.label).join("\t")];
      rows.forEach((c) => lines.push([c.name, c.phone, c.edad || "", c.paquetes, c.tomadas, c.quedan, c.pagado, c.porCobrar, c.ultima || ""].join("\t")));
      copyText($("p-copy"), lines.join("\n"));
    };
  }
  $("export-btn").addEventListener("click", () => { window.location.href = "/api/admin/export"; });
  $("p-search").addEventListener("input", (e) => { peopleFilter = e.target.value; renderClients(); });

  // ---------- Agenda ----------
  const NOT_CONFIRMED = "No se pudo confirmar el cambio en el servidor. Recarga la página e inténtalo otra vez.";
  async function setBlock(date, time, block) {
    $("cal-err").textContent = ""; $("cal-ok").textContent = "";
    try {
      await call("/api/admin/blocks", { method: "POST", body: { date, time, block } });
      await refresh();   // vuelve a leer del servidor
      const saved = cal.blocked.some((r) => r.date === date && r.time === time);
      if (saved === block) $("cal-ok").textContent = (block ? "Bloqueado y guardado: " : "Liberado: ") + dayShort(date) + ", " + startLabel(time);
      else $("cal-err").textContent = NOT_CONFIRMED;
    } catch (e) { $("cal-err").textContent = e.message; }
  }
  async function setDayBlock(date, block) {
    $("cal-err").textContent = ""; $("cal-ok").textContent = "";
    try {
      await call("/api/admin/blocks/day", { method: "POST", body: { date, block } });
      await refresh();
      const any = cal.blocked.some((r) => r.date === date);
      if (any === block) $("cal-ok").textContent = (block ? "Día bloqueado y guardado: " : "Día liberado: ") + dayShort(date);
      else $("cal-err").textContent = NOT_CONFIRMED;
    } catch (e) { $("cal-err").textContent = e.message; }
  }
  function renderCal() {
    const wrap = $("a-weekly"); wrap.replaceChildren();
    $("cal-label").textContent = weekLabel(calWeek);
    const booked = {}, blocked = new Set();
    cal.booked.forEach((r) => { booked[r.date + " " + r.time] = r.name + (r.type === "trial" ? " (prueba)" : ""); });
    cal.blocked.forEach((r) => blocked.add(r.date + " " + r.time));
    const tbl = h("table", { class: "week" });
    const head = h("tr", {}, h("th"));
    for (let i = 0; i < 5; i++) {
      const ds = addDays(calWeek, i), hours = cfg.hours[i + 1];
      const open = hours.filter((hr) => !booked[ds + " " + hhmm(hr)]);
      const allBlocked = open.length > 0 && open.every((hr) => blocked.has(ds + " " + hhmm(hr)));
      const btn = h("button", { type: "button", class: "daybtn", "aria-label": (allBlocked ? "Desbloquear" : "Bloquear") + " todo el día" }, allBlocked ? "Liberar" : "Bloquear");
      btn.disabled = ds < cfg.today || !open.length;
      btn.addEventListener("click", () => setDayBlock(ds, !allBlocked));
      head.append(h("th", {}, DOW_SHORT[(i + 1) % 7] + " " + Number(ds.slice(8)), h("br"), btn));
    }
    tbl.append(head);
    range(7, 19).forEach((hr) => {
      const t = hhmm(hr);
      const tr = h("tr", {}, h("td", { style: "font-weight:600;font-size:.78rem;white-space:nowrap;padding-right:4px" }, startLabel(t).replace(":00", "")));
      for (let i = 0; i < 5; i++) {
        const ds = addDays(calWeek, i), k = ds + " " + t;
        const valid = cfg.hours[i + 1].includes(hr);
        let cls = "cell", label = "", dis = false, act = null, name = DOW_SHORT[(i + 1) % 7] + " " + startLabel(t);
        if (!valid) { cls += " na"; dis = true; }
        else if (booked[k]) { cls += " res"; label = booked[k].split(" ")[0]; dis = true; name += ", reservada por " + booked[k]; }
        else if (blocked.has(k)) { cls += " blk"; label = "Bloq."; act = () => setBlock(ds, t, false); name += ", bloqueada"; }
        else if (ds < cfg.today) { cls += " past"; dis = true; name += ", ya pasó"; }
        else { act = () => setBlock(ds, t, true); name += ", libre"; }
        const c = h("button", { type: "button", class: cls, "aria-label": name }, label);
        if (dis) c.disabled = true;
        if (act) c.addEventListener("click", act);
        tr.append(h("td", {}, c));
      }
      tbl.append(tr);
    });
    wrap.append(tbl);
  }
  function weekLabel(mon) {
    const a = mon, b = addDays(mon, 4);
    const f = (s, o) => new Date(s + "T00:00:00Z").toLocaleDateString("es-MX", { ...o, timeZone: "UTC" });
    const sameMonth = a.slice(0, 7) === b.slice(0, 7);
    return sameMonth ? Number(a.slice(8)) + " – " + Number(b.slice(8)) + " de " + f(a, { month: "long" })
                     : f(a, { day: "numeric", month: "short" }) + " – " + f(b, { day: "numeric", month: "short" });
  }
  async function goWeek(w) { calWeek = w; store.set("df76_admin_week", w); await refresh(); }
  $("cal-prev").addEventListener("click", () => goWeek(addDays(calWeek, -7)));
  $("cal-next").addEventListener("click", () => goWeek(addDays(calWeek, 7)));

  // ---------- pestañas ----------
  async function setView(v) {
    view = v;
    store.set("df76_admin_view", v);
    $("view-list").classList.toggle("hidden", v !== "list");
    $("view-att").classList.toggle("hidden", v !== "att");
    $("view-agenda").classList.toggle("hidden", v !== "agenda");
    ["list", "att", "agenda"].forEach((n) => $("tab-" + n).setAttribute("aria-pressed", String(n === v)));
    try { await refresh(); } catch (e) { /* si es 401 ya se mostró el acceso */ }
  }
  ["list", "att", "agenda"].forEach((n) => $("tab-" + n).addEventListener("click", () => setView(n)));

  // actualiza solo cuando hay datos nuevos sin interrumpir lo que estás haciendo
  setInterval(() => { if (!document.hidden && !$("panel").classList.contains("hidden") && !reschedOpen) refresh().catch(() => {}); }, 30000);

  // ---------- inicio ----------
  cfg = await api("/api/config");
  calWeek = mondayOf(cfg.today);
  if (dow(cfg.today) === 0 || dow(cfg.today) === 6) calWeek = addDays(calWeek, 7);   // sábado o domingo: empieza en la próxima semana
  const savedWeek = store.get("df76_admin_week");
  if (savedWeek && /^\d{4}-\d{2}-\d{2}$/.test(savedWeek) && dow(savedWeek) === 1 && savedWeek >= calWeek) calWeek = savedWeek;
  const me = await api("/api/admin/me");
  if (me.admin) await showPanel(); else showLogin();
})();
