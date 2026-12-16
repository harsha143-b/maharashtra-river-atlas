/**
 * MAHARASHTRA RIVER ATLAS — Decluttered Public Civic Web Platform
 * Three-Tier Progressive Disclosure:
 *   Tier 1: Statewide Atlas (All 10 Major Rivers of Maharashtra — calm, unobstructed)
 *   Tier 2: Single-River Deep Dive (Drains, Towns, Tributaries, MPCB NWMP Stations & Spine)
 *   Tier 3: 17x Satellite Mouth Inspector & Official RTI / MPCB Public Record Notice
 */

(function () {
  "use strict";

  const DATA = window.MH_RIVERS_DATA;
  const STORAGE_KEY = "mh_river_atlas_user_drains_v1";

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const state = {
    basemap: "atlas", // 'atlas' | 'satellite' | 'sentinel' | 'dark'
    selectedBasinId: "ALL", // 'ALL' | 'godavari' | 'krishna' | 'tapi' | 'konkan' | 'narmada'
    selectedRiverId: null, // null = Statewide / Basin View (Tier 1)
    riverSubTab: "drains", // 'drains' | 'towns' | 'tribs_pcb'
    stateFilter: "ALL", // 'ALL' | 'CRITICAL' | 'STRESSED' | 'CLEAN'
    drainFilter: "ALL", // 'ALL' | 'satellite_visible' | 'other_documentary'
    selectedItem: null, // { type: 'drain'|'village'|'trib'|'pcb', id: string }
    searchQuery: "",
    layers: {
      satDrains: true,
      otherDrains: true,
      tribs: true,
      pcb: true,
      placeLabels: true
    },
    pinMode: false,
    pendingPin: null,
    userDrains: loadUserDrains()
  };

  // Leaflet References
  let map;
  let tileLayers = {};
  let activeTileLayer = null;
  let placeOverlay = null;
  let stateRiversGroup = null;
  let activeRiverGroup = null;
  let tribsGroup = null;
  let nallaChannelsGroup = null;
  let villagesGroup = null;
  let drainsGroup = null;
  let pcbGroup = null;
  let highlightLine = null;
  let tempPin = null;

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function loadUserDrains() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveUserDrains() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.userDrains));
    } catch (_) {}
  }

  function getRiver(id) {
    return DATA.rivers.find((r) => r.id === id);
  }

  function getAllDrainsForRiver(riverId) {
    const r = getRiver(riverId);
    if (!r) return [];
    const custom = state.userDrains.filter((d) => d.riverId === riverId);
    return [...r.drains, ...custom].sort((a, b) => a.km - b.km);
  }

  function getAllDrainsStatewide() {
    return DATA.rivers.flatMap((r) => getAllDrainsForRiver(r.id));
  }

  function googleMapsSatUrl(lat, lng, z = 17) {
    return `https://www.google.com/maps/@${lat.toFixed(6)},${lng.toFixed(6)},${z}z/data=!3m1!1e3`;
  }

  function distSq(aLat, aLng, bLat, bLng) {
    const d1 = aLat - bLat;
    const d2 = aLng - bLng;
    return d1 * d1 + d2 * d2;
  }

  function findNearestRiverPoint(lat, lng) {
    let best = { river: DATA.rivers[0], pt: DATA.rivers[0].path[0], d: Infinity };
    for (const r of DATA.rivers) {
      for (const pt of r.path) {
        const d = distSq(lat, lng, pt[0], pt[1]);
        if (d < best.d) best = { river: r, pt, d };
      }
    }
    return best;
  }

  function slicePath(path, startKm, endKm) {
    const pts = [];
    for (let i = 0; i < path.length; i++) {
      const p = path[i];
      const next = path[i + 1];
      const prev = path[i - 1];
      const inside = p[2] >= startKm && p[2] <= endKm;
      const bStart = next && p[2] < startKm && next[2] > startKm;
      const bEnd = prev && p[2] > endKm && prev[2] < endKm;
      if (inside || bStart || bEnd) pts.push([p[0], p[1]]);
    }
    return pts;
  }

  function getNearestPcb(river, km) {
    if (!river.pcbStations || !river.pcbStations.length) return null;
    return river.pcbStations.reduce((best, s) =>
      Math.abs(s.km - km) < Math.abs(best.km - km) ? s : best
    );
  }

  // ---------------------------------------------------------------------------
  // Map Initialization
  // ---------------------------------------------------------------------------
  function initMap() {
    map = L.map("map", {
      center: [19.45, 75.85],
      zoom: 7,
      minZoom: 6,
      maxZoom: 18,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      zoomControl: false
    });

    L.control.scale({ position: "bottomleft", imperial: false, maxWidth: 130 }).addTo(map);

    tileLayers = {
      atlas: L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
        { attribution: "Basemap &copy; Esri · Hydrography &copy; OSM · Health: CPCB/MPCB", maxZoom: 16 }
      ),
      satellite: L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { attribution: "Satellite &copy; Esri World Imagery · Hydrography &copy; OSM · MPCB", maxZoom: 18 }
      ),
      sentinel: L.tileLayer(
        "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg",
        { attribution: "Sentinel-2 &copy; EOX / Copernicus · Hydrography &copy; OSM", maxZoom: 15 }
      ),
      dark: L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
        { attribution: "Basemap &copy; Esri Dark Gray · Hydrography &copy; OSM · MPCB", maxZoom: 16 }
      )
    };

    placeOverlay = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 18, opacity: 0.85, pane: "overlayPane" }
    );

    activeTileLayer = tileLayers.atlas.addTo(map);

    stateRiversGroup = L.layerGroup().addTo(map);
    tribsGroup = L.layerGroup().addTo(map);
    activeRiverGroup = L.layerGroup().addTo(map);
    nallaChannelsGroup = L.layerGroup().addTo(map);
    villagesGroup = L.layerGroup().addTo(map);
    drainsGroup = L.layerGroup().addTo(map);
    pcbGroup = L.layerGroup().addTo(map);

    map.on("click", (e) => {
      closeLayersPopover();
      if (state.pinMode) handlePinDrop(e.latlng.lat, e.latlng.lng);
    });

    // Respect shareable URL hash (#river=tapi etc.)
    const hashMatch = window.location.hash.match(/^#river=([a-z0-9_-]+)$/i);
    if (hashMatch && getRiver(hashMatch[1])) {
      openRiver(hashMatch[1], false);
    } else {
      enterStatewideView(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Tier 1: Statewide View (Clean, Uncluttered 10-River Map)
  // ---------------------------------------------------------------------------
  function enterStatewideView(animate = true, resetBasin = false) {
    state.selectedRiverId = null;
    state.selectedItem = null;
    state.drainFilter = "ALL";
    if (resetBasin) state.selectedBasinId = "ALL";
    if (window.location.hash) {
      history.replaceState(null, "", "#all");
    }

    document.body.classList.remove("has-spine");
    document.getElementById("riverSpineDock").classList.add("hidden");

    clearDetailLayers();
    renderStatewideRivers();
    renderStatewideCard();

    const panelOpen = !document.getElementById("explorerCard").classList.contains("collapsed");
    const activeBasin = DATA.basins.find((b) => b.id === state.selectedBasinId);
    const bounds = activeBasin ? L.latLngBounds(activeBasin.bounds) : L.latLngBounds([[15.7, 72.7], [22.05, 80.5]]);
    map.fitBounds(bounds, {
      paddingTopLeft: [panelOpen ? 375 : 30, 74],
      paddingBottomRight: [30, 56],
      animate
    });
  }

  function clearDetailLayers() {
    tribsGroup.clearLayers();
    activeRiverGroup.clearLayers();
    nallaChannelsGroup.clearLayers();
    villagesGroup.clearLayers();
    drainsGroup.clearLayers();
    pcbGroup.clearLayers();
    if (highlightLine) {
      map.removeLayer(highlightLine);
      highlightLine = null;
    }
  }

  function getRiverSegments(r) {
    if (Array.isArray(r.segments) && r.segments.length) return r.segments;
    return [r.path.map((p) => [p[0], p[1]])];
  }

  function renderStatewideRivers(hoveredRiverId = null) {
    stateRiversGroup.clearLayers();
    const basinMode = state.selectedBasinId !== "ALL";

    DATA.rivers.forEach((r) => {
      const segs = getRiverSegments(r);
      const isSelected = state.selectedRiverId === r.id;
      const isHovered = hoveredRiverId === r.id;
      const inActiveBasin = !basinMode || r.basin === state.selectedBasinId;
      const dimmed = (state.selectedRiverId && !isSelected) || (!state.selectedRiverId && !inActiveBasin);

      // Soft outer glow for major trunks or hovered river
      if (!dimmed && (r.isMajorTrunk || isHovered || basinMode)) {
        stateRiversGroup.addLayer(
          L.polyline(segs, {
            color: r.color,
            weight: isHovered ? 11 : r.isMajorTrunk ? 8 : 6,
            opacity: isHovered ? 0.3 : r.isMajorTrunk ? 0.16 : 0.12,
            lineCap: "round",
            interactive: false
          })
        );
      }

      // Main clickable river spine (MultiPolyline of 100% real OSM segments — zero teleport chords!)
      const baseW = r.isMajorTrunk ? 3.4 : basinMode ? 2.5 : 1.9;
      const core = L.polyline(segs, {
        color: dimmed ? "#94a3b8" : r.color,
        weight: isSelected ? 5 : isHovered ? 5 : dimmed ? 1.4 : baseW,
        opacity: dimmed ? 0.2 : r.isMajorTrunk || basinMode ? 0.92 : 0.78,
        lineCap: "round"
      });

      core.bindTooltip(
        `<strong>${esc(r.name)}</strong><br/><span style="font-size:11px;color:${r.priorityColor};font-weight:700">${esc(r.priorityLabel)}</span> &middot; <span style="font-size:10.5px;color:#475569">${esc(r.geometrySource || "OpenStreetMap")}</span>`,
        { sticky: true }
      );
      core.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        openRiver(r.id, true);
      });
      core.on("mouseover", () => {
        if (!state.selectedRiverId && !dimmed) core.setStyle({ weight: 5, opacity: 1 });
      });
      core.on("mouseout", () => {
        if (!state.selectedRiverId && !dimmed) core.setStyle({ weight: baseW, opacity: r.isMajorTrunk || basinMode ? 0.92 : 0.78 });
      });
      stateRiversGroup.addLayer(core);

      // Anti-clutter label rule: in All-State view show ONLY Primary Trunks; in Basin focus show Major Trunks + Priority I-II + hovered
      const showPill =
        !state.selectedRiverId &&
        inActiveBasin &&
        (isHovered || r.isMajorTrunk || (basinMode && (r.priorityRank === 1 || r.priorityRank === 2)));

      if (showPill) {
        const firstSeg = segs[0];
        const midPt = r.labelCoord || firstSeg[Math.floor(firstSeg.length / 2)];
        const pill = L.marker(midPt, {
          icon: L.divIcon({
            className: "",
            html: `<div class="state-river-pill" style="--r-color:${r.priorityColor};"><span class="srp-dot"></span>${esc(r.shortName)}</div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0]
          }),
          zIndexOffset: isHovered ? 900 : r.isMajorTrunk ? 500 : 380
        });
        pill.on("click", (ev) => {
          L.DomEvent.stopPropagation(ev);
          openRiver(r.id, true);
        });
        stateRiversGroup.addLayer(pill);
      }
    });
  }

  function renderStatewideCard() {
    const el = document.getElementById("cardContent");
    if (state.searchQuery.trim()) {
      renderSearchView(state.searchQuery.trim().toLowerCase());
      return;
    }

    const activeBasinObj = DATA.basins.find((b) => b.id === state.selectedBasinId);

    const filtered = DATA.rivers.filter((r) => {
      if (state.selectedBasinId !== "ALL" && r.basin !== state.selectedBasinId) return false;
      if (state.stateFilter === "CRITICAL") return r.priorityRank === 1 || r.priorityRank === 2;
      if (state.stateFilter === "STRESSED") return r.priorityRank >= 3;
      if (state.stateFilter === "CLEAN") return r.priorityRank === 0;
      return true;
    });

    el.innerHTML = `
      <span class="kicker">GOV OF MAHARASHTRA &middot; 100% REAL OSM (${DATA.meta.realOsmRiverCount || DATA.meta.totalRivers}/${DATA.meta.totalRivers})</span>
      <h1 class="card-title">All ${DATA.meta.totalRivers} Recognized Rivers</h1>
      <p class="card-lead">
        <strong>${DATA.meta.mpcbPollutedCount} MPCB/CPCB Polluted Stretches (P I–V)</strong> &amp;
        <strong>${DATA.meta.wrdBaselineCount} WRD Baseline Rivers</strong> — every river path traced from real OpenStreetMap hydrography.
      </p>

      <div class="basin-grid" role="group" aria-label="Filter by Official WRD River Basin">
        <button class="basin-pill ${state.selectedBasinId === "ALL" ? "active" : ""}" data-basin="ALL">All (${DATA.meta.totalRivers})</button>
        ${DATA.basins
          .map(
            (b) => `<button class="basin-pill ${state.selectedBasinId === b.id ? "active" : ""}" data-basin="${b.id}">${esc(b.shortName)} (${b.riverCount})</button>`
          )
          .join("")}
      </div>

      ${
        activeBasinObj
          ? `<div class="basin-summary"><strong>${esc(activeBasinObj.name)}</strong> (${esc(activeBasinObj.areaShare)}): ${esc(activeBasinObj.desc)}</div>`
          : ""
      }

      <div class="pill-filters" role="group" aria-label="Filter rivers by CPCB Priority">
        <button class="filter-pill ${state.stateFilter === "ALL" ? "active" : ""}" data-sf="ALL">All (${filtered.length})</button>
        <button class="filter-pill ${state.stateFilter === "CRITICAL" ? "active" : ""}" data-sf="CRITICAL">P I–II</button>
        <button class="filter-pill ${state.stateFilter === "STRESSED" ? "active" : ""}" data-sf="STRESSED">P III–V</button>
        <button class="filter-pill ${state.stateFilter === "CLEAN" ? "active" : ""}" data-sf="CLEAN">WRD Clean</button>
      </div>

      <div class="river-list">
        ${filtered
          .map((r) => {
            const drains = getAllDrainsForRiver(r.id);
            const satN = drains.filter((d) => d.mappingClass === "satellite_visible").length;
            const othN = drains.length - satN;
            return `
              <button class="river-card" data-open-river="${r.id}">
                <div class="rc-top">
                  <span class="rc-name">${esc(r.name)}</span>
                  <span class="health-badge" style="background:${r.priorityBg};color:${r.priorityColor};">${esc(r.priorityLabel)}</span>
                </div>
                <div class="rc-region">${esc(r.region)}</div>
                <div class="rc-meta">
                  <i class="dot-sat"></i> ${satN} sat-visible &middot; <i class="dot-other"></i> ${othN} other &middot; ${esc(r.basin.toUpperCase())} Basin
                </div>
              </button>
            `;
          })
          .join("")}
      </div>
    `;

    el.querySelectorAll("[data-basin]").forEach((b) =>
      b.addEventListener("click", () => {
        state.selectedBasinId = b.dataset.basin;
        enterStatewideView(true, false);
      })
    );
    el.querySelectorAll("[data-sf]").forEach((b) =>
      b.addEventListener("click", () => {
        state.stateFilter = b.dataset.sf;
        renderStatewideCard();
      })
    );
    el.querySelectorAll("[data-open-river]").forEach((b) => {
      b.addEventListener("click", () => openRiver(b.dataset.openRiver, true));
      b.addEventListener("mouseenter", () => renderStatewideRivers(b.dataset.openRiver));
      b.addEventListener("mouseleave", () => renderStatewideRivers(null));
    });
  }

  // ---------------------------------------------------------------------------
  // Tier 2: Single-River Deep Dive (Progressive Disclosure!)
  // ---------------------------------------------------------------------------
  function openRiver(riverId, animate = true) {
    const r = getRiver(riverId);
    if (!r) return;

    state.selectedRiverId = riverId;
    state.selectedItem = null;
    state.riverSubTab = "drains";
    state.drainFilter = "ALL";
    history.replaceState(null, "", `#river=${riverId}`);

    document.body.classList.add("has-spine");
    document.getElementById("riverSpineDock").classList.remove("hidden");
    ensureCardOpen();

    renderStatewideRivers();
    renderActiveRiverLayers(r);
    renderRiverCard(r);
    renderRiverSpine(r);

    const allPts = getRiverSegments(r).flat();
    const bounds = L.latLngBounds(allPts);
    const panelOpen = !document.getElementById("explorerCard").classList.contains("collapsed");
    map.fitBounds(bounds, {
      paddingTopLeft: [panelOpen ? 410 : 40, 86],
      paddingBottomRight: [48, 134],
      maxZoom: 11.5,
      animate
    });
  }

  function renderActiveRiverLayers(r) {
    clearDetailLayers();
    const segs = getRiverSegments(r);

    // Glowing active river + gentle animated current across real OSM MultiPolyline segments
    activeRiverGroup.addLayer(
      L.polyline(segs, { color: r.color, weight: 11, opacity: 0.24, lineCap: "round", interactive: false })
    );
    activeRiverGroup.addLayer(
      L.polyline(segs, { color: r.color, weight: 4.5, opacity: 0.95, lineCap: "round", interactive: false })
    );
    activeRiverGroup.addLayer(
      L.polyline(segs, { color: "#e0f2fe", weight: 1.8, opacity: 0.85, className: "river-current", interactive: false })
    );

    // 1) Tributaries
    if (state.layers.tribs && r.tributaries) {
      r.tributaries.forEach((t) => {
        const isSel = state.selectedItem?.type === "trib" && state.selectedItem.id === t.id;
        const col = isSel ? "#f59e0b" : t.bank === "North" ? "#0d9488" : "#6366f1";
        (t.segments || []).forEach((seg) => {
          const line = L.polyline(seg, { color: col, weight: isSel ? 4.5 : 2.3, opacity: isSel ? 1 : 0.72 });
          line.on("click", (ev) => {
            L.DomEvent.stopPropagation(ev);
            selectRiverItem("trib", t.id, true);
          });
          line.bindTooltip(`<strong>${esc(t.name)}</strong> (${esc(t.bank)} Bank · ${esc(t.length)})`, { sticky: true });
          tribsGroup.addLayer(line);
        });
        if (t.confluenceCoord) {
          const offLat = t.bank === "North" ? 0.055 : -0.055;
          const lbl = L.marker([t.confluenceCoord[0] + offLat, t.confluenceCoord[1]], {
            icon: L.divIcon({
              className: "",
              html: `<div class="map-trib-pill">${esc(t.name.replace(" River", ""))}</div>`,
              iconSize: [0, 0],
              iconAnchor: [0, 0]
            }),
            zIndexOffset: 300
          });
          lbl.on("click", (ev) => {
            L.DomEvent.stopPropagation(ev);
            selectRiverItem("trib", t.id, true);
          });
          tribsGroup.addLayer(lbl);
        }
      });
    }

    // 2) Towns & Villages (offset slightly above river so co-located MPCB shields sit cleanly below!)
    r.villages.forEach((v) => {
      const isSel = state.selectedItem?.type === "village" && state.selectedItem.id === v.id;
      const m = L.marker([v.lat, v.lng], {
        icon: L.divIcon({
          className: "",
          html: `<div class="map-village-label" style="${isSel ? "background:#0f172a;color:#fff;border-color:#0f172a;" : ""}">${esc(v.name.split("–")[0].trim())}</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 22]
        }),
        zIndexOffset: isSel ? 900 : 420
      });
      m.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        selectRiverItem("village", v.id, true);
      });
      villagesGroup.addLayer(m);
    });

    // 3) Drainage Entry Points (Solid = Satellite-Visible vs Hollow Dashed = Other/Field)
    const drains = getAllDrainsForRiver(r.id).filter((d) => {
      const isSat = d.mappingClass === "satellite_visible";
      if (isSat && !state.layers.satDrains) return false;
      if (!isSat && !state.layers.otherDrains) return false;
      if (state.drainFilter !== "ALL" && d.mappingClass !== state.drainFilter) return false;
      return true;
    });

    drains.forEach((d) => {
      const isSat = d.mappingClass === "satellite_visible";
      const isSel = state.selectedItem?.type === "drain" && state.selectedItem.id === d.id;

      // Actual satellite-traced nalla channel geometry
      if (isSat && Array.isArray(d.channelGeom) && d.channelGeom.length >= 2) {
        const ch = L.polyline(d.channelGeom, {
          color: isSel ? "#f59e0b" : "#e11d48",
          weight: isSel ? 4 : 2.2,
          opacity: isSel ? 1 : 0.78,
          dashArray: isSel ? null : "4 5"
        });
        ch.on("click", (ev) => {
          L.DomEvent.stopPropagation(ev);
          selectRiverItem("drain", d.id, false);
        });
        nallaChannelsGroup.addLayer(ch);
      }

      const marker = L.marker([d.lat, d.lng], {
        icon: L.divIcon({
          className: "",
          html: isSat
            ? `<div class="map-drain-sat ${isSel ? "selected" : ""}"></div>`
            : `<div class="map-drain-other ${isSel ? "selected" : ""}"></div>`,
          iconSize: [16, 16],
          iconAnchor: [8, 8]
        }),
        zIndexOffset: isSel ? 990 : isSat ? 650 : 560
      });

      marker.bindTooltip(
        `<div style="font-size:10px;font-weight:700;color:${isSat ? "#e11d48" : "#d97706"}">${isSat ? "● SATELLITE-VISIBLE" : "◌ OTHER / FIELD-VERIFY"}</div>
         <strong>${esc(d.name)}</strong><br/>
         <span style="font-size:11px;color:#475569">${esc(d.custodian)}</span>`,
        { direction: "top", offset: [0, -10] }
      );
      marker.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        selectRiverItem("drain", d.id, false);
      });
      drainsGroup.addLayer(marker);
    });

    // 4) Official MPCB / GPCB NWMP Stations (offset slightly below river to separate from town pills!)
    if (state.layers.pcb) {
      r.pcbStations.forEach((s) => {
        const isSel = state.selectedItem?.type === "pcb" && state.selectedItem.id === s.id;
        const m = L.marker([s.lat, s.lng], {
          icon: L.divIcon({
            className: "",
            html: `<div class="map-pcb-badge" style="--p-color:${s.color};${isSel ? `background:${s.color};` : ""}"><i class="dot-pcb" style="background:${s.color}"></i> ${esc(s.code)}</div>`,
            iconSize: [0, 0],
            iconAnchor: [0, -22]
          }),
          zIndexOffset: isSel ? 980 : 750
        });
        m.bindTooltip(
          `<strong>${esc(s.code)} · ${esc(s.name)}</strong><br/>DO: ${s.doMin}–${s.doMax} mg/L &middot; BOD: ${s.bodMin}–${s.bodMax} mg/L`,
          { direction: "top", offset: [0, -10] }
        );
        m.on("click", (ev) => {
          L.DomEvent.stopPropagation(ev);
          selectRiverItem("pcb", s.id, true);
        });
        pcbGroup.addLayer(m);
      });
    }
  }

  function renderRiverCard(r) {
    const el = document.getElementById("cardContent");
    const drains = getAllDrainsForRiver(r.id);
    const satCount = drains.filter((d) => d.mappingClass === "satellite_visible").length;
    const othCount = drains.length - satCount;

    let tabBody = "";

    if (state.riverSubTab === "drains") {
      const shown = drains.filter(
        (d) => state.drainFilter === "ALL" || d.mappingClass === state.drainFilter
      );
      const focusBanner = r.focusStretch
        ? `
          <div class="audit-callout">
            <h4>${esc(r.focusStretch.title)}</h4>
            <p>${esc(r.focusStretch.desc)}</p>
            <button class="audit-callout-btn" id="jumpFocusStretchBtn">Open Satellite Audit View &rarr;</button>
          </div>
        `
        : "";

      tabBody = `
        ${focusBanner}
        <div class="pill-filters" style="margin-top:0;margin-bottom:10px;">
          <button class="filter-pill ${state.drainFilter === "ALL" ? "active" : ""}" data-df="ALL">All (${drains.length})</button>
          <button class="filter-pill ${state.drainFilter === "satellite_visible" ? "active" : ""}" data-df="satellite_visible"><i class="dot-sat"></i> Sat (${satCount})</button>
          <button class="filter-pill ${state.drainFilter === "other_documentary" ? "active" : ""}" data-df="other_documentary"><i class="dot-other"></i> Other (${othCount})</button>
        </div>
        <div class="item-stack">
          ${shown
            .map((d) => {
              const isSat = d.mappingClass === "satellite_visible";
              return `
                <button class="item-btn ${isSat ? "" : "is-other"}" data-pick="drain:${d.id}">
                  <div class="ib-top">
                    <span class="ib-title"><i class="${isSat ? "dot-sat" : "dot-other"}"></i> ${esc(d.name)}</span>
                    <span class="ib-km">km ${d.km}</span>
                  </div>
                  <div class="ib-sub">${isSat ? "Satellite-Visible" : "Documentary / Field-Verify"} &middot; ${esc(d.custodian)}</div>
                </button>
              `;
            })
            .join("")}
        </div>
      `;
    } else if (state.riverSubTab === "towns") {
      tabBody = `
        <div class="item-stack">
          ${r.villages
            .map((v) => {
              const up = drains.filter((d) => d.km <= v.km).length;
              return `
                <button class="item-btn" data-pick="village:${v.id}">
                  <div class="ib-top">
                    <span class="ib-title">${esc(v.name)}</span>
                    <span class="ib-km">km ${v.km}</span>
                  </div>
                  <div class="ib-sub">${esc(v.district)} &middot; ${up} tracked drain${up === 1 ? "" : "s"} upstream</div>
                </button>
              `;
            })
            .join("")}
        </div>
      `;
    } else {
      tabBody = `
        <div class="section-head"><span>Official MPCB / PCB Stations</span><span>${r.pcbStations.length}</span></div>
        <div class="item-stack">
          ${r.pcbStations
            .map(
              (s) => `
            <button class="item-btn" data-pick="pcb:${s.id}" style="border-left:3.5px solid ${s.color};">
              <div class="ib-top">
                <span class="ib-title">${esc(s.code)} &middot; ${esc(s.name)}</span>
                <span class="ib-km">${esc(s.priority)}</span>
              </div>
              <div class="ib-sub">DO ${s.doMin}–${s.doMax} mg/L &middot; BOD ${s.bodMin}–${s.bodMax} mg/L (Bathing limit &le; 3.0)</div>
            </button>
          `
            )
            .join("")}
        </div>

        <div class="section-head"><span>Major Tributaries</span><span>${(r.tributaries || []).length}</span></div>
        <div class="item-stack">
          ${
            (r.tributaries || []).length
              ? r.tributaries
                  .map(
                    (t) => `
                <button class="item-btn" data-pick="trib:${t.id}">
                  <div class="ib-top">
                    <span class="ib-title"><i class="line-trib" style="background:${t.bank === "North" ? "#0d9488" : "#6366f1"}"></i> ${esc(t.name)}</span>
                    <span class="ib-km">${esc(t.length)}</span>
                  </div>
                  <div class="ib-sub">${esc(t.bank)} Bank &middot; Drains: ${esc(t.towns)}</div>
                </button>
              `
                  )
                  .join("")
              : `<p class="card-lead">Major basin tributaries listed under parent river corridor.</p>`
          }
        </div>
      `;
    }

    el.innerHTML = `
      <div class="top-nav-row">
        <button class="back-btn" id="backAllRiversBtn">&larr; All ${DATA.meta.totalRivers} Rivers</button>
        <button class="share-btn" id="shareRiverBtn">Share Link</button>
      </div>

      <span class="kicker">${esc(r.basin.toUpperCase())} BASIN &middot; ${esc(r.geometrySource || "OpenStreetMap")}</span>
      <h1 class="card-title">${esc(r.name)}</h1>

      <div class="verdict-box" style="border-left-color:${r.priorityColor};">
        <div class="verdict-title">${esc(r.publicVerdict)}</div>
        <div class="verdict-sub">${esc(r.summary)}</div>
      </div>

      <div class="sub-tabs" role="tablist">
        <button class="sub-tab ${state.riverSubTab === "drains" ? "active" : ""}" data-st="drains">Drains (${drains.length})</button>
        <button class="sub-tab ${state.riverSubTab === "towns" ? "active" : ""}" data-st="towns">Towns (${r.villages.length})</button>
        <button class="sub-tab ${state.riverSubTab === "tribs_pcb" ? "active" : ""}" data-st="tribs_pcb">Tribs &amp; PCB</button>
      </div>

      ${tabBody}
    `;

    document.getElementById("backAllRiversBtn").addEventListener("click", () => enterStatewideView(true));
    document.getElementById("shareRiverBtn").addEventListener("click", (e) => {
      const url = window.location.href;
      if (navigator.clipboard) navigator.clipboard.writeText(url);
      e.currentTarget.textContent = "Link Copied!";
      setTimeout(() => (e.currentTarget.textContent = "Share Link"), 1400);
    });

    el.querySelectorAll("[data-st]").forEach((b) =>
      b.addEventListener("click", () => {
        state.riverSubTab = b.dataset.st;
        renderRiverCard(r);
      })
    );
    el.querySelectorAll("[data-df]").forEach((b) =>
      b.addEventListener("click", () => {
        state.drainFilter = b.dataset.df;
        renderActiveRiverLayers(r);
        renderRiverCard(r);
        renderRiverSpine(r);
      })
    );
    const jumpBtn = document.getElementById("jumpFocusStretchBtn");
    if (jumpBtn && r.focusStretch) {
      jumpBtn.addEventListener("click", () => {
        setBasemap("satellite");
        const panelOpen = !document.getElementById("explorerCard").classList.contains("collapsed");
        map.fitBounds(L.latLngBounds(r.focusStretch.bounds), {
          paddingTopLeft: [panelOpen ? 375 : 30, 82],
          paddingBottomRight: [40, 128]
        });
      });
    }
    el.querySelectorAll("[data-pick]").forEach((b) => {
      b.addEventListener("click", () => {
        const [type, id] = b.dataset.pick.split(":");
        selectRiverItem(type, id, true);
      });
    });
  }

  function renderRiverSpine(r) {
    document.getElementById("spineTitle").textContent = `${r.name.toUpperCase()} SPINE (${r.lengthKm} KM)`;
    document.getElementById("spineSub").textContent = `${r.region} · Click any town, drain, or MPCB shield`;

    const track = document.getElementById("spineTrack");
    const total = r.lengthKm || 100;
    const minW = Math.max(920, r.villages.length * 105);
    track.style.minWidth = `${minW}px`;
    const pct = (km) => 3 + (Math.min(km, total) / total) * 94;

    const focusBand = r.focusStretch
      ? `<div class="spine-audit-band" style="left:${pct(r.focusStretch.startKm)}%;width:${Math.max(2, pct(r.focusStretch.endKm) - pct(r.focusStretch.startKm))}%;"></div>`
      : "";

    const drainsHtml = getAllDrainsForRiver(r.id)
      .map((d) => {
        const isSat = d.mappingClass === "satellite_visible";
        return `<button class="spine-node ${d.bank === "North" ? "north" : "south"} ${isSat ? "is-sat" : "is-other"}" style="left:${pct(d.km)}%" data-sp="drain:${d.id}" title="${esc(d.name)}"><span class="sp-dddot"></span></button>`;
      })
      .join("");

    const vHtml = r.villages
      .map(
        (v, idx) =>
          `<button class="spine-node ${idx % 2 === 0 ? "north" : "south"}" style="left:${pct(v.km)}%" data-sp="village:${v.id}" title="${esc(v.name)} (km ${v.km})"><span class="sp-vdot"></span><span class="sp-vlbl">${esc(v.name.split("–")[0].trim())}</span></button>`
      )
      .join("");

    const pHtml = r.pcbStations
      .map(
        (s) =>
          `<button class="spine-node" style="left:${pct(s.km)}%;z-index:10;" data-sp="pcb:${s.id}" title="MPCB ${esc(s.code)}: ${esc(s.name)}"><span class="sp-pcb" style="background:${s.color}"></span></button>`
      )
      .join("");

    track.innerHTML = `${focusBand}<div class="spine-bar"></div>${drainsHtml}${vHtml}${pHtml}`;

    track.querySelectorAll("[data-sp]").forEach((b) =>
      b.addEventListener("click", () => {
        const [type, id] = b.dataset.sp.split(":");
        selectRiverItem(type, id, true);
      })
    );
  }

  // ---------------------------------------------------------------------------
  // Tier 3: Specific Item Detail Cards (Drain / Village / Tributary / MPCB)
  // ---------------------------------------------------------------------------
  function selectRiverItem(type, id, fly = true) {
    const r = getRiver(state.selectedRiverId);
    if (!r) return;
    state.selectedItem = { type, id };
    ensureCardOpen();
    renderActiveRiverLayers(r);

    if (highlightLine) {
      map.removeLayer(highlightLine);
      highlightLine = null;
    }

    if (type === "drain") {
      const d = getAllDrainsForRiver(r.id).find((x) => x.id === id);
      if (!d) return;
      renderDrainDetail(r, d);
      const pts = slicePath(r.path, d.km, r.lengthKm);
      if (pts.length >= 2) {
        highlightLine = L.polyline(pts, { color: "#d97706", weight: 6, opacity: 0.9, interactive: false }).addTo(map);
      }
      if (fly) map.flyTo([d.lat, d.lng], Math.max(map.getZoom(), 13.5), { duration: 0.8 });
    } else if (type === "village") {
      const v = r.villages.find((x) => x.id === id);
      if (!v) return;
      renderVillageDetail(r, v);
      const pts = slicePath(r.path, 0, v.km);
      if (pts.length >= 2) {
        highlightLine = L.polyline(pts, { color: "#e11d48", weight: 6, opacity: 0.9, interactive: false }).addTo(map);
      }
      if (fly) map.flyTo([v.lat, v.lng], Math.max(map.getZoom(), 12), { duration: 0.8 });
    } else if (type === "trib") {
      const t = (r.tributaries || []).find((x) => x.id === id);
      if (!t) return;
      renderTribDetail(r, t);
      if (fly && t.segments && t.segments.length) {
        map.fitBounds(L.latLngBounds(t.segments.flat()), {
          paddingTopLeft: [375, 80],
          paddingBottomRight: [40, 128],
          maxZoom: 11.5
        });
      }
    } else if (type === "pcb") {
      const s = r.pcbStations.find((x) => x.id === id);
      if (!s) return;
      renderPcbDetail(r, s);
      if (fly) map.flyTo([s.lat, s.lng], Math.max(map.getZoom(), 12), { duration: 0.8 });
    }
  }

  function renderDrainDetail(r, d) {
    const el = document.getElementById("cardContent");
    const isSat = d.mappingClass === "satellite_visible";
    const nearPcb = getNearestPcb(r, d.km);

    el.innerHTML = `
      <div class="top-nav-row">
        <button class="back-btn" id="backToRiverBtn">&larr; Back to ${esc(r.shortName)}</button>
      </div>
      <span class="kicker">DRAINAGE ENTRY POINT &middot; KM ${d.km}</span>
      <h1 class="card-title">${esc(d.name)}</h1>

      <div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:6px;">
        <span class="health-badge" style="background:${isSat ? "#fff1f2" : "#fffbeb"};color:${isSat ? "#be123c" : "#b45309"};border:1px ${isSat ? "solid #fecdd3" : "dashed #fcd34d"};">
          <i class="${isSat ? "dot-sat" : "dot-other"}"></i>
          ${isSat ? "Satellite-Visible & Mapped Online" : "Other · Documentary / Field-Verify"}
        </span>
        <span class="health-badge" style="background:#f1f5f9;color:#334155;">${esc(d.status)}</span>
      </div>

      ${
        isSat
          ? `<button class="btn-primary btn-full" id="zoom17SatBtn">Inspect Exact Nalla Mouth (17x Satellite)</button>`
          : `<button class="btn-secondary btn-full" id="zoom15SatBtn">Inspect Stretch on Satellite Imagery</button>`
      }

      <div class="detail-section ${isSat ? "sat-accent" : "other-accent"}">
        <div class="ds-label">Named Legal Custodian (Who &amp; What)</div>
        <div class="ds-val">${esc(d.custodian)}</div>
        <div class="ds-note">${esc(d.sourceDetail)}</div>
      </div>

      <div class="detail-section brand-accent">
        <div class="ds-label">Mapping &amp; Verification Basis</div>
        <div class="ds-note">${esc(d.evidenceProxy)}</div>
        <div class="ds-note" style="font-family:var(--font-mono);font-size:10.5px;margin-top:6px;">
          GPS: ${d.lat.toFixed(5)}&deg;N, ${d.lng.toFixed(5)}&deg;E &middot; ${esc(d.bank)} Bank
        </div>
      </div>

      ${
        nearPcb
          ? `
        <div class="detail-section" style="border-left:3.5px solid ${nearPcb.color};cursor:pointer;" id="jumpNearPcb">
          <div class="ds-label">Nearest Official MPCB Station</div>
          <div class="ds-val">${esc(nearPcb.code)} &middot; ${esc(nearPcb.priority)}</div>
          <div class="ds-note">BOD ${nearPcb.bodMin}–${nearPcb.bodMax} mg/L &middot; DO ${nearPcb.doMin}–${nearPcb.doMax} mg/L (Inspect station &rarr;)</div>
        </div>
      `
          : ""
      }

      <div class="btn-row">
        <a class="btn-secondary" href="${googleMapsSatUrl(d.lat, d.lng, 17)}" target="_blank" rel="noopener">Google Maps Sat &#8599;</a>
        <button class="btn-primary" id="openRtiBtn">Draft RTI Notice</button>
      </div>
    `;

    document.getElementById("backToRiverBtn").addEventListener("click", () => {
      state.selectedItem = null;
      renderActiveRiverLayers(r);
      renderRiverCard(r);
    });

    const z17 = document.getElementById("zoom17SatBtn");
    if (z17) {
      z17.addEventListener("click", () => {
        setBasemap("satellite");
        map.flyTo([d.lat, d.lng], 17, { duration: 1.0 });
      });
    }
    const z15 = document.getElementById("zoom15SatBtn");
    if (z15) {
      z15.addEventListener("click", () => {
        setBasemap("satellite");
        map.flyTo([d.lat, d.lng], 15, { duration: 1.0 });
      });
    }
    if (nearPcb) {
      document.getElementById("jumpNearPcb").addEventListener("click", () => selectRiverItem("pcb", nearPcb.id, true));
    }
    document.getElementById("openRtiBtn").addEventListener("click", () => openRtiModal(r, d, nearPcb));
  }

  function renderVillageDetail(r, v) {
    const el = document.getElementById("cardContent");
    const up = getAllDrainsForRiver(r.id).filter((d) => d.km <= v.km).sort((a, b) => b.km - a.km);

    el.innerHTML = `
      <div class="top-nav-row">
        <button class="back-btn" id="backToRiverBtn">&larr; Back to ${esc(r.shortName)}</button>
      </div>
      <span class="kicker">RIVERSIDE SETTLEMENT &middot; KM ${v.km}</span>
      <h1 class="card-title">${esc(v.name)}</h1>
      <p class="card-lead">${esc(v.district)} District &middot; ${esc(v.story || "Key settlement along the river corridor.")}</p>

      <div class="detail-section sat-accent">
        <div class="ds-label">Upstream Exposure (Highlighted Red on Map)</div>
        <div class="ds-val">${up.length} tracked drainage entry point${up.length === 1 ? "" : "s"} upstream</div>
      </div>

      <div class="section-head"><span>Upstream Drains Flowing Here</span><span>${up.length}</span></div>
      <div class="item-stack">
        ${up
          .slice(0, 12)
          .map((d) => {
            const isSat = d.mappingClass === "satellite_visible";
            return `
              <button class="item-btn ${isSat ? "" : "is-other"}" data-pick-drain="${d.id}">
                <div class="ib-top">
                  <span class="ib-title"><i class="${isSat ? "dot-sat" : "dot-other"}"></i> ${esc(d.name)}</span>
                  <span class="ib-km">-${(v.km - d.km).toFixed(0)} km</span>
                </div>
                <div class="ib-sub">${esc(d.custodian)}</div>
              </button>
            `;
          })
          .join("")}
      </div>
    `;

    document.getElementById("backToRiverBtn").addEventListener("click", () => {
      state.selectedItem = null;
      renderActiveRiverLayers(r);
      renderRiverCard(r);
    });
    el.querySelectorAll("[data-pick-drain]").forEach((b) =>
      b.addEventListener("click", () => selectRiverItem("drain", b.dataset.pickDrain, true))
    );
  }

  function renderTribDetail(r, t) {
    const el = document.getElementById("cardContent");
    el.innerHTML = `
      <div class="top-nav-row">
        <button class="back-btn" id="backToRiverBtn">&larr; Back to ${esc(r.shortName)}</button>
      </div>
      <span class="kicker">${esc(r.shortName)} TRIBUTARY &middot; ${esc(t.bank)} BANK</span>
      <h1 class="card-title">${esc(t.name)}</h1>
      <p class="card-lead">${esc(t.desc)}</p>

      <div class="detail-section brand-accent">
        <div class="ds-label">Origin &amp; Length</div>
        <div class="ds-val">${esc(t.origin)} &middot; ${esc(t.length)}</div>
      </div>

      <div class="detail-section">
        <div class="ds-label">Towns &amp; Drainage Carried Into ${esc(r.shortName)}</div>
        <div class="ds-val">${esc(t.towns)}</div>
        <div class="ds-note">${esc(t.pcbNote || "")}</div>
      </div>

      ${
        t.confluenceCoord
          ? `<button class="btn-primary btn-full" id="zoomTribConfBtn">Inspect Confluence on Satellite (16x)</button>`
          : ""
      }
    `;

    document.getElementById("backToRiverBtn").addEventListener("click", () => {
      state.selectedItem = null;
      renderActiveRiverLayers(r);
      renderRiverCard(r);
    });
    const zb = document.getElementById("zoomTribConfBtn");
    if (zb && t.confluenceCoord) {
      zb.addEventListener("click", () => {
        setBasemap("satellite");
        map.flyTo(t.confluenceCoord, 16, { duration: 1.0 });
      });
    }
  }

  function renderPcbDetail(r, s) {
    const el = document.getElementById("cardContent");
    const doMinP = Math.min(100, (s.doMin / 12) * 100);
    const doMaxP = Math.min(100, (s.doMax / 12) * 100);
    const bodMinP = Math.min(100, (s.bodMin / 35) * 100);
    const bodMaxP = Math.min(100, (s.bodMax / 35) * 100);

    el.innerHTML = `
      <div class="top-nav-row">
        <button class="back-btn" id="backToRiverBtn">&larr; Back to ${esc(r.shortName)}</button>
      </div>
      <span class="kicker">${esc(s.agency)} &middot; STATION ${esc(s.code)}</span>
      <h1 class="card-title">${esc(s.name)}</h1>

      <div class="verdict-box" style="border-left-color:${s.color};">
        <div class="verdict-title">${esc(s.priority)} &middot; ${esc(s.compliance)}</div>
        <div class="verdict-sub">${esc(s.summary)}</div>
      </div>

      <div class="detail-section brand-accent">
        <div class="ds-label">Measured Ranges vs. CPCB Bathing Standard (Class B)</div>
        <div class="gauge-list">
          <div>
            <div class="g-head"><span>Dissolved Oxygen (DO)</span><strong>${s.doMin} – ${s.doMax} mg/L</strong></div>
            <div class="g-track">
              <div class="g-bar" style="left:${doMinP}%;width:${Math.max(4, doMaxP - doMinP)}%;background:${s.doMin < 5 ? "#d97706" : "#059669"};"></div>
              <div class="g-limit" style="left:${(5 / 12) * 100}%;" title="CPCB Class B Min: 5.0 mg/L"></div>
            </div>
            <div class="g-cap">Green line = Safe Bathing minimum (&ge; 5.0 mg/L)</div>
          </div>

          <div>
            <div class="g-head"><span>Biochemical Oxygen Demand (BOD)</span><strong>${s.bodMin} – ${s.bodMax} mg/L</strong></div>
            <div class="g-track">
              <div class="g-bar" style="left:${bodMinP}%;width:${Math.max(4, bodMaxP - bodMinP)}%;background:${s.color};"></div>
              <div class="g-limit" style="left:${(3 / 35) * 100}%;" title="CPCB Class B Limit: 3.0 mg/L"></div>
            </div>
            <div class="g-cap">Green line = Safe Bathing maximum (&le; 3.0 mg/L)</div>
          </div>

          <div>
            <div class="g-head"><span>pH &amp; Coliform</span><strong>pH ${s.phMin}–${s.phMax}</strong></div>
            <div class="g-cap">CPCB safe pH: 6.5–8.5 &middot; ${esc(s.fcNote)}</div>
          </div>
        </div>
      </div>

      <button class="btn-secondary btn-full" id="openStdFromPcbBtn">View All CPCB Class A–E Standards</button>
    `;

    document.getElementById("backToRiverBtn").addEventListener("click", () => {
      state.selectedItem = null;
      renderActiveRiverLayers(r);
      renderRiverCard(r);
    });
    document.getElementById("openStdFromPcbBtn").addEventListener("click", () => openStandardsModal());
  }

  // ---------------------------------------------------------------------------
  // Universal Omnibox Search
  // ---------------------------------------------------------------------------
  function renderSearchView(q) {
    const el = document.getElementById("cardContent");
    const rHits = DATA.rivers.filter((r) => `${r.name} ${r.region} ${r.priorityLabel}`.toLowerCase().includes(q));
    const dHits = getAllDrainsStatewide().filter((d) =>
      `${d.name} ${d.custodian} ${d.sourceDetail}`.toLowerCase().includes(q)
    );
    const pHits = DATA.rivers.flatMap((r) =>
      r.pcbStations
        .filter((s) => `${s.code} ${s.name} ${s.priority}`.toLowerCase().includes(q))
        .map((s) => ({ river: r, s }))
    );

    const total = rHits.length + dHits.length + pHits.length;
    el.innerHTML = `
      <span class="kicker">SEARCH ACROSS ALL ${DATA.meta.totalRivers} MH RIVERS</span>
      <h1 class="card-title">${total} result${total === 1 ? "" : "s"}</h1>
      ${total === 0 ? `<p class="card-lead">Try <em>Mithi, Kundalika, Vashishti, Tapi, Adavad, Godavari, Indrayani, Koyna, Kanhan, Narmada</em>.</p>` : ""}

      ${
        rHits.length
          ? `<div class="section-head"><span>Rivers</span><span>${rHits.length}</span></div>
             <div class="item-stack">${rHits
               .map(
                 (r) => `<button class="item-btn" data-sr-river="${r.id}"><div class="ib-top"><span class="ib-title">${esc(r.name)}</span><span class="ib-km">${esc(r.priorityLabel)}</span></div><div class="ib-sub">${esc(r.region)}</div></button>`
               )
               .join("")}</div>`
          : ""
      }
      ${
        dHits.length
          ? `<div class="section-head"><span>Drainage Entry Points</span><span>${dHits.length}</span></div>
             <div class="item-stack">${dHits
               .slice(0, 12)
               .map(
                 (d) => `<button class="item-btn" data-sr-drain="${d.riverId}:${d.id}"><div class="ib-top"><span class="ib-title"><i class="${d.mappingClass === "satellite_visible" ? "dot-sat" : "dot-other"}"></i> ${esc(d.name)}</span></div><div class="ib-sub">${esc(d.custodian)}</div></button>`
               )
               .join("")}</div>`
          : ""
      }
      ${
        pHits.length
          ? `<div class="section-head"><span>Official MPCB Stations</span><span>${pHits.length}</span></div>
             <div class="item-stack">${pHits
               .map(
                 ({ river, s }) => `<button class="item-btn" data-sr-pcb="${river.id}:${s.id}"><div class="ib-top"><span class="ib-title">${esc(s.code)} · ${esc(s.name)}</span><span class="ib-km">${esc(s.priority)}</span></div></button>`
               )
               .join("")}</div>`
          : ""
      }
    `;

    el.querySelectorAll("[data-sr-river]").forEach((b) =>
      b.addEventListener("click", () => {
        clearSearch();
        openRiver(b.dataset.srRiver, true);
      })
    );
    el.querySelectorAll("[data-sr-drain]").forEach((b) =>
      b.addEventListener("click", () => {
        const [rid, did] = b.dataset.srDrain.split(":");
        clearSearch();
        openRiver(rid, false);
        selectRiverItem("drain", did, true);
      })
    );
    el.querySelectorAll("[data-sr-pcb]").forEach((b) =>
      b.addEventListener("click", () => {
        const [rid, pid] = b.dataset.srPcb.split(":");
        clearSearch();
        openRiver(rid, false);
        selectRiverItem("pcb", pid, true);
      })
    );
  }

  function clearSearch() {
    state.searchQuery = "";
    document.getElementById("globalSearch").value = "";
  }

  // ---------------------------------------------------------------------------
  // Public Citizen Drain Reporting
  // ---------------------------------------------------------------------------
  function togglePinMode(force) {
    state.pinMode = typeof force === "boolean" ? force : !state.pinMode;
    document.body.classList.toggle("pin-mode", state.pinMode);
    document.getElementById("reportDrainBtn").classList.toggle("active", state.pinMode);
    document.getElementById("pinBanner").classList.toggle("hidden", !state.pinMode);
    if (!state.pinMode && tempPin) {
      map.removeLayer(tempPin);
      tempPin = null;
    }
  }

  function handlePinDrop(lat, lng) {
    const match = findNearestRiverPoint(lat, lng);
    state.pendingPin = {
      lat,
      lng,
      riverId: match.river.id,
      riverName: match.river.name,
      km: match.pt[2],
      bank: lat >= match.pt[0] ? "North" : "South"
    };
    if (tempPin) map.removeLayer(tempPin);
    tempPin = L.circleMarker([lat, lng], {
      radius: 8,
      color: "#ffffff",
      weight: 3,
      fillColor: "#e11d48",
      fillOpacity: 1
    }).addTo(map);

    togglePinMode(false);
    ensureCardOpen();

    const el = document.getElementById("cardContent");
    el.innerHTML = `
      <div class="top-nav-row"><button class="back-btn" id="cancelPinForm">&larr; Cancel</button></div>
      <span class="kicker">PUBLIC SUBMISSION &middot; ${esc(match.river.shortName)}</span>
      <h1 class="card-title">Report Drainage Point</h1>
      <p class="card-lead">Matched to <strong>${esc(match.river.name)}</strong> (km ${match.pt[2]}) &middot; <code>${lat.toFixed(5)}N, ${lng.toFixed(5)}E</code></p>

      <form id="citizenPinForm" class="field-form">
        <div>
          <label for="pName">Drain / Nalla Name *</label>
          <input id="pName" required placeholder="e.g., Panchavati East Ghat Culvert" />
        </div>
        <div>
          <label for="pClass">Visibility Classification</label>
          <select id="pClass">
            <option value="satellite_visible">● Satellite-Visible (Seen on Satellite Imagery)</option>
            <option value="other_documentary">◌ Other / Ground-Observed Subsurface Pipe</option>
          </select>
        </div>
        <div>
          <label for="pCust">Named Custodian (Municipality / Gram Panchayat / MIDC) *</label>
          <input id="pCust" required placeholder="e.g., Nashik Municipal Corporation" />
        </div>
        <div>
          <label for="pDesc">What Is Discharging? (Factual Note) *</label>
          <textarea id="pDesc" rows="2" required placeholder="e.g., Dry-weather untreated domestic sewage entering riverbank"></textarea>
        </div>
        <button type="submit" class="btn-primary btn-full">Save to Public Atlas (Local)</button>
      </form>
    `;

    document.getElementById("cancelPinForm").addEventListener("click", () => {
      if (tempPin) {
        map.removeLayer(tempPin);
        tempPin = null;
      }
      if (state.selectedRiverId) renderRiverCard(getRiver(state.selectedRiverId));
      else renderStatewideCard();
    });

    document.getElementById("citizenPinForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const mc = document.getElementById("pClass").value;
      const pin = state.pendingPin;
      const rec = {
        id: "user-" + Date.now(),
        riverId: pin.riverId,
        name: document.getElementById("pName").value.trim(),
        km: pin.km,
        lat: pin.lat,
        lng: pin.lng,
        bank: pin.bank,
        mappingClass: mc,
        status: mc === "satellite_visible" ? "Citizen Satellite-Pinned" : "Citizen Ground Tip",
        custodian: document.getElementById("pCust").value.trim(),
        sourceDetail: document.getElementById("pDesc").value.trim(),
        evidenceProxy: "Submitted by public visitor via Maharashtra River Atlas (pending documentary verification).",
        channelGeom: null
      };
      state.userDrains.push(rec);
      saveUserDrains();
      if (tempPin) {
        map.removeLayer(tempPin);
        tempPin = null;
      }
      openRiver(pin.riverId, false);
      selectRiverItem("drain", rec.id, true);
    });
  }

  // ---------------------------------------------------------------------------
  // Basemap Switcher, Modals & Export
  // ---------------------------------------------------------------------------
  function setBasemap(key) {
    state.basemap = key;
    document.body.classList.remove("basemap-atlas", "basemap-satellite", "basemap-sentinel", "basemap-dark");
    document.body.classList.add(`basemap-${key}`);
    document.querySelectorAll("[data-lens]").forEach((b) => b.classList.toggle("active", b.dataset.lens === key));

    if (activeTileLayer) map.removeLayer(activeTileLayer);
    activeTileLayer = tileLayers[key].addTo(map);
    syncPlaceOverlay();
  }

  function syncPlaceOverlay() {
    const want = state.layers.placeLabels && (state.basemap === "satellite" || state.basemap === "sentinel");
    if (want && !map.hasLayer(placeOverlay)) placeOverlay.addTo(map);
    if (!want && map.hasLayer(placeOverlay)) map.removeLayer(placeOverlay);
  }

  function closeLayersPopover() {
    document.getElementById("layersPopover").classList.add("hidden");
    document.getElementById("layersToggleBtn").classList.remove("open");
    document.getElementById("layersToggleBtn").setAttribute("aria-expanded", "false");
  }

  function ensureCardOpen() {
    const card = document.getElementById("explorerCard");
    if (card.classList.contains("collapsed")) {
      card.classList.remove("collapsed");
      document.body.classList.remove("card-collapsed");
      document.getElementById("collapseIcon").innerHTML = "&#8249;";
    }
  }

  function openStandardsModal() {
    const std = DATA.govStandards;
    document.getElementById("standardsBody").innerHTML = `
      <p class="prose">Official river health criteria established by the <strong>Central Pollution Control Board (CPCB)</strong> and enforced in Maharashtra by the <strong>Maharashtra Pollution Control Board (MPCB)</strong> under NWMP.</p>

      <div class="info-box">
        <h4>CPCB Designated Best Use (Classes A – E)</h4>
        <table class="std-table">
          <thead><tr><th>Class</th><th>Designated Use</th><th>DO (mg/L)</th><th>BOD (mg/L)</th><th>pH</th><th>Coliform (MPN/100mL)</th></tr></thead>
          <tbody>
            ${std.dbuClasses
              .map(
                (c) => `<tr><td><strong>${c.cls}</strong></td><td>${esc(c.use)}</td><td>${esc(c.do)}</td><td>${esc(c.bod)}</td><td>${esc(c.ph)}</td><td>${esc(c.coliform)}</td></tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>

      <div class="info-box">
        <h4>CPCB Polluted River Stretch Priority Ladder (Based on BOD)</h4>
        <table class="std-table">
          <thead><tr><th>Priority</th><th>BOD Range</th><th>Public Health Meaning</th></tr></thead>
          <tbody>
            ${std.priorityScale
              .map(
                (p) => `<tr><td><span class="health-badge" style="background:${p.color}18;color:${p.color};">${esc(p.level)}</span></td><td style="font-family:var(--font-mono);white-space:nowrap;">${esc(p.bod)}</td><td>${esc(p.severity)}</td></tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
    document.getElementById("standardsModal").classList.remove("hidden");
  }

  function openRtiModal(r, d, pcb) {
    const pcbLine = pcb
      ? `${pcb.code} (${pcb.name} — Published BOD: ${pcb.bodMin}–${pcb.bodMax} mg/L vs CPCB Class B limit <= 3.0 mg/L)`
      : "Nearest MPCB NWMP River Monitoring Station";
    document.getElementById("rtiText").value = `Subject: RTI / Public Record Inquiry — Drainage Entry Point into ${r.name}
Date: ${new Date().toISOString().slice(0, 10)}

To:
1. Public Information Officer, ${d.custodian}
2. Regional Officer, Maharashtra Pollution Control Board (MPCB)

Location Details:
- River: ${r.name} (${r.region}, approx. km ${d.km})
- Entry Point: ${d.name} (${d.mappingClass === "satellite_visible" ? "Satellite-Visible & Mapped Online" : "Documentary / Field-Verify Stretch"})
- GPS Coordinates: ${d.lat.toFixed(5)} N, ${d.lng.toFixed(5)} E (${d.bank} Bank)
- Nearest MPCB Station: ${pcbLine}

Information Requested Under RTI Act, 2005:
1. Please confirm the legal custodian responsible for maintaining and intercepting this drainage channel.
2. Is dry-weather flow from this outfall diverted to an operational STP/CETP? If untapped, please share the sanctioned interception project timeline and budget.
3. Please provide the most recent 12-month MPCB water quality readings (DO, BOD, pH, Fecal Coliform) for this river stretch relative to CPCB Class B Bathing standards.`;
    document.getElementById("rtiModal").classList.remove("hidden");
  }

  function downloadFile(name, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function exportGeoJson() {
    const fc = {
      type: "FeatureCollection",
      metadata: {
        portal: "Maharashtra River Atlas — Top 10 Rivers",
        exportedAt: new Date().toISOString()
      },
      features: getAllDrainsStatewide().map((d) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [d.lng, d.lat] },
        properties: {
          riverId: d.riverId,
          name: d.name,
          mappingClass: d.mappingClass,
          km: d.km,
          bank: d.bank,
          custodian: d.custodian,
          status: d.status,
          sourceDetail: d.sourceDetail
        }
      }))
    };
    downloadFile("maharashtra-top10-rivers-drains.geojson", JSON.stringify(fc, null, 2), "application/geo+json");
  }

  function exportCsv() {
    const headers = ["river_id", "name", "mapping_class", "km", "bank", "lat", "lng", "custodian", "status", "source_detail"];
    const q = (v) => `"${String(v || "").replace(/"/g, '""')}"`;
    const rows = getAllDrainsStatewide().map((d) =>
      [d.riverId, d.name, d.mappingClass, d.km, d.bank, d.lat, d.lng, d.custodian, d.status, d.sourceDetail].map(q).join(",")
    );
    downloadFile("maharashtra-top10-rivers-drains.csv", [headers.join(","), ...rows].join("\n"), "text/csv;charset=utf-8");
  }

  // ---------------------------------------------------------------------------
  // Event Binding
  // ---------------------------------------------------------------------------
  function bindEvents() {
    document.getElementById("brandHomeLink").addEventListener("click", (e) => {
      e.preventDefault();
      clearSearch();
      enterStatewideView(true, true);
    });

    // Explorer Collapse
    document.getElementById("collapseCardBtn").addEventListener("click", () => {
      const card = document.getElementById("explorerCard");
      const collapsed = card.classList.toggle("collapsed");
      document.body.classList.toggle("card-collapsed", collapsed);
      document.getElementById("collapseIcon").innerHTML = collapsed ? "&#8250;" : "&#8249;";
    });

    // Map & Layers Popover
    document.getElementById("layersToggleBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const pop = document.getElementById("layersPopover");
      const opening = pop.classList.toggle("hidden") === false;
      e.currentTarget.classList.toggle("open", opening);
      e.currentTarget.setAttribute("aria-expanded", String(opening));
    });

    document.querySelectorAll("[data-lens]").forEach((b) =>
      b.addEventListener("click", () => setBasemap(b.dataset.lens))
    );

    const wireLayerChk = (id, key) => {
      document.getElementById(id).addEventListener("change", (e) => {
        state.layers[key] = e.target.checked;
        if (key === "placeLabels") syncPlaceOverlay();
        else if (state.selectedRiverId) renderActiveRiverLayers(getRiver(state.selectedRiverId));
      });
    };
    wireLayerChk("chkSatDrains", "satDrains");
    wireLayerChk("chkOtherDrains", "otherDrains");
    wireLayerChk("chkTribs", "tribs");
    wireLayerChk("chkPcb", "pcb");
    wireLayerChk("chkPlaceLabels", "placeLabels");

    // Zoom & Reset
    document.getElementById("zoomInBtn").addEventListener("click", () => map.zoomIn());
    document.getElementById("zoomOutBtn").addEventListener("click", () => map.zoomOut());
    document.getElementById("resetStateBtn").addEventListener("click", () => enterStatewideView(true, true));

    // Top Nav Actions
    document.getElementById("standardsNavBtn").addEventListener("click", openStandardsModal);
    document.getElementById("aboutNavBtn").addEventListener("click", () =>
      document.getElementById("aboutModal").classList.remove("hidden")
    );
    document.getElementById("exportNavBtn").addEventListener("click", () =>
      document.getElementById("exportModal").classList.remove("hidden")
    );
    document.getElementById("reportDrainBtn").addEventListener("click", () => togglePinMode());
    document.getElementById("cancelPinModeBtn").addEventListener("click", () => togglePinMode(false));

    // Omnibox Search + Keyboard Shortcuts
    const searchEl = document.getElementById("globalSearch");
    searchEl.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      ensureCardOpen();
      if (state.searchQuery.trim()) renderSearchView(state.searchQuery.trim().toLowerCase());
      else if (state.selectedRiverId) renderRiverCard(getRiver(state.selectedRiverId));
      else renderStatewideCard();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") {
        e.preventDefault();
        searchEl.focus();
      } else if (e.key === "Escape") {
        closeLayersPopover();
        togglePinMode(false);
        document.querySelectorAll(".modal-backdrop").forEach((m) => m.classList.add("hidden"));
      }
    });

    // Modals Close, RTI Copy & Export
    document.querySelectorAll("[data-close-modal]").forEach((b) =>
      b.addEventListener("click", () => document.getElementById(b.dataset.closeModal).classList.add("hidden"))
    );
    document.querySelectorAll(".modal-backdrop").forEach((bd) =>
      bd.addEventListener("click", (e) => {
        if (e.target === bd) bd.classList.add("hidden");
      })
    );
    document.getElementById("copyRtiBtn").addEventListener("click", (e) => {
      const txt = document.getElementById("rtiText").value;
      if (navigator.clipboard) navigator.clipboard.writeText(txt);
      e.currentTarget.textContent = "Copied!";
      setTimeout(() => (e.currentTarget.textContent = "Copy Notice Text"), 1400);
    });
    document.getElementById("downloadGeoJsonBtn").addEventListener("click", exportGeoJson);
    document.getElementById("downloadCsvBtn").addEventListener("click", exportCsv);
    document.getElementById("clearUserPinsBtn").addEventListener("click", () => {
      state.userDrains = [];
      saveUserDrains();
      if (state.selectedRiverId) {
        const r = getRiver(state.selectedRiverId);
        renderActiveRiverLayers(r);
        renderRiverCard(r);
      } else {
        renderStatewideCard();
      }
      document.getElementById("exportModal").classList.add("hidden");
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (typeof L === "undefined") {
      document.getElementById("map").innerHTML =
        '<div style="padding:120px 24px;text-align:center;"><h2>Leaflet could not load</h2><p>Connect to the internet to load free basemaps.</p></div>';
      return;
    }
    initMap();
    bindEvents();
  });
})();
