// 3D fly-over of the real Vikram DTM with the hazard overlay and detections draped on it.
// Terrain comes from scripts/make_flyover.py (height.bin + ortho.jpg + meta.json); the hazard
// overlay and the boulders are the same API state the 2D map uses, so both views agree.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, Stars } from "@react-three/drei";
import * as THREE from "three";
import { poseAt, stepFlight, resetFlight, sampleHeight, worldToGrid, DT, SPEED_MIN, SPEED_MAX } from "./flyover-path.js";

const SUN = [-2400, 1500, 800]; // low lunar morning light, from the west
// three.js needs concrete colour strings, so read them from the theme tokens rather than hard-coding hex.
const theme = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

async function loadAssets() {
  const meta = await (await fetch("/flyover/meta.json")).json();
  const heights = new Float32Array(await (await fetch("/flyover/height.bin")).arrayBuffer());
  if (heights.length !== meta.grid * meta.grid) throw new Error(`height grid mismatch: ${heights.length}`);
  const tex = await new THREE.TextureLoader().loadAsync("/flyover/ortho.jpg");
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { meta, heights, tex };
}

function terrainGeometry(meta, heights) {
  const { grid: n, world_m: w } = meta;
  const step = w / (n - 1);
  const pos = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const idx = new Uint32Array((n - 1) * (n - 1) * 6);
  let k = 0;
  for (let iy = 0; iy < n; iy++) {
    for (let ix = 0; ix < n; ix++) {
      const v = iy * n + ix;
      pos[v * 3] = -w / 2 + ix * step;
      pos[v * 3 + 1] = heights[v];
      pos[v * 3 + 2] = -w / 2 + iy * step;
      uv[v * 2] = ix / (n - 1);
      uv[v * 2 + 1] = 1 - iy / (n - 1); // row 0 = top of the scene image
    }
  }
  for (let iy = 0; iy < n - 1; iy++) {
    for (let ix = 0; ix < n - 1; ix++) {
      const a = iy * n + ix;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}

function Terrain({ assets }) {
  const geo = useMemo(() => terrainGeometry(assets.meta, assets.heights), [assets]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo} receiveShadow>
      <meshStandardMaterial map={assets.tex} roughness={0.95} metalness={0} />
    </mesh>
  );
}

function HazardOverlay({ url, geo }) {
  const raised = useMemo(() => { const g = geo.clone(); g.translate(0, 2, 0); return g; }, [geo]);
  const [tex, setTex] = useState(null);
  useEffect(() => {
    let alive = true;
    new THREE.TextureLoader().load(
      url,
      (t) => {
        if (!alive) { t.dispose(); return; }
        t.colorSpace = THREE.SRGBColorSpace;
        t.minFilter = THREE.LinearFilter;
        setTex(t);
      },
      undefined,
      () => {}, // overlay missing -> 2D-style map still works, 3D just shows bare terrain
    );
    return () => { alive = false; };
  }, [url]);
  useEffect(() => () => { tex?.dispose(); raised.dispose(); }, [tex, raised]);
  if (!tex) return null;
  return (
    <mesh geometry={raised} frustumCulled={false}>
      <meshBasicMaterial map={tex} transparent depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
    </mesh>
  );
}

function Boulders({ boulders, minConf, assets, visible }) {
  const ref = useRef();
  const shown = useMemo(() => boulders.filter((b) => b.confidence >= minConf), [boulders, minConf]);
  const colors = useMemo(() => ({ small: new THREE.Color(theme("--accent")), large: new THREE.Color(theme("--bad")) }), []);
  const { grid: n, world_m: w } = assets.meta;
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const c = new THREE.Color();
    shown.forEach((b, i) => {
      const [gx, gy] = worldToGrid(b.x - w / 2, b.y - w / 2, w, n);
      const h = sampleHeight(assets.heights, n, gx, gy);
      const r = Math.max(0.8, b.diameter_m / 2); // true radius, clamped only so sub-pixel dots stay visible
      p.set(b.x - w / 2, h + r * 0.3, b.y - w / 2);
      s.set(r, r * 0.72, r);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
      const u = Math.min(1, Math.max(0, (b.diameter_m - 2) / 12));
      c.lerpColors(colors.small, colors.large, u);
      mesh.setColorAt(i, c);
    });
    mesh.count = shown.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [shown, colors, assets, n, w]);
  if (!visible || shown.length === 0) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, Math.max(1, boulders.length)]} castShadow frustumCulled={false}>
      <icosahedronGeometry args={[1, 0]} />
      <meshStandardMaterial roughness={0.7} metalness={0} />
    </instancedMesh>
  );
}

