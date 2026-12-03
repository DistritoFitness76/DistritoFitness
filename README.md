# Distrito Fitness 76 — online class booking

A small web app so anyone (no account needed) can book private 50‑minute training classes, and the owner can run the business from a password‑protected panel.

- **Clients** (`/`): pick a free trial, a single class ($350) or a plan (weekly or monthly), choose days and time, and book. A **Mis clases** tab lets them reschedule.
- **Owner** (`/admin`): reservations, attendance, paid/unpaid, a client database with weekly earnings, and a calendar to block hours or whole days.
- The UI is in Spanish. This README is for the developer who will host it.

One Node.js process serves both the site and the API, and stores everything in one SQLite file. No external services are needed.

---

## 1. What you are hosting

```
server.js            Express server + REST API + all booking rules (enforced server-side)
db.js                SQLite schema (better-sqlite3)
lib/rules.js         Plans, prices, opening hours, discount, reschedule limits  <- edit prices/hours here
public/              The two web pages (plain HTML/CSS/JS, no build step)
  index.html client.js     client booking site
  admin.html admin.js      owner panel
  common.js style.css
scripts/backup.js    Safe database backup
test/api.test.js     20 automated tests of the rules and API
Dockerfile, docker-compose.yml, Caddyfile, render.yaml, .env.example
```

**Requirements:** Node.js **22 or newer** (required by the SQLite library), and a disk that survives restarts (see "Important" below). The SQLite library ships prebuilt binaries for Linux (x64/arm64, glibc and musl), macOS and Windows, so no compiler is needed; `.npmrc` sets `ignore-scripts=true` so `npm ci` never tries to compile it.

> **Important:** the database is a single file (`reservas.sqlite`). Host it on a server with a **persistent disk/volume** and run **one instance only**. Platforms with ephemeral disks (free tiers, most "serverless" hosts) will lose every booking on each restart or deploy.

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
| `DATA_DIR` | on servers | `./data` | Folder where `reservas.sqlite` is stored. Point it at the persistent disk. |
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
4. The blueprint creates a web service with a **1 GB persistent disk** mounted at `/var/data` (`DATA_DIR=/var/data`). Persistent disks require a paid plan; the `starter` plan is set in `render.yaml`.
5. Open the `https://…onrender.com` address. Test `/healthz`, then `/admin`.
6. Custom domain: *Settings → Custom Domains*, add `reservas.yourdomain.com`, then create the DNS `CNAME` record Render shows you. HTTPS is automatic.

Do not scale beyond one instance (SQLite is a single file).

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

Install Node 22, copy the folder, `npm ci --omit=dev` (the included `.npmrc` skips the unnecessary compile step), create a `systemd` service that runs `node server.js` with the environment variables above, and put Nginx or Caddy in front for HTTPS (proxy to `127.0.0.1:3000`).

---

## 5. Backups (do this on day one)

All data is in `$DATA_DIR/reservas.sqlite`. Create a safe copy at any time, even while the server is running:

```bash
npm run backup                         # writes to $DATA_DIR/backups, keeps the last 30
node scripts/backup.js /some/folder    # or choose a folder
```

Schedule it daily, and copy the backups **off the server** (another machine or cloud storage). Example crontab line (Docker, option B):

```
0 3 * * * cd /opt/distrito-fitness-76 && docker compose exec -T app node scripts/backup.js /data/backups
```

To restore: stop the app, replace `reservas.sqlite` (and delete `reservas.sqlite-wal` / `-shm` if present) with a backup copy, start the app.

---

## 6. Changing prices, hours and rules

Everything numeric lives in **`lib/rules.js`**. The pages read it from `/api/config`, so changing it there updates the site and the server rules together:

- `PLANS` — plan names, classes per week, monthly price, price per class.
- `WEEKLY_CLASS_PRICE` (350), `SINGLE_PRICE` (350).
- `DISCOUNT_AGE` (60) and `DISCOUNT_RATE` (0.10) — discount applies when the age is **greater than** 60.
- `HOURS` — start hours per weekday (1 = Monday … 5 = Friday). A class lasts 50 minutes, so a class starting at 19:00 ends 19:50.
- `RESCHEDULE_MIN_HOURS` (24), `SINGLE_RESCHEDULE_DAYS` (28), `MAX_START_WEEKS`, `MAX_BOOKING_DAYS`.

A few texts are written directly in `public/index.html` and must be edited by hand if the numbers change: the hours chips under the headline (“Lun a jue · 7 am a 8 pm”, “Viernes · 7 am a 1 pm”), the policy banner, and the age hint (“más de 60 años… 10%”). The same hours text also appears in `public/client.js` (Friday hint) — search for “7 am a 1 pm”. Restart the server after editing `lib/rules.js`.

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

- No email or WhatsApp notifications. Adding a notification on `POST /api/bookings` (WhatsApp Business API, email via SMTP) is the most useful next feature.
- No online payments (by design: cash or transfer).
- One trainer / one class at a time. Several trainers would need a `trainer_id` column and per‑trainer availability.
- One shared admin password and no audit log.
- The 24‑hour rule is enforced for clients. There is no automatic charge when a class is lost; the owner decides.
- The Dockerfile and `render.yaml` were written carefully but could not be built in the environment where this project was created; the Node app, API and both web pages were tested there (20 automated API tests plus a scripted run through both pages). Run `docker compose up -d --build` once on the target server and check `/healthz` before announcing the site.
