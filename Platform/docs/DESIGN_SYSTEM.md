# Syntra UI — design system

Single source of truth: [`Frontend/design-tokens/tokens.json`](../../Frontend/design-tokens/tokens.json). Run `node Frontend/design-tokens/build.mjs`
to regenerate `Frontend/src/design-system/tokens.{css,ts}`, `Frontend/site/src/tokens.css` and
`Mobile/flutter/lib/core/theme/tokens.dart`.

## Identity
- **Mark**: a navy tile with a green field-triangle, a lime “crop row” arc and a lime satellite dot — orbit meets field.
- **Wordmark**: “Agro” in navy/white + “Syntra” in Syntra Green, Plus Jakarta Sans 800, tight tracking.
- **Palette**: Dark Navy `#0A1628` (structure, rails, maps chrome), Syntra Green `#16B364` (primary action),
  Lime `#BEF264` (focus, selection, live data), Sand (soil, low zones), neutral grays.
- **Type**: Plus Jakarta Sans (display), Inter (UI/body, tabular numerals for data), JetBrains Mono (IDs).
- **Motion**: 120/200/360 ms, `cubic-bezier(.22,1,.36,1)`; respects `prefers-reduced-motion`.

## Data colour ramps
NDVI (red→green, 10 stops), NDMI (brown→teal), NDWI (white→blue), Zones (sand→deep green), Productivity
(red→green). The same ramps are used server-side for PNG rendering (`app/services/indices.py`) and client-side
for legends, so map and legend always agree.

## Components (web)
`Button` (primary/secondary/ghost/danger/dark, sm/lg, icon), `Field`, `Input`, `Select`, `Badge`, `Tabs`,
`Segmented`, `Modal`, `Empty`, `Spinner`, `Stat`, `Alert`, `Progress`, `Toast`, `Logo`, plus GIS: `GisMap`
(fields, index overlay, zones, points, notes, drawing), `MapSwipe`.

## Layouts
- **Pro workspace** (≥1180 px): icon rail · field list · map · field detail panel (3-pane GIS).
- **Tablet**: detail panel overlays the map.
- **Phone web**: bottom rail, map on top, list below, detail full-screen.
- **Mobile app**: map-first screens with bottom cards, large touch targets, GPS-driven flows.
- **Dark mode**: `[data-theme="dark"]` on web; system brightness on mobile.
