# MediCore EMR — Deployment Guide

## Overview

This guide covers deploying the Patient EMR System for both **development** (free tier) and **production** (Hostinger Business).

---

## Architecture

```
Frontend (React)  →  Backend (Node.js/Express)  →  Database (PostgreSQL)
```

---

## Development Deployment (Free Tier)

### Stack
| Service | Provider | Cost |
|---|---|---|
| Frontend | Netlify | Free |
| Backend | Render | Free |
| Database | Render PostgreSQL | Free (90 days) or Supabase (free forever) |

---

### Step 1 — Database (Supabase — recommended free option)

1. Go to **https://supabase.com** → Create account → New Project
2. Note your connection string: `postgresql://postgres:[PASSWORD]@[HOST]:5432/postgres`
3. Update `patient-emr-backend/.env`:
   ```
   DATABASE_URL=postgresql://postgres:[PASSWORD]@[HOST]:5432/postgres
   ```
4. Run migrations:
   ```bash
   cd patient-emr-backend
   npx prisma migrate deploy
   npx ts-node prisma/seed.ts
   ```

---

### Step 2 — Backend (Render)

1. Go to **https://render.com** → Sign up → New Web Service
2. Connect your GitHub repository
3. Configure:
   - **Root Directory**: `patient-emr-backend`
   - **Build Command**: `npm install && npx prisma generate && npm run build`
   - **Start Command**: `npm start`
   - **Environment**: Node
4. Add environment variables (from your `.env` file):
   ```
   DATABASE_URL=<your supabase connection string>
   JWT_SECRET=<strong random string>
   JWT_EXPIRATION=8h
   CORS_ORIGIN=https://your-netlify-app.netlify.app
   FRONTEND_URL=https://your-netlify-app.netlify.app
   NODE_ENV=production
   ```
5. Deploy → note your backend URL (e.g. `https://patient-emr-api.onrender.com`)

---

### Step 3 — Frontend (Netlify)

1. Go to **https://netlify.com** → Sign up → Add new site → Import from Git
2. Configure:
   - **Base directory**: `patient-emr-frontend`
   - **Build command**: `npm run build`
   - **Publish directory**: `patient-emr-frontend/build`
3. Add environment variables:
   ```
   REACT_APP_API_URL=https://patient-emr-api.onrender.com/api
   REACT_APP_JWT_STORAGE_KEY=emr_auth_token
   ```
4. Add a `_redirects` file for React Router:
   ```
   /*  /index.html  200
   ```
5. Deploy

---

## Production Deployment (Hostinger Business)

### Prerequisites
- Hostinger Business hosting plan
- Node.js support enabled (contact Hostinger support if needed)
- SSH access to your hosting account

---

### Step 1 — Database Setup on Hostinger

1. Log in to **hPanel** → Databases → MySQL/PostgreSQL
2. Create a new PostgreSQL database:
   - Database name: `patient_emr_db`
   - Note the host, username, and password
3. Update your production `.env`:
   ```
   DATABASE_URL=postgresql://[USER]:[PASSWORD]@[HOST]:5432/patient_emr_db
   ```

---

### Step 2 — Backend Deployment

1. SSH into your Hostinger server:
   ```bash
   ssh username@your-domain.com
   ```
2. Clone your repository:
   ```bash
   git clone https://github.com/your-username/patient-emr.git
   cd patient-emr/patient-emr-backend
   ```
3. Install dependencies and build:
   ```bash
   npm install
   npx prisma generate
   npx prisma migrate deploy
   npx ts-node prisma/seed.ts
   npm run build
   ```
4. Create production `.env` with all variables
5. Start with PM2 (process manager):
   ```bash
   npm install -g pm2
   pm2 start dist/index.js --name "emr-backend"
   pm2 save
   pm2 startup
   ```
6. Configure Nginx reverse proxy to forward port 3001

---

### Step 3 — Frontend Deployment

1. Build locally:
   ```bash
   cd patient-emr-frontend
   REACT_APP_API_URL=https://your-domain.com/api npm run build
   ```
2. Upload the `build/` folder to your Hostinger `public_html` directory via:
   - File Manager in hPanel, or
   - FTP/SFTP client (FileZilla)
3. Add `.htaccess` for React Router:
   ```apache
   Options -MultiViews
   RewriteEngine On
   RewriteCond %{REQUEST_FILENAME} !-f
   RewriteRule ^ index.html [QSA,L]
   ```

---

## Backup, restore and data retention

MediCore is a shared-database, multi-tenant platform: every clinic's rows live in the same PostgreSQL schema, isolated by `organisationId`. That means **per-clinic database backups are not possible** — backups protect the whole platform and are the **platform owner's** duty. A clinic that wants its own copy of its data takes a **tenant export** from Admin → Data & Privacy (one zip containing CSV, JSON, FHIR R4 NDJSON and uploaded lab files; download link valid 72 hours). This is the controller/processor split expected under the NDPA/NDPR and GDPR.

### Baseline (what we promise)

