import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, DEFAULT_PARAMS } from "./api.js";
import MapView from "./MapView.jsx";
import SfdChart from "./SfdChart.jsx";
import Evidence from "./Evidence.jsx";
import Flyover from "./Flyover.jsx";

const CLASS_STATE = { safe: "live", caution: "caution", unsafe: "cut" };
const FIELDS = [
  { key: "lander_diameter_m", label: "Lander footprint (m)", step: 0.5, min: 1, max: 30, hint: "Assumed footprint incl. legs" },
  { key: "margin_m", label: "Safety margin (m)", step: 1, min: 0, max: 100, hint: "Touchdown dispersion buffer" },
  { key: "slope_caution_deg", label: "Slope caution (°)", step: 0.5, min: 1, max: 40 },
  { key: "slope_unsafe_deg", label: "Slope unsafe (°)", step: 0.5, min: 1, max: 45, hint: "Chandrayaan-2 criterion: < 15°" },
  { key: "boulder_min_m", label: "Boulder tolerance (m)", step: 0.1, min: 0, max: 20, hint: "Chandrayaan-2 criterion: < 0.5 m" },
  { key: "min_confidence", label: "Min confidence", step: 0.05, min: 0.05, max: 0.95, hint: "Below this a detection only raises caution" },
];

function UploadPanel({ onAdded }) {
  const [file, setFile] = useState(null);
  const [pixelM, setPixelM] = useState("0.5");
  const [title, setTitle] = useState("");
  const [state, setState] = useState({ busy: false, error: "" });
  const scale = Number(pixelM);
  const scaleOk = scale > 0.05 && scale <= 10;

  const submit = async (e) => {
    e.preventDefault();
    if (!file || !scaleOk) return;
    setState({ busy: true, error: "" });
    try {
      onAdded(await api.upload(file, scale, title || file.name));
      setState({ busy: false, error: "" });
    } catch (err) {
      setState({ busy: false, error: err.message });
    }
  };

  return (
    <form className="panel" onSubmit={submit}>
      <div className="phead"><h2>Your image</h2><span className="eyebrow">any lunar orbital image</span>
        <span className="tls-chip" title="Uploads have no DTM, so the hazard map uses boulders only, not slope.">⊘ no slope data</span></div>
      <div className="pbody limits">
        <div className="field"><label htmlFor="up-file">Image (PNG, JPG, TIFF)</label>
          <input id="up-file" type="file" accept=".png,.jpg,.jpeg,.tif,.tiff" onChange={(e) => setFile(e.target.files?.[0] || null)} /></div>
        <div className="field"><label htmlFor="up-scale">Pixel size (m/px)</label>
          <input id="up-scale" type="number" step="0.05" min="0.05" max="10" inputMode="decimal" value={pixelM}
            aria-invalid={!scaleOk} aria-describedby="up-scale-hint" onChange={(e) => setPixelM(e.target.value)} />
          <span className="hint-line" id="up-scale-hint">{scaleOk ? "From the image's label (LROC NAC: about 0.5-1.5)" : "Enter a value between 0.05 and 10"}</span></div>
        <div className="field"><label htmlFor="up-title">Name (optional)</label>
          <input id="up-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></div>
        {state.error && <div className="banner-error" role="alert">⚠ Upload failed: {state.error}</div>}
        <button className="btn-ghost" type="submit" disabled={!file || !scaleOk || state.busy}>{state.busy ? "Uploading…" : "Add and analyse"}</button>
      </div>
    </form>
  );
}

const pct = (v) => `${(v * 100).toFixed(1)}%`;
const coord = (lat, lon) => (lat == null ? "no georeference" : `${Math.abs(lat).toFixed(4)}°${lat < 0 ? "S" : "N"} ${Math.abs(lon).toFixed(4)}°${lon < 0 ? "W" : "E"}`);

// ?scan=1 forces a fresh detection run on page load instead of the cached result,
// so the whole pipeline (image -> outlines -> hazard classes) visibly runs end to end.
const FORCE_SCAN = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("scan");

