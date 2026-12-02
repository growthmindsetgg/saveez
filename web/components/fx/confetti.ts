/**
 * Confetti burst, pure DOM + CSS (.fx-confetti in globals.css). Fire it ONCE, only after a confirmed
 * receipt for a real milestone (first plan, first payday split, a new badge), never on submit and
 * never for a routine buy (that gets SuccessCheck). Does nothing under prefers-reduced-motion.
 * Ink, cobalt and chartreuse pieces only, from tokens (no raw hex, no outlines).
 */
const COLORS = ["var(--outline)", "var(--cobalt)", "var(--brand)"];

export function fireConfetti(opts: { x?: number; y?: number; pieces?: number } = {}) {
  if (typeof window === "undefined") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const n = Math.min(opts.pieces ?? 40, 48);
  const layer = document.createElement("div");
  layer.className = "fx-confetti";
  layer.setAttribute("aria-hidden", "true");
  const ox = opts.x ?? window.innerWidth / 2;
  const oy = opts.y ?? window.innerHeight * 0.4;
  for (let i = 0; i < n; i++) {
    const p = document.createElement("i");
    const angle = (Math.PI * 2 * i) / n + Math.random() * 0.5;
    const dist = 120 + Math.random() * 220;
    p.style.setProperty("--ox", `${ox}px`);
    p.style.setProperty("--oy", `${oy}px`);
    p.style.setProperty("--x", `${Math.cos(angle) * dist}px`);
    p.style.setProperty("--y", `${Math.sin(angle) * dist + 140}px`);
    p.style.setProperty("--r", `${Math.round(Math.random() * 720 - 360)}deg`);
    p.style.setProperty("--d", `${Math.round(Math.random() * 90)}ms`);
    p.style.background = COLORS[i % COLORS.length];
    if (i % 3 === 0) p.style.borderRadius = "50%";
    layer.appendChild(p);
  }
  document.body.appendChild(layer);
  window.setTimeout(() => layer.remove(), 1400);
}

/** Fire from the centre of an element (a button that just got confirmed). */
export function fireConfettiFrom(el: Element | null, pieces?: number) {
  if (!el) return fireConfetti({ pieces });
  const r = el.getBoundingClientRect();
  fireConfetti({ x: r.left + r.width / 2, y: r.top + r.height / 2, pieces });
}
