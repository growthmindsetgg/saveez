"use client";

import { useEffect, useRef, type RefObject } from "react";

/*
 * Pointer tilt for the landing stage (docs/design/FINISH-LAYER.md R6): at most 4deg around X and 6deg
 * around Y, a critically damped spring (damping ratio 1), desktop mouse only, nothing under reduced
 * motion, on touch or pen, or below 1024px. It writes `transform` on one element and nothing else; the
 * stage is measured on pointerenter (and lazily after scroll or resize), never per frame. The rAF loop
 * stops when the spring settles, when the stage leaves the viewport and when the media query stops
 * matching. No idle motion: with the pointer away the group rests flat.
 */
const MAX_X = 4;
const MAX_Y = 6;
const K = 170;
const C = 2 * Math.sqrt(K);

export function useTilt<T extends HTMLElement>(stageRef: RefObject<HTMLElement | null>) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const stage = stageRef.current;
    const el = ref.current;
    if (!stage || !el) return;
    const ok = window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (min-width: 1024px)");
    const s = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };
    let raf = 0;
    let last = 0;
    let rect: DOMRect | null = null;
    const reset = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
      Object.assign(s, { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 });
      el.style.transform = "";
    };
    const step = (t: number) => {
      const dt = Math.min((t - (last || t)) / 1000, 1 / 30);
      last = t;
      s.vx += (K * (s.tx - s.x) - C * s.vx) * dt;
      s.x += s.vx * dt;
      s.vy += (K * (s.ty - s.y) - C * s.vy) * dt;
      s.y += s.vy * dt;
      el.style.transform = `rotateX(${s.x.toFixed(3)}deg) rotateY(${s.y.toFixed(3)}deg)`;
      const rest = Math.abs(s.tx - s.x) + Math.abs(s.ty - s.y) + Math.abs(s.vx) + Math.abs(s.vy) < 0.005;
      if (rest) {
        raf = 0;
        last = 0;
      } else raf = requestAnimationFrame(step);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(step);
    };
    const enter = () => {
      rect = stage.getBoundingClientRect();
    };
    const stale = () => {
      rect = null;
    };
    const move = (e: PointerEvent) => {
      if (!ok.matches || e.pointerType !== "mouse") return;
      rect ??= stage.getBoundingClientRect();
      s.ty = ((e.clientX - rect.left) / rect.width - 0.5) * 2 * MAX_Y;
      s.tx = -((e.clientY - rect.top) / rect.height - 0.5) * 2 * MAX_X;
      kick();
    };
    const leave = () => {
      s.tx = 0;
      s.ty = 0;
      kick();
    };
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) reset();
    });
    const media = () => {
      if (!ok.matches) reset();
    };
    io.observe(stage);
    stage.addEventListener("pointerenter", enter);
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerleave", leave);
    window.addEventListener("resize", stale);
    window.addEventListener("scroll", stale, { passive: true });
    ok.addEventListener("change", media);
    return () => {
      reset();
      io.disconnect();
      stage.removeEventListener("pointerenter", enter);
      stage.removeEventListener("pointermove", move);
      stage.removeEventListener("pointerleave", leave);
      window.removeEventListener("resize", stale);
      window.removeEventListener("scroll", stale);
      ok.removeEventListener("change", media);
    };
  }, [stageRef]);
  return ref;
}
