# Project structure

Four folders, one job each: Frontend (what people see), Backend (the server), Mobile (the phone apps), Platform (how it runs and ships). Everything else at the top level is a launcher or a settings file.

```
AgroSyntra/
├── Backend/                 REST API, GIS and remote-sensing engine, AI advisor, billing (Python · FastAPI)
│   ├── app/
│   │   ├── api/v1/          HTTP endpoints, one file per area (fields.py, irrigation.py, assistant.py …)
│   │   ├── core/            settings (.env), security, permissions, errors, rate limits
│   │   ├── models/          database tables (SQLAlchemy), grouped by area
│   │   ├── schemas/         request and response shapes (Pydantic)
│   │   ├── services/        the work itself: imagery, indices, zoning, irrigation, weather, AI, billing …
│   │   ├── data/ assets/    built-in reference data (crops, agronomy library) and files
│   │   ├── db/              database session and base
│   │   ├── cli.py           admin commands (create-owner, monitor …)
│   │   └── main.py          the FastAPI app
│   ├── alembic/             database migrations
│   └── tests/               pytest suite
│
├── Frontend/                the web app farmers sign in to, and the /admin panel (Next.js · React · TypeScript)
│   ├── app/                 Next.js routes: the layout (fonts, theme) and one client page that routes in the browser
│   ├── scripts/             build.mjs (static export with --base / --outDir), copy-assets.mjs, the dev API autostart
│   ├── src/
│   │   ├── features/        one folder per screen or area (home, fields, assistant, admin, settings …)
│   │   ├── design-system/   shared components, base styles, generated tokens
│   │   ├── gis/             the map (MapLibre), basemaps, drawing, legends
│   │   ├── lib/             API client, auth, formatting, i18n (Arabic), hooks
│   │   └── demo/ scene/     the guided demo and the 3D tree scene
│   ├── public/              static files (brand, service worker, plant models)
│   ├── design-tokens/       tokens.json → generated CSS/TS/Dart (node Frontend/design-tokens/build.mjs)
│   └── site/                the public landing page: product, pricing, legal pages (its own package · Next.js, prerendered)
│       ├── app/             routes: / and /privacy, /terms, /cookies, each a prerendered HTML page
│       └── src/             the home, the story scenes, the legal texts
│
├── Mobile/
│   ├── android/             the Android app (WebView shell that finds the server by itself)
│   └── flutter/             the Flutter field app (Android and iOS)
│
├── Platform/                everything that runs, ships or checks the product
│   ├── scripts/             Windows launcher, auto-update, online link (start-all.ps1, phone-link.ps1 …)
│   ├── deploy/              cloud server (deploy/cloud), Hostinger (deploy/hostinger), backups (deploy/backup), GitHub Pages (pages.sh)
│   ├── docs/                architecture, API, deployment, security, testing, launch and scaling plans
│   ├── e2e/                 Playwright tests (desktop, tablet, phone; English and Arabic)
│   └── ml/                  training of the plant-disease models shipped in Frontend/public/models
│
├── start.cmd · stop.cmd · AgroSyntra.vbs   start / stop on Windows (the .vbs also starts it with Windows)
├── .env.example                             every setting, documented (copy to .env)
└── README.md · STRUCTURE.md
```

## Where to change what

| To change … | Look in |
|---|---|
| An API endpoint | `Backend/app/api/v1/<area>.py`, its logic in `Backend/app/services/` |
| A database table | `Backend/app/models/`, then a migration in `Backend/alembic/versions/` |
| A screen of the app | `Frontend/src/features/<area>/` |
| Colours, spacing, fonts | `Frontend/design-tokens/tokens.json`, then run its `build.mjs` |
| An Arabic translation | `Frontend/src/lib/i18n-ar.ts` |
| The landing page | `Frontend/site/src/Home.tsx` |
| How Windows starts it | `Platform/scripts/start-all.ps1` |
| The cloud server | `Platform/deploy/cloud/` |

## Conventions

- **Settings and keys** live in `.env` (copied from `.env.example`), never in the code or the app.
- **Names** say what a thing is for: files by area (`irrigation.py`, `features/fields/`), functions by what they do.
- **Comments** say why, not what; every module starts with a short paragraph on its job.
- **Tests** sit next to the code they check: `Backend/tests/`, `Frontend/src/**/*.test.ts`, `Platform/e2e/tests/`.
- **Language**: code and comments in English; user-facing text in English and Arabic (`L(en, ar)` or the dictionary).
