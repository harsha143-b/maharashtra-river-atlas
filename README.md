# Maharashtra River Atlas

An open, zero-cost public civic web portal mapping **all 79 Government of Maharashtra recognized rivers** across all **5 official Water Resources Department (WRD) river basins** using **100% real OpenStreetMap hydrography**, satellite-visible drainage points, major tributaries, and published **CPCB / MPCB** water quality disclosures.

> **Zero-Cost Stack:** Pure static HTML/CSS/JavaScript + Leaflet + free Esri World Imagery / Light & Dark Gray Canvas / EOX Sentinel-2 Cloudless tiles + free external Google Maps deep links — **$0/month** API or server fees.

---

## Features
- **100% Real OpenStreetMap River Geometry (79 / 79 Rivers):** Every recognized river across Maharashtra is traced from real OpenStreetMap waterways (`10,614` vertices across `112` stitched MultiPolyline segments — zero hand-drawn lines).
- **Official WRD 5-Basin Progressive Disclosure:**
  - **Godavari Basin (20 rivers · 49.5% area):** Godavari, Wardha, Wainganga, Penganga, Kanhan, Nag, Kolar, Wena, Erai, Darna, Bindusara, Manjara, Mor, Pravara, Kadva, Sindphana, Purna (Marathwada), Dudhna, Pench, Pranhita
  - **Krishna Basin (21 rivers · 22.6% area):** Krishna, Bhima, Mula-Mutha, Mula, Mutha, Nira, Vel, Indrayani, Pawana, Ghod, Urmodi, Venna, Sina, Koyna, Chandrabhaga, Panchganga, Warna, Dudhganga, Vedganga, Hiranyakeshi, Man
  - **Tapi Basin (16 rivers · 16.7% area):** Tapi (*including all **22 real OSM satellite-traced Adavad → Sarangkheda nallas** & **Top 10 Tapi Tributaries***), Purna (Tapi), Girna, Waghur, Morna, Pedhi, Titur, Hiwara, Bori, Panzara, Kan, Gomai, Rangavali, Aner, Arunavati, Burai
  - **Konkan West-Flowing (21 rivers · ~45% state water):** Ulhas, Mithi, Kalu, Kundalika, Waldhuni, Patalganga, Pelhar, Vaitarna, Vashishti, Savitri, Amba, Bhatsa, Surya, Tansa, Daman Ganga, Shastri, Jagbudi, Kajali, Gad, Karli, Terekhol
  - **Narmada Basin (1 river · 0.5% area):** Narmada (Maharashtra Nandurbar northern border stretch)
- **Strict Cartographic Certainty Differentiation:**
  - **Solid Beacons (44):** *Satellite-Visible & Mapped Online* with 1-click **17x Satellite Mouth Inspector**
  - **Hollow Dashed Rings (99):** *Other · Documentary / Subsurface / Field-Verification Required*
- **Government River Health & PCB Data:** Official **CPCB Designated Best Use (Classes A–E)**, **CPCB Polluted River Stretch Priority I–V (BOD)**, and published **MPCB / GPCB NWMP** station gauges.
- **Civic Action Tools:** Instant omnibox search (`/`), shareable river deep links (`#river=tapi`, `#river=godavari`), **`+ Report Drain`** browser field logger, **Draft RTI / MPCB Notice** generator, and **GeoJSON / CSV** open data export.

---

## Run Locally or Host Free on GitHub Pages
- **Local:** Open `index.html` directly in any modern browser, or run:
  ```bash
  python -m http.server 8000
  ```
- **GitHub Pages ($0 Hosting):** In repository **Settings → Pages**, set **Source** to `Deploy from a branch` → `main` / `/ (root)`.

---

## Data Pipeline & Checks
- River geometry can be rebuilt from OpenStreetMap with `pipeline/build_rivers.py` (see `docs/DATA_PIPELINE.md`).
- `npm run check` validates the data; CI runs it on every pull request. `npm run audit` writes `docs/data-audit.md`.
- Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).

---

## Project Structure
- `index.html` — Public portal shell & modals (Gov Standards, Methodology, RTI Notice, Open Data)
- `styles.css` — Decluttered light editorial civic design system
- `app.js` — Leaflet map engine, WRD 5-basin progressive disclosure, 17x satellite inspector & citizen reporting
- `data.js` — All 79 real OSM Maharashtra rivers, 143 drains, tributaries & official CPCB/MPCB datasets
- `docs/hypothesis_test_report.md` — Initial concept hypothesis test & validation plan
- `docs/design_review_v2.md` — Harvard-level cartographic & UI/UX review
- `docs/public_ui_research.md` — Public civic map decluttering blueprint
