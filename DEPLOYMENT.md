# MediCore EMR — Azure Deployment Guide (Option B)

This guide takes you from zero to **https://task-app.online** live on Azure, written for someone who has never had an App Service deployment succeed. Every step says what to click, what to type and why.

> **What "Option B" is:** three managed Azure pieces working together — Azure Static Web Apps serves the React frontend, Azure App Service (Linux) runs the Node/Express API, and Azure Database for PostgreSQL Flexible Server stores the data. No virtual machine to patch, HTTPS certificates are issued for you, and GitHub Actions deploys on every push.

---

## 1. What you get

```
Browser
  │  https://task-app.online            ──▶  Azure Static Web Apps (Free)      React build, global CDN, managed TLS
  │  https://www.task-app.online        ──▶  (same Static Web App)
  │
  │  https://api.task-app.online/api/…  ──▶  Azure App Service  medicore-emr-api  (Linux, Node 22, B1, always on)
  │                                              │
  │                                              ▼
  │                                     Azure Database for PostgreSQL Flexible Server  medicore-pg (Burstable B1ms, 32 GB, TLS)
  │
  └─ GitHub  laoluafolami/patient-emr  ──▶  GitHub Actions: deploy-backend.yml / deploy-frontend.yml
```

Already prepared in this repository for you:

| File | Purpose |
|---|---|
| `.github/workflows/deploy-backend.yml` | Builds the API, prunes dev dependencies, zips `dist/ node_modules/ prisma/`, deploys to `medicore-emr-api` |
| `.github/workflows/deploy-frontend.yml` | Builds the React app with `REACT_APP_API_URL=https://api.task-app.online/api`, uploads to the Static Web App |
| `patient-emr-frontend/public/staticwebapp.config.json` | Tells Static Web Apps to send every client-side route to `index.html` (so refreshing `/login` does not 404) |
| `patient-emr-backend/src/scripts/migrateProduction.ts` (+ `prisma/baseline.sql`) | Runs on every boot: creates the schema on an empty database, then applies any newer migration |
| `patient-emr-backend/src/scripts/bootstrapProduction.ts` | One-time, re-runnable: creates the platform organisation, your PLATFORM_OWNER account, the three launch plans (STARTER / GROWTH / PRO) and platform settings |
| `patient-emr-backend/src/app.ts` | `CORS_ORIGIN` now accepts a comma-separated list, so both `task-app.online` and `www.task-app.online` can call the API |
| `patient-emr-backend/package.json` | `npm run start:prod` = database preparation + API server |

---

## 2. Monthly cost (what your $100 covers)

Approximate Azure retail prices, region **South Africa North**, USD billing, converted at about ₦1,395/$ (prices exclude VAT and move with the exchange rate):

| Resource | SKU | Approx. USD / month | Approx. ₦ / month | Notes |
|---|---|---|---|---|
| App Service Plan (API) | Basic **B1**, Linux, 1 instance | ~$17.70 | ~₦24,800 | Always on, custom domain, TLS, 1.75 GB RAM |
| Azure Database for PostgreSQL | Flexible Server **B1ms**, 32 GB storage | ~$20.50 | ~₦28,600 | Managed backups + point-in-time restore |
| Azure Static Web Apps | **Free** | $0 | ₦0 | Custom domain + managed TLS included |
| Azure DNS zone `task-app.online` | first 25 hosted zones | ~$0.90 | ~₦1,250 | Lets you create apex + `www` + `api` + `_dnsauth` records |
| Key Vault (optional) | Standard | < $1 | < ₦1,400 | Not needed at first — App Service settings are encrypted at rest |
| Bandwidth out | first 100 GB/month free | $0 | ₦0 | Then ~$0.12/GB |
| **Total** | | **≈ $40** | **≈ ₦56,000** | $100 lasts roughly 2½ months — set a budget alert in Step 9 |

There is no Azure region in Nigeria. **South Africa North** is the closest and had every service in this list. Create everything in the same region so traffic between them is free and fast.

If money gets tight later: stop/pause the App Service (it stops billing compute) or drop Postgres to the minimum backup retention. Do **not** scale to more than one App Service instance (see §7).

---

## 3. Email: use Resend, not the 1-month mailbox

**Recommendation: Resend.** Reasons:

- The backend sends mail through SMTP (`nodemailer`). Resend gives you a real SMTP relay: host `smtp.resend.com`, port `587`, username `resend`, password = your Resend API key — it slots into the `SMTP_*` settings with no code change. A mailbox trial from a domain registrar is for *reading* mail and normally does not give you authenticated bulk SMTP.
- Invites, password resets and clinic notifications are transactional mail; they must land in the inbox, not spam. Resend handles SPF/DKIM signing once you add its DNS records (two TXT/CNAME entries in the Azure DNS zone you create in Step 6) and gives delivery logs.
- The free tier (3,000 emails/month, 100/day) is enough for launch. The mailbox trial expires after a month and your password resets would silently stop.
- Azure blocks outbound port 25 on App Service; port 587/465 is fine, which is what Resend and the `SMTP_PORT`/`SMTP_SECURE` settings use.

You can still want an address like `support@task-app.online` to *receive* mail — set up forwarding at your registrar or a free mailbox later; it is independent of sending. Send from `"MediCore EMR" <noreply@task-app.online>` after verifying the domain in Resend (Domains → Add `task-app.online` → copy the DNS records it shows).

---

## 4. Why earlier App Service deployments failed (and how this setup avoids it)

