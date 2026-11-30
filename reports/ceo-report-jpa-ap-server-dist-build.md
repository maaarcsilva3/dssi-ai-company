## Objective
Build JPA AP Tracker for server deploy under `/dev/ap-tracker/`.

## What we did
- Ran `npm run build` (default base `/dev/ap-tracker/`; did **not** use `BASE_PATH=/`).
- Confirmed `dist/public/index.html` assets path, preserved `dist/.env`, migrations + server bundle present.
- Packaged `jpa-ap-tracker-server-dist.tar.gz` (docker-compose.yml + dist/).

## Deliverables
- Folder: `company-workspace/jpa-ap-tracker/dist/`
- Tarball: `company-workspace/jpa-ap-tracker-server-dist.tar.gz` (~5.8MB)
- Steps: `jpa-ap-tracker/DEPLOY.md`

## Decisions needed
None for the build. On the server: confirm `.env` has correct `DB_PASSWORD` / `APP_PORT` (usually 8067) before recreate.

## Next steps
1. Copy tarball to server (e.g. `/opt/jpa-ap-tracker/`).
2. Extract; keep existing server `.env`.
3. `docker compose up -d --force-recreate app` — **never** `down -v`.
4. `curl -s http://127.0.0.1:8067/api/health` then hard-refresh https://ds-solutionsinc.com/dev/ap-tracker/
