#!/usr/bin/env python3
"""Build river geometry for the atlas from OpenStreetMap.

Steps (each step caches its downloads in pipeline/.cache):
  resolve  : find each river's Wikidata item and its OSM relation (P402).
             Writes pipeline/rivers.json. Review it, then commit it.
  build    : fetch each OSM relation, join its ways, clip to the
             Maharashtra boundary and write data/rivers/<id>.geojson
             plus data/rivers/index.json and data/boundary/maharashtra.geojson.

Usage:
  .venv/bin/python pipeline/build_rivers.py resolve
  .venv/bin/python pipeline/build_rivers.py build

Sources: Wikidata (CC0) and the OpenStreetMap API (ODbL 1.0).
"""
import datetime as dt
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from shapely.geometry import LineString, MultiLineString, mapping
from shapely.ops import linemerge, polygonize, unary_union

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache"
CONFIG = ROOT / "pipeline" / "rivers.json"
OUT_RIVERS = ROOT / "data" / "rivers"
OUT_BOUNDARY = ROOT / "data" / "boundary" / "maharashtra.geojson"

UA = "maharashtra-river-atlas-pipeline/0.1 (github.com/harsha143-b/maharashtra-river-atlas)"
WIKIDATA_API = "https://www.wikidata.org/w/api.php"
OSM_API = "https://api.openstreetmap.org/api/0.6"
MAHARASHTRA_QID = "Q1191"
INDIA_QID = "Q668"
SIMPLIFY_DEG = 0.0003  # about 30 m; keeps files small
ROUND = 5  # about 1 m


# ----------------------------------------------------------------- http
def get_json(url, cache_name=None, pause=1.0):
    if cache_name:
        p = CACHE / cache_name
        if p.exists():
            return json.loads(p.read_text())
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                data = json.loads(r.read().decode("utf-8"))
            break
        except Exception as e:  # network or rate limit: back off
            if attempt == 3:
                raise
            wait = 10 * (attempt + 1)
            ra = getattr(e, "headers", None) and e.headers.get("Retry-After")
            if ra and str(ra).isdigit():
                wait = max(wait, int(ra))
            time.sleep(min(wait, 120))
            print(f"  retry {url[:80]} ({e})", file=sys.stderr)
    time.sleep(pause)
    if cache_name:
        CACHE.mkdir(parents=True, exist_ok=True)
        (CACHE / cache_name).write_text(json.dumps(data))
    return data


def wd(params, cache_name):
    q = urllib.parse.urlencode({**params, "format": "json"})
    return get_json(f"{WIKIDATA_API}?{q}", cache_name, pause=2.0)


# ----------------------------------------------------------------- legacy
def load_legacy():
    text = (ROOT / "data.js").read_text()
    body = text[text.index("{"): text.rindex("}") + 1]
    return json.loads(body)


# ----------------------------------------------------------------- resolve
def claim_ids(entity, prop):
    out = []
    for c in entity.get("claims", {}).get(prop, []):
        v = c.get("mainsnak", {}).get("datavalue", {}).get("value")
        if isinstance(v, dict) and "id" in v:
            out.append(v["id"])
        elif isinstance(v, str):
            out.append(v)
    return out


