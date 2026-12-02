/** Class-name helpers. No "use client", so both server and client components can use them. */

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

export type ButtonVariant = "primary" | "ink" | "secondary" | "ghost" | "danger" | "danger-solid";
export type ButtonSize = "sm" | "md" | "lg";

/**
 * Classes for anything that should look like a button, including links (<Link className={buttonClass()}>).
 *
 * DIRECTION-V3 6.1 with the finish layer (FINISH-LAYER R3): `primary` is lacquered ink (near-white on
 * dark), one per view. `ink` is kept as an alias of primary so older pages compile. `secondary` is a surface button
 * with a soft hairline, `ghost` has no edge, `danger` is a quiet outlined destructive action and
 * `danger-solid` is only for the final destructive confirm. Chartreuse is never a button fill.
 * Weight 500 everywhere, 8px corners, press moves 1px down (.press-flat).
 */
export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", className = "") {
  const disabled = "disabled:border-transparent disabled:bg-sunken disabled:text-faint disabled:shadow-none";
  // Lacquered ink face (FINISH-LAYER R3, globals.css .face-primary): gradient, inner highlight and shade,
  // ink ring and a soft drop; the disabled look is in the same class.
  const primary = "face-primary";
  const styles = {
    primary,
    ink: primary,
    // Satin face with a darker bottom hairline (FINISH-LAYER R1, R3; globals.css .face-secondary).
    secondary: "face-secondary text-ink disabled:text-faint",
    ghost: "text-ink-soft hover:bg-hover hover:text-ink disabled:bg-transparent disabled:text-faint",
    danger:
      "border border-[color-mix(in_srgb,var(--danger)_30%,transparent)] bg-surface text-danger hover:bg-danger-soft disabled:border-line disabled:bg-sunken disabled:text-faint",
    "danger-solid": cx("bg-danger text-on-danger hover:opacity-90", disabled),
  }[variant];
  // Phones get 44px targets; desktop: sm 32px, md 40px, lg 48px.
  const sizes = {
    sm: "min-h-11 sm:min-h-8 px-3 text-small",
    md: "min-h-11 sm:min-h-10 px-4 text-[14px] leading-5",
    lg: "min-h-12 px-5 text-[15px] leading-5",
  }[size];
  return cx(
    "press-flat inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium tracking-[-0.005em] disabled:cursor-not-allowed",
    styles,
    sizes,
    className,
  );
}