function Touchdown({ assets, visible }) {
  const pt = assets.meta.points?.[0];
  const geo = useMemo(() => {
    const [gx, gy] = worldToGrid(pt.x - assets.meta.world_m / 2, pt.y - assets.meta.world_m / 2, assets.meta.world_m, assets.meta.grid);
    return [pt.x - assets.meta.world_m / 2, sampleHeight(assets.heights, assets.meta.grid, gx, gy) + 1.5, pt.y - assets.meta.world_m / 2];
  }, [assets, pt]);
  if (!visible || !pt) return null;
  return (
    <group position={geo}>
      <mesh rotation-x={-Math.PI / 2}>
        <ringGeometry args={[13, 17, 64]} />
        <meshBasicMaterial color={theme("--fg")} transparent opacity={0.95} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      {/* A 3D pin instead of drei <Html>: its DOM portal fights React when the tab unmounts the canvas. */}
      <mesh position={[0, 24, 0]}>
        <octahedronGeometry args={[12, 0]} />
        <meshBasicMaterial color={theme("--accent")} />
      </mesh>
    </group>
  );
}

function Rig({ flightRef, playing, hud, assets, onDone }) {
  const { camera } = useThree();
  const acc = useRef(0);
  const { grid: n, world_m: w } = assets.meta;
  // place the camera at the flight's starting parameter (supports ?fly=0.5 deep-links for deterministic frames)
  useEffect(() => {
    const p = poseAt(flightRef.current.t);
    camera.position.set(p.px, p.py, p.pz);
    camera.lookAt(p.tx, p.ty, p.tz);
  }, [camera, flightRef]);
  useFrame((_, delta) => {
    const s = flightRef.current;
    if (playing) {
      acc.current += Math.min(delta, 0.1); // never let a stalled tab jump the path
      let cur = s;
      while (acc.current >= DT) {
        cur = stepFlight(cur, DT);
        acc.current -= DT;
      }
      flightRef.current = cur;
      const pose = poseAt(cur.t);
      camera.position.set(pose.px, pose.py, pose.pz);
      camera.lookAt(pose.tx, pose.ty, pose.tz);
      if (cur.done) onDone();
    }
    // readouts refresh every frame whether flying or paused (also covers the paused deep-link start)
    const p = poseAt(s.t);
    if (hud.t.current) hud.t.current.textContent = `${Math.round(s.t * 100)}%`;
    if (hud.agl.current) {
      const [gx, gy] = worldToGrid(p.px, p.pz, w, n);
      hud.agl.current.textContent = `${Math.round(p.py - sampleHeight(assets.heights, n, gx, gy))} m`;
    }
  });
  return null;
}

// ?fly=0.4 deep-link: start paused at a given path parameter (deterministic frames for recordings/tests)
const FLY_PARAM = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("fly") : null;

