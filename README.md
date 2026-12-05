# Distrito Fitness 76 — online class booking

A small web app so anyone (no account needed) can book private 50‑minute training classes, and the owner can run the business from a password‑protected panel.

- **Clients** (`/`): pick a free trial, a single class ($350) or a plan (weekly or monthly), choose days and time, and book. A **Mis clases** tab lets them reschedule.
- **Owner** (`/admin`): reservations, attendance, paid/unpaid, a client database with weekly earnings, and a calendar to block hours or whole days.
- The UI is in Spanish. This README is for the developer who will host it.

One Node.js process serves both the site and the API. Data is stored in a SQLite‑compatible database through `@libsql/client`, in one of two places: **Turso** (a free hosted database; recommended, survives the web server sleeping or restarting) or a **local file** (needs a server with a persistent disk).

---

## 1. What you are hosting

```
server.js            Express server + REST API + all booking rules (enforced server-side)
db.js                Database layer + schema (libSQL: Turso or local file)
rules.js             Plans, prices, opening hours, discount, reschedule limits  <- edit prices/hours here
index.html client.js     client booking site
admin.html admin.js      owner panel
common.js style.css      shared by both pages
backup.js            JSON export of all data (also downloadable from the admin panel)
api.test.js, notify.test.js   29 automated tests of the rules, the API and the alerts
notify.js            Telegram alerts (new booking, reschedule)
Dockerfile, docker-compose.yml, Caddyfile, render.yaml, .env.example
```
(All files sit in one flat folder on purpose, so the project can be uploaded to GitHub by drag-and-drop.)

**Requirements:** Node.js **22 or newer**. The database client ships prebuilt binaries for Linux (x64/arm64), macOS and Windows, so no compiler is needed; `.npmrc` / `--ignore-scripts` keeps `npm ci` from trying to compile anything.

> **Where the data lives (choose one):**
>
> **A) Turso, free (recommended for Render's free plan).** Create a database at turso.tech, then set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`. The web server can sleep, restart or redeploy without losing anything. At the time of writing Turso's free plan needs no credit card and does not put databases to sleep; check their pricing page before relying on it, since plans can change.
>
> **B) Local file on a persistent disk.** Leave the Turso variables unset and point `DATA_DIR` at a persistent disk. Run **one instance only**. Without a persistent disk, a platform with an ephemeral filesystem (Render free, most serverless hosts) loses every booking whenever it restarts. The admin panel shows a yellow warning in that situation.
>
> **Render and non-root users (option B only):** Render mounts a new persistent disk owned by root, so the Dockerfile runs the app as root (no `USER` line). To harden, use an entrypoint that `chown`s `$DATA_DIR` and drops privileges (for example with `setpriv`).

---

## 2. Run it on your computer

```bash
npm ci
cp .env.example .env          # then edit ADMIN_PASSWORD
export $(grep -v '^#' .env | xargs)   # or set the variables however you prefer
npm start
```

Open http://localhost:3000 (clients) and http://localhost:3000/admin (owner).

Run the tests: `npm test` (should print `pass 20`).

---

## 3. Environment variables

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `ADMIN_PASSWORD` | **yes** | — | Password for `/admin`, at least 8 characters. The server refuses to start without it. Changing it signs everyone out. |
| `BUSINESS_TZ` | recommended | `America/Mexico_City` | Time zone of the studio. Decides what "today" is and when "24 hours before the class" is. Use an IANA name. |
| `TURSO_DATABASE_URL` | for Turso | — | `libsql://…` address of your Turso database. When set, data goes to Turso and `DATA_DIR` is ignored. |
| `TURSO_AUTH_TOKEN` | for Turso | — | Access token for that database. |
| `TELEGRAM_BOT_TOKEN` | for alerts | — | Token of the Telegram bot that notifies the owner (see "Alerts"). |
| `TELEGRAM_CHAT_ID` | for alerts | — | Chat id(s) that receive the alerts, comma separated. |
| `DATA_DIR` | for local file | `./data` | Folder where `reservas.sqlite` is stored. Must be a persistent disk on a server. |
| `PORT` | no | `3000` | Port to listen on (most platforms set this for you). |
| `TRUST_PROXY` | no | `1` | Number of proxies in front of the app (Render, Caddy, Nginx all count as 1). Set `0` only if the app is exposed directly. Needed so rate limiting sees real client IPs. |
| `SESSION_SECRET` | no | derived from `ADMIN_PASSWORD` | Key used to sign the admin cookie. |

---

## 4. Deploy