| Typical failure | What happens | How this guide prevents it |
|---|---|---|
| No startup command / wrong one | App Service runs `npm start` or guesses; server exits or serves nothing | Startup command is **`npm run start:prod`** — runs migrations, then `node dist/index.js` |
| Port mismatch | App Service expects port 80/8080 and probes it; app listens on 3001 | App setting **`WEBSITES_PORT=3001`** and `PORT=3001`; the app already reads `process.env.PORT` |
| Oryx rebuilds on the server | App Service tries to `npm install`/build a TypeScript project in a read-only or slow sandbox, errors like "build failed" | Workflow builds and sends a ready zip; App setting **`SCM_DO_BUILD_DURING_DEPLOYMENT=false`** |
| Prisma client missing | `@prisma/client` was not generated for the server's Node version | Workflow runs `npx prisma generate` on **Node 22** before zipping the generated client inside `node_modules` |
| Database never migrated / migration history cannot replay | "Table does not exist" or a migration error | `start:prod` runs `migrateProduction.js`: on an empty database it applies `prisma/baseline.sql` and marks the 17 historical migrations as applied, then runs `migrate deploy` (verified end-to-end on an empty database) |
| Missing environment variables | Crash at boot (`JWT_SECRET is required`, Prisma "Environment variable not found: DATABASE_URL") | Full list in Step 5; nothing else is needed |
| Postgres firewall | `P1001: Can't reach database server` | Step 4 enables "Allow public access from any Azure service" + your own IP while bootstrapping |
| Database user/DB wrong | Auth failure | Connection string is copied from the portal and uses the `medicore` database you create in Step 4 |
| SSL required | "no pg_hba.conf entry … SSL off" | Connection string carries `?schema=public&sslmode=require` |
| CORS error in browser | `No 'Access-Control-Allow-Origin' header` | `CORS_ORIGIN` lists both `https://task-app.online` and `https://www.task-app.online` |
| Cold start / app unloaded | First visit after idle takes 30–60 s or errors | **Always on = On** (needs Basic B1 or higher) |
| Frontend routes 404 on refresh | Static host looks for `/login` on disk | `public/staticwebapp.config.json` navigation fallback |

---

## 5. Before you start (10 minutes)

1. **Make sure this commit is on `main`.** Both deployment workflows run on every push to **`main`** (or manually via **Run workflow**). If you clicked through Azure's Deployment Center earlier, it may have added a placeholder workflow at `.github/workflows/azure-webapps-node.yml` (it has `AZURE_WEBAPP_NAME: your-app-name`): delete that file on GitHub (open the file → pencil/pencil menu → **Delete file** → commit). It deploys the wrong folder and is not used by this guide.
2. **Tools on your computer:** a browser, a terminal and Node 22 for the bootstrap step. No `az` CLI is required — every step below is in the Azure portal.
3. **Generate three secrets now** (run this in your terminal and keep the output in a password manager):
   ```bash
   openssl rand -hex 48   # use as JWT_SECRET
   openssl rand -hex 48   # use as MFA_ENCRYPTION_KEY  (keep it forever — changing it breaks every enrolled MFA device)
   openssl rand -base64 24 # use as the Postgres admin password (no URL-unsafe characters, or URL-encode it)
   ```
4. Sign in to **https://portal.azure.com** with the account that has the $100 balance. Top-right → **Subscriptions** and check the credit is visible.

---

## 6. Step-by-step in the Azure portal

### Step 1 — Resource group (puts everything in one folder you can delete later)

1. Search **Resource groups** → **Create**.
2. Subscription: your subscription. Resource group name: **`medicore-prod`**. Region: **South Africa North**.
3. **Review + create** → **Create**.

Why: every resource in the same group and region; billing reports per group; deleting the group later removes everything.

### Step 2 — Budget alert (do this before you create anything that costs money)

1. Search **Cost Management + Billing** → **Budgets** → **Add**.
2. Scope: subscription (or the `medicore-prod` resource group). Name `medicore-monthly`, amount **$80** (your $100 safety line), reset monthly.
3. Alerts at 50 % and 80 % → email yourself. **Create**.

### Step 3 — The API web app (App Service)

1. Search **App Services** → **Create** → **Web App**.
2. Basics:
   - Resource group `medicore-prod`, Name **`medicore-emr-api`** (the URL becomes `https://medicore-emr-api.azurewebsites.net`; it is unique worldwide — add a short suffix if Azure says it is taken, and use that name everywhere below).
   - Publish: **Code**. Runtime stack: **Node 22 LTS**. Operating system: **Linux**. Region: South Africa North.
   - Pricing plan: **Create new**, name `medicore-plan`, **Basic B1** (≈ $17.70/month). Do not pick Free (no Always on, no custom TLS) or Premium.
3. **Review + create** → **Create**, wait for "Your deployment is complete", then **Go to resource**.

### Step 4 — The database (PostgreSQL Flexible Server)

1. Search **Azure Database for PostgreSQL servers** → **Create** → **Flexible server**.
2. Basics:
   - Resource group `medicore-prod`; Server name **`medicore-pg`** (becomes `medicore-pg.postgres.database.azure.com`); Region South Africa North.
   - PostgreSQL version: the default **16** is fine.
   - Workload type: **Development** (this selects Burstable **B1ms**). Storage **32 GB**. Compute + storage → check it says *Burstable, B1ms, 32 GiB*.
   - Authentication: **PostgreSQL authentication only**. Admin username **`medicoreadmin`**; password: the one you generated. **Write both down.**
