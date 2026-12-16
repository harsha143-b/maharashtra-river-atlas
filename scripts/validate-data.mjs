#!/usr/bin/env node
// Data checks for the atlas. No dependencies.
//
//   node scripts/validate-data.mjs            check + print summary
//   node scripts/validate-data.mjs --write    also write docs/data-audit.md
//
// Exit code 1 only for ERRORS in pipeline output (data/rivers/*.geojson).
// Problems in the legacy data.js are WARNINGS: reported, not blocking,
// until the app moves to pipeline data.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const WRITE = process.argv.includes("--write");
const OFF_RIVER_KM = 1.0; // point further than this from its river = warning
const GAP_KM = 2.0; // break in a river line longer than this = warning

const errors = [];
const warnings = [];
const err = (where, msg) => errors.push({ where, msg });
const warn = (where, msg) => warnings.push({ where, msg });

// ------------------------------------------------------------ geometry
const R = 6371.0088;
const rad = (d) => (d * Math.PI) / 180;
function hav([lon1, lat1], [lon2, lat2]) {
  const dp = rad(lat2 - lat1), dl = rad(lon2 - lon1);
  const h = Math.sin(dp / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// distance from point p to segment a-b, km (local flat approximation; fine below ~50 km)
function segDist(p, a, b) {
  const k = Math.cos(rad(p[1]));
  const ax = (a[0] - p[0]) * k, ay = a[1] - p[1], bx = (b[0] - p[0]) * k, by = b[1] - p[1];
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  let t = L ? -(ax * dx + ay * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx, y = ay + t * dy;
  return Math.sqrt(x * x + y * y) * 111.195;
}
function distToLines(p, lines) {
  let m = Infinity;
  for (const l of lines) for (let i = 1; i < l.length; i++) m = Math.min(m, segDist(p, l[i - 1], l[i]));
  return m;
}
function lineLen(lines) {
  let t = 0;
  for (const l of lines) for (let i = 1; i < l.length; i++) t += hav(l[i - 1], l[i]);
  return t;
}
function gaps(lines) {
  const out = [];
  lines.forEach((a, i) => {
    const others = lines.filter((_, j) => j !== i);
    if (!others.length) return;
    for (const end of [a[0], a[a.length - 1]]) {
      const d = Math.min(...others.map((b) => Math.min(hav(end, b[0]), hav(end, b[b.length - 1]))));
      if (d > GAP_KM) out.push(+d.toFixed(1));
    }
  });
  return [...new Set(out)].sort((x, y) => x - y);
}
function pointInRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function pointInGeom(p, g) {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  return polys.some((poly) => pointInRing(p, poly[0]) && !poly.slice(1).some((h) => pointInRing(p, h)));
}

// ------------------------------------------------------------ load
function loadLegacy() {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "data.js"), "utf8"), ctx);
  return ctx.window.MH_RIVERS_DATA;
}
function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}
const boundaryPath = path.join(ROOT, "data/boundary/maharashtra.geojson");
const boundary = fs.existsSync(boundaryPath) ? readJson(boundaryPath).geometry : null;
const inMH = (lon, lat) => (boundary ? pointInGeom([lon, lat], boundary) : true);
const BUFFER_KM = 3; // tolerance near the state line (boundary is simplified)

// ------------------------------------------------------------ pipeline output (strict)
const riversDir = path.join(ROOT, "data/rivers");
const pipeline = {};
if (fs.existsSync(riversDir)) {
  for (const f of fs.readdirSync(riversDir).filter((f) => f.endsWith(".geojson"))) {
    const where = `data/rivers/${f}`;
    let feat;
    try { feat = readJson(path.join(riversDir, f)); } catch (e) { err(where, `not valid JSON: ${e.message}`); continue; }
    const p = feat.properties || {};
    for (const k of ["id", "name", "osmRelation", "lengthKmInMaharashtra", "source"]) {
      if (p[k] === undefined || p[k] === null || p[k] === "") err(where, `missing property "${k}"`);
    }
    const s = p.source || {};
    if (s.license !== "ODbL-1.0") err(where, `source.license must be "ODbL-1.0"`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.retrieved || "")) err(where, `source.retrieved must be a YYYY-MM-DD date`);
    if (!/^https:\/\/www\.openstreetmap\.org\/relation\/\d+$/.test(s.url || "")) err(where, `source.url must link the OSM relation`);
    const g = feat.geometry || {};
    if (g.type !== "MultiLineString" || !g.coordinates?.length) { err(where, "geometry must be a non-empty MultiLineString"); continue; }
    const lines = g.coordinates;
    if (`${p.id}.geojson` !== f) err(where, `file name must match id "${p.id}"`);
    const out = lines.flat().filter(([x, y]) => !inMH(x, y));
    if (boundary && out.length) {
      const far = out.filter((pt) => distToLines(pt, boundary.type === "Polygon" ? boundary.coordinates : boundary.coordinates.flat()) > BUFFER_KM);
      if (far.length) err(where, `${far.length} points outside Maharashtra (beyond ${BUFFER_KM} km of the line)`);
    }
    const gp = gaps(lines);
    if (gp.length) warn(where, `line has ${gp.length} break(s) > ${GAP_KM} km: ${gp.join(", ")} km`);
    if (!p.reviewed) warn(where, `match ${p.matchConfidence || "?"}: Wikidata/OSM match not yet reviewed by a person`);
    pipeline[p.id] = { lines, len: lineLen(lines), props: p };
  }
}

