import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// Vikram's hazard-avoidance could divert laterally up to ~150 m during descent (reported for Chandrayaan-3).
const DIVERT_M = 150;

// Scan theater: outlines stream in 50 at a time, the hazard overlay ramps in with them,
// then the ranked safe sites are marked one by one. Timings tuned so a full pass reads as a scan.
const LABEL_BATCH = 50; // outlines added per tick
const LABEL_MS = 40; // tick interval -> ~12.6 s for 15,761 outlines
const SITE_MS = 650; // pause between safe-site marks
const SITE_STEPS = 6; // 5 ranked landing sites, then the Vikram touchdown reference

const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
// image pixel (x, y) -> Leaflet CRS.Simple latlng
const ll = (x, y) => L.latLng(-y, x);
// Leaflet 1.9 has addLayer (singular); feed arrays through it in batches.
const addLayers = (group, layers) => layers.forEach((layer) => group.addLayer(layer));

export default function MapView({ scene, boulders, hazard, layers, minConf, picked, onPick }) {
  const host = useRef(null);
  const map = useRef(null);
  const ov = useRef(null); // hazard overlay instance (created on hazard change, opacity follows the scan)
  const draw = useRef({ polys: [], shown: 0, group: null }); // built outlines + what is currently on the map

  const [scan, setScan] = useState({ labels: 0, sites: 0, stage: "idle" });
  // a NEW detection array restarts the scan theater (React's adjust-state-during-render pattern)
  const [prevB, setPrevB] = useState(boulders);
  if (boulders !== prevB) {
    setPrevB(boulders);
    setScan({ labels: 0, sites: 0, stage: boulders ? "labels" : "idle" });
  }

  // map + base image, once per scene
  useEffect(() => {
    if (!scene) return undefined;
    // CRS.Simple has 1 unit = 1 image px; distance() in metres makes the scale bar honest
    const crs = L.extend({}, L.CRS.Simple, {
      distance: (a, b) => Math.hypot(a.lat - b.lat, a.lng - b.lng) * scene.pixel_m,
    });
    const m = L.map(host.current, {
      crs, minZoom: -5, maxZoom: 3, zoomSnap: 0.25, attributionControl: true,
      preferCanvas: true, keyboard: true,
    });
    const bounds = L.latLngBounds(ll(0, scene.height), ll(scene.width, 0));
    L.imageOverlay(`/api/scenes/${scene.name}/image.png`, bounds, {
      alt: `Orbital image of ${scene.title}`,
      attribution: scene.credit || "",
    }).addTo(m);
    m.fitBounds(bounds);
    m.setMaxBounds(bounds.pad(0.25));
    m.on("click", (e) => {
      const x = e.latlng.lng, y = -e.latlng.lat;
      if (x >= 0 && y >= 0 && x < scene.width && y < scene.height) onPick({ x, y });
    });
    L.control.scale({ imperial: false, maxWidth: 140 }).addTo(m);
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
    // onPick is stable (useCallback in App)
  }, [scene, onPick]);

  // scan theater: labels stream in batches, then the safe sites are marked one by one
  useEffect(() => {
    if (!boulders) return undefined;
    if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setScan({ labels: boulders.length, sites: SITE_STEPS, stage: "done" });
      return undefined;
    }
    let siteTimer = null;
    let labels = 0;
    const labelTimer = setInterval(() => {
      labels = Math.min(boulders.length, labels + LABEL_BATCH);
      setScan((s) => ({ ...s, labels, stage: labels >= boulders.length ? "sites" : "labels" }));
      if (labels >= boulders.length) {
        clearInterval(labelTimer);
        let step = 0;
        siteTimer = setInterval(() => {
          step += 1;
          setScan((s) => ({ ...s, sites: step, stage: step >= SITE_STEPS ? "done" : "sites" }));
          if (step >= SITE_STEPS) clearInterval(siteTimer);
        }, SITE_MS);
      }
    }, LABEL_MS);
    return () => {
      clearInterval(labelTimer);
      if (siteTimer) clearInterval(siteTimer);
    };
    // deliberately NOT depending on layers/minConf: toggling a layer or nudging a slider
    // must not restart the scan, only the redraw below reacts to those
  }, [boulders]);

  // hazard overlay instance (recreated only when the hazard result itself changes)
  useEffect(() => {
    const m = map.current;
    if (!m || !scene) return undefined;
    if (!hazard || !layers.hazard) {
      ov.current = null;
      return undefined;
    }
    const bounds = L.latLngBounds(ll(0, scene.height), ll(scene.width, 0));
    const o = L.imageOverlay(hazard.overlay, bounds, { opacity: 1, className: "hazard-overlay",
      alt: "Hazard classes: safe, caution, unsafe" }).addTo(m);
    ov.current = o;
    return () => {
      o.remove();
      if (ov.current === o) ov.current = null;
    };
  }, [scene, hazard, layers.hazard]);

  // ...and its opacity ramps with the label reveal so colors and outlines arrive together
  useEffect(() => {
    const o = ov.current;
    if (!o) return;
    const total = boulders?.length || 0;
    o.setOpacity(scan.stage === "labels" && total > 0 ? scan.labels / total : 1);
  }, [scan.labels, scan.stage, hazard, layers.hazard, boulders]);

  // boulder outlines: built once per detection/settings change, added to the map in batches by the effect below
  useEffect(() => {
    const d = draw.current;
    d.group?.remove();
    d.group = null;
    d.polys = [];
    d.shown = 0;
    const m = map.current;
    if (!m || !boulders || !layers.boulders) return undefined;
    const renderer = L.canvas({ padding: 0.3 });
    const strong = token("--lav"), weak = token("--muted");
    const g = L.layerGroup().addTo(m);
    const polys = boulders.map((b) => {
      const counted = b.confidence >= minConf;
      return L.polygon(b.polygon.map(([x, y]) => ll(x, y)), {
        renderer, color: counted ? strong : weak, weight: counted ? 1.4 : 1, opacity: counted ? 0.95 : 0.6,
        fill: false, bubblingMouseEvents: false,
      }).on("click", () => onPick({ x: b.x, y: b.y, boulder: b }));
    });
    // sync to whatever the theater has revealed so far (mid-scan slider nudges don't restart it)
    const shown = Math.min(scan.labels, polys.length);
    if (shown > 0) addLayers(g, polys.slice(0, shown));
    d.polys = polys;
    d.group = g;
    d.shown = shown;
    return () => {
      g.remove();
      if (d.group === g) {
        d.group = null;
        d.polys = [];
        d.shown = 0;
      }
    };
    // scan.labels is read, not a dep: this rebuilds only when the detection/settings change,
    // on that render scan.labels is the current value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boulders, layers.boulders, minConf, onPick]);

  // incremental batch adder: the only thing that runs on every theater tick
  useEffect(() => {
    const d = draw.current;
    if (!d.group) return;
    if (scan.labels > d.shown) {
      addLayers(d.group, d.polys.slice(d.shown, scan.labels));
      d.shown = scan.labels;
    } else if (scan.labels < d.shown) {
      d.group.clearLayers();
      if (scan.labels > 0) addLayers(d.group, d.polys.slice(0, scan.labels));
      d.shown = scan.labels;
    }
  }, [scan.labels]);

  // landing sites, reference points, divert range, picked point — sites revealed one at a time
  useEffect(() => {
    const m = map.current;
    if (!m || !scene) return undefined;
    const g = L.layerGroup();
    const good = token("--good"), fg = token("--fg"), peach = token("--peach");
    if (hazard && layers.sites) {
      const n = Math.min(scan.sites, hazard.sites.length);
      for (const s of hazard.sites.slice(0, n)) {
        L.circle(ll(s.x, s.y), { radius: s.clearance_m / scene.pixel_m, color: good, weight: 1.5, fill: false, dashArray: "4 4" }).addTo(g);
        L.marker(ll(s.x, s.y), {
          icon: L.divIcon({ className: "site-pin", html: `<span>${s.rank}</span>`, iconSize: [22, 22] }),
          title: `Landing site ${s.rank}: ${s.clearance_m} m clear`, keyboard: true,
        }).on("click", () => onPick({ x: s.x, y: s.y })).addTo(g);
      }
      // the Vikram reference point lands last, once the ranked sites are all marked
      if (scan.sites > hazard.sites.length) {
        for (const p of scene.points || []) {
          L.circle(ll(p.x, p.y), { radius: DIVERT_M / scene.pixel_m, color: fg, weight: 1, opacity: 0.55, fill: false }).addTo(g);
          L.marker(ll(p.x, p.y), {
            icon: L.divIcon({ className: "touchdown-pin", html: "<span>✕</span>", iconSize: [18, 18] }),
            title: p.name, keyboard: true,
          }).on("click", () => onPick({ x: p.x, y: p.y })).addTo(g);
        }
      }
    }
    if (picked) {
      L.circleMarker(ll(picked.x, picked.y), { radius: 7, color: peach, weight: 2, fill: false }).addTo(g);
    }
    g.addTo(m);
    return () => g.remove();
  }, [scene, hazard, layers.sites, picked, onPick, scan.sites]);

  const chip = scan.stage === "labels"
    ? `SCANNING · LABELING ${scan.labels} / ${boulders.length}`
    : scan.stage === "sites" && scan.sites > 0
      ? `MARKING SAFE SITES ${Math.min(scan.sites, 5)} / 5`
      : null;

  return (
    <>
      {chip && <div className="map-busy" role="status">{chip}</div>}
      <div ref={host} className="map" role="application" aria-label="Zoomable map of the scene. Click a point to inspect it." />
    </>
  );
}