export default function App() {
  const [tab, setTab] = useState("map");
  const [scenes, setScenes] = useState([]);
  const [sceneName, setSceneName] = useState(null);
  const [model, setModel] = useState(null);
  const [det, setDet] = useState(null);
  const [params, setParams] = useState(DEFAULT_PARAMS);
  const [hazard, setHazard] = useState(null);
  const [layers, setLayers] = useState({ hazard: true, boulders: true, sites: true });
  const [picked, setPicked] = useState(null);
  const [inspect, setInspect] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [log, setLog] = useState("› ready");
  const [quickScale, setQuickScale] = useState("0.5");
  const fileInput = useRef(null);
  const reqId = useRef(0);

  const scene = useMemo(() => scenes.find((s) => s.name === sceneName) || null, [scenes, sceneName]);
  const paramsValid = params.slope_caution_deg <= params.slope_unsafe_deg;

  useEffect(() => {
    Promise.all([api.scenes(), api.model()])
      .then(([s, m]) => {
        setScenes(s);
        setModel(m);
        setSceneName((cur) => cur || s[0]?.name || null);
      })
      .catch((e) => setError(`Could not reach the API: ${e.message}`));
  }, []);

  // detection is cached on the server; ask once per scene
  const runDetect = useCallback(async (rerun = false) => {
    if (!sceneName) return;
    setBusy("Detecting boulders"); setError("");
    const t0 = performance.now();
    try {
      const d = await api.detect(sceneName, rerun);
      setDet(d);
      setLog(`› detect ${sceneName}: ${d.boulders.length} outlines in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    } catch (e) {
      setError(`Detection failed: ${e.message}`);
      setLog(`⚠ detect ${sceneName} failed`);
    } finally {
      setBusy("");
    }
  }, [sceneName]);

  useEffect(() => {
    setDet(null); setHazard(null); setPicked(null); setInspect(null);
    if (sceneName) runDetect(FORCE_SCAN);
  }, [sceneName, runDetect]);

  // hazard map follows the parameters (debounced)
  useEffect(() => {
    if (!det || !sceneName || !paramsValid) return undefined;
    const id = ++reqId.current;
    const t = setTimeout(async () => {
      try {
        const h = await api.hazard(sceneName, params);
        if (id === reqId.current) { setHazard(h); setLog(`› hazard map ${h.key}: ${pct(h.share.safe)} safe`); }
      } catch (e) {
        if (id === reqId.current) setError(`Hazard map failed: ${e.message}`);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [det, sceneName, params, paramsValid]);

  const onPick = useCallback((p) => setPicked(p), []);
  useEffect(() => {
    if (!picked || !hazard || !sceneName) return;
    api.inspect(sceneName, params, picked.x.toFixed(1), picked.y.toFixed(1))
      .then(setInspect)
      .catch((e) => setInspect({ error: e.message }));
    // params change -> hazard changes -> re-inspect
  }, [picked, hazard]); // eslint-disable-line react-hooks/exhaustive-deps

  // Add local images from the top bar: every file is uploaded as a new scene, then the
  // scene change above runs the detector and rebuilds the hazard map live.
  const addImages = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = ""; // allow re-selecting the same files
    const scale = Number(quickScale);
    if (!files.length) return;
    if (!(scale > 0.05 && scale <= 10)) {
      setError("Pixel size must be between 0.05 and 10 m/px.");
      return;
    }
    setError("");
    const added = [];
    try {
      for (const [i, file] of files.entries()) {
        setBusy(`Uploading ${i + 1}/${files.length} · ${file.name}`);
        added.push(await api.upload(file, scale, file.name));
      }
      setScenes((prev) => [...added, ...prev.filter((s) => !added.some((a) => a.name === s.name))]);
      setSceneName(added[0].name);
      setTab("map");
      setLog(`› added ${added.length} image${added.length === 1 ? "" : "s"}; detecting boulders…`);
    } catch (err) {
      setError(`Upload failed: ${err.message}`);
    } finally {
      setBusy("");
    }
  };

  const touchdown = hazard?.points?.[0];
  const counted = det ? det.boulders.filter((b) => b.confidence >= params.min_confidence).length : 0;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">LUNAR <b>HAZARD</b> MAPPER</span>
          <span className="tag">Boulders · slope · safe landing sites</span>
        </div>
        <div className="ctx">
          <div className="cell"><span className="k">Scene</span><span className="v">{scene ? scene.title : "—"}</span></div>
          <div className="cell"><span className="k">Resolution</span><span className="v">{scene ? `${scene.pixel_m.toFixed(2)} m/px` : "—"}</span></div>
          <div className="cell"><span className="k">Detector</span><span className="v">{model?.weights || "—"}</span></div>
        </div>
        <div className="quick-add">
          <input id="quick-scale" className="quick-scale" type="number" inputMode="decimal"
            min="0.05" max="10" step="0.05" value={quickScale} aria-label="Pixel size in metres per pixel for added images"
            onChange={(e) => setQuickScale(e.target.value)} />
          <span className="unit">m/px</span>
          <input ref={fileInput} className="sr-only" type="file" multiple
            accept=".png,.jpg,.jpeg,.tif,.tiff" aria-label="Select lunar images from your device" onChange={addImages} />
          <button className="btn btn-add-images" type="button" onClick={() => fileInput.current?.click()} disabled={!!busy}
            title={busy || "Select one or more PNG, JPG or TIFF images from your device"}>
            Add your images
          </button>
        </div>
        <div className="spacer" />
        <div className={`status-chip${model?.available ? " ok" : ""}`} role="status">
          <span className="dot" /><span>{model ? (model.available ? "Model loaded" : "No model weights") : "Connecting"}</span>
        </div>
      </header>

      <nav className="tabs" role="tablist" aria-label="Views">
        <button className={`tab${tab === "map" ? " active" : ""}`} role="tab" aria-selected={tab === "map"} onClick={() => setTab("map")}>
          <span className="idx">01</span> Hazard map
        </button>
        <button className={`tab${tab === "evidence" ? " active" : ""}`} role="tab" aria-selected={tab === "evidence"} onClick={() => setTab("evidence")}>
          <span className="idx">02</span> Detector evidence
        </button>
        <button className={`tab${tab === "flyover" ? " active" : ""}`} role="tab" aria-selected={tab === "flyover"} onClick={() => setTab("flyover")}>
          <span className="idx">03</span> 3D fly-over
        </button>
      </nav>

      <main className="main">
        <section className={`view${tab === "map" ? " active" : ""}`} aria-label="Hazard map">
          <div className="cols">
            <div className="panel map-panel">
              <div className="phead">
                <h2>Landing hazard map</h2>
                <span className="eyebrow">{scene?.title || "no scene"}</span>
                <span className="tls-chip" title="At this image resolution boulders smaller than about 2-3 pixels cannot be seen. The hazard map covers detectable boulders and DTM slope only.">
                  ⊘ sees boulders ≥ {scene ? (2.5 * scene.pixel_m).toFixed(1) : "?"} m
                </span>
                <span className="count">{det ? `${counted} boulders ≥ conf ${params.min_confidence}` : busy || "—"}</span>
              </div>
              {error && <div className="banner-error" role="alert">⚠ {error}</div>}
              <div className="pbody map-body">
                <div className="map-tools" role="group" aria-label="Map layers">
                  <label className="field scene-pick">
                    <span className="sr-only">Scene</span>
                    <select value={sceneName || ""} onChange={(e) => setSceneName(e.target.value)} aria-label="Scene">
                      {scenes.map((s) => <option key={s.name} value={s.name}>{s.title}</option>)}
                    </select>
                  </label>
                  {[["hazard", "Hazard"], ["boulders", "Boulders"], ["sites", "Sites"]].map(([k, label]) => (
                    <button key={k} className={`btn route${layers[k] ? " on-cyan" : ""}`} aria-pressed={layers[k]}
                      onClick={() => setLayers((l) => ({ ...l, [k]: !l[k] }))}>{label}</button>
                  ))}
                  <button className="btn" onClick={() => runDetect(true)} disabled={!!busy || !model?.available}>Re-run detection</button>
                </div>
                {scene ? (
                  <MapView scene={scene} boulders={det?.boulders} hazard={hazard} layers={layers}
                    minConf={params.min_confidence} picked={picked} onPick={onPick} />
                ) : (
                  <div className="empty"><div className="big">No scene</div><div className="sub">Build one with <b>python -m lbhm.scene vikram</b>, then reload.</div></div>
                )}
                {busy && <div className="map-busy" role="status">{busy}…</div>}
                <div className="pmix">
                  <div className="pmix-bar" aria-hidden="true">
                    <i style={{ width: pct(hazard?.share.safe || 0), background: "var(--good)" }} />
                    <i style={{ width: pct(hazard?.share.caution || 0), background: "var(--http)" }} />
                    <i style={{ width: pct(hazard?.share.unsafe || 0), background: "var(--bad)" }} />
                  </div>
                  <div className="pmix-legend">
                    <span><b style={{ background: "var(--good)" }} />Safe (untinted) {hazard ? pct(hazard.share.safe) : "—"}</span>
                    <span><b style={{ background: "var(--http)" }} />Caution {hazard ? pct(hazard.share.caution) : "—"}</span>
                    <span><b style={{ background: "var(--bad)" }} />Unsafe {hazard ? pct(hazard.share.unsafe) : "—"}</span>
                    <span><b style={{ background: "var(--lav)" }} />Boulder outline</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="side">
              <div className="kpi-row">
                <div className="kpi accent"><span className="k">Safe area</span><span className="v">{hazard ? pct(hazard.share.safe) : "—"}</span>
                  <span className="sub">{hazard ? `${pct(hazard.share.unsafe)} unsafe` : "waiting for map"}</span></div>
                <div className="kpi"><span className="k">Boulders</span><span className="v">{det ? counted : "—"}</span>
                  <span className="sub">{det ? `${det.boulders.length - counted} low-confidence` : ""}</span></div>
                {touchdown && (
                  <div className="kpi"><span className="k">Vikram touchdown</span><span className="v">{touchdown.class.toUpperCase()}</span>
                    <span className="sub">nearest {touchdown.nearest_boulder?.distance_m ?? "—"} m</span></div>
                )}
              </div>

              <div className="panel">
                <div className="phead"><h2>Inspector</h2><span className="eyebrow">click the map</span></div>
                <div className="pbody">
                  {!inspect && <div className="empty"><div className="big">Nothing selected</div><div className="sub">Click any point or boulder on the map to see its hazard class and <b>why</b>.</div></div>}
                  {inspect?.error && <div className="banner-error" role="alert">⚠ {inspect.error}</div>}
                  {inspect && !inspect.error && (
                    <div className="inspect">
                      <span className={`state ${CLASS_STATE[inspect.class]}`}><span className="dot" />{inspect.class.toUpperCase()}</span>
                      <div className="dg-stats">
                        <div><span className="s-k">Position</span><span className="s-v">{coord(inspect.lat, inspect.lon)}</span></div>
                        <div><span className="s-k">Max slope under lander</span><span className="s-v">{inspect.max_slope_deg ?? "n/a"}{inspect.max_slope_deg != null && "°"}</span></div>
                        <div><span className="s-k">Nearest boulder</span><span className="s-v">{inspect.nearest_boulder ? `${inspect.nearest_boulder.distance_m} m` : "none"}</span>
                          {inspect.nearest_boulder && <span className="s-r">Ø {inspect.nearest_boulder.diameter_m} m · conf {inspect.nearest_boulder.confidence}</span>}</div>
                        <div><span className="s-k">Boulder density</span><span className="s-v">{inspect.density_per_ha} /ha</span></div>
                      </div>
                      {picked?.boulder && (
                        <div className="hint">Boulder #{picked.boulder.id}: Ø <b>{picked.boulder.diameter_m} m</b>, confidence <b>{picked.boulder.confidence}</b>, {coord(picked.boulder.lat, picked.boulder.lon)}</div>
                      )}
                      <ul className="reasons">
                        {inspect.reasons.length ? inspect.reasons.map((r) => <li key={r}>{r}</li>) : <li>no rule fired: clear for this lander</li>}
                      </ul>
                    </div>
                  )}
                </div>
              </div>

              <div className="panel">
                <div className="phead"><h2>Safe sites</h2><span className="eyebrow">largest clear radius</span>
                  <span className="count">{hazard ? hazard.sites.length : 0}</span></div>
                <div className="pbody">
                  {hazard?.sites?.length ? (
                    <table className="scan">
                      <thead><tr><th>#</th><th>Position</th><th style={{ textAlign: "right" }}>Clear</th><th style={{ textAlign: "right" }}>Slope</th></tr></thead>
                      <tbody>
                        {hazard.sites.map((s) => (
                          <tr key={s.rank} tabIndex={0} onClick={() => onPick({ x: s.x, y: s.y })}
                            onKeyDown={(e) => e.key === "Enter" && onPick({ x: s.x, y: s.y })}>
                            <td className="num">{s.rank}</td><td className="id">{coord(s.lat, s.lon)}</td>
                            <td className="num" style={{ textAlign: "right" }}>{s.clearance_m} m</td>
                            <td className="num" style={{ textAlign: "right" }}>{s.max_slope_deg ?? "n/a"}{s.max_slope_deg != null && "°"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : <div className="empty"><div className="big">No safe site</div><div className="sub">Loosen the limits below, for example a smaller <b>safety margin</b>.</div></div>}
                </div>
              </div>

              <div className="panel">
                <div className="phead"><h2>Limits</h2><span className="eyebrow">hazard rules</span></div>
                <div className="pbody limits">
                  {FIELDS.map((f) => (
                    <div className="field" key={f.key}>
                      <label htmlFor={f.key}>{f.label}</label>
                      <input id={f.key} type="number" inputMode="decimal" step={f.step} min={f.min} max={f.max}
                        value={params[f.key]} aria-describedby={f.hint ? `${f.key}-hint` : undefined}
                        onChange={(e) => setParams((p) => ({ ...p, [f.key]: e.target.value === "" ? p[f.key] : Number(e.target.value) }))} />
                      {f.hint && <span className="hint-line" id={`${f.key}-hint`}>{f.hint}</span>}
                    </div>
                  ))}
                  {!paramsValid && <div className="banner-error" role="alert">⚠ Slope caution must not exceed slope unsafe.</div>}
                  <button className="btn-ghost" onClick={() => setParams(DEFAULT_PARAMS)}>Reset defaults</button>
                </div>
              </div>

              <div className="panel">
                <div className="phead"><h2>Size distribution</h2><span className="eyebrow">cumulative, log-log</span></div>
                <div className="pbody">{hazard ? <SfdChart sfd={hazard.sfd} /> : <div className="empty"><div className="big">Waiting</div><div className="sub">The chart appears once detection and the hazard map finish.</div></div>}</div>
              </div>

              <UploadPanel onAdded={(m) => { setScenes((s) => [...s.filter((x) => x.name !== m.name), m]); setSceneName(m.name); }} />
            </div>
          </div>
        </section>

        <section className={`view${tab === "evidence" ? " active" : ""}`} aria-label="Detector evidence">
          <Evidence model={model} />
        </section>

        <section className={`view${tab === "flyover" ? " active" : ""}`} aria-label="3D fly-over">
          {tab === "flyover" && (
            <Flyover scene={scene} hazard={hazard} boulders={det?.boulders} layers={layers} minConf={params.min_confidence} />
          )}
        </section>
      </main>

      <footer className="statusrail">
        <div className="seg">SCENE <b>{sceneName || "—"}</b></div>
        <div className="seg">OUTLINES <b>{det ? det.boulders.length : 0}</b></div>
        <div className="seg">DETECT <b>{det?.runtime_s != null ? `${det.runtime_s} s` : "cached"}</b></div>
        <div className="log" aria-live="polite">{log}</div>
      </footer>
    </div>
  );
}