Pick **one**. Option A is the quickest; option B is the cheapest long‑term.

### Option A — Render.com (managed, ~10 minutes)

1. Put this folder in a Git repository (GitHub/GitLab). `.gitignore` already excludes `node_modules`, `data` and `.env`.
2. In Render: **New → Blueprint**, select the repo. It reads `render.yaml`.
3. When asked, enter `ADMIN_PASSWORD`. Check `BUSINESS_TZ`.
4. `render.yaml` creates a **free** web service. Enter `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` when asked (see option A above). A free service goes to sleep after inactivity, so the first visitor waits about a minute; the data is safe because it lives in Turso. If you prefer a local file instead, use a paid plan, add a disk at `/var/data` and set `DATA_DIR=/var/data`.
5. Open the `https://…onrender.com` address. Test `/healthz`, then `/admin`.
6. Custom domain: *Settings → Custom Domains*, add `reservas.yourdomain.com`, then create the DNS `CNAME` record Render shows you. HTTPS is automatic.

Run one instance. (With Turso you could scale out, but the booking rules assume a single small server.)

The same pattern works on Railway or Fly.io: build with `npm ci --omit=dev`, start with `npm start`, attach a volume, and set `DATA_DIR` to the volume path.

### Option B — Your own server (VPS) with Docker and automatic HTTPS

Any small Linux VPS (1 vCPU / 1 GB RAM is plenty) with Docker installed.

1. Create a DNS `A` record: `reservas.yourdomain.com` → the server's public IP.
2. Open ports 80 and 443 in the firewall.
3. Copy this folder to the server, then:
   ```bash
   cp .env.example .env
   nano .env            # set ADMIN_PASSWORD, BUSINESS_TZ and DOMAIN=reservas.yourdomain.com
   docker compose up -d --build
   ```
4. Caddy obtains the HTTPS certificate by itself. Visit `https://reservas.yourdomain.com`.
5. Logs: `docker compose logs -f app`. Update later: copy the new code, then `docker compose up -d --build`. The database lives in the `df76-data` Docker volume and survives rebuilds.

### Option C — Plain Node on a VPS (no Docker)

Install Node 22, copy the folder, `npm ci --omit=dev --ignore-scripts`, create a `systemd` service that runs `node server.js` with the environment variables above, and put Nginx or Caddy in front for HTTPS (proxy to `127.0.0.1:3000`).

---

## 4b. Alerts (Telegram)

The owner gets a push notification on the phone when someone **books** and when a client **reschedules**. Free, instant, no domain needed.