3. Networking: Public access **(Allowed IP addresses)**. Tick **Allow public access from any Azure service within Azure to this server** (App Service talks to it from an Azure address; without this you get `P1001`). Leave "Enable TLS" alone (TLS is on by default). Add your own computer's IP only if you choose the local bootstrap in Step 8.
4. Backups: leave **point-in-time restore** enabled; set retention to **14 days** (allowed 7–35).
5. **Review + create** → **Create**. When done → **Go to resource** → **Databases** (left menu) → **Add** → name **`medicore`** → **Save**.

Your connection string (make it one line, keep the quotes out):
```
postgresql://medicoreadmin:<password>@medicore-pg.postgres.database.azure.com:5432/medicore?schema=public&sslmode=require
```
If the password contains `@ : / ? # %`, URL-encode those characters or simply regenerate a password with letters and digits only.

### Step 5 — App Service configuration (this is the part that makes it work)

Open **medicore-emr-api** → **Settings → Environment variables → App settings**. Add each row with **+ Add**:

| Name | Value | Why |
|---|---|---|
| `NODE_ENV` | `production` | Production behaviour, no verbose query logs |
| `PORT` | `3001` | The API listens on 3001 |
| `WEBSITES_PORT` | `3001` | Tells App Service which port to probe |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | `false` | **Do not** let Oryx rebuild the ready zip (prevents most deploy errors) |
| `WEBSITE_RUN_FROM_PACKAGE` | `1` | Mount the deployed zip read-only; boots faster and avoids file-lock errors |
| `DATABASE_URL` | the connection string from Step 4 | Prisma |
| `JWT_SECRET` | your 96-character hex string | Signs login tokens |
| `JWT_EXPIRATION` | `8h` | Token lifetime |
| `MFA_ENCRYPTION_KEY` | your other 96-character hex string | Encrypts MFA secrets; never change it |
| `CORS_ORIGIN` | `https://task-app.online,https://www.task-app.online` | Which browser origins may call the API |
| `FRONTEND_URL` | `https://task-app.online` | Links in invite/reset emails |
| `API_URL` | `https://api.task-app.online` | Public URL of the API |
| `SMTP_HOST` | `smtp.resend.com` | Resend SMTP |
| `SMTP_PORT` | `587` | STARTTLS port |
| `SMTP_SECURE` | `false` | `true` only for port 465 |
| `SMTP_USER` | `resend` | Resend's fixed SMTP username |
| `SMTP_PASSWORD` | your Resend API key (`re_…`) | Resend password; **not** your Azure password |
| `SMTP_FROM` | `"MediCore EMR" <noreply@task-app.online>` | From address (domain must be verified in Resend) |
| `PAYSTACK_SECRET_KEY` | `sk_live_…` (later) | Card checkout stays disabled while empty |
| `SESSION_TIMEOUT` | `28800000` | 8-hour session |
| `LAB_UPLOAD_DIR` | `/home/medicore/uploads/lab-results` | Uploaded labs on the persistent `/home` share, outside the deployed code so a redeploy does not wipe them |
| `EXPORT_DIR` | `/home/medicore/uploads/exports` | Tenant export zips, same reason |

Then **Configuration → General settings**:
- **Startup Command:** `npm run start:prod`
- **Always on:** **On**
- **HTTPS Only:** **On**
- **Health check:** leave off for now (optional `/health` later).
- **Scale:** leave at **1 instance** (manual). Do not enable autoscale (§7 explains why).

Click **Save** (the app restarts).

> **Where does the zip land?** With `WEBSITE_RUN_FROM_PACKAGE=1` the package is mounted read-only at `/home/site/wwwroot`. That is fine because the app never writes into its code folder — uploads and exports go to `/home/medicore/...` as set above. `/home` is storage-backed and survives restarts and redeploys.

### Step 6 — GitHub secret for the API, then deploy it

1. In the Azure portal, open **medicore-emr-api → Overview → Get publish profile** (top bar). A `.PublishSettings` file downloads. Open it in a text editor and copy **the whole file content**.
   - If Azure answers **"Basic authentication is disabled"**: go to **medicore-emr-api → Configuration → General settings**, set **SCM Basic Auth Publishing Credentials** to **On** (and **FTP Basic Auth Publishing Credentials** to **On**), click **Save**, wait for the restart, then come back to Overview → **Get publish profile**. Newer App Services turn this off by default. The GitHub deploy needs it on while you use a publish profile; the more secure long-term alternative is OIDC sign-in (`azure/login` with a federated credential) instead of the profile.
2. GitHub → `laoluafolami/patient-emr` → **Settings → Secrets and variables → Actions → New repository secret**:
   - Name: **`AZURE_WEBAPP_PUBLISH_PROFILE`** → paste the file → **Add secret**.
3. Trigger the deploy: GitHub → **Actions** (top tab) → left sidebar **Deploy backend to Azure App Service** → **Run workflow** (right side) → branch **`main`** → green **Run workflow**. After this first run, any push to `main` that changes `patient-emr-backend/` deploys automatically.
4. Watch the run: *Install, generate Prisma client, compile TypeScript* → *Package the app for App Service* → *Deploy to Azure App Service*. Green check = deployed.
5. First request: open `https://medicore-emr-api.azurewebsites.net/health` in a browser. You should see `{"status":"ok",…,"environment":"production"}`. On the **very first boot** the log stream shows:
   ```
   Empty database — creating the schema from prisma/baseline.sql and recording the existing migrations as applied.
   Database state: fresh. Applying any pending migrations…
   No pending migrations to apply.
   ✓ Server running on port 3001
   ```
   (The server does not open port 3001 to the internet; Azure only exposes 80/443 and forwards to it. If the `/health` call times out, wait a minute and open **Log stream** under Monitoring to see the boot lines.)

