# Landing

The public landing page: what AgroSyntra does, live pricing from the API, the device tour and the legal pages
(privacy, terms, cookies). React · TypeScript · Vite.

| Path | What it holds |
|---|---|
| `src/Home.tsx` | the page, section by section |
| `src/scene/`, `src/live/` | the 3D tree scene and the live demo frame |
| `src/legal/` | the legal pages and their text (`docs.ts`, English and Arabic) |
| `src/tokens.css` | generated from `Frontend/design-tokens` |

`npm install`, then `npm run dev` (http://localhost:5174). `VITE_APP_URL` points Sign in at the app; on the online link
it is built with base `/site/` beside the app (see `Platform/scripts/phone-link.ps1`).
