# DSSI marketing website

Static Astro site plus a small Node server for production. The server serves the built `dist/` output and handles contact form posts over SMTP.

**Important:** Uploading only `dist/` to a static host will **not** run the contact form. You need `server.mjs` (or the Docker image) with SMTP configured.

## Local development

```bash
cd marketing-website
npm install
npm run dev
```

Open http://127.0.0.1:4321

## Production build and run

```bash
npm install
npm run build
npm start
```

Default listen port is **8080** (`PORT`). Health check: `GET /healthz`.

## Environment variables

Copy `.env.example` to `.env` and fill in SMTP settings.

| Variable | Required | Description |
|----------|----------|-------------|
| `PORT` | No | Server port inside the container/process (default `8080`). |
| `WEB_PORT` | No | Host port mapped in Docker Compose (default `8080`). |
| `TRUST_PROXY` | No | Set `true` only behind Cloudflare or another reverse proxy that sets `CF-Connecting-IP` or `X-Forwarded-For`. Used for rate limiting by client IP. **Do not enable on a directly exposed port** or clients can spoof IPs. |
| `CONTACT_TO` | No | Inbox for inquiries (default `info@ds-solutionsinc.com`). |
| `SMTP_HOST` | Yes* | SMTP server hostname. |
| `SMTP_PORT` | No | SMTP port (default `587`). |
| `SMTP_SECURE` | No | `true` for TLS-on-connect (typical port 465). |
| `SMTP_USER` | Yes* | SMTP auth username. |
| `SMTP_PASS` | Yes* | SMTP auth password. |
| `SMTP_FROM` | No | From address on outbound mail (default `SMTP_USER`). |

\*Required for the contact form to send mail. If missing, valid submissions receive **503** (no fake success).

Site and inbox: **https://ds-solutionsinc.com** · **info@ds-solutionsinc.com** (see `src/lib/site.ts`).

## Docker on your VPS (behind Cloudflare)

1. Copy this folder to the server (including `dist/` after build, or build on the server).
2. `cp .env.example .env` and set SMTP. Set `TRUST_PROXY=true` **only** when Cloudflare (or another reverse proxy that sets `CF-Connecting-IP` / `X-Forwarded-For`) is the **only** public path to the origin—not when the app port is directly reachable on the internet.
3. Point DNS in Cloudflare to the VPS; use **Full (strict)** SSL and proxy orange-cloud as you prefer.
4. Open only the app port on the VPS firewall (or bind to localhost and terminate TLS with your preferred edge).
5. Start:

```bash
docker compose up -d --build
```

6. Set Cloudflare origin to `http://<vps-ip>:${WEB_PORT}` or put nginx/caddy in front on 443.

Health check: `GET /healthz`.

## Contact API

`POST /api/contact` with `Content-Type: application/json`:

```json
{
  "name": "Ada Lovelace",
  "email": "ada@example.com",
  "company": "Optional Co",
  "pain": "Describe the ops blind spot",
  "company_website": ""
}
```

Rate limit: **5** successful validation passes per IP per hour (**429** with `Retry-After`). Honeypot field `company_website` must stay empty; bots that fill it get a silent **200** `{ "ok": true }` without email.

## Brand assets

- Logo and social image: `public/images/logo.png`, `public/og-image.jpg`, `public/favicon.png`
- Canonical site URL: `astro.config.mjs` and `src/lib/site.ts`