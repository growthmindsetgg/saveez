/** Class-name helpers. No "use client", so both server and client components can use them. */

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

export type ButtonVariant = "primary" | "ink" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

/** Classes for anything that should look like a button, including links (<Link className={buttonClass()}>). */
export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", className = "") {
  const styles = {
    // Chartreuse block with a black edge and a hard shadow; pressing sinks it into the shadow (.press).
    primary:
      "press border-2 border-outline bg-brand text-on-brand shadow-hard-2 hover:bg-brand-strong disabled:border-line disabled:bg-sunken disabled:text-muted disabled:shadow-none",
    ink: "press border-2 border-outline bg-ink text-canvas shadow-hard-2 hover:opacity-90 disabled:border-line disabled:bg-sunken disabled:text-muted disabled:opacity-100 disabled:shadow-none",
    secondary:
      "press border-2 border-outline bg-popover text-ink shadow-hard-1 hover:bg-brand-soft disabled:border-line disabled:text-muted disabled:shadow-none disabled:hover:bg-popover",
    ghost: "text-ink hover:bg-hover disabled:text-muted",
    danger: "press border-2 border-danger bg-popover text-danger hover:bg-danger-soft disabled:border-line disabled:text-muted",
  }[variant];
  // Phones get 44px targets; desktop keeps slimmer 36 and 40px controls.
  const sizes = {
    sm: "min-h-11 sm:min-h-9 rounded-[10px] px-3.5 text-[13px]",
    md: "min-h-11 rounded-[12px] px-4 text-[14px]",
    lg: "min-h-13 rounded-[14px] px-6 text-[15px]",
  }[size];
  return cx(
    "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap font-bold tracking-[-0.01em] disabled:cursor-not-allowed",
    styles,
    sizes,
    className,
  );
}