### Step 7 — DNS on Azure (one place for every record)

1. Search **DNS zones** → **Create**. Resource group `medicore-prod`, name **`task-app.online`**, region Global. **Review + create**.
2. Open the zone and note the **four name servers** (NS records) shown on the Overview page.
3. At the company where you bought `task-app.online` (registrar), find **Nameservers / Custom DNS** and replace the existing ones with those four. Propagation usually takes minutes, can take a few hours. Until it finishes, later custom-domain validation will stay "Pending".
4. In the DNS zone add records as you reach Steps 9 and 10. (Resend's two records for email verification can be added here too — copy them from Resend → Domains.)

### Step 8 — Create your platform-owner account (one time)

The database is now full of empty tables. Create the owner login and the launch plans with the prepared bootstrap script. Pick **one** of these:

**A — from the Azure portal SSH (easiest, no firewall change).** Open **medicore-emr-api → Development Tools → SSH** → wait for "Connecting…" → type:

```bash
cd /home/site/wwwroot
PLATFORM_OWNER_EMAIL='you@your-real-email.com' \
PLATFORM_OWNER_PASSWORD='YourStrongPass#2026' \
PLATFORM_OWNER_FIRST_NAME='Olaolu' \
PLATFORM_OWNER_LAST_NAME='Afolami' \
PLATFORM_SUPPORT_EMAIL='support@task-app.online' \
node dist/scripts/bootstrapProduction.js
```

The password must pass the policy: at least 8 characters with an uppercase letter, a lowercase letter, a number and a special character. The output is JSON: `"ownerAccount": "created"`, plans `STARTER, GROWTH, PRO`, and the settings created. Running it again is safe — it reports existing items and creates no duplicates. (The password stays in that SSH session's history; clear it with `history -c` afterwards.)

**B — from your own computer.** In Azure: **medicore-pg → Networking → Add current client IP address → Save**; then locally in `patient-emr/patient-emr-backend`:

```bash
DATABASE_URL='postgresql://medicoreadmin:…@medicore-pg.postgres.database.azure.com:5432/medicore?sslmode=require' \
PLATFORM_OWNER_EMAIL='you@your-real-email.com' PLATFORM_OWNER_PASSWORD='YourStrongPass#2026' \
npx ts-node src/scripts/bootstrapProduction.ts
```
and afterwards remove your IP from the firewall.

### Step 9 — Custom domain for the API: `api.task-app.online`

1. In the Azure DNS zone (`task-app.online`) → **+ Record set**: Name **`api`**, Type **CNAME**, value/alias target **`medicore-emr-api-ceagd4gjhyb5dafn.centralus-01.azurewebsites.net`** (use your exact web app hostname from **medicore-emr-api → Overview → Default domain**). TTL 3600 → **OK**.
2. Wait 5–10 minutes (check `https://api.task-app.online/health` in a browser — a certificate warning is expected until the next step).
3. Open **medicore-emr-api → Settings → Custom domains → + Add custom domain**. Enter `api.task-app.online`. Azure verifies the CNAME (takes seconds; if it says not verified, wait a few minutes). When Azure asks for domain ownership verification, add the **`asuid.api` TXT** record it shows with the verification ID. **Validate → Add**.
4. The row shows a warning "no certificate bound". Click **Add binding**, choose **Managed certificate** (free, auto-renewed), **Add**. When the status reads **Healthy**, `https://api.task-app.online/health` shows the JSON without warnings.

Also add `www.task-app.online` as a custom domain to the same web app? No — the website lives on the Static Web App; the API only needs `api.`. The frontend needs `www` and the apex (`@`) pointing at the Static Web App as described in Step 10.

### Step 10 — The frontend (Static Web App)

1. Search **Static Web Apps** → **Create**.
2. Resource group `medicore-prod`; Name **`medicore-emr-web`**; Plan type **Free**; Region: pick **West Europe** (Static Web Apps is not offered in South Africa North; the CDN serves from points of presence worldwide, so this is normal).
3. Deployment source: **Other** (the GitHub Action uploads the build; letting the portal add its own workflow would conflict).
4. **Review + create** → **Go to resource** → **Manage deployment token** → copy the token.
5. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**: name **`AZURE_STATIC_WEB_APPS_API_TOKEN`**, paste the token.
6. GitHub → **Actions → Deploy frontend to Azure Static Web Apps → Run workflow → branch `main` → Run workflow**. When green, open the site's default URL (Overview → URL, `https://<random-name>.azurestaticapps.net`). You should see the MediCore landing page, pricing loaded from the API, and the tour video.
7. Custom domains: **medicore-emr-web → Settings → Custom domains → + Add**:
   - Enter **`www.task-app.online`**. The blade shows a CNAME target value. In the Azure DNS zone add: Name **`www`**, Type **CNAME**, target = the value shown → **Validate → Add**.
   - Enter **`task-app.online`** (the apex). For validation Azure asks for a TXT record: Name **`_dnsauth`**, Type **TXT**, value = the token shown on the validation pane → **Validate**. For routing the apex, in the Azure DNS zone create a record set **Name** empty (the apex), **Type A**, tick **Alias record set**, **Alias type: Azure DNS record**, and choose the `www` CNAME record from the dropdown. (If the portal shows different values or steps, follow what the portal displays — it is the source of truth.)
   - A managed certificate is issued automatically; status becomes **Healthy** in a few minutes.
8. Make `https://task-app.online` the canonical place users land (the www record works too; both are allowed by CORS).

**Resend DNS:** in Resend → Domains → Add `task-app.online`, then in the Azure DNS zone add the exact records Resend shows (a TXT SPF record on the apex, DKIM CNAME records, optionally MX for replies). Wait until Resend marks the domain **Verified** before relying on invite emails.

### Step 11 — Paystack (when you're ready to take card payments)

1. Paystack dashboard → **Settings → API Keys & Webhooks**.
2. Copy the **Secret Key** (`sk_live_…`) → Azure App Service → Environment variables → `PAYSTACK_SECRET_KEY` → **Save**.
3. Webhook URL: **`https://api.task-app.online/api/billing/paystack/webhook`** — paste it into Paystack, save.
4. Register the three plans in Paystack if you want recurring billing on Paystack's side, and copy each plan code into the `plans` table (`paystackPlanNgn` / `paystackPlanUsd`) via the platform console or a one-off script. Checkout is hidden while `PAYSTACK_SECRET_KEY` is empty; the pricing page itself always works.

---

## 7. Good to know before launch (limits of this setup)

- **Single instance only.** The API runs in-process timers (subscription renewals, data-lifecycle purge, the 25-second realtime SSE heartbeat), so scaling to 2+ instances would run each job twice and split realtime connections. Keep *Instance count = 1* (manual). If you later need more capacity, the changes are: move timers to a queue/worker and uploads to Azure Blob Storage.
- **Uploads and exports live on `/home`.** They survive restarts and redeploys because they are outside the deployed zip (`LAB_UPLOAD_DIR=/home/medicore/uploads/lab-results`, `EXPORT_DIR=/home/medicore/uploads/exports`). They are not in the database backups below — include `/home/medicore/uploads` in your periodic off-site copy. Export zips delete themselves after 72 hours.
- **Every backend deploy restarts the API** (a few seconds of downtime). Deploy outside clinic hours.
- **The database is reachable from any Azure service** (firewall rule) — it is still password + TLS protected. For tighter security later, use a VNet with a private endpoint and a Key Vault–stored connection string.
- **No demo seed in production.** Never run `prisma/seed.ts` (it creates well-known accounts). The bootstrap script in Step 8 is the only seed.

---

## 8. Monitoring and cost guardrails

- **Budget**: Step 2 alert at $80. Check **Cost Management → Cost analysis** monthly; filter by resource group `medicore-prod`.
- **API logs**: App Service → **Monitoring → Log stream** for live output; **App Service logs** → enable *Application logging (File system)* for the last 24 h. Failed requests are in **Diagnose and solve problems → Availability and Performance**.
- **Uptime**: once the app has booted cleanly, set App Service → **Health check** = `/health` (Azure pings it and replaces unhealthy instances). Optionally create an **Application Insights** resource (pay-per-GB; small at launch) from the App Service blade.
- **Database**: `medicore-pg` → **Monitoring** shows CPU, memory, connections, storage. Stay well under 32 GB.
- **Alerts**: `medicore-emr-api → Alerts → Create → Signal: Http 5xx` (> 5 in 5 minutes) and `medicore-pg → Alerts → CPU > 80 %`; email yourself.
- **Frontend**: Static Web Apps → **Diagnose and solve problems**; no server to babysit.

---

## 9. Backups, restore and data retention

MediCore is a shared-database, multi-tenant platform: every clinic's rows live in the same PostgreSQL schema, isolated by `organisationId`. **Per-clinic database backups are not possible** — backups protect the whole platform and are the **platform owner's** duty. A clinic that wants its own copy takes a **tenant export** from Admin → Data & Privacy (one zip with CSV, JSON, FHIR R4 NDJSON and uploaded lab files; link valid 72 hours). This is the controller/processor split expected under the NDPA/NDPR and GDPR.

### What Azure gives you out of the box

| Item | Setting |
|---|---|
| Automated full backups + transaction logs | **Point-in-time restore** on `medicore-pg` (on by default), set in Step 4 |
| Retention window | 7–35 days; set **14 days** (or 35 if the budget allows) |
| Restore | `medicore-pg → Restore` → choose *Point-in-time* and a timestamp → creates a new server → test it, then point `DATABASE_URL` at it (or restore under maintenance) |
| RPO / RTO target | 5–15 minutes / ≤ 4 hours |

### Daily off-site copy (implemented): GitHub Actions → Azure Blob Storage

The workflow `.github/workflows/database-backup.yml` runs **every day at 02:15 UTC (03:15 Nigeria time)** and can also be started by hand from **GitHub → Actions → Database backup → Run workflow**. It:

1. Signs in to Azure with the GitHub secret `AZURE_CREDENTIALS` (service principal `medicore-backup-github`, least-privilege custom role `MediCore Backup Workflow Operator` in `medicore-prod`, plus `Storage Blob Data Contributor` on the backup storage account only).
2. Reads `DATABASE_URL` from the `medicore-emr-api` App Service settings.
3. Opens a firewall rule on `medicore-pg` for the runner's public IP only; the rule is always removed in a final `if: always()` cleanup step.
4. Runs `scripts/backup-database.sh`: `pg_dump --format=custom --no-owner --no-privileges`, computes SHA-256, uploads the dump and `<dump>.sha256` to the **private** container `database-backups` under `daily/`, then inserts a `SUCCESS` row in `backup_runs`.
5. Sends a Telegram message with the finish time, duration window, backup size, file name, SHA-256, storage note and workflow link (or a failure warning with the run log link). A failed backup script also records a `FAILED` metadata entry for the message.
6. The platform-owner **System Health** page reads the latest `SUCCESS` row in `backup_runs`; if the newest success is older than 26 hours, the backup card turns **Stale** and opens a `backup_stale` alert.

Storage: account `medicoreemrbackups` (Central US, Standard LRS, HTTPS-only, TLS 1.2, public blob access disabled). A lifecycle rule deletes `daily/` blobs after **30 days** (the matching `.sha256` files too). The signed-in Azure user and the backup service principal can read/write blobs; nobody else has access.

**Manual run:** GitHub → Actions → **Database backup** → **Run workflow** → select `main`. It finishes in a few minutes; check the run log for `Backup complete` and the System Health backup card for a fresh heartbeat.

**Telegram notifications (optional):** in Telegram, message `@BotFather` → `/newbot` and copy the bot token. Send your new bot any message (for example `/start`), then get your numeric chat ID from `https://api.telegram.org/bot<TOKEN>/getUpdates` (look for `message.chat.id`; use a group chat ID if you want a team channel, or the bot's latest message chat for a direct message). Add two GitHub repository secrets under **Settings → Secrets and variables → Actions**: `TELEGRAM_BOT_TOKEN` (the bot token) and `TELEGRAM_CHAT_ID` (the numeric chat ID). The workflow will send a success or failure notification after every scheduled or manual run; if either secret is missing it logs `Telegram notification skipped` and the backup still runs normally. Never paste the bot token into a workflow file, commit or chat message.

**Limits:** this workflow backs up the **database only**. Uploaded lab-result files on App Service `/home/medicore/uploads` are not part of the dump — copy that folder periodically (for example with Kudu/ZIP or `az webapp deployment source`) until a file-backup job is added. Azure's own 7-day built-in point-in-time backups remain the first line of defence.

### Restoring the database (disaster recovery runbook)

1. **Declare and inform.** Note the time of the incident (restore target = just before the bad change).
2. **Stop writes.** App Service → **Stop** (or set an app setting `MAINTENANCE=1` and redeploy) — clients see "temporarily unavailable".
3. **Restore.** `medicore-pg → Restore → Point-in-time` to the chosen timestamp → new server `medicore-pg-restored`. When ready, either change `DATABASE_URL` in App Service to the restored server and **Save**, or copy data back. To restore from a daily dump instead (for example after the 7-day Azure window), download it and its checksum with `az storage blob download --account-name medicoreemrbackups --container-name database-backups --name daily/<file>.dump --file restore.dump --auth-mode login` (repeat for `daily/<file>.dump.sha256`), verify with `sha256sum -c`, then load it into a **new empty** database: `pg_restore --no-owner --no-privileges --exit-on-error --single-transaction --dbname="$NEW_DATABASE_URL" restore.dump`. Never restore over the live database; test the restored server first, then repoint `DATABASE_URL`.
4. **Files.** Uploaded lab results live on `/home/medicore/uploads` — if the App Service itself was lost, restore that folder from your off-site copy (scp/sftp through App Service → Advanced Tools → Kudu, or re-upload).
5. **Migrations.** `start:prod` runs `migrate deploy` on boot; an older backup simply has the migrations that existed then and the newer ones are applied at startup.
6. **Smoke-test:** `/health` 200, sign in as owner, open a clinic, open a lab result, request a tenant export.
7. **Re-enable writes** and post an incident note.

### Tenant data: export, closure and deletion

Every clinic admin has **Admin → Data & Privacy** (also reachable from the platform console as **Data requests**):

- **Request export** — requires the admin's password. Builds one zip with `csv/…`, `data.json`, `fhir/*.ndjson` (R4: Patient, Encounter, Observation, MedicationRequest, DiagnosticReport, AllergyIntolerance) and `files/lab-results/…`, plus `README.txt` and `manifest.json`. Passwords, MFA secrets, reset tokens and recovery codes are stripped. Link valid **72 hours** (`EXPORT_TTL_HOURS`), each download logged.
- **Request closure (exit)** — requires the admin's password and a reason. The clinic becomes **read-only** immediately (can sign in, view and download, but cannot create or edit); an email goes to every clinic admin and the platform owner. It stays read-only for its configured retention period (`dataRetentionDays`: 30, 60 or 90 days). During that window the request can be **withdrawn** or the platform owner can **Restore** it.
- **After the retention period** the hourly lifecycle job (or the platform owner's **Purge now**) permanently deletes the clinic's rows, removes its uploaded lab files, and keeps only the `organisations` row as the deletion certificate (`status = PURGED`, `purgedAt`); admins and the platform owner receive it by email and it is written to the platform audit trail (`CLINIC_PURGED`).
- **Legal hold** — the platform owner can place a hold on a closing clinic; automatic purge is skipped until the hold is released.
- **Export on behalf** — support/owner can queue an export for a locked-out clinic admin; it appears in that admin's Data & Privacy page.

Paid invoices and payment receipts are deleted with the clinic after the retention window; if your jurisdiction requires keeping them longer, archive them to cold storage before purging. Azure automated backups retain a purged clinic's rows until the retention window (14 days) rolls over — say so in your privacy notice and never restore a single purged clinic from backup.

---

## 10. Platform account security (MFA, resets, break-glass)

**Mandatory MFA for platform owners.** A `PLATFORM_OWNER` cannot use the platform console until two-factor authentication is enrolled. The API enforces this on every `/api/platform` route (`403` with code `MFA_SETUP_REQUIRED`), and the web console redirects the owner to **/platform/security** to enrol. Support staff (`PLATFORM_SUPPORT`) are not blocked, but should enrol too. Owners cannot turn MFA off from the Security page; only another owner (or the break-glass script below) can reset it.

1. Sign in as the platform owner at `https://task-app.online/login`.
2. The console sends you straight to **Security** if MFA is off. Scan the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy), enter the 6-digit code, and save the ten one-time recovery codes somewhere safe (password manager or printed offline).
3. The console unlocks immediately. If you skip enrolment you can still sign in to the clinic side, but every platform-console page stays locked until MFA is on.

**Resetting MFA for support staff or another owner.** An owner can reset another staff member's MFA from **Platform console → Staff → Reset MFA** on that person's row. This clears their authenticator secret, pending setup, recovery codes and signs them out of every device. They sign in with their password and enrol a new authenticator. The reset is recorded in the platform audit trail as `PLATFORM_STAFF_MFA_RESET`. You cannot reset your own MFA from the console — ask another owner.

**Break-glass: the only owner lost their phone.** When every `PLATFORM_OWNER` is locked out (lost or damaged device and no recovery codes), run the script from the backend with production `DATABASE_URL`. In the Azure portal, open **medicore-emr-api → Development Tools → SSH**, then:

```bash
cd /home/site/wwwroot
PLATFORM_MFA_RESET_EMAIL='you@your-real-email.com' \
PLATFORM_MFA_RESET_CONFIRM='you@your-real-email.com' \
PLATFORM_MFA_RESET_REASON='Lost phone; identity verified by video call on 2026-12-26' \
node dist/scripts/resetPlatformMfa.js
```

Or from your own computer with the production `DATABASE_URL` (add your IP to the Postgres firewall first, remove it afterwards):

```bash
cd patient-emr/patient-emr-backend
DATABASE_URL='postgresql://medicoreadmin:…@medicore-pg.postgres.database.azure.com:5432/medicore?sslmode=require' \
PLATFORM_MFA_RESET_EMAIL='you@your-real-email.com' \
PLATFORM_MFA_RESET_CONFIRM='you@your-real-email.com' \
PLATFORM_MFA_RESET_REASON='Lost phone; identity verified by video call' \
node dist/scripts/resetPlatformMfa.js
```

The script refuses unless the email is a valid `PLATFORM_OWNER`, the confirm value matches exactly, and the reason is at least 10 characters. It clears the owner's MFA secret, recovery codes and sessions, unlocks any failed-login lockout, and writes a `PLATFORM_OWNER_MFA_BREAK_GLASS_RESET` row (`actorEmail: break-glass-script`) to the platform audit trail with your reason. The owner signs in with their password and enrols a new authenticator straight away. Only someone with shell or database access can run it — never share `DATABASE_URL` or the Azure SSH access, and clear the shell history afterwards if you typed the command interactively.

**Changing a platform password.** Use the account menu at the bottom of the console sidebar → **Change password**. The current password is required; after the change every *other* session for that account is signed out while the browser making the change stays in. A forgotten password can be reset from the login page's **Forgot password** link (email delivery depends on the Resend domain being verified).

**Owner-enforced review.** The platform audit log (console → Audit) records MFA resets, break-glass resets, staff deactivations and settings changes, with the actor email and timestamp. Review it after any support request.

---

## 11. Environment variables reference (production App Service settings)

| Name | Required | Example / notes |
|---|---|---|
| `NODE_ENV` | yes | `production` |
| `PORT` | yes | `3001` |
| `WEBSITES_PORT` | yes | `3001` (App Service probe port) |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | yes | `false` |
| `WEBSITE_RUN_FROM_PACKAGE` | recommended | `1` |
| `DATABASE_URL` | yes | `postgresql://medicoreadmin:…@medicore-pg.postgres.database.azure.com:5432/medicore?schema=public&sslmode=require` |
| `JWT_SECRET` | yes | 96-char hex |
| `JWT_EXPIRATION` | no | `8h` |
| `MFA_ENCRYPTION_KEY` | yes | 96-char hex; changing it invalidates all enrolled MFA devices |
| `CORS_ORIGIN` | yes | `https://task-app.online,https://www.task-app.online` |
| `FRONTEND_URL` | yes | `https://task-app.online` |
| `API_URL` | yes | `https://api.task-app.online` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | for email | `smtp.resend.com` / `587` / `false` |
| `SMTP_USER` / `SMTP_PASSWORD` | for email | `resend` / your Resend API key |
| `SMTP_FROM` | for email | `"MediCore EMR" <noreply@task-app.online>` |
| `PAYSTACK_SECRET_KEY` | for payments | `sk_live_…`; checkout disabled while empty |
| `LAB_UPLOAD_DIR` | recommended | `/home/medicore/uploads/lab-results` |
| `EXPORT_DIR` | recommended | `/home/medicore/uploads/exports` |
| `EXPORT_TTL_HOURS` | no | `72` |
| `SESSION_TIMEOUT` | no | `28800000` |

The frontend needs only build-time variables, already set inside `.github/workflows/deploy-frontend.yml`:
`REACT_APP_API_URL=https://api.task-app.online/api`, `REACT_APP_JWT_STORAGE_KEY=emr_auth_token`.

Local development is unchanged: `patient-emr-backend/.env` with `PORT=3001`, `CORS_ORIGIN=http://localhost:3000`, `FRONTEND_URL=http://localhost:3000`; `npm run dev` in the backend and `npm start` in the frontend.

---

## 12. Post-deployment checklist

- [ ] Both Actions workflows green on `main` (`Deploy backend to Azure App Service`, `Deploy frontend to Azure Static Web Apps`); no stale `azure-webapps-node.yml` workflow
- [ ] Budget alert created ($80)
- [ ] `https://medicore-emr-api.azurewebsites.net/health` and `https://api.task-app.online/health` return `{"status":"ok"}`
- [ ] App Service log shows "Database state: fresh … No pending migrations to apply" on first boot
- [ ] Bootstrap ran: platform owner created, plans STARTER/GROWTH/PRO exist (pricing page on the website loads them)
- [ ] `https://task-app.online` and `https://www.task-app.online` load the landing page with a valid padlock; refreshing `/login` does not 404
- [ ] Sign in as the platform owner at `/login`; the console redirects to `/platform/security`; enrol an authenticator, save the recovery codes, and confirm the console unlocks after sign-out and back in with the 6-digit code
- [ ] Resend domain verified; invite a test staff member and confirm the email arrives and its link opens `https://task-app.online/accept-invite?...`
- [ ] Upload a lab result, open it from the patient's record (proves `/home` upload path works)
- [ ] Request a tenant export from Admin → Data & Privacy and download the zip
- [ ] App Service: Always on = On, instance count = 1, HTTPS Only = On, startup command `npm run start:prod`
- [ ] Postgres firewall allows Azure services; point-in-time restore retention 14 days; take one manual restore test into a throwaway server
- [ ] GitHub **Database backup** workflow run once and green; blob present in `database-backups/daily/`; System Health backup card **Fresh**; restore drill completed against a throwaway database
- [ ] Paystack secret + webhook `https://api.task-app.online/api/billing/paystack/webhook` configured before taking payments

---

## 13. Troubleshooting

| Symptom | Check |
|---|---|
| **Deploy fails in GitHub Actions** | Open the failed step. `AZURE_WEBAPP_PUBLISH_PROFILE` secret missing or pasted with braces/extra text → download the publish profile again. `AZURE_STATIC_WEB_APPS_API_TOKEN` missing → copy again from Static Web App → Manage deployment token |
| **App starts then "Application Error" / 502 on Azure hostname** | App Service → **Log stream**. Common lines: `P1001` → Postgres firewall not allowing Azure services, or wrong host in `DATABASE_URL`; `P1000 authentication failed` → password mismatch; `Environment variable not found: DATABASE_URL` → setting missing or not saved; `JWT_SECRET` → missing |
| **Deploy "succeeds" but old code runs** | The workflow only triggers on paths `patient-emr-backend/**` (or `patient-emr-frontend/**`); use **Run workflow** manually. Confirm the deployment log says the zip was uploaded |
| **App Service says "didn't respond to HTTP pings on port …"** | `WEBSITES_PORT=3001` and `PORT=3001` must both exist; Startup Command exactly `npm run start:prod`; wait for the first boot (baseline creation takes ~1–2 minutes on the empty DB) |
| **CORS error in browser console** | `CORS_ORIGIN` must contain exactly `https://task-app.online,https://www.task-app.online` (no spaces needed, trailing slash not needed). Save → the app restarts |
| **Custom domain stays "Pending"** | DNS has not propagated yet; check with `nslookup api.task-app.online`. The registrar nameservers must have been changed to the Azure DNS zone's four NS records |
| **Static site shows blank page** | Open browser dev tools → Network: if API calls go to `localhost` or fail, the frontend was built without `REACT_APP_API_URL` (it is set in the workflow — re-run it) |
| **Refresh on `/login` gives 404** | `staticwebapp.config.json` must be in the built output: it lives in `public/` and is copied to `build/` |
| **Emails not arriving** | Resend → Emails log (status "delivered" vs "bounced"); domain must be Verified in Resend with its DNS records in the Azure zone; `SMTP_PASSWORD` must be the Resend API key, `SMTP_USER=resend`; `SMTP_FROM` must use the verified domain |
| **Pricing section empty** | Backend log; `GET https://api.task-app.online/api/public/plans` should list STARTER/GROWTH/PRO — run the bootstrap (Step 8) if not |
| **Database slow / connection errors under load** | B1ms has ~35 max connections; keep instance count 1. Check Postgres metrics for CPU |

---

## 14. Rolling back a bad deploy

- **Code**: GitHub → Actions → the last good run → **Re-run all jobs** (re-deploys that commit), or revert the commit on `main` and let the workflow run.
- **Data**: `medicore-pg → Restore → Point-in-time` (see §9). Restoring creates a new server — nothing is overwritten in place.
- **Everything**: delete the `medicore-prod` resource group when you no longer need it; it removes all billable resources created here (DNS zone, database, App Service, Static Web App). Your domain stays registered at your registrar — switch its nameservers back if you move elsewhere.

