/** Class-name helpers. No "use client", so both server and client components can use them. */

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

export type ButtonVariant = "primary" | "ink" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

/**
 * Classes for anything that should look like a button, including links (<Link className={buttonClass()}>).
 *
 * Loudness (docs/DESIGN.md): `primary` is the only Block (chartreuse, 2px black rim, 2px hard shadow)
 * and there is one per view. `ink` is a strong secondary action without a shadow. `secondary`,
 * `ghost` and `danger` are Flat. Every size uses the same 10px corner (rounded-md).
 */
export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", className = "") {
  const disabled = "disabled:border-line disabled:bg-sunken disabled:text-faint disabled:shadow-none";
  const styles = {
    // Chartreuse block with a black rim and a hard shadow; pressing sinks it into the shadow (.press).
    primary: cx("press border-2 border-rim bg-brand font-bold text-on-brand shadow-hard-1 hover:bg-brand-strong", disabled),
    ink: cx("press-flat border-2 border-ink bg-ink font-semibold text-canvas hover:opacity-90 disabled:opacity-100", disabled),
    secondary: cx("press-flat border border-line-strong bg-surface font-semibold text-ink hover:bg-hover disabled:hover:bg-sunken", disabled),
    ghost: "font-semibold text-ink hover:bg-hover disabled:text-faint",
    danger:
      "press-flat border border-danger bg-surface font-semibold text-danger hover:bg-danger-soft disabled:border-line disabled:bg-sunken disabled:text-faint",
  }[variant];
  // Phones get 44px targets; desktop keeps a slimmer 36px small button.
  const sizes = {
    sm: "min-h-11 sm:min-h-9 px-3.5 text-small",
    md: "min-h-11 px-4 text-body",
    lg: "min-h-13 px-6 text-subhead",
  }[size];
  return cx(
    "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-md tracking-[-0.01em] disabled:cursor-not-allowed",
    styles,
    sizes,
    className,
  );
}