| Item | Target |
|---|---|
| Full database backup | Daily at 02:15 server time (`scripts/backup-db.sh`) |
| Point-in-time recovery (PITR) | Continuous WAL archiving if the database host supports it (managed Postgres: enable PITR; self-hosted: `archive_mode = on` + `wal-g`/`pgBackRest`) |
| RPO (max data loss) | 5–15 minutes with PITR; 24 hours with daily dumps alone |
| RTO (max downtime) | 4 hours |
| Daily retention | 35 days |
| Monthly retention | 12 months (copy taken on the 1st) |
| What is backed up | Database dump **and** `uploads/lab-results` archive |
| Encryption | At rest on the backup volume (host disk encryption) and in transit; optional `BACKUP_PASSPHRASE` (openssl AES-256) for the archive files themselves |
| Off-site copy | Required in production: set `BACKUP_REMOTE` (`s3://…` with aws cli, or rclone remote) |
| Restore drill | Quarterly, with `scripts/restore-drill.sh`, result recorded |

### Daily backup (cron on the backend host)

```bash
# as the deploy user, once
sudo mkdir -p /var/backups/medicore && sudo chown "$USER" /var/backups/medicore
crontab -e
# add:
15 2 * * * BACKUP_REMOTE=s3://your-bucket/medicore-backups /opt/medicore/patient-emr/patient-emr-backend/scripts/backup-db.sh >> /var/log/medicore-backup.log 2>&1
# optional monthly checksum-only re-verify:
30 3 * * 0 /opt/medicore/patient-emr/patient-emr-backend/scripts/restore-drill.sh >> /var/log/medicore-restore-drill.log 2>&1
```

Environment the script reads (from the shell or `patient-emr-backend/.env`):

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | — (required) | Same URL as the backend uses |
| `BACKUP_DIR` | `/var/backups/medicore` | `daily/` and `monthly/` live here |
| `UPLOAD_DIR` | `<backend>/uploads` | Contains `lab-results/` (exports are shared for 72 h only and are **not** backed up) |
| `RETENTION_DAILY` | `35` | Days of daily dumps kept |
| `RETENTION_MONTHLY` | `12` | Months of monthly copies kept |
| `BACKUP_PASSPHRASE` | unset | If set, `.dump`/`.tar.gz` are encrypted to `.enc` files (store the passphrase somewhere other than the backup host — without it the backups are unrecoverable) |
| `BACKUP_REMOTE` | unset | `s3://bucket/prefix` (aws cli) or `rclone` remote (`remote:path`) for the off-site copy |

The script verifies each dump with `pg_restore --list`, writes a `.sha256` next to it, copies to the monthly folder on the 1st, applies retention, and uploads off-site when configured. It exits non-zero on any failure so cron mail / monitoring alerts you.

> The PostgreSQL client tools (`pg_dump`, `pg_restore`, `psql`) must be the **same or newer** major version than the database server. On a mismatch, put the matching `bin/` first on `PATH` in the cron line.

### Restoring (disaster recovery runbook)

1. **Declare and inform.** Platform owner notes the time of the incident (PITR target = just before the bad change).
2. **Stop writes.** `systemctl stop medicore-backend` (or stop the Render service) and put the frontend in maintenance mode.
3. **Restore.** Either:
   - *PITR (preferred):* follow the host provider's "restore to point in time" (managed Postgres), **or** on self-hosted Postgres restore the base backup and replay WAL up to the target timestamp; or
   - *From a dump:*
     ```bash
     createdb medicore_restore
     pg_restore --no-owner --no-privileges --exit-on-error --single-transaction -d medicore_restore /var/backups/medicore/daily/medicore-YYYY-MM-DD.dump
     # verify checksum first when present:
     (cd /var/backups/medicore/daily && sha256sum -c medicore-YYYY-MM-DD.sha256)
     # then either point DATABASE_URL at medicore_restore, or (maintenance window) rename databases
     ```
     Encrypted dumps: `openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in x.dump.enc -out x.dump`.
4. **Restore files.** `tar -xzf /var/backups/medicore/daily/uploads-YYYY-MM-DD.tar.gz -C /opt/medicore/patient-emr/patient-emr-backend/uploads` (from the same date as the dump).
5. **Point the app at the restored DB**, run `npx prisma migrate status` — it must say the schema is up to date (if the backup is older than the latest migration, run `npx prisma migrate deploy`).
6. **Smoke-test:** `/health` 200, sign in as a clinic admin, open Patients, open a lab result file, request a tenant export from Data & Privacy.
7. **Re-enable writes** and post an incident note. If any data between the backup time and the incident is missing, tell affected clinics and offer a tenant export once reconciled.

### Quarterly restore drill

```bash
cd /opt/medicore/patient-emr/patient-emr-backend
./scripts/restore-drill.sh                      # latest daily dump
# or: ./scripts/restore-drill.sh /var/backups/medicore/monthly/medicore-2026-12-01.dump
```

The drill restores the dump into a throwaway database on the same server (`medicore_restore_drill_<timestamp>`), checks the checksum, confirms organisations/users/patient-profiles exist, confirms the dump's applied-migration count matches the live database (catches "backups silently stopped running" and "schema moved ahead of backups"), then drops the scratch database. Exit code 0 = PASS. Record the date, dump file and RTO observed in the ops log.

