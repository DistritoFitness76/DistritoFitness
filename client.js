"use strict";
(async function () {
  const { $, h, money, range, dow, addDays, mondayOf, dayShort, dayLabel, hhmm, startLabel, timeLabel, api, chip, copyText } = DF;
  const TOKENS_KEY = "df76_tokens";
  const ADDRESS = "Calle Fresno 76 int 101, Santa María la Ribera";
  const WHATSAPP = "55 7907 2953";
  const WA_LINK = "https://wa.me/525579072953";
  const HELP_TEXT = "Si tienes dificultad para llegar o encontrar el lugar, comunícate por WhatsApp al ";
  const POLICY = "Si necesitas reagendar hazlo con 24 hrs de anticipación para modificar tu día y horario, de lo contrario se perderá la clase.";

  let cfg, busy = new Set();
  let mode = null, weeks = 4, selDays = new Set(), selTime = null, startWeek = null, tDate = null, tTime = null;
  let view = "book", reschedOpen = false;

  // ---------- códigos de reserva guardados en este teléfono ----------
  const getTokens = () => { try { return JSON.parse(localStorage.getItem(TOKENS_KEY) || "[]"); } catch (e) { return []; } };
  const saveTokens = (t) => { try { localStorage.setItem(TOKENS_KEY, JSON.stringify([...new Set(t)].slice(0, 30))); } catch (e) { /* sin almacenamiento */ } };

  // ---------- datos del servidor ----------
  async function loadBusy() {
    try {
      const r = await api("/api/availability?from=" + addDays(cfg.today, 1) + "&to=" + addDays(cfg.today, cfg.maxBookingDays + 14));
      busy = new Set(r.busy);
    } catch (e) { /* se queda con lo último que sabía */ }
  }
  function isFree(date, time) {
    if (date <= cfg.today) return false;
    const hrs = cfg.hours[dow(date)];
    if (!hrs || !hrs.includes(Number(time.slice(0, 2)))) return false;
    return !busy.has(date + " " + time);
  }
  const planById = (id) => cfg.plans.find((p) => p.id === id);
  function nextMondays(n) {
    let d = addDays(cfg.today, 1);
    while (dow(d) !== 1) d = addDays(d, 1);
    return range(0, n - 1).map((i) => addDays(d, 7 * i));
  }
  function upcomingWeekdays(n) {
    const out = []; let d = addDays(cfg.today, 1);
    while (out.length < n) { if (dow(d) >= 1 && dow(d) <= 5) out.push(d); d = addDays(d, 1); }
    return out;
  }

  // ---------- precios ----------
  const ageNow = () => { const n = parseInt($("f-age").value, 10); return Number.isFinite(n) ? n : 0; };
  const discountRate = () => (ageNow() > cfg.discountAge ? cfg.discountRate : 0);
  function baseTotal() {
    if (mode === "trial") return 0;
    if (mode === "single") return cfg.singlePrice;
    const p = planById(mode); if (!p) return 0;
    return weeks === 4 ? p.month : p.perWeek * cfg.weeklyClassPrice;
  }
  const currentTotal = () => Math.round(baseTotal() * (1 - discountRate()));

  // ---------- horarios elegidos ----------
  function timeOk(t) {
    const p = planById(mode);
    if (!p || selDays.size !== p.perWeek) return false;
    const mon = startWeek;
    for (let w = 0; w < weeks; w++) for (const d of selDays) if (!isFree(addDays(mon, w * 7 + (d - 1)), t)) return false;
    return true;
  }
  function currentSessions() {
    if (mode === "trial" || mode === "single") return tTime ? [{ date: tDate, time: tTime }] : [];
    const p = planById(mode);
    if (!p || selDays.size !== p.perWeek || !selTime) return [];
    const days = [...selDays].sort((a, b) => a - b), out = [];
    for (let w = 0; w < weeks; w++) days.forEach((d) => out.push({ date: addDays(startWeek, w * 7 + (d - 1)), time: selTime }));
    return out;
  }

  // ---------- opciones ----------
  function renderChoices() {
    const box = $("choices"); box.replaceChildren();
    const trial = h("button", { type: "button", class: "card free", "aria-pressed": String(mode === "trial") },
      h("span", { class: "t" }, "Clase de prueba"),
      h("span", { class: "p" }, "Gratis"),
      h("span", { class: "d" }, "50 minutos para conocernos.")
    );
    trial.addEventListener("click", () => { mode = "trial"; tTime = null; renderChoices(); renderFlow(); });
    box.append(trial);

    const single = h("button", { type: "button", class: "card", "aria-pressed": String(mode === "single") },
      h("span", { class: "t" }, "Clase suelta"),
      h("span", { class: "p" }, money(cfg.singlePrice), h("small", {}, "por clase")),
      h("span", { class: "d" }, "Una sola clase, sin paquete.")
    );
    single.addEventListener("click", () => { mode = "single"; tTime = null; renderChoices(); renderFlow(); });
    box.append(single);

    cfg.plans.forEach((p) => {
      const pick = (w) => {
        if (mode !== p.id) selDays = new Set();
        mode = p.id; weeks = w; selTime = null;
        renderChoices(); renderFlow();
        setTimeout(() => $("flow").scrollIntoView({ behavior: "smooth", block: "start" }), 0);
      };
      const opt = (w, label, price, note) => {
        const b = h("button", { type: "button", class: "pbox", "aria-pressed": String(mode === p.id && weeks === w), "aria-label": p.name + ", " + label + ", " + price + ", " + note },
          h("small", {}, label), h("b", {}, price), h("small", {}, note));
        b.addEventListener("click", () => pick(w));
        return b;
      };
      box.append(h("div", { class: "card plan" + (mode === p.id ? " sel" : "") },
        h("span", { class: "t" }, p.name),
        h("span", { class: "d" }, p.perWeek + " clases por semana · elige cómo pagar"),
        h("span", { class: "prices" },
          opt(1, "Por semana", money(p.perWeek * cfg.weeklyClassPrice), money(cfg.weeklyClassPrice) + " por clase · " + p.perWeek + " clases por semana"),
          opt(4, "Por mes", money(p.month), money(p.perClass) + " por clase · " + p.perWeek + " clases por semana")
        )
      ));
    });
  }

  // ---------- pasos siguientes ----------
  function renderFlow() {
    const f = $("flow"); f.replaceChildren();
    $("who").classList.toggle("hidden", !mode);
    $("bar").classList.toggle("hidden", !mode || view !== "book");
    if (!mode) return;

    if (mode === "trial" || mode === "single") {
      f.append(h("h2", {}, "2. Elige día y hora"));
      const sel = h("select", { "aria-label": "Día de tu clase" });
      upcomingWeekdays(20).forEach((d) => { const o = h("option", { value: d }, dayLabel(d)); if (d === tDate) o.selected = true; sel.append(o); });
      sel.addEventListener("change", () => { tDate = sel.value; tTime = null; renderFlow(); });
      f.append(sel);
      const chips = h("div", { class: "chips", style: "margin-top:12px" });
      let any = false;
      cfg.hours[dow(tDate)].forEach((hr) => {
        const t = hhmm(hr), free = isFree(tDate, t); if (free) any = true;
        chips.append(chip(startLabel(t), free ? "50 min" : "No disponible", tTime === t, !free, () => { tTime = t; renderFlow(); }));
      });
      f.append(chips);
      if (!any) f.append(h("div", { class: "warn" }, "Ese día ya no tiene horarios libres. Prueba con otro día."));
    } else {
      const p = planById(mode);
      f.append(h("h2", {}, "2. Tus días", h("small", {}, "Elige " + p.perWeek + " días a la semana. Irás a la misma hora todos esos días.")));
      const days = h("div", { class: "chips" });
      [1, 2, 3, 4, 5].forEach((d) => {
        const on = selDays.has(d), full = !on && selDays.size >= p.perWeek;
        days.append(chip(DF.DOW_SHORT[d], d === 5 ? "7 am–1 pm" : "", on, full, () => {
          if (on) selDays.delete(d); else selDays.add(d);
          selTime = null; renderFlow();
        }));
      });
      f.append(days);

      f.append(h("h2", {}, "3. Tu hora"));
      const times = h("div", { class: "chips" });
      const ready = selDays.size === p.perWeek;
      let any = false;
      range(7, 19).forEach((hr) => {
        const t = hhmm(hr), ok = ready && timeOk(t); if (ok) any = true;
        times.append(chip(startLabel(t), ok ? "" : (ready ? "No disponible" : ""), selTime === t, !ok, () => { selTime = t; renderFlow(); }));
      });
      f.append(times);
      if (!ready) f.append(h("div", { class: "hint" }, "Primero elige tus " + p.perWeek + " días para ver las horas libres."));
      else if (!any) f.append(h("div", { class: "warn" }, "Con esos días no hay una hora libre en todas las semanas. Prueba con otros días u otra fecha de inicio."));
      if (selDays.has(5)) f.append(h("div", { class: "hint" }, "Los viernes solo hay clases de 7 am a 1 pm, por eso algunas horas no aparecen."));

      f.append(h("h2", {}, "4. Empiezas"));
      const sw = h("select", { "aria-label": "Semana de inicio" });
      nextMondays(6).forEach((m) => { const o = h("option", { value: m }, "Semana del lunes " + dayShort(m).replace(/^lun,? /i, "")); if (m === startWeek) o.selected = true; sw.append(o); });
      sw.addEventListener("change", () => { startWeek = sw.value; selTime = null; renderFlow(); });
      f.append(sw);
    }

    const sessions = currentSessions();
    if (sessions.length) {
      const box = h("div", { class: "preview" }, h("b", {}, sessions.length === 1 ? "Tu clase" : "Tus " + sessions.length + " clases"));
      const ul = h("ul");
      sessions.forEach((s) => ul.append(h("li", {}, h("b", {}, dayShort(s.date)), " · " + startLabel(s.time))));
      box.append(ul); f.append(box);
    }
    updateBar();
  }

  function updateBar() {
    const sessions = currentSessions();
    let main = "Elige una opción";
    if (mode === "trial") main = "Clase de prueba · Gratis";
    else if (mode === "single") main = "Clase suelta · " + money(currentTotal());
    else if (mode) main = planById(mode).name + " · " + (weeks === 4 ? "4 semanas" : "1 semana") + " · " + money(currentTotal());
    if (discountRate() && currentTotal() > 0) main += " · 10% desc.";
    $("bar-main").textContent = main;
    $("age-note").textContent = (discountRate() && baseTotal() > 0)
      ? "Descuento del 10% aplicado: tu total es " + money(currentTotal()) + " (antes " + money(baseTotal()) + ")."
      : "Si tienes más de 60 años, aplica un 10% de descuento.";
    $("bar-label").textContent = sessions.length ? "Solo efectivo o transferencia" : "Completa tu horario";
    $("send").disabled = !sessions.length;
  }

  // ---------- confirmación ----------
  function summaryText(b) {
    const head = b.type === "trial" ? "Clase de prueba (gratis)"
      : b.type === "single" ? "Clase suelta · " + money(b.total)
      : b.planName + " · " + (b.weeks === 4 ? "4 semanas" : "1 semana") + " · " + money(b.total);
    const lines = ["Distrito Fitness 76", head];
    if (b.discount) lines.push("Descuento del 10% (más de 60 años): " + money(b.baseTotal) + " → " + money(b.total));
    lines.push(b.name + " · " + b.phone + " · " + b.age + " años", "");
    b.sessions.forEach((s) => lines.push("- " + dayShort(s.date) + ", " + timeLabel(s.time)));
    if (b.notes) lines.push("", "Notas: " + b.notes);
    lines.push("", "Dirección: " + ADDRESS, HELP_TEXT + WHATSAPP + ".");
    if (b.type !== "trial") lines.push("", "Pago: solo efectivo o transferencia.");   // la clase de prueba es gratis
    lines.push("", POLICY);
    return lines.join("\n");
  }
  function showDone(r) {
    const box = $("done"); box.replaceChildren();
    box.append(
      h("h2", {}, "Reserva registrada"),
      h("p", {}, r.booking.type === "trial"
        ? "Quedó apartada tu clase de prueba gratis. Te contactaremos para confirmar los detalles."
        : "Quedó apartado tu horario. Paga en efectivo o por transferencia y te contactaremos para confirmar los detalles."),
      h("div", { class: "preview", style: "margin:10px 0" }, h("b", {}, "Te esperamos en"), h("div", {}, ADDRESS)),
      h("div", { class: "preview", style: "margin:10px 0" }, HELP_TEXT,
        h("a", { href: WA_LINK, target: "_blank", rel: "noopener", style: "font-weight:700;color:inherit;white-space:nowrap" }, WHATSAPP), "."),
      h("pre", {}, summaryText(r.booking)),
      h("p", { class: "hint" }, "Para reagendar desde otro teléfono, guarda este código de reserva:"),
      h("div", { class: "codebox" }, r.manageToken)
    );
    const row = h("div", { class: "row", style: "margin-top:12px" });
    const cp = h("button", { type: "button", class: "ghost" }, "Copiar resumen");
    cp.addEventListener("click", () => copyText(cp, summaryText(r.booking)));
    const see = h("button", { type: "button", class: "ghost" }, "Ver mis clases");
    see.addEventListener("click", () => setView("mine"));
    const again = h("button", { type: "button", class: "ghost" }, "Hacer otra reserva");
    again.addEventListener("click", () => { box.classList.add("hidden"); mode = null; selDays = new Set(); selTime = null; tTime = null; renderChoices(); renderFlow(); window.scrollTo({ top: 0 }); });
    row.append(cp, see, again);
    box.append(row);
    box.classList.remove("hidden");
    $("bar").classList.add("hidden");
    box.scrollIntoView({ block: "start" });
  }

  $("f-age").addEventListener("input", updateBar);
  $("send").addEventListener("click", async () => {
    const sessions = currentSessions();
    const name = $("f-name").value.trim(), phone = $("f-phone").value.trim();
    $("err").textContent = "";
    if (!sessions.length) return;
    if (!name) { $("err").textContent = "Escribe tu nombre."; $("f-name").focus(); return; }
    if (ageNow() < 1 || ageNow() > 110) { $("err").textContent = "Escribe tu edad."; $("f-age").focus(); return; }
    if (phone.replace(/\D/g, "").length < 8) { $("err").textContent = "Escribe un WhatsApp o teléfono válido para poder contactarte."; $("f-phone").focus(); return; }
    const common = { name, phone, age: ageNow(), notes: $("f-notes").value.trim() };
    const body = (mode === "trial" || mode === "single")
      ? { ...common, type: mode, date: tDate, time: tTime }
      : { ...common, type: "plan", planId: mode, weeks, days: [...selDays], time: selTime, startWeek };
    $("send").disabled = true;
    try {
      const r = await api("/api/bookings", { method: "POST", body });
      saveTokens([...getTokens(), r.manageToken]);
      await loadBusy();
      showDone(r);
    } catch (e) {
      $("err").textContent = e.message;
      await loadBusy();
      selTime = null; tTime = null;
      renderFlow();
    }
    $("send").disabled = false;
    updateBar();
  });

  // ---------- Mis clases ----------
  function reschedulePanel(token, s, onClose) {
    const days = s.allowedDates;
    let nd = days[0], nt = null, busyNow = false;
    const msg = h("div", { class: "err", role: "alert" });
    const body = h("div");
    async function confirmMove() {
      msg.textContent = ""; busyNow = true; draw();
      try {
        await api("/api/my/reschedule", { method: "POST", body: { token, sessionId: s.id, date: nd, time: nt } });
        onClose("Listo, tu clase se movió al " + dayShort(nd) + " a las " + startLabel(nt) + ".");
      } catch (e) {
        busyNow = false; await loadBusy(); nt = null; draw(); msg.textContent = e.message;
      }
    }
    function draw() {
      body.replaceChildren();
      const no = h("button", { type: "button", class: "ghost" }, "Cancelar");
      no.addEventListener("click", () => onClose(""));
      if (!days.length) { body.append(h("div", { class: "warn" }, "Ya no quedan días disponibles para mover esta clase. Escríbenos y con gusto te ayudamos."), h("div", { class: "row", style: "margin-top:12px" }, no)); return; }
      body.append(h("div", { class: "hint", style: "margin:0 0 8px" }, "Clase actual: " + dayShort(s.date) + " · " + startLabel(s.time) + ". Elige el nuevo día y hora."));
      const sel = h("select", { "aria-label": "Nuevo día" });
      days.forEach((d) => { const o = h("option", { value: d }, dayLabel(d)); if (d === nd) o.selected = true; sel.append(o); });
      sel.addEventListener("change", () => { nd = sel.value; nt = null; msg.textContent = ""; draw(); });
      const chips = h("div", { class: "chips", style: "margin-top:10px" });
      let any = false;
      cfg.hours[dow(nd)].forEach((hr) => {
        const t = hhmm(hr), free = isFree(nd, t); if (free) any = true;
        chips.append(chip(startLabel(t), free ? "" : "No disponible", nt === t, !free, () => { nt = t; msg.textContent = ""; draw(); }));
      });
      const ok = h("button", { type: "button", class: "cta" }, busyNow ? "Guardando…" : "Confirmar cambio");
      ok.disabled = !nt || busyNow;
      ok.addEventListener("click", confirmMove);
      body.append(sel, chips);
      if (!any) body.append(h("div", { class: "hint" }, "Ese día ya no tiene horarios libres."));
      body.append(h("div", { class: "row", style: "margin-top:12px" }, ok, no), msg);
    }
    draw();
    return h("div", { class: "resched" }, body);
  }

  async function renderMine() {
    const box = $("mine-list");
    const tokens = getTokens();
    if (!tokens.length) { box.replaceChildren(h("div", { class: "empty" }, "Cuando reserves, tus clases aparecen aquí.")); return; }
    let data;
    try { data = await api("/api/my", { method: "POST", body: { tokens } }); }
    catch (e) { box.replaceChildren(h("div", { class: "err" }, e.message)); return; }
    saveTokens(data.bookings.map((b) => b.token));   // quita reservas canceladas o que ya no existen
    const rows = [];
    data.bookings.forEach((b) => b.sessions.forEach((s) => rows.push({ b, s })));
    rows.sort((x, y) => (x.s.date + x.s.time < y.s.date + y.s.time ? -1 : 1));
    box.replaceChildren();
    if (!rows.length) { box.append(h("div", { class: "empty" }, "No tienes clases por venir.")); return; }
    rows.forEach(({ b, s }) => {
      const item = h("div", { class: "item" },
        h("div", { class: "top" }, h("span", { class: "who" }, dayShort(s.date) + " · " + startLabel(s.time)), h("span", { class: "sub" }, b.planName))
      );
      if (s.movedFrom) item.append(h("div", { class: "sub" }, "Reagendada desde el " + dayShort(s.movedFrom.split(" ")[0])));
      const slot = h("div");
      if (s.canReschedule) {
        const btn = h("button", { type: "button", class: "ghost", style: "margin-top:8px" }, "Reagendar");
        btn.addEventListener("click", async () => {
          if (slot.childNodes.length) { slot.replaceChildren(); reschedOpen = false; return; }
          await loadBusy();
          reschedOpen = true; $("mine-msg").textContent = "";
          slot.append(reschedulePanel(b.token, s, (m) => { reschedOpen = false; $("mine-msg").textContent = m || ""; renderMine(); }));
        });
        item.append(btn, slot);
      } else {
        item.append(h("div", { class: "hint", style: "margin-top:6px" }, "Faltan menos de 24 horas, así que ya no se puede reagendar esta clase. Si no puedes asistir, la clase se pierde."));
      }
      box.append(item);
    });
  }

  $("code-add").addEventListener("click", async () => {
    const code = $("code-input").value.trim();
    $("code-err").textContent = "";
    if (!code) return;
    try {
      const r = await api("/api/my", { method: "POST", body: { tokens: [code] } });
      if (!r.bookings.length) { $("code-err").textContent = "No encontramos una reserva con ese código."; return; }
      saveTokens([...getTokens(), code]); $("code-input").value = ""; renderMine();
    } catch (e) { $("code-err").textContent = e.message; }
  });

  // ---------- pestañas ----------
  function setView(v) {
    view = v;
    $("view-book").classList.toggle("hidden", v !== "book");
    $("view-mine").classList.toggle("hidden", v !== "mine");
    $("bar").classList.toggle("hidden", v !== "book" || !mode);
    $("tab-book").setAttribute("aria-pressed", String(v === "book"));
    $("tab-mine").setAttribute("aria-pressed", String(v === "mine"));
    if (v === "mine") renderMine();
  }
  $("tab-book").addEventListener("click", () => setView("book"));
  $("tab-mine").addEventListener("click", () => setView("mine"));

  // ---------- inicio ----------
  try { cfg = await api("/api/config"); }
  catch (e) { $("choices").replaceChildren(h("div", { class: "warn" }, "No pudimos cargar la página. Revisa tu conexión e inténtalo otra vez.")); return; }
  startWeek = nextMondays(1)[0];
  tDate = upcomingWeekdays(1)[0];
  await loadBusy();
  renderChoices(); renderFlow();
  // mantiene la disponibilidad al día sin interrumpir lo que la persona está haciendo
  setInterval(async () => {
    if (reschedOpen || document.hidden) return;
    await loadBusy();
    if (view === "book" && mode) {
      if (mode === "trial" || mode === "single") { if (tTime && !isFree(tDate, tTime)) tTime = null; }
      else if (selTime && !timeOk(selTime)) selTime = null;
      renderFlow();
    }
  }, 60000);
})();
