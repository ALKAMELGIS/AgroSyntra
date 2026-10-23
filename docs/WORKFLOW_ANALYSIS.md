# Workflow analysis (clean-room)

AgroSyntra is an **original** product. This document records the *workflows* we
studied from publicly visible material (OneSoil marketing pages and screenshots
supplied by the product owner). No proprietary code, assets, icons, copy or
API contracts were copied. `app.yield.onesoil.ai` requires an account; we did
not sign in, scrape, or decompile it.

## Observed workflow patterns → AgroSyntra design decisions

| Observed pattern | AgroSyntra implementation |
|---|---|
| Season switcher at top of the field list (`Season '26 · 2,575 ha`) | `Season` entity per organization; field-to-crop assignment per season (`field_seasons`). Total area computed server-side with PostGIS geography. |
| Field list with polygon thumbnails, area, status glyphs, multi-select | `FieldList` component renders thumbnails from geometry (SVG), shows crop + ha + activity badges; bulk select for batch actions. |
| Field page tabs: Status · Field productivity · Prescription maps · Data · Analysis | Field drawer tabs: **Status** (latest index + stats), **Time series**, **Compare** (MapSwipe), **Productivity zones**, **Prescriptions**, **Soil sampling**, **Weather**, **Operations**, **Notes**. |
| Prescription types: Planting, Fertiliser, Crop protection, Multiple inputs | `prescription.kind` enum with identical semantic categories; multiple products per prescription supported via `products[]`. |
| Prescription "based on" a source layer (Productivity map, Vegetation map, K) | `prescription.source` = `productivity_zones` / `vegetation` / `soil_sampling` with reference to the source zone map. |
| Input zones count + manual edit; per-zone rate; total + "saved vs flat rate" | Server computes `total`, `flat_rate_total`, `savings` from zone areas × rates. |
| Split view: prescription next to its source layer | `MapSwipe` component (swipe slider) and side-by-side synced maps. |
| Soil sampling: zone size, points per zone, buffer, numbering start | `POST /sampling/plans` with `strategy=grid|zones`, `cell_size_ha`, `points_per_zone`, `buffer_m`, `start_number`. |
| Mobile scouting note: colored pin, photos, category (Pests → Stink bugs), text | `notes` with point geometry, `color`, `category`, `subcategory`, photo uploads; Flutter app uses camera + GPS. |
| Vegetation layer switch on mobile | Index selector NDVI / NDMI / NDWI on web and mobile. |

## Data sources (all public / self-hostable)

- **Sentinel-2 L2A**: Element 84 Earth Search STAC (`https://earth-search.aws.element84.com/v1`), COGs on AWS Open Data. No API key needed.
- **Weather**: Open-Meteo forecast + archive APIs (no key; commercial use requires an Open-Meteo plan — see DEPLOYMENT.md).
- **Basemap**: configurable XYZ satellite tiles (`VITE_BASEMAP_URL`).
