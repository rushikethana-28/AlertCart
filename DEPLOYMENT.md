# AlertCart – Production & Deployment Guide

## Architecture
- **Web Service (`server.js`)**: Unified Express server serving both the static dashboard (`public/`) and REST API (`/api/products`, `/health`), plus a single-instance `node-cron` background price monitor (`ENABLE_CRON=true`).
- **Database**: MongoDB Atlas (persistent cloud storage).

## Required & Optional Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | No | `3000` | HTTP server port (set automatically by Render) |
| `NODE_ENV` | Yes (prod) | `development` | Set to `production` in cloud deployments |
| `MONGO_URI` | **Yes** | — | MongoDB Atlas SRV connection string (`mongodb+srv://...`) |
| `ENABLE_CRON` | No | `true` | Enables the in-process `node-cron` price checker (keep `true` on a single instance; set `false` on extra instances) |
| `CRON_SCHEDULE` | No | `0 */6 * * *` | Cron expression for automatic price checks |
| `RUN_INITIAL_CHECK` | No | `true` | Runs an initial check 10 seconds after startup |
| `RESEND_API_KEY` | Optional | — | Resend HTTPS API key for email delivery (recommended on cloud hosts) |
| `EMAIL_USER` | Optional | — | Gmail / SMTP username (if not using Resend) |
| `EMAIL_PASS` | Optional | — | Gmail App Password / SMTP password |
| `EMAIL_FROM` | Optional | `AlertCart <EMAIL_USER>` | Sender address for price-drop alert emails |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | Optional | — | Custom SMTP relay configuration |
| `CORS_ORIGIN` | Optional | — | Comma-separated allowed CORS origins |
| `ADMIN_EMAIL` | Optional | — | Admin login email for Settings → Run Check All |
| `ADMIN_PASSWORD` | Optional | — | Admin login password (stored in env vars, never in code) |
| `SESSION_SECRET` | Optional | random | Secret used to sign `HttpOnly` admin session cookies |
| `ADMIN_API_KEY` | Optional | — | Secret key for programmatic callers to `POST /api/products/check-all` |
| `API_AUTH_TOKEN` | Optional | — | Optional token required for `POST`/`PUT`/`DELETE` `/api/products` routes |

## MongoDB Atlas Setup
1. Create a free **M0** cluster in MongoDB Atlas.
2. Under **Database Access**, create a database user with `readWrite` access to the `alertcart` database.
3. Under **Network Access**, allow access from Render (or `0.0.0.0/0` with strong database user credentials).
4. Copy the SRV connection string (`mongodb+srv://<user>:<password>@<cluster>.mongodb.net/alertcart?retryWrites=true&w=majority`) into `MONGO_URI`.

## Render Deployment
1. Push the repository to GitHub (never commit `.env`).
2. In Render, choose **New -> Blueprint** (uses `render.yaml`) or **New -> Web Service** connected to your GitHub repo.
3. Verify settings:
   - **Runtime:** Node 22 (`engines.node >= 22.0.0`, `.nvmrc`)
   - **Build Command:** `npm ci --omit=dev`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
4. Add environment variables (`MONGO_URI`, and email credentials if enabling live email alerts).
5. Deploy and verify `GET /health` returns HTTP `200` with `"status": "OK"` and `"database": "connected"`.

## Future Updates & Redeployment
1. Pull/edit code locally, run `npm test` and syntax checks.
2. Commit and push to `main` on GitHub — Render auto-deploys on push.
