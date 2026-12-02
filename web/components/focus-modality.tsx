"use client";

import { useEffect } from "react";

/** Keys that mean "I am moving or acting with the keyboard". Modifiers (Shift, Ctrl, Alt, Meta) on their own never count. */
const NAV_KEYS = new Set(["Tab", "Enter", " ", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

/**
 * Chrome shows :focus-visible on an element that was focused by a mouse click as soon as ANY key is
 * pressed afterwards (Shift, a screenshot shortcut, Ctrl+C): a sidebar link clicked a moment ago then
 * lights up with the focus ring next to its active marker, which reads as a glitch. This marks how the
 * person last interacted on <html data-input="pointer|keyboard">, and globals.css hides the ring while it
 * is "pointer". Tab, arrows, Enter, Space or Escape switch back to "keyboard" at once, so keyboard focus is
 * always visible. Without JavaScript nothing is set and the browser's own rule applies.
 */
export function FocusModality() {
  useEffect(() => {
    const root = document.documentElement;
    const pointer = () => {
      if (root.dataset.input !== "pointer") root.dataset.input = "pointer";
    };
    const key = (e: KeyboardEvent) => {
      if (NAV_KEYS.has(e.key) && root.dataset.input !== "keyboard") root.dataset.input = "keyboard";
    };
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", key, true);
      delete root.dataset.input;
    };
  }, []);
  return null;
}
