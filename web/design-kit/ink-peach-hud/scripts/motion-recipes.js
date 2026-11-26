// ink-peach-hud/motion-recipes: Motion recipes (functional GSAP)
const MOTION_OK = () => window.gsap && !matchMedia("(prefers-reduced-motion: reduce)").matches;
function flashIn(el) {
  if (!MOTION_OK()) return;
  gsap.fromTo(el, { opacity: 0, x: -8, backgroundColor: dk.color("var(--flash-color)") },
    { opacity: 1, x: 0, backgroundColor: dk.color("color-mix(in srgb, var(--flash-color) 0%, transparent)"), duration: dk.dur(0.7), ease: "power2.out", clearProps: "backgroundColor" });
}
function pulse(el) {
  if (!MOTION_OK()) return;
  gsap.fromTo(el, { scale: 1 }, { scale: 1.06, duration: dk.dur(0.18), yoyo: true, repeat: 1, ease: "power1.inOut" });
}
