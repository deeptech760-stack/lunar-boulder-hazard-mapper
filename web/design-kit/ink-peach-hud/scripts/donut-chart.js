// ink-peach-hud/donut-chart: Dependency-free SVG donut with legend
const DONUT_COLORS = [1, 2, 3, 4, 5, 6].map((i) => `var(--chart-${i})`);
function svgDonut(values /* {label: number} */) {
  const entries = Object.entries(values).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
  const R = 58, r = 34, cx = 66, cy = 66; let a0 = -Math.PI / 2;
  const color = (i) => DONUT_COLORS[i % DONUT_COLORS.length];
  const seg = entries.map(([, v], i) => {
    const frac = v / total, a1 = a0 + Math.max(0.0001, frac) * 2 * Math.PI, large = frac > 0.5 ? 1 : 0;
    const p = (rad, a) => `${(cx + rad * Math.cos(a)).toFixed(1)} ${(cy + rad * Math.sin(a)).toFixed(1)}`;
    const d = `M${p(R, a0)} A${R} ${R} 0 ${large} 1 ${p(R, a1)} L${p(r, a1)} A${r} ${r} 0 ${large} 0 ${p(r, a0)} Z`;
    a0 = a1;
    return `<path d="${d}" fill="${color(i)}" opacity="0.85"/>`;
  }).join("");
  const legend = entries.slice(0, 6).map(([k, v], i) =>
    `<span><b style="background:${color(i)}"></b>${k} ${(v / total * 100).toFixed(0)}%</span>`).join("");
  return `<div class="donut-wrap"><svg width="132" height="132" viewBox="0 0 132 132" role="img" aria-label="Share by category">${seg}</svg><div class="donut-legend">${legend}</div></div>`;
}
