# Public Civic Map UI/UX Research & Decluttering Blueprint — Maharashtra River Atlas

*Synthesized from best-in-class public environmental platforms (**The Rivers Trust UK Sewage Map**, **Global Forest Watch**, **Climate TRACE**, **OpenAQ**) and Mapbox/Tufte cartographic clarity standards.*

---

## 1. Why Internal GIS Prototypes Overwhelm Public Visitors

| Clutter Pattern (Common in GIS Tools) | Why It Hurts Public Trust & Usability | Public Website Fix (Implemented in Maharashtra River Atlas) |
|---|---|---|
| **7 Competing HUD Zones** (Top bar + Left drawer + Right 7-button stack + Zoom + GPS HUD + Scale bar + Permanent Bottom Ribbon) | Creates visual claustrophobia ("cockpit fatigue"); hides >40% of the map on laptop screens. | **Collapse to 3 Calm Surfaces:** Clean Public Header + 1 Collapsible Floating Explorer Card + 1 Compact Bottom-Right `[Map Style & Layers]` Popover (hidden until clicked). |
| **"Layer Soup" at Macro Scale** (Showing all rivers, tributaries, nallas, villages, and PCB badges simultaneously) | Across a state of 79 recognized rivers, simultaneous micro-pins dissolve into unreadable spaghetti. | **Three-Tier Progressive Disclosure:** Statewide view shows all rivers cleanly while labeling only primary basin trunks. Clicking a WRD basin or specific river zooms in and reveals villages, tributaries, drains, MPCB stations, and contextual River Spine. |
| **Dark Cockpit UI for General Citizens** | High-contrast neon-on-black feels like a developer dashboard rather than an authoritative civic resource. | **Editorial Light-Mode Public Surfaces:** Crisp white/warm-alabaster floating cards, deep slate typography (`#0F172A`), generous `16–20px` spacing, WCAG AA contrast, and seamless transition to **Satellite HD** whenever inspecting nalla mouths. |
| **Technical Jargon First** (`BOD 14 mg/L`, `Priority II`, `OSM Way #`) | Everyday villagers and citizens don't intuitively know whether `BOD 9.2` is safe or dangerous. | **Human-First Plain Language + Official Proof Underneath:** Lead every river and station card with a plain-English verdict (*"Unsafe for Bathing · Severe Sewage Load"*) backed immediately by official MPCB/CPCB station codes and Tufte range gauges. |
| **No Shareable State or Public Trust Signals** | Citizens and journalists need to share a single river link and verify where data came from. | **URL Hash Deep-Linking** (`#river=tapi`, `#river=godavari`), explicit **Satellite-Visible vs. Documentary** certainty badges, and a dedicated **Methodology & Legal Notice** modal. |

---

## 2. Three-Tier Progressive Disclosure Flow

```mermaid
flowchart LR
    T1["Tier 1: Statewide & 5-Basin Atlas (85% Open Map)<br/>All 79 Government-Recognized Rivers of Maharashtra<br/>100% Real OpenStreetMap Hydrography"] -->|"Click any basin or river"| T2["Tier 2: River Deep-Dive<br/>Auto-zooms to river · Reveals Towns, Tributaries,<br/>Sat-Visible vs Documentary Drains, MPCB Stations &amp; Bottom Spine"]
    T2 -->|"Click any nalla mouth"| T3["Tier 3: 17x Satellite Mouth Inspector<br/>Auto-switches to Esri Satellite HD + Place Overlay<br/>Named Legal Custodian + Free Google Maps + RTI Notice"]
```

---

## 3. Public-Facing Design Principles Applied
1. **Default Calmness, On-Demand Power:** Layer controls, basemap switcher (*Clean Atlas / Satellite HD / Sentinel-2 / Dark*), and export tools live inside a neat popover — zero permanent side button stacks.
2. **Colorblind-Safe Civic Health Palette:** Distinct hue + luminance + text labels for CPCB Priority I–V so meaning never relies on red/green alone.
3. **Cartographic Honesty Everywhere:** Solid glowing markers strictly mean **Satellite-Visible & Mapped Online**; hollow dashed rings strictly mean **Other · Documentary / Field-Verify Required**.
4. **Actionable Citizenship:** Every visitor can share a river URL, inspect exact riverbank nallas on free 17x satellite imagery, check official MPCB NWMP readings against CPCB Bathing Class B norms, draft a factual RTI/MPCB notice, or click **`+ Report Drain`** to contribute a field pin.
