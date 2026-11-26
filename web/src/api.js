async function call(path, options = {}) {
  const res = await fetch(path, options);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {
      /* body was not JSON */
    }
    throw new Error(`${res.status} ${detail}`);
  }
  return res.json();
}

const json = (body) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  scenes: () => call("/api/scenes"),
  model: () => call("/api/model"),
  imageUrl: (scene) => `/api/scenes/${scene}/image.png`,
  detect: (scene, rerun = false) => call(`/api/scenes/${scene}/detect${rerun ? "?rerun=true" : ""}`, { method: "POST" }),
  hazard: (scene, params) => call(`/api/scenes/${scene}/hazard`, json(params)),
  inspect: (scene, params, x, y) => call(`/api/scenes/${scene}/inspect?x=${x}&y=${y}`, json(params)),
  upload: (file, pixelM, title) => {
    const form = new FormData();
    form.append("file", file);
    form.append("pixel_m", String(pixelM));
    form.append("title", title);
    return call("/api/upload", { method: "POST", body: form });
  },
};

export const DEFAULT_PARAMS = {
  lander_diameter_m: 6,
  margin_m: 5,
  slope_caution_deg: 10,
  slope_unsafe_deg: 15,
  boulder_min_m: 0.5,
  min_confidence: 0.35,
  density_caution_per_ha: 30,
};
