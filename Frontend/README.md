# Frontend

The web app farmers sign in to, and the `/admin` panel for the platform owner. React 19 · Next.js 16 (static export) · TypeScript · MapLibre.

| Path | What it holds |
|---|---|
| `src/App.tsx`, `src/boot.tsx` | routes and start-up (theme, language, service worker) |
| `src/features/<area>/` | one folder per screen or area: `home`, `fields` (map, field panel, tabs), `assistant` (the AI advisor), `admin`, `settings`, `fleet` … |
| `src/design-system/` | shared components (`components.tsx`), base styles, generated tokens |
| `src/gis/` | the map: basemaps, drawing, legends, swipe, value probe |
| `src/lib/` | API client, auth, formatting, hooks, `i18n-ar.ts` (Arabic dictionary) |
| `public/` | brand files, the service worker (`sw.js`), plant-disease models |
| `design-tokens/` | `tokens.json`, the source of colours, type and spacing for web and mobile: `node design-tokens/build.mjs` |

`npm install`, then `npm run dev` (http://localhost:5173; `/api` goes to the API on :8000). Checks: `npm run typecheck`,
`npm test`. Text shown to users is written in English and translated through `src/lib/i18n-ar.ts`, or written in both
with `L(en, ar)` where it is built from data.