### Tenant data: export, closure and deletion

Clients own their data; MediCore is the processor. Every clinic admin has **Admin → Data & Privacy** (also reachable from the platform console as **Data requests**):

- **Request export** — requires the admin's password. Builds one zip with `csv/…`, `data.json`, `fhir/*.ndjson` (R4: Patient, Encounter, Observation, MedicationRequest, DiagnosticReport, AllergyIntolerance) and `files/lab-results/…`, plus `README.txt` and `manifest.json`. Passwords, MFA secrets, reset tokens and recovery codes are stripped. Link valid **72 hours** (`EXPORT_TTL_HOURS`), each download logged.
- **Request closure (exit)** — requires the admin's password and a reason. The clinic is switched to **read-only** immediately (users can sign in, view and download, but cannot create or edit anything); an email goes to every clinic admin and to the platform owner. The clinic stays read-only for its configured retention period (`dataRetentionDays`: 30, 60 or 90 days). During that window the request can be **withdrawn** (or the platform owner can **Restore** it) and access returns to normal.
- **After the retention period** an hourly lifecycle job (or the platform owner's **Purge now**) permanently deletes the clinic's rows in dependency order (appointments, visits, vitals, prescriptions, labs, invoices, payments, stock, users, patients, …), deletes its `uploads/lab-results/<organisationId>/` files, and keeps only the `organisations` row as the **deletion certificate** (`status = PURGED`, `purgedAt`). Administrators and the platform owner receive the certificate by email; it is also written to the platform audit trail (`CLINIC_PURGED`).
- **Legal hold** — the platform owner can place a hold on a closing clinic (dispute, investigation, regulator request). Automatic purge is skipped until the hold is released.
- **Export on behalf** — support/owner can queue an export for a clinic admin who is locked out; it appears in the clinic admin's Data & Privacy page for them to download.

Financial records that tax law requires to be kept (paid invoices, payment receipts) are covered by the same schema today and are deleted with the clinic after the retention window; if your jurisdiction requires longer, archive them to cold storage before purging. Daily PostgreSQL dumps are retained for 35 days, so a purged clinic's data exists in backups until those roll off — document this in your privacy notice, and do not restore a single purged clinic from backup.

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `EXPORT_DIR` | `<backend>/uploads/exports` | Where export zips are written (temp dir is fine, they expire) |
| `EXPORT_TTL_HOURS` | `72` | Hours an export link stays downloadable |

Set `EXPORT_DIR` to a dedicated disk on production hosts if `uploads/` is on a small root volume.

---

## Environment Variables Reference

### Backend (`.env`)
```env
NODE_ENV=production
PORT=3001
DATABASE_URL=postgresql://user:pass@host:5432/dbname
JWT_SECRET=your-super-secret-key-minimum-32-chars
JWT_EXPIRATION=8h
CORS_ORIGIN=https://your-frontend-domain.com
FRONTEND_URL=https://your-frontend-domain.com
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASSWORD=your-app-password
SMTP_FROM="MediCore EMR <noreply@your-domain.com>"
# Data exports (tenant backups) — see "Backup, restore and data retention"
EXPORT_DIR=/var/lib/medicore/exports
EXPORT_TTL_HOURS=72
```

### Frontend (`.env.production`)
```env
REACT_APP_API_URL=https://your-backend-domain.com/api
REACT_APP_JWT_STORAGE_KEY=emr_auth_token
```

---

## Post-Deployment Checklist

- [ ] Database migrations applied
- [ ] Seed data created (admin user)
- [ ] Backend health check responds: `GET /health`
- [ ] Frontend loads at your domain
- [ ] Login works with `admin@emr.health`
- [ ] HTTPS/SSL certificate active
- [ ] CORS configured correctly
- [ ] Email sending works (test password reset)
- [ ] All 4 role dashboards accessible
- [ ] Backup cron installed, first run green, and `scripts/restore-drill.sh` PASS on the first backup
- [ ] `EXPORT_DIR` on a persistent disk and a tenant export downloaded end to end

---

## Default Login Credentials

> **Change these immediately after first login!**

| Role | Email | Password |
|---|---|---|
| Admin | `admin@emr.health` | `Admin@EMR2024!` |
| Doctor | `dr.smith@emr.health` | `Doctor@EMR2024!` |
| Nurse | `nurse.johnson@emr.health` | `Nurse@EMR2024!` |
| Patient | `patient.doe@example.com` | `Patient@EMR2024!` |

---

## Troubleshooting

**Backend won't start**: Check `DATABASE_URL` is correct and database is accessible.

**Login fails**: Ensure seed ran successfully. Check backend logs for errors.

**CORS errors**: Verify `CORS_ORIGIN` in backend `.env` matches your frontend URL exactly.

**Frontend shows blank page**: Check `REACT_APP_API_URL` points to your running backend.

**Emails not sending**: Configure SMTP settings. For Gmail, use an App Password (not your regular password).
