"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { THEME_KEY } from "@/lib/theme-boot";
import { cx } from "./styles";

/**
 * Light, dark, or follow the system.
 *
 * The site follows the operating system through CSS. Choosing Light or Dark here sets data-theme on
 * <html> and remembers it in this browser. THEME_BOOT (lib/theme-boot.ts, rendered in <head> by app/layout.tsx) applies a
 * saved choice before the first paint (lib/theme-boot.ts), so the page never flashes the other theme while it loads. The
 * Content-Security-Policy already allows inline scripts (lib/security-headers.ts).
 */
export type ThemeChoice = "system" | "light" | "dark";
const KEY = THEME_KEY;
/**
 * Phone status bar colours: the canvas token values (--canvas in globals.css, light and dark). Hex on
 * purpose: a <meta name="theme-color"> cannot read a CSS variable. Keep in step with globals.css and
 * themeColor in app/layout.tsx.
 */
const COLORS = { light: "#f6f6f3", dark: "#0b0c0a" };

function read(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function apply(choice: ThemeChoice) {
  const root = document.documentElement;
  // No colour transitions while the theme flips (globals.css .theme-switching), so buttons and menus do
  // not fade from the old theme's colours. Removed after two frames, once the new colours are painted.
  root.classList.add("theme-switching");
  if (choice === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", choice);
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switching")));
  // Keep the phone status bar in step with the page.
  const dark = choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    if (choice === "system") {
      const media = m.getAttribute("media") ?? "";
      m.setAttribute("content", media.includes("dark") ? COLORS.dark : COLORS.light);
    } else m.setAttribute("content", dark ? COLORS.dark : COLORS.light);
  });
}

/** Applies a saved choice once, as early as the app mounts. Rendered by Providers. */
export function ThemeSync() {
  useEffect(() => {
    apply(read());
  }, []);
  return null;
}

const EVENT = "themechange";
function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useTheme() {
  // Every toggle on the page stays in step, and the server render assumes "system".
  const choice = useSyncExternalStore<ThemeChoice>(subscribe, read, () => "system");
  const set = useCallback((c: ThemeChoice) => {
    try {
      if (c === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, c);
    } catch {
      /* private mode: the choice lasts for this page only */
    }
    apply(c);
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return { choice, set };
}

/** True while the system prefers dark, kept in step with the setting. The server render assumes light. */
function subscribeSystem(onChange: () => void) {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
const systemDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

/**
 * One visible sun or moon button for the headers: flips between light and dark from whatever is showing
 * now (a "Match system" page flips to the opposite of the system). The three-way control with "Match
 * system" stays in the account menu and the landing footer. Both icons are in the markup and globals.css
 * (.theme-flip) shows the right one from the theme itself, so the icon is right before hydration too.
 */
export function ThemeButton({ className = "" }: { className?: string }) {
  const { choice, set } = useTheme();
  const sysDark = useSyncExternalStore(subscribeSystem, systemDark, () => false);
  const dark = choice === "dark" || (choice === "system" && sysDark);
  const label = dark ? "Switch to light theme" : "Switch to dark theme";
  return (
    <button
      type="button"
      onClick={() => set(dark ? "light" : "dark")}
      aria-label={label}
      title={label}
      className={cx(
        "theme-flip press-flat inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-soft transition-colors duration-150 hover:bg-hover hover:text-ink sm:h-9 sm:w-9",
        className,
      )}
    >
      <svg viewBox="0 0 24 24" className="theme-flip-moon h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={ICONS.dark} />
      </svg>
      <svg viewBox="0 0 24 24" className="theme-flip-sun h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={ICONS.light} />
      </svg>
    </button>
  );
}

const ICONS: Record<ThemeChoice, string> = {
  system: "M4 5h16v11H4zM9 20h6M12 16v4",
  light: "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 16a4 4 0 100-8 4 4 0 000 8z",
  dark: "M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z",
};
const LABELS: Record<ThemeChoice, string> = { system: "Match system", light: "Light", dark: "Dark" };

/**
 * Three segments: system, light, dark. A sunken track, the chosen one a surface thumb with a soft
 * shadow and a hairline (no chartreuse). 44px touch targets on phones, 32px from the sm breakpoint up.
 * `withLabels` adds the words next to the icons. `size="menu"` is the compact icon-only form for the
 * account menu (28px buttons on desktop, 40px on phones), so the row fits a 288px panel.
 */
export function ThemeToggle({
  className = "",
  withLabels = false,
  size = "default",
}: {
  className?: string;
  withLabels?: boolean;
  size?: "default" | "menu";
}) {
  const { choice, set } = useTheme();
  const menu = size === "menu";
  const labels = withLabels && !menu;
  return (
    <div
      role="radiogroup"
      aria-label="Colour theme"
      className={cx("inline-flex shrink-0 rounded-md bg-sunken", menu ? "gap-0.5 p-0.5" : "gap-1 p-1", className)}
    >
      {(Object.keys(ICONS) as ThemeChoice[]).map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={choice === c}
          aria-label={labels ? undefined : LABELS[c]}
          title={LABELS[c]}
          onClick={() => set(c)}
          className={cx(
            "press-flat inline-flex items-center justify-center gap-1.5 rounded-sm text-caption transition-colors duration-150",
            menu ? "h-10 w-10 sm:h-7 sm:w-7" : cx("hit h-11 sm:h-8", labels ? "flex-1 px-2.5" : "w-11 sm:w-8"),
            choice === c ? "bg-thumb font-medium text-ink shadow-thumb" : "font-medium text-muted hover:text-ink",
          )}
        >
          <svg viewBox="0 0 24 24" className={menu ? "h-3.5 w-3.5" : "h-4 w-4"} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d={ICONS[c]} />
          </svg>
          {labels && (c === "system" ? "System" : LABELS[c])}
        </button>
      ))}
    </div>
  );
}
