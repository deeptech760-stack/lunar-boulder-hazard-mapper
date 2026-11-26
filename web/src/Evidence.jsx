// Detector evidence: numbers come only from reports/eval.json (written by scripts/evaluate.py).
const f3 = (v) => (v == null ? "—" : v.toFixed(3));

export default function Evidence({ model }) {
  const ev = model?.evaluation;
  if (!ev) {
    return (
      <div className="panel">
        <div className="phead"><h2>Detector evidence</h2></div>
        <div className="pbody">
          <div className="empty"><div className="big">No evaluation yet</div>
            <div className="sub">Run <b>python scripts/evaluate.py</b> after training; it writes reports/eval.json, which this page shows.</div></div>
        </div>
      </div>
    );
  }
  const head = ev.splits[0];
  return (
    <div className="evidence">
      <div className="kpi-row">
        <div className="kpi accent"><span className="k">Mask mAP50 · unseen frames</span><span className="v">{f3(head.mask_map50)}</span><span className="sub">{head.frames} NAC frames, {head.tiles} tiles</span></div>
        <div className="kpi"><span className="k">Box mAP50</span><span className="v">{f3(head.box_map50)}</span><span className="sub">mAP50-95 {f3(head.box_map50_95)}</span></div>
        <div className="kpi"><span className="k">Precision</span><span className="v">{f3(head.precision)}</span><span className="sub">at conf {ev.operating_conf}</span></div>
        <div className="kpi"><span className="k">Recall</span><span className="v">{f3(head.recall)}</span><span className="sub">at conf {ev.operating_conf}</span></div>
        {ev.diameter && <div className="kpi"><span className="k">Diameter error</span><span className="v">{(ev.diameter.median_rel_err * 100).toFixed(0)}<small>%</small></span><span className="sub">median, {ev.diameter.matched} matched boulders</span></div>}
      </div>
      <div className="cols">
        <div className="panel">
          <div className="phead"><h2>Scores by split</h2><span className="eyebrow">box / mask mAP, precision, recall</span>
            <span className="tls-chip" title="The published split shares NAC frames between train and test, so its scores are optimistic.">⊘ tile-level split is optimistic</span></div>
          <div className="pbody">
            <table className="scan">
              <thead><tr><th>Split</th><th style={{ textAlign: "right" }}>Tiles</th><th style={{ textAlign: "right" }}>Box mAP50</th><th style={{ textAlign: "right" }}>Mask mAP50</th><th style={{ textAlign: "right" }}>P</th><th style={{ textAlign: "right" }}>R</th></tr></thead>
              <tbody>
                {ev.splits.map((s) => (
                  <tr key={s.name}><td className="text">{s.name}</td><td className="num" style={{ textAlign: "right" }}>{s.tiles}</td>
                    <td className="num" style={{ textAlign: "right" }}>{f3(s.box_map50)}</td><td className="num" style={{ textAlign: "right" }}>{f3(s.mask_map50)}</td>
                    <td className="num" style={{ textAlign: "right" }}>{f3(s.precision)}</td><td className="num" style={{ textAlign: "right" }}>{f3(s.recall)}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="hint">Headline numbers use <b>whole NAC frames the model never saw</b>, the same situation as a new landing site. {ev.notes}</div>
          </div>
        </div>
        <div className="panel">
          <div className="phead"><h2>How it was trained</h2><span className="eyebrow">data and model</span></div>
          <div className="pbody">
            <div className="dg-stats">
              <div><span className="s-k">Model</span><span className="s-v">{ev.model}</span></div>
              <div><span className="s-k">Training tiles</span><span className="s-v">{ev.train_tiles}</span></div>
              <div><span className="s-k">Boulder outlines</span><span className="s-v">{ev.instances_total}</span></div>
              <div><span className="s-k">Epochs</span><span className="s-v">{ev.epochs}</span></div>
            </div>
            <div className="hint">Data: {ev.dataset}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
