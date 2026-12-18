# Launch review — bugs and test debt

Review of 18 Dec 2026: the landing page, sign-in, every app page as the platform admin and as an ordinary grower
(phone 390 px, tablet 834 px, desktop 1440 px), every GET route of the API without a sign-in and as a grower, and
cross-farm access. Repeat it with `REVIEW=1 npx playwright test review-walk` (Platform/e2e).

## What was checked and held

| Check | Result |
|---|---|
| 32 app routes × 2 actors × 3 widths | no page error, no sideways scroll, no blank page |
| A grower opening any `/admin` page | sent back to the dashboard |
| 92 GET routes of the API | no 500; no `/admin` route answers a grower; without a sign-in only health, index list, plans, credit packs and credit costs answer |
| Another farm's field (read, delete, with a forged `X-Org-Id`) | 404 |
| Type check (app and site), app unit tests (30), production builds | pass |

## Bugs

| Id | Area | Actor | What happened | Severity | Status |
|---|---|---|---|---|---|
| B1 | Advisor | any | No limit on questions to the AI: a loop or a shared login could run up the provider's bill | P1 | fixed: 12 / person / minute, 400 / farm / day (`ASSISTANT_*` in .env) |
| B2 | Hostinger | owner | The server could only take a `<ip>.sslip.io` address; no firewall; no way back to an earlier version | P1 | fixed: `Platform/deploy/hostinger` (own domain + www, ufw, rollback, log rotation) |
| B3 | Team | grower, phone | A long e-mail pushed the Leave button out of the table; the address showed twice when there was no name | P2 | fixed, test `team-phone.spec.ts` |
| B4 | Tests | — | The irrigation API test failed every winter (Hargreaves ET0 follows the sun) | P3 | fixed |
| B6 | Fields | farmer | Deleting a field on PostgreSQL could leave machines and other records pointing at it (`NOT IN (NULL)` matched nothing); CI was red for it | P1 | fixed, `test_machine_has_its_own_field` |
| B5 | Dashboard | any | Weather answers 502 when Open-Meteo cannot be reached; the page stays usable, the strip is empty | P3 | open: show "weather unavailable" |

## Test debt (the product works; the tests are out of date)

41 Playwright tests fail on the desktop run for three reasons, none of them a broken page:

1. **Demo data.** They open the field "Olive block A"; the demo farm now holds Pivot 1–3. Fix: seed the e2e farm from
   one fixture (or point the tests at Pivot 1). Tests: menus, compare, split-view, season-close, rotation, field report,
   advisor, spectral lab, EC survey, soil lab, irrigation summary, index options and views, trends, weather views.
2. **Redesigns.** The landing hero and footer (`entry`, `launch`) and the field dock's tabs (`.fdx-tabs`, `.wx-detail`)
   changed; the tests still look for the old text and classes.
3. **No network in the test machine.** Sentinel scenes, Open-Meteo, OpenLandMap and basemap tiles are blocked there
   (`indices-catalog`, `superres`, `weather-panel`, `weather-report`, `zones-view`, OpenLandMap). They pass on a
   machine with internet.

Server tests: 260 pass on PostgreSQL + PostGIS (as on Hostinger) and on SQLite. Without a database (`TEST_DATABASE_URL`) most are skipped.
