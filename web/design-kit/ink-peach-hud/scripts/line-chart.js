// ink-peach-hud/line-chart: Dependency-free SVG line/area chart
// hist: [{d: number, u: number}, ...]
function svgLine(hist, w = 600, h = 150) {
  const pad = 5, n = hist.length;
  const maxv = Math.max(1, ...hist.map((p) => Math.max(p.d, p.u)));
  const xx = (i) => pad + (n <= 1 ? 0 : (i / (n - 1)) * (w - 2 * pad));
  const yy = (v) => h - pad - (v / maxv) * (h - 2 * pad);
  const path = (key) => hist.map((p, i) => `${i ? "L" : "M"}${xx(i).toFixed(1)} ${yy(p[key]).toFixed(1)}`).join(" ");
  const area = `${path("d")} L${xx(n - 1).toFixed(1)} ${h - pad} L${xx(0).toFixed(1)} ${h - pad} Z`;
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" height="${h}" role="img" aria-label="Throughput over time">
    <line x1="0" y1="${h - pad}" x2="${w}" y2="${h - pad}" stroke="var(--chart-grid)"/>
    <path d="${area}" fill="var(--chart-area)"/>
    <path d="${path("d")}" fill="none" stroke="var(--chart-1)" stroke-width="1.8"/>
    <path d="${path("u")}" fill="none" stroke="var(--chart-2)" stroke-width="1.4" opacity="0.8"/>
  </svg>`;
}