def resolve():
    legacy = load_legacy()
    old = {r["id"]: r for r in json.loads(CONFIG.read_text())} if CONFIG.exists() else {}
    rows = []
    for r in legacy["rivers"]:
        if r["id"] in old and old[r["id"]].get("reviewed"):
            rows.append(old[r["id"]])  # never overwrite a human-reviewed row
            continue
        short = r["shortName"]
        cands = []
        for term in (f"{short} River", short):
            res = wd({"action": "wbsearchentities", "search": term, "language": "en",
                      "type": "item", "limit": 10}, f"wd-search-{slug(term)}.json")
            cands += [c["id"] for c in res.get("search", []) if c["id"] not in cands]
            if len(cands) >= 5:
                break
        best = None
        if cands:
            ents = wd({"action": "wbgetentities", "ids": "|".join(cands[:20]),
                       "props": "claims|labels|descriptions", "languages": "en"},
                      f"wd-ents-{slug(short)}.json")["entities"]
            scored = []
            for qid in cands[:20]:
                e = ents.get(qid, {})
                osm = claim_ids(e, "P402")
                if not osm or INDIA_QID not in claim_ids(e, "P17"):
                    continue
                desc = e.get("descriptions", {}).get("en", {}).get("value", "")
                label = e.get("labels", {}).get("en", {}).get("value", "")
                if "river" not in (desc + " " + label).lower():
                    continue
                score = 2 if "maharashtra" in desc.lower() else 1
                if short.lower().split()[0] in label.lower():
                    score += 1
                scored.append((score, qid, label, desc, osm[0]))
            scored.sort(key=lambda x: -x[0])
            if scored:
                s = scored[0]
                best = {"wikidata": s[1], "wikidataLabel": s[2], "wikidataDescription": s[3],
                        "osmRelation": int(s[4]),
                        "confidence": "high" if s[0] >= 3 else "medium" if s[0] == 2 else "low"}
        if not best:
            nom = nominatim_relation(short)
            if nom:
                best = {"wikidata": None, **nom}
        rows.append({"id": r["id"], "name": r["name"], "shortName": short,
                     "basin": r.get("basin"), **(best or {"wikidata": None, "osmRelation": None,
                                                         "confidence": "unresolved"}),
                     "reviewed": False})
        print(f"{r['id']:<22} {rows[-1].get('wikidata')} {rows[-1].get('osmRelation')} "
              f"{rows[-1]['confidence']}")
    # same OSM relation picked for two rivers = at least one is wrong
    seen = {}
    for row in rows:
        rel = row.get("osmRelation")
        if rel:
            seen.setdefault(rel, []).append(row["id"])
    for row in rows:
        rel = row.get("osmRelation")
        if rel and len(seen[rel]) > 1:
            row["confidence"] = "duplicate"
            row["duplicateOf"] = [x for x in seen[rel] if x != row["id"]]
    CONFIG.write_text(json.dumps(rows, indent=2, ensure_ascii=False) + "\n")
    print(f"wrote {CONFIG.relative_to(ROOT)}")


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


# ----------------------------------------------------------------- nominatim fallback
NOMINATIM = "https://nominatim.openstreetmap.org/search"
MH_VIEWBOX = "72.6,22.1,80.9,15.6"  # lon/lat box around Maharashtra


def nominatim_relation(short):
    """Find a waterway relation by name inside the Maharashtra box (1 req/s policy)."""
    for term in (f"{short} River", f"{short} Nadi", short):
        q = urllib.parse.urlencode({"q": term, "format": "jsonv2", "limit": 10,
                                    "viewbox": MH_VIEWBOX, "bounded": 1})
        res = get_json(f"{NOMINATIM}?{q}", f"nom-{slug(term)}.json", pause=1.2)
        key = short.lower().split()[0][:4]  # loose spelling match (Penganga/Painganga)
        hits = [h for h in res if h.get("category") == "waterway" and h.get("osm_type") == "relation"
                and key in h.get("name", "").lower()]
        if hits:
            h = hits[0]
            return {"osmRelation": int(h["osm_id"]), "osmLabel": h.get("display_name", "")[:120],
                    "confidence": "nominatim"}
    return None


# ----------------------------------------------------------------- osm
def relation_full(rel_id):
    return get_json(f"{OSM_API}/relation/{rel_id}/full.json", f"osm-rel-{rel_id}.json")


def ways_of(data, rel_id, roles=None):
    nodes = {e["id"]: (e["lon"], e["lat"]) for e in data["elements"] if e["type"] == "node"}
    ways = {e["id"]: e for e in data["elements"] if e["type"] == "way"}
    rel = next(e for e in data["elements"] if e["type"] == "relation" and e["id"] == rel_id)
    lines = []
    for m in rel.get("members", []):
        if m["type"] != "way" or m["ref"] not in ways:
            continue
        if roles is not None and m.get("role", "") not in roles:
            continue
        pts = [nodes[n] for n in ways[m["ref"]]["nodes"] if n in nodes]
        if len(pts) >= 2:
            lines.append(LineString(pts))
    return lines, rel.get("tags", {})


def boundary_polygon():
    rel = 1950884  # Maharashtra (Wikidata Q1191, P402)
    lines, _ = ways_of(relation_full(rel), rel, roles={"outer", ""})
    poly = unary_union(list(polygonize(unary_union(lines))))
    return poly


# ----------------------------------------------------------------- geometry
def hav_km(a, b):
    (lon1, lat1), (lon2, lat2) = a, b
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0088 * math.asin(math.sqrt(h))


def parts(geom):
    if geom.is_empty:
        return []
    if geom.geom_type == "LineString":
        return [geom]
    if geom.geom_type == "MultiLineString":
        return list(geom.geoms)
    return [g for g in getattr(geom, "geoms", []) if g.geom_type == "LineString"]


def length_km(geom):
    return sum(hav_km(c[i - 1], c[i]) for g in parts(geom) for c in [list(g.coords)]
               for i in range(1, len(c)))