1. In Telegram open **@BotFather**, send `/newbot`, choose a name and a username ending in `bot`, and copy the **token**.
2. Open your new bot's chat and send it any message (a bot cannot write first).
3. In a browser open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy the number after `"chat":{"id":`. For a group, add the bot to the group, send a message there and use the (negative) group id.
4. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` (several ids separated by commas) and redeploy.
5. Open `/admin` and press **Enviar prueba**. The panel also shows whether alerts are active.

Design notes: the alert is fire‑and‑forget (a Telegram outage or timeout never delays or breaks a booking; failures are logged), it retries once on transient errors, and it is capped at 40 alerts per hour to blunt spam. The message contains name, age, phone, plan, price and dates, but **not** the free‑text notes (they may contain health information); it only says that notes exist. `api.test.js` and `notify.test.js` cover this with a fake Telegram server. The module is isolated in `notify.js` so e‑mail or WhatsApp can be added next to it.

---

## 5. Backups (do this on day one)

With Turso your data already lives outside the web server, but keep your own copies too.

- **From the admin panel:** *Clientes → Descargar copia de seguridad* downloads one JSON file with every booking, class and block. Do it weekly.
- **From a terminal:** `npm run backup` (uses Turso when the variables are set, otherwise the local file) writes `reservas-<date>.json` into `$DATA_DIR/backups` and keeps the last 30. `node backup.js /some/folder` picks another folder.
- Schedule it if you like (cron/Task Scheduler) and store the files **off the server**.

The JSON file is a plain export for safekeeping and spreadsheets. To restore you would re‑insert the rows into the three tables (`bookings`, `sessions`, `blocks`); ask a developer, or use Turso's own point‑in‑time restore if your plan includes it.

---

## 6. Changing prices, hours and rules

Everything numeric lives in **`rules.js`**. The pages read it from `/api/config`, so changing it there updates the site and the server rules together:

- `PLANS` — plan names, classes per week, monthly price, price per class.
- `WEEKLY_CLASS_PRICE` (350), `SINGLE_PRICE` (350).
- `DISCOUNT_AGE` (60) and `DISCOUNT_RATE` (0.10) — discount applies when the age is **greater than** 60.
- `HOURS` — start hours per weekday (1 = Monday … 5 = Friday). A class lasts 50 minutes, so a class starting at 19:00 ends 19:50.
- `RESCHEDULE_MIN_HOURS` (24), `SINGLE_RESCHEDULE_DAYS` (28), `MAX_START_WEEKS`, `MAX_BOOKING_DAYS`.

A few texts are written directly in `index.html` and must be edited by hand if the numbers change: the hours chips under the headline (“Lun a jue · 7 am a 8 pm”, “Viernes · 7 am a 1 pm”), the policy banner, and the age hint (“más de 60 años… 10%”). The same hours text also appears in `client.js` (Friday hint) — search for “7 am a 1 pm”. Restart the server after editing `rules.js`.

---

## 7. Business rules (all enforced on the server)

| Rule | Detail |
|---|---|
| One client per slot | A unique database index guarantees it, even if two people book at the same instant. |
| Hours | Mon–Thu 7:00–19:00 start times, Fri 7:00–12:00 start times, no weekends. Past days and today are not bookable. |
| Plans | Basic 2/wk, PRO 3/wk, Intensive 4/wk. Client picks the days and **one** time; it repeats every week of the booking. Pay weekly (1 week, $350/class) or monthly (4 weeks, plan price). |
| Single class | $350, one date and time. |
| Free trial | $0, one date and time. **One trial per phone number** (the second attempt is refused). To allow repeats, remove the `trialByPhone` check in `server.js`. |
| Discount | 10% off paid bookings when age > 60. Age is self‑declared. |
| Rescheduling by client | Only with **24 h or more** before the class. **Plans**: only within the same Mon–Fri week. **Single/trial**: any weekday within the next 28 days. Otherwise the class is lost (policy text, no automatic charge exists). |
| Rescheduling by owner | Any valid free slot, no 24 h limit. |
| Payments | Cash or bank transfer only, recorded manually with the **Pagado** checkbox. Earnings are counted in the week the owner ticked “Pagado”. |

---

## 8. How clients identify themselves (no accounts)

After booking, the server returns a random **reservation code** (the `manage_token`). The browser stores it in `localStorage`, which is what powers the **Mis clases** tab; the code is also shown on the confirmation card so the client can add it on another phone. Anyone holding the code can reschedule that booking, nothing else. Codes of cancelled bookings stop working.

Admin access is one shared password → a signed, `HttpOnly`, `SameSite=Strict` cookie valid for 7 days. Login is rate limited (8 attempts per 10 minutes per IP).

---

## 9. API summary

Public: `GET /api/config`, `GET /api/availability?from&to` (taken/blocked slots only, no names), `POST /api/bookings`, `POST /api/my`, `POST /api/my/reschedule`, `GET /healthz`.

Admin (cookie required, JSON bodies): `POST /api/admin/login|logout`, `GET /api/admin/me|bookings|summary|calendar`, `POST /api/admin/bookings/:id/paid|cancel`, `POST /api/admin/sessions/:id/attended|reschedule`, `POST /api/admin/blocks`, `POST /api/admin/blocks/day`.

Database tables: `bookings`, `sessions` (one row per class), `blocks`.

---

## 10. Security and privacy checklist

- Use HTTPS only (options A and B do this automatically).
- Choose a long `ADMIN_PASSWORD` and keep `.env` out of Git.
- The app stores **names, phone numbers, ages and health notes** of clients. Publish a privacy notice and check what your local data‑protection law requires; keep backups private.
- Booking and reschedule endpoints are rate limited per IP. Responses include a strict Content‑Security‑Policy; the pages use no inline scripts.
- Keep dependencies updated (`npm audit`, `npm update`) and the host OS patched.

---

## 11. Known limitations / easy next steps

- Alerts are Telegram only. WhatsApp's official API is paid per delivered message and needs business verification; e‑mail can be added in `notify.js`.
- No online payments (by design: cash or transfer).
- One trainer / one class at a time. Several trainers would need a `trainer_id` column and per‑trainer availability.
- One shared admin password and no audit log.
- The 24‑hour rule is enforced for clients. There is no automatic charge when a class is lost; the owner decides.
- The Dockerfile and `render.yaml` were written carefully but could not be built in the environment where this project was created; the Node app, API and both web pages were tested there (20 automated API tests plus a scripted run through both pages). Run `docker compose up -d --build` once on the target server and check `/healthz` before announcing the site.
