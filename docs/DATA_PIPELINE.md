# Data pipeline

The atlas is only as useful as its data is trustworthy. This pipeline makes the river
geometry **reproducible** (anyone can rebuild it) and **checkable** (CI flags problems).

## Overview

```
data.js (legacy ids)          Wikidata (CC0)                 OpenStreetMap API (ODbL)
        │                          │                                  │
        └── resolve ──► pipeline/rivers.json ── build ──► data/rivers/<id>.geojson
                        (Wikidata QID + OSM relation,      data/rivers/index.json
                         reviewed by a person)             data/boundary/maharashtra.geojson
                                                                     │
                                         scripts/validate-data.mjs ◄─┘  (CI on every PR)
                                                     │
                                              docs/data-audit.md
```

1. **resolve**: for each river, search Wikidata and pick an item that is a river in India
   and links an OSM relation (property P402). Writes `pipeline/rivers.json` with a
   `confidence` per match (`high`, `medium`, `low`, `duplicate`, `unresolved`).
   **A person must review each row** (open the Wikidata link and the OSM relation), fix it
   if needed, and set `"reviewed": true`. Reviewed rows are never overwritten.
2. **build**: fetch each OSM relation from the main OSM API, keep its main-stream ways,
   join them, clip to the Maharashtra boundary (OSM relation 1950884), simplify to about
   30 m and write one GeoJSON file per river. Rivers marked `unresolved` or `duplicate`
   are skipped and listed in `data/rivers/index.json`.
3. **validate**: `scripts/validate-data.mjs` checks the pipeline output strictly (schema,
   source and licence fields, points outside the state) and reports problems in the legacy
   `data.js` (lengths that equal the traced line, breaks in lines, points more than 1 km
   from their river, stations with no source or year).

## Run it

```bash
python3 -m venv .venv
.venv/bin/pip install -r pipeline/requirements.txt
.venv/bin/python pipeline/build_rivers.py resolve   # then review pipeline/rivers.json
.venv/bin/python pipeline/build_rivers.py build
npm run audit                                        # node, no install needed
```

Downloads are cached in `pipeline/.cache/` (git-ignored), so reruns are fast and polite.
Overpass is not used: public Overpass servers are often overloaded, and fetching by
relation ID is exact and repeatable.

## Data contract: `data/rivers/<id>.geojson`

One GeoJSON `Feature`, geometry `MultiLineString` (lon, lat; WGS84; 5 decimals).

| Property | Meaning |
|---|---|
| `id` | Same id as the app uses (`data.js` and `#river=` links) |
| `name`, `osmName` | Atlas name and the name in OSM |
| `wikidata`, `osmRelation` | Exact source items |
| `lengthKmInMaharashtra` | Length of the clipped line (km, haversine) |
| `lengthKmTotalOsm` | Length of the whole OSM relation, all states |
| `parts`, `gapsKm` | Number of line pieces; breaks longer than 2 km |
| `matchConfidence`, `reviewed` | How the Wikidata/OSM match was made; human review flag |
| `source` | `{ name, license: "ODbL-1.0", url, retrieved }` |

These lengths are measured from OSM, not official WRD figures. If we show an official
length, it must be a separate field with its own source.

## Not done yet (next PRs)

- The app still reads `data.js`. Switching it to `data/rivers/` waits until the matches are
  reviewed and the audit is clean enough.
- Drains, stations and towns still live in `data.js`. They move to sourced files
  (each value with source URL and date) in a later PR.