def gaps_km(geom, threshold=2.0):
    ps = parts(geom)
    out = []
    for i, a in enumerate(ps):
        others = [b for j, b in enumerate(ps) if j != i]
        if not others:
            continue
        for end in (a.coords[0], a.coords[-1]):
            d = min(min(hav_km(end, b.coords[0]), hav_km(end, b.coords[-1])) for b in others)
            if d > threshold:
                out.append(round(d, 1))
    return sorted(set(out))


def merge(geom):
    """linemerge that also accepts a single line or an empty result."""
    ps = parts(geom)
    if len(ps) <= 1:
        return ps[0] if ps else geom
    return linemerge(MultiLineString(ps))


def rounded(geom):
    return MultiLineString([[(round(x, ROUND), round(y, ROUND)) for x, y in g.coords]
                            for g in parts(geom)])


# ----------------------------------------------------------------- build
def build():
    rows = json.loads(CONFIG.read_text())
    retrieved = dt.date.today().isoformat()
    state = boundary_polygon()
    OUT_BOUNDARY.parent.mkdir(parents=True, exist_ok=True)
    OUT_BOUNDARY.write_text(json.dumps({
        "type": "Feature",
        "properties": {"name": "Maharashtra", "osmRelation": 1950884, "wikidata": MAHARASHTRA_QID,
                       "source": source_block(1950884, retrieved),
                       "note": "Simplified (about 500 m) for validation only. Not for display."},
        "geometry": mapping(state.simplify(0.005, preserve_topology=True)),
    }, separators=(",", ":")) + "\n")

    OUT_RIVERS.mkdir(parents=True, exist_ok=True)
    index = []
    for row in rows:
        entry = {"id": row["id"], "name": row["name"], "confidence": row.get("confidence"),
                 "reviewed": row.get("reviewed", False)}
        rel = row.get("osmRelation")
        if not rel or row.get("confidence") in ("unresolved", "duplicate"):
            entry["status"] = "skipped: " + (row.get("confidence") or "unresolved")
            index.append(entry)
            continue
        try:
            lines, tags = ways_of(relation_full(rel), rel,
                                  roles={"", "main_stream", "main"})
        except Exception as e:
            entry["status"] = f"error: {e}"
            index.append(entry)
            continue
        if not lines:
            entry["status"] = "error: relation has no main-stream ways"
            index.append(entry)
            continue
        full = merge(unary_union(lines))
        inside = full.intersection(state)
        inside = merge(unary_union(parts(inside))) if not inside.is_empty else inside
        simple = inside.simplify(SIMPLIFY_DEG, preserve_topology=False) if not inside.is_empty else inside
        if simple.is_empty:
            entry["status"] = "skipped: no part inside Maharashtra"
            index.append(entry)
            continue
        props = {
            "id": row["id"], "name": row["name"], "osmName": tags.get("name:en") or tags.get("name"),
            "wikidata": row.get("wikidata"), "osmRelation": rel,
            "lengthKmInMaharashtra": round(length_km(inside), 1),
            "lengthKmTotalOsm": round(length_km(full), 1),
            "parts": len(parts(simple)), "gapsKm": gaps_km(simple),
            "matchConfidence": row.get("confidence"), "reviewed": row.get("reviewed", False),
            "source": source_block(rel, retrieved),
        }
        feat = {"type": "Feature", "properties": props, "geometry": mapping(rounded(simple))}
        (OUT_RIVERS / f"{row['id']}.geojson").write_text(json.dumps(feat, separators=(",", ":")) + "\n")
        entry.update(status="ok", file=f"data/rivers/{row['id']}.geojson",
                     lengthKmInMaharashtra=props["lengthKmInMaharashtra"],
                     parts=props["parts"], gapsKm=props["gapsKm"])
        index.append(entry)
        print(f"{row['id']:<22} ok  {props['lengthKmInMaharashtra']:>7} km  parts={props['parts']}")
    (OUT_RIVERS / "index.json").write_text(json.dumps(
        {"generated": retrieved, "generator": "pipeline/build_rivers.py",
         "source": "OpenStreetMap contributors (ODbL 1.0) via Wikidata P402",
         "rivers": index}, indent=2, ensure_ascii=False) + "\n")
    ok = sum(1 for e in index if e.get("status") == "ok")
    print(f"built {ok}/{len(index)} rivers")


def source_block(rel, retrieved):
    return {"name": "OpenStreetMap contributors", "license": "ODbL-1.0",
            "url": f"https://www.openstreetmap.org/relation/{rel}", "retrieved": retrieved}


if __name__ == "__main__":
    step = sys.argv[1] if len(sys.argv) > 1 else ""
    {"resolve": resolve, "build": build}.get(step, lambda: sys.exit(__doc__))()