// ------------------------------------------------------------ legacy data.js (report only)
const legacy = loadLegacy();
const stats = { rivers: legacy.rivers.length, drains: 0, stations: 0, villages: 0 };
const compare = [];
for (const r of legacy.rivers) {
  const where = `data.js › ${r.id}`;
  const lines = (r.segments?.length ? r.segments : [r.path]).filter((l) => l?.length).map((l) => l.map(([lat, lng]) => [lng, lat]));
  const traced = lineLen(lines);
  if (Math.abs(traced - r.lengthKm) / Math.max(r.lengthKm, 1) < 0.05) {
    warn(where, `lengthKm ${r.lengthKm} equals the traced line (${traced.toFixed(0)} km): not an official figure`);
  }
  const gp = gaps(lines);
  if (gp.length) warn(where, `river line has ${gp.length} break(s) > ${GAP_KM} km: ${gp.join(", ")} km`);
  if (boundary) {
    const outside = lines.flat().filter(([x, y]) => !inMH(x, y)).length;
    if (outside > 5) warn(where, `${outside} line points outside Maharashtra`);
  }
  const check = (kind, list, name) => {
    for (const x of list || []) {
      stats[kind]++;
      const d = distToLines([x.lng, x.lat], lines);
      if (d > OFF_RIVER_KM) warn(where, `${kind.slice(0, -1)} "${x[name]}" is ${d.toFixed(1)} km from the river line`);
    }
  };
  check("drains", r.drains, "name");
  check("stations", r.pcbStations, "name");
  check("villages", r.villages, "name");
  for (const s of r.pcbStations || []) {
    if (!s.sourceUrl || !s.sampledYear) warn(where, `station "${s.code || s.name}" has no sourceUrl or sampledYear`);
  }
  const pl = pipeline[r.id];
  compare.push({ id: r.id, legacy: r.lengthKm, pipeline: pl ? +pl.props.lengthKmInMaharashtra : null });
}

// ------------------------------------------------------------ report
const byKind = (list) => {
  const m = {};
  for (const w of list) {
    const k = w.msg.replace(/".*?"/g, '"…"').replace(/: [\d., ]+ km$/, "").replace(/[\d.]+/g, "N").slice(0, 70);
    m[k] = (m[k] || 0) + 1;
  }
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
};
console.log(`pipeline rivers: ${Object.keys(pipeline).length} · legacy rivers: ${stats.rivers}`);
console.log(`errors: ${errors.length} · warnings: ${warnings.length}`);
for (const e of errors.slice(0, 50)) console.log(`ERROR  ${e.where}: ${e.msg}`);

if (WRITE) {
  const rows = (list) => list.map((w) => `| ${w.where} | ${w.msg.replace(/\|/g, "/")} |`).join("\n");
  const cmp = compare
    .filter((c) => c.pipeline !== null)
    .map((c) => `| ${c.id} | ${c.legacy} | ${c.pipeline} | ${c.legacy ? Math.round((100 * c.pipeline) / c.legacy) + "%" : "–"} |`)
    .join("\n");
  const md = `# Data audit

Generated by \`node scripts/validate-data.mjs --write\` on ${new Date().toISOString().slice(0, 10)}.
Re-run after any data change. Do not edit by hand.

- Legacy \`data.js\`: ${stats.rivers} rivers, ${stats.drains} drains, ${stats.stations} stations, ${stats.villages} villages
- Pipeline output (\`data/rivers/\`): ${Object.keys(pipeline).length} rivers
- **Errors: ${errors.length}** (block CI) · **Warnings: ${warnings.length}** (reported only)

## Warnings by type

| Count | Type |
|---:|---|
${byKind(warnings).map(([k, n]) => `| ${n} | ${k} |`).join("\n")}

## Length: legacy vs pipeline (km inside Maharashtra)

Pipeline lengths come from the full OSM relation clipped to the state boundary.
Large differences point at incomplete legacy traces or a wrong Wikidata/OSM match.

| River | Legacy | Pipeline | Pipeline / legacy |
|---|---:|---:|---:|
${cmp}

## Errors

${errors.length ? "| Where | Problem |\n|---|---|\n" + rows(errors) : "None."}

## All warnings

| Where | Problem |
|---|---|
${rows(warnings)}
`;
  fs.writeFileSync(path.join(ROOT, "docs/data-audit.md"), md);
  console.log("wrote docs/data-audit.md");
}
process.exit(errors.length ? 1 : 0);
