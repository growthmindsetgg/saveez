# SaveEZ design system: "Neon Block"

Friendly, vibrant, Robinhood-adjacent, but unmistakably its own. Reference: poster lettering in
chunky chartreuse block letters with heavy black outlines on electric cobalt.

## Tokens (web/app/globals.css, never raw hex in components)

| Role | Light | Dark ("cobalt night") | Tailwind |
|---|---|---|---|
| Page | #f4f6ec | #08104a | bg-canvas |
| Card | #ffffff | #0f1a63 | bg-surface |
| Ink | #0b0b0b | #f5f8ff | text-ink, text-ink-soft, text-muted |
| Outline (edges, hard shadows) | #0b0b0b | #000 | border-outline |
| Brand FILL (chartreuse) | #d4ff1f | #d4ff1f | bg-brand + text-on-brand (black) |
| Accent TEXT / links | cobalt #1f3bff | chartreuse | text-brand-ink |
| Second colour fill | cobalt | cobalt | bg-cobalt + text-on-cobalt |
| Gain / loss | grow / danger | grow / danger | always with a sign or arrow |

Rules:
- Chartreuse is a FILL with black text. Never chartreuse text on a light surface (1.2:1). Never white text on chartreuse.
- At most two hues per viewport (chartreuse + cobalt) plus ink and status colours.
- Hard offset shadows, one direction (down-right): shadow-hard-1 (2px), shadow-hard-2 (4px), shadow-hard-3 (6px), shadow-card. Anything with shadow-card/pop/lg automatically gets a black edge.
- Outlines: border-2 border-outline on interactive blocks. Hairlines (border-line) only for table dividers.
- Radius by role: 10-12px buttons and inputs, 14-18px cards, full circles only for asset logos/avatars.
- Hover changes colour only, never lifts. Press sinks into the shadow (`press` class; buttonClass already does it).
- No glassmorphism, no glow shadows, no gradient text, no colored left-border cards, no all-caps eyebrow labels everywhere, no accented single word in headlines, no centered-hero-over-three-cards, no bento by default.

## Type

- Display: Dela Gothic One (`font-display`): headings and hero lettering. Single weight. Use `.block-type` for the poster look (chartreuse fill, black stroke, hard drop) only at 40px+ and sparingly (one per screen).
- Body/UI: Public Sans (`font-sans`), 14-16px, bold (700-800) for labels and buttons.
- Money figures: `font-display tabular-nums` automatically renders in heavy Public Sans with tabular digits (globals.css). Always `tabular-nums` on prices and balances.
- Display sizes with clamp(); tracking -0.01em; leading 0.9-0.95 for display.
- Sentence case everywhere. Plain words. No "Elevate/Seamless/Unleash". No em dashes in copy.

## Motion (CSS + WAAPI, no animation library)

Durations: press 140ms, UI 200ms (<300ms), enter 460ms, celebration 600-900ms. Easing: var(--ease-out) for enter/exit, var(--ease-in-out) for on-screen moves, var(--ease-back) only for rare celebratory pops.

Utility classes in globals.css:
- `fx-enter` (+ style `--i` index for stagger, capped at 5): entrance rise. Marketing and first-run screens; daily app screens get at most one container entrance.
- `fx-reveal`: scroll-driven reveal (falls back to static).
- `fx-pop`: badge/achievement pop with overshoot.
- `fx-float fx-loop` (+ `--i`, `--r`): idle float for decorative pieces only.
- `fx-marquee` inside `fx-marquee-wrap`: ticker strip (list rendered twice).
- `fx-shake`: rejected input.
- `fx-fill`: bars filled with transform scaleX.
- `fx-float-up`: "+25 XP" popping up.
- `press`: sink-into-shadow press.
- `block-type`, `highlight`, `dots` (halftone background).

Components:
- `components/fx/confetti.ts`: `fireConfetti()`, `fireConfettiFrom(el)`. ONLY after a confirmed transaction receipt or a real milestone. Never on submit.
- `components/fx/game-ui.tsx`: `LevelChip`, `XpBar`, `StreakFlame`, `ProgressRing`, `BadgeGrid`, `BadgeTile`, `BadgeIcon`, `AchievementToasts`, `SuccessCheck`.
- `lib/game.ts`: XP, levels, badges derived from on-chain state only (`GameInput`).
- `Money` in components/ui.tsx already counts up on change. Never animate numbers on review/confirm screens.

Hard rules:
- Motion never hides, delays or moves a number, fee or transaction step the user is reading or acting on.
- Every effect respects prefers-reduced-motion (the fx classes already fall back to a fade or nothing).
- Only transform and opacity animate. No `transition: all`. No scroll listeners. No setState per frame.
- Celebrations fire on confirmed state only.

## Accessibility and mobile
- Focus ring: 2px, var(--focus). Targets ≥ 44px on phones. Inputs ≥ 16px, `inputmode="decimal"` for amounts.
- `aria-live` for transaction status and toasts. Errors say how to fix.
- 100svh hero, 100dvh app shell, safe-area insets, never disable zoom.
