import { useMemo, useState } from "react";

// Cumulative size-frequency distribution, log-log: N(>=D) per km^2 against diameter D, with the power-law fit.
const W = 560, H = 220, PAD = { l: 46, r: 14, t: 12, b: 34 };

// 1-2-5 ticks per decade
const decades = (lo, hi) => {
  const out = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) for (const m of [1, 2, 5]) out.push(m * 10 ** e);
  return out;
};
const fmt = (v) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));

export default function SfdChart({ sfd }) {
  const [hover, setHover] = useState(null);
  const pts = useMemo(() => (sfd?.bins || []).filter((b) => b.n_per_km2 > 0), [sfd]);
  if (pts.length < 2) {
    return <div className="empty"><div className="big">Too few boulders</div><div className="sub">Lower the <b>minimum confidence</b> or run detection on a rougher scene to plot a size distribution.</div></div>;
  }
  const xs = pts.map((p) => p.d_m), ys = pts.map((p) => p.n_per_km2);
  const x0 = Math.log10(Math.min(...xs) / 1.2), x1 = Math.log10(Math.max(...xs) * 1.2);
  const y0 = Math.log10(Math.min(...ys) / 2), y1 = Math.log10(Math.max(...ys) * 2);
  const sx = (d) => PAD.l + ((Math.log10(d) - x0) / (x1 - x0)) * (W - PAD.l - PAD.r);
  const sy = (n) => H - PAD.b - ((Math.log10(n) - y0) / (y1 - y0)) * (H - PAD.t - PAD.b);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${sx(p.d_m).toFixed(1)} ${sy(p.n_per_km2).toFixed(1)}`).join(" ");
  const fit = sfd.fit;
  const fitAt = (d) => fit.k * d ** -fit.exponent;
  const dA = 10 ** x0 * 1.2, dB = 10 ** x1 / 1.2;
  const xTicks = decades(10 ** x0, 10 ** x1).filter((t) => Math.log10(t) >= x0 && Math.log10(t) <= x1);
  const yTicks = decades(10 ** y0, 10 ** y1).filter((t) => Math.log10(t) >= y0 && Math.log10(t) <= y1 && Number.isInteger(Math.log10(t)));

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    pts.forEach((p, i) => { if (Math.abs(sx(p.d_m) - px) < Math.abs(sx(pts[best].d_m) - px)) best = i; });
    setHover(best);
  };
  const hp = hover == null ? null : pts[hover];

  return (
    <div className="sfd">
      <div className="sfd-legend" aria-hidden="true">
        <span><b className="sw sw-1" />Detected, N(≥D) per km²</span>
        {fit && <span><b className="sw sw-2" />Power-law fit, exponent {fit.exponent}</span>}
      </div>
      <div className="chart sfd-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" onMouseMove={onMove} onMouseLeave={() => setHover(null)}
          aria-label={`Cumulative boulder size-frequency, ${pts.length} size bins${fit ? `, power-law exponent ${fit.exponent}` : ""}`}>
          {yTicks.map((t) => (
            <g key={`y${t}`}>
              <line x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} stroke="var(--chart-grid)" />
              <text x={PAD.l - 6} y={sy(t) + 3} textAnchor="end" className="ax">{t >= 1 ? t : t.toPrecision(1)}</text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={`x${t}`} x={sx(t)} y={H - PAD.b + 14} textAnchor="middle" className="ax">{t} m</text>
          ))}
          <text x={(PAD.l + W - PAD.r) / 2} y={H - 4} textAnchor="middle" className="ax">boulder diameter D (log)</text>
          <text x={10} y={(PAD.t + H - PAD.b) / 2} textAnchor="middle" className="ax" transform={`rotate(-90 10 ${(PAD.t + H - PAD.b) / 2})`}>per km² (log)</text>
          {fit && <path d={`M${sx(dA)} ${sy(fitAt(dA))} L${sx(dB)} ${sy(fitAt(dB))}`} stroke="var(--chart-2)" strokeWidth="2" strokeDasharray="5 4" fill="none" />}
          <path d={line} stroke="var(--chart-1)" strokeWidth="2" fill="none" />
          {pts.map((p) => (
            <circle key={p.d_m} cx={sx(p.d_m)} cy={sy(p.n_per_km2)} r="4" fill="var(--chart-1)" stroke="var(--surface)" strokeWidth="2" />
          ))}
          {hp && (
            <g>
              <line x1={sx(hp.d_m)} x2={sx(hp.d_m)} y1={PAD.t} y2={H - PAD.b} stroke="var(--muted)" strokeDasharray="2 3" />
              <circle cx={sx(hp.d_m)} cy={sy(hp.n_per_km2)} r="6" fill="none" stroke="var(--fg)" strokeWidth="1.5" />
            </g>
          )}
        </svg>
        {hp && (
          <div className="tip" style={{ left: `${(sx(hp.d_m) / W) * 100}%` }} role="status">
            <span className="k">D ≥ {fmt(hp.d_m)} m</span>
            <span className="v">{fmt(hp.n_per_km2)} /km²</span>
            {fit && <span className="k">fit {fmt(fitAt(hp.d_m))} /km²</span>}
          </div>
        )}
      </div>
      <details className="sfd-table">
        <summary>Table view</summary>
        <table className="scan">
          <thead><tr><th>D ≥ (m)</th><th style={{ textAlign: "right" }}>per km²</th>{fit && <th style={{ textAlign: "right" }}>fit</th>}</tr></thead>
          <tbody>
            {pts.map((p) => (
              <tr key={p.d_m}><td className="num">{fmt(p.d_m)}</td><td className="num" style={{ textAlign: "right" }}>{fmt(p.n_per_km2)}</td>
                {fit && <td className="num" style={{ textAlign: "right" }}>{fmt(fitAt(p.d_m))}</td>}</tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
