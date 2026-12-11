# 🛒 AlertCart – Smart Price Tracking & Alert System

A full-stack **Smart Price Tracking & Price-Drop Alert System** built with **Node.js, Express, MongoDB Atlas, Mongoose, Axios, Cheerio, Resend/Nodemailer, and `node-cron`**.

🌐 **Live Website:** [https://alertcart-fmfd.onrender.com/](https://alertcart-fmfd.onrender.com/)

---

## ✨ Key Features

- **Multi-User Authentication & Privacy:**
  - **Sign In / Create Account** with `crypto.scrypt` password hashing and HMAC-SHA256 signed `HttpOnly` session cookies.
  - Strict per-user data isolation (`ownerId`) so every user manages only their own tracked products.
- **Role-Aware Dashboard:**
  - **Dashboard:** KPI summary cards (**Total Products**, **Active Alerts**, **Price Drops**) and an overview table showing **Current Price**, **Previous Price**, **Target Price**, **Alert Status**, and quick actions.
  - **Add Product:** Submit product URLs with target price and alert email.
  - **My Products:** Filter by store (`All`, `Amazon`, `Flipkart`, `Other`), view price history, trigger manual checks, edit target/manual price, or delete items.
  - **Alerts:** View triggered price drops and savings.
  - **Performance (Users):** Real-time personal tracking stats (potential savings, fetch success rate, recorded price checks) and live website latency/uptime.
  - **Settings (Admin Only):** System health status (`Database`, `Email`, `Scheduler`, `ScraperAPI`) and admin-authenticated **Run Check All Now** trigger.
- **Multi-Platform Price Scraping & History:**
  - Supports **Amazon, Flipkart, Myntra, Meesho, Nykaa, Croma, eBay**, and other public e-commerce URLs via CSS selectors, JSON-LD (`@graph` / `AggregateOffer`), Next.js `__NEXT_DATA__`, embedded product state, and OpenGraph meta tags.
  - Optional `SCRAPER_API_KEY` fallback when platforms block cloud server IPs, plus manual current-price entry in the Edit modal.
  - Maintains `priceHistory` (up to 100 checks per product) in MongoDB Atlas.
- **Automated Monitoring & Email Alerts:**
  - Single-instance `node-cron` scheduler with overlap protection and duplicate-alert prevention (`notified` state reset when prices rise above target).
  - Supports **Resend HTTPS API** (recommended for cloud hosts like Render) as well as **SMTP / Gmail**.
- **Security Hardening:**
  - Strict URL hostname validation + DNS resolution SSRF blocking (blocks private/loopback/link-local IPs across redirect hops).
  - `helmet` security headers, `express-rate-limit`, HTML-escaped email templates, and no hardcoded credentials.

---

## 🛠️ Tech Stack

| Layer | Technologies |
|---|---|
| **Backend** | Node.js 22 LTS, Express.js, Mongoose |
| **Database** | MongoDB / MongoDB Atlas |
| **Frontend** | HTML5, CSS3, Vanilla JavaScript (`Plus Jakarta Sans` & `Inter`) |
| **Scraping & Scheduling** | Axios, Cheerio, `node-cron`, optional ScraperAPI |
| **Email Delivery** | Resend HTTPS API / Nodemailer (SMTP / Gmail) |
| **Security** | `helmet`, `express-rate-limit`, `scrypt` + signed `HttpOnly` cookies, SSRF DNS checks |
| **DevOps & Hosting** | Render (`render.yaml`), Docker, Docker Compose, Jenkins (`Jenkinsfile`) |

---

## 🔌 API Endpoints

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/health` | Public | Service, database, and feature readiness status |
| `GET` | `/api/auth/me` | Public | Current signed-in user session & `isAdmin` status |
| `POST` | `/api/auth/register` | Public | Register a new user account |
| `POST` | `/api/auth/user-login` | Public | Sign in to user (or configured admin) account |
| `POST` | `/api/auth/user-logout` | Public | Sign out of user session |
| `GET` | `/api/products` | Auth | Get all products for the signed-in user |
| `POST` | `/api/products` | Auth | Add a product and run initial price scrape |
| `GET` | `/api/products/:id` | Auth | Get a single owned product |
| `PUT` | `/api/products/:id` | Auth | Update target price, alert email, or manual current price |
| `DELETE` | `/api/products/:id` | Auth | Delete an owned product |
| `POST` | `/api/products/:id/check` | Auth | Manually trigger a live price check for one product |
| `POST` | `/api/products/check-all` | Admin | Trigger full price check across all products |

---

## 🚀 Local Setup

1. **Clone & install dependencies:**
   ```bash
   git clone <your-repository-url>
   cd alertcart
   npm ci
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in your values (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
3. **Run tests & start locally:**
   ```bash
   npm test
   npm start
   ```
   Or run with Docker Compose (requires `MONGO_EXPRESS_PASSWORD` in `.env`):
   ```bash
   docker compose up -d --build
   ```

---

## 🔐 Environment Variables

| Variable | Required | Description |
|---|---|---|
| `MONGO_URI` | **Yes** | MongoDB Atlas SRV connection string |
| `PORT` | No | Server port (default `3000`, auto-set by Render) |
| `NODE_ENV` | Prod | Set to `production` in cloud deployments |
| `SESSION_SECRET` | Prod | Secret key for signing `HttpOnly` session cookies |
| `ADMIN_EMAIL` | Optional | Admin email (grants access to the **Settings** tab) |
| `ADMIN_PASSWORD` | Optional | Admin password for direct login & **Run Check All** |
| `RESEND_API_KEY` | Optional | Resend HTTPS API key (recommended on Render Free tier) |
| `EMAIL_FROM` | Optional | Sender address (e.g. `AlertCart <onboarding@resend.dev>`) |
| `EMAIL_USER` / `EMAIL_PASS` | Optional | SMTP / Gmail credentials (if not using Resend) |
| `SCRAPER_API_KEY` | Optional | Fallback scraping key when stores block cloud server IPs |
| `CRON_SCHEDULE` | No | Cron expression for background checks (default `0 */6 * * *`) |
| `ENABLE_CRON` | No | Set `true` on a single instance (`false` on extra instances) |

---

## 📝 Notes & Limitations

- Some e-commerce platforms (such as Flipkart, Meesho, and Nykaa) actively enforce anti-bot / CAPTCHA protections against cloud datacenter IPs. AlertCart handles blocked responses gracefully, supports optional `SCRAPER_API_KEY` fallback, and provides manual current-price updates inside the **Edit** modal.
- On Render's Free tier, inactive services sleep after ~15 minutes and take ~30–50 seconds to wake on the first request.