export default function Flyover({ scene, hazard, boulders, layers, minConf }) {
  const [assets, setAssets] = useState(null);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(FLY_PARAM == null); // autoplay, unless a frame was deep-linked
  const [speed, setSpeed] = useState(1);
  const flightRef = useRef(null);
  if (flightRef.current === null) {
    const t = FLY_PARAM == null ? 0 : Math.min(1, Math.max(0, Number(FLY_PARAM) || 0));
    flightRef.current = { ...resetFlight(1), t };
  }
  const hud = { t: useRef(null), agl: useRef(null) };
  // computed before any early return so the hook order never changes with layer toggles
  const overlayGeo = useMemo(() => (assets ? terrainGeometry(assets.meta, assets.heights) : null), [assets]);

  useEffect(() => {
    let alive = true;
    loadAssets()
      .then((a) => alive && setAssets(a))
      .catch((e) => alive && setError(`Could not load the terrain assets: ${e.message}`));
    return () => { alive = false; };
  }, []);

  if (!scene || !hazard || !boulders) {
    return <div className="fly"><div className="empty"><div className="big">Waiting</div><div className="sub">The fly-over appears once detection and the hazard map finish.</div></div></div>;
  }
  if (error) {
    return <div className="fly"><div className="banner-error" role="alert">⚠ {error}</div></div>;
  }
  if (!assets) {
    return <div className="fly"><div className="map-busy" role="status">Loading terrain…</div></div>;
  }

  const setSpeedBoth = (v) => {
    setSpeed(v);
    flightRef.current = { ...flightRef.current, speed: v };
  };
  const reset = () => {
    flightRef.current = resetFlight(speed);
    setPlaying(true);
  };

  return (
    <div className="fly">
      <Canvas
        shadows="percentage" /* PCFShadowMap — three removed PCFSoft, this avoids the deprecation warning */
        dpr={[1, 1.75]}
        camera={{ fov: 50, near: 5, far: 20000, position: [-2600, 1120, 2400] }}
      >
        <color attach="background" args={[theme("--scrim-lo")]} />
        <Stars radius={9000} depth={200} count={1200} factor={140} saturation={0} fade speed={0.4} />
        <ambientLight intensity={0.22} />
        <directionalLight
          castShadow position={SUN} intensity={2.4} color={theme("--white")}
          shadow-mapSize={[2048, 2048]} shadow-bias={-0.0006}
          shadow-camera-left={-2600} shadow-camera-right={2600}
          shadow-camera-top={2600} shadow-camera-bottom={-2600}
          shadow-camera-near={100} shadow-camera-far={9000}
        />
        <Terrain assets={assets} />
        {layers.hazard && overlayGeo && <HazardOverlay url={hazard.overlay} geo={overlayGeo} />}
        {layers.boulders && <Boulders boulders={boulders} minConf={minConf} assets={assets} visible />}
        {layers.sites && <Touchdown assets={assets} visible />}
        <Rig flightRef={flightRef} playing={playing} hud={hud} assets={assets} onDone={() => setPlaying(false)} />
        <OrbitControls
          enabled={!playing} makeDefault enableDamping dampingFactor={0.08}
          target={[0, 530, 0]} minDistance={80} maxDistance={7500}
          maxPolarAngle={1.47} minPolarAngle={0.1}
        />
      </Canvas>

      <div className="fly-hud">
        <div className="fly-readouts">
          <span className="tls-chip">AGL <b ref={hud.agl}>—</b></span>
          <span className="tls-chip">pass <b ref={hud.t}>0%</b></span>
          <span className="tls-chip" title="Share of the 2 m hazard grid classified safe by the current limits">safe <b>{hazard ? `${(hazard.share.safe * 100).toFixed(1)}%` : "—"}</b></span>
          <span className="tls-chip" title="Detections at or above the current min confidence, shown as boulders">{minConf}+ <b>{boulders.filter((b) => b.confidence >= minConf).length}</b></span>
          <span className="tls-chip" title="Vertical scale is 1:1, real metres from the DTM">z <b>1:1</b></span>
        </div>
        <div className="fly-controls" role="group" aria-label="Fly-over controls">
          <button className="btn" onClick={() => setPlaying((p) => !p)}>{playing ? "Pause" : "Fly"}</button>
          <button className="btn" onClick={reset}>Reset</button>
          <label className="field">
            <span>Speed</span>
            <input type="range" min={SPEED_MIN} max={SPEED_MAX} step={0.25} value={speed}
              aria-label="Fly-over speed" onChange={(e) => setSpeedBoth(Number(e.target.value))} />
            <span className="num">{speed.toFixed(2)}x</span>
          </label>
        </div>
      </div>
    </div>
  );
}
