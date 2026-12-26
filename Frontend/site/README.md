# Landing

The public landing page: what AgroSyntra does, live pricing from the API, the device tour and the legal pages
(privacy, terms, cookies). Next.js 16 · React 19 · TypeScript — every page prerendered to HTML.

| Path | What it holds |
|---|---|
| `src/Home.tsx` | the page, section by section |
| `src/scene/`, `src/live/` | the 3D tree scene and the live demo frame |
| `src/legal/` | the legal pages and their text (`docs.ts`, English and Arabic) |
| `src/tokens.css` | generated from `Frontend/design-tokens` |

`npm install`, then `npm run dev` (http://localhost:5174). `VITE_APP_URL` points Sign in at the app; on the online link
it is built with base `/site/` beside the app (see `Platform/scripts/phone-link.ps1`).

Social icons in the footer take their links from `VITE_SOCIAL_X`, `VITE_SOCIAL_FACEBOOK`, `VITE_SOCIAL_GITHUB`,
`VITE_SOCIAL_WHATSAPP` (e.g. `https://wa.me/9715XXXXXXXX`) and `VITE_SOCIAL_LINKEDIN` (in `Landing/.env`); an icon
without a link is shown but not clickable.
