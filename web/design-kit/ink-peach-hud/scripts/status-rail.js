// ink-peach-hud/status-rail: Status rail with live spark
const rateHist = [];
function pushSpark(v, el = document.getElementById("spark")) {
  rateHist.push(Math.max(0, v)); if (rateHist.length > 44) rateHist.shift();
  const max = Math.max(1, ...rateHist);
  el.innerHTML = rateHist.map((x) => `<i style="height:${Math.max(2, (x / max) * 20)}px"></i>`).join("");
}
function toast(msg, bad, el = document.getElementById("st-log")) {
  el.textContent = (bad ? "⚠ " : "› ") + msg; el.classList.toggle("bad", !!bad);
}
