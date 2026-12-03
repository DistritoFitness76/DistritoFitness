// Reglas del negocio: planes, precios, horarios y fechas.
// Si cambian precios u horarios, se cambian AQUÍ y en ningún otro lado.

const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(i); return o; };

const PLANS = {
  basico:    { id: "basico",    name: "Plan básico",    perWeek: 2, perClass: 325, month: 2600, classesMonth: 8 },
  pro:       { id: "pro",       name: "Plan PRO",       perWeek: 3, perClass: 300, month: 3600, classesMonth: 12 },
  intensivo: { id: "intensivo", name: "Plan intensivo", perWeek: 4, perClass: 275, month: 4400, classesMonth: 16 }
};
const WEEKLY_CLASS_PRICE = 350;    // precio por clase cuando se paga por semana
const SINGLE_PRICE = 350;          // clase suelta
const DISCOUNT_AGE = 60;           // descuento si la edad es MAYOR a esto
const DISCOUNT_RATE = 0.10;

// Hora de inicio de cada clase (cada clase dura 50 min).
// Lun-Jue 7 am a 8 pm (la última clase empieza a las 7 pm).
// Viernes 7 am a 1 pm (la última clase empieza a las 12 pm).
const HOURS = { 1: range(7, 19), 2: range(7, 19), 3: range(7, 19), 4: range(7, 19), 5: range(7, 12) };

const RESCHEDULE_MIN_HOURS = 24;   // aviso mínimo para reagendar
const SINGLE_RESCHEDULE_DAYS = 28; // clase suelta / prueba: se puede mover hasta 28 días adelante
const MAX_START_WEEKS = 8;         // un plan puede empezar hasta en 8 semanas
const MAX_BOOKING_DAYS = 60;       // clase suelta / prueba: se puede reservar hasta 60 días adelante

const TZ = process.env.BUSINESS_TZ || "America/Mexico_City";

// ---- reloj (se puede sustituir en las pruebas) ----
let clock = () => new Date();
const setClock = (fn) => { clock = fn || (() => new Date()); };

const pad = (n) => String(n).padStart(2, "0");

function parts(date) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  });
  const o = {};
  f.formatToParts(date).forEach((p) => { o[p.type] = Number(p.value); });
  return o;
}
// Hora local del negocio: { date: "YYYY-MM-DD", ms: reloj de pared como milisegundos UTC }
function nowLocal() {
  const p = parts(clock());
  return {
    date: p.year + "-" + pad(p.month) + "-" + pad(p.day),
    ms: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  };
}
function dateOfMs(ms) { const p = parts(new Date(ms)); return p.year + "-" + pad(p.month) + "-" + pad(p.day); }

const validDate = (s) =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(s + "T00:00:00Z")) &&
  new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
const dow = (s) => new Date(s + "T00:00:00Z").getUTCDay();
function addDays(s, n) { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function mondayOf(s) { return addDays(s, -((dow(s) + 6) % 7)); }
function startMs(date, time) {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d, Number(time.slice(0, 2)), Number(time.slice(3, 5)));
}

function slotValid(date, time) {
  if (!validDate(date) || typeof time !== "string" || !/^\d{2}:00$/.test(time)) return false;
  const hours = HOURS[dow(date)];
  return !!hours && hours.includes(Number(time.slice(0, 2)));
}

// ---- precios ----
function basePrice(type, planId, weeks) {
  if (type === "trial") return 0;
  if (type === "single") return SINGLE_PRICE;
  const p = PLANS[planId];
  return weeks === 4 ? p.month : p.perWeek * WEEKLY_CLASS_PRICE;
}
function pricing(type, planId, weeks, age) {
  const base = basePrice(type, planId, weeks);
  const discount = base > 0 && age > DISCOUNT_AGE ? DISCOUNT_RATE : 0;
  return { base, discount, total: Math.round(base * (1 - discount)) };
}

function publicConfig() {
  return {
    today: nowLocal().date,
    plans: Object.values(PLANS),
    weeklyClassPrice: WEEKLY_CLASS_PRICE,
    singlePrice: SINGLE_PRICE,
    discountAge: DISCOUNT_AGE,
    discountRate: DISCOUNT_RATE,
    hours: HOURS,
    maxStartWeeks: MAX_START_WEEKS,
    maxBookingDays: MAX_BOOKING_DAYS
  };
}

module.exports = {
  PLANS, WEEKLY_CLASS_PRICE, SINGLE_PRICE, DISCOUNT_AGE, DISCOUNT_RATE, HOURS,
  RESCHEDULE_MIN_HOURS, SINGLE_RESCHEDULE_DAYS, MAX_START_WEEKS, MAX_BOOKING_DAYS, TZ,
  setClock, nowLocal, dateOfMs, validDate, dow, addDays, mondayOf, startMs, slotValid,
  basePrice, pricing, publicConfig, range
};
