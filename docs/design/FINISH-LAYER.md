# SaveEZ finish layer: light, material and one showpiece

Status: proposal. Sits on top of docs/design/DIRECTION-V3.md and keeps its tokens, type, layout, colour
roles and hard rules. Section 1 lists the V3 clauses this layer amends; each needs owner sign-off before
code changes. Written 2026-12-02.

One sentence: SaveEZ stays a calm ink-and-paper product, but every surface now answers to one light
source above and slightly left. Ink things (the rail, the primary button, the vault card and the landing
stage) are lacquered and catch the light; paper things (cards, tables, forms) get a satin face and a
real contact shadow. Each screen has at most one showpiece that moves.

Why V3 still reads "simple 2D": the primary button is a flat fill, every card has the same faint shadow,
the rail is one flat colour, and nothing agrees on where the light comes from. In the owner's MindBridge
reference most of the "shine" is not in the UI at all: it is a photographed laptop on a soft lit backdrop,
one gradient promo card, and dot bars with a deep-to-light blue ramp. So the finish goes into (a) how the
product is presented (landing stage), (b) a few ink objects that can carry specular light, and (c) quiet
material cues everywhere else. It does not go onto numbers.

---

## 1. V3 clauses this layer amends (owner sign-off needed)

| V3 clause | V3 says | Finish layer says |
|---|---|---|
| 7.1 Hero stage | "No tilt, no 3D, no float animation." The mock bleeds 32px off the stage's right and bottom. | Pointer tilt on the stage only: at most 6deg around Y and 4deg around X, critically damped spring, desktop mouse only, off under reduced motion. Still no idle float or loop. The right bleed stays; the bottom bleed becomes a floor with a contact shadow and a soft reflection (recipe R7). |
| 6.1 Primary button | Flat ink, "no border, no shadow". | A lacquered ink face: 2-stop vertical gradient, 1px inner top highlight, 1px inner bottom shade, a 1px ink ring and a soft drop. Pressed state sinks. Text colour, size, weight and radius unchanged. |
| 5.3 Shadows | The four soft values. | Same names, refined layered values tinted with ink (measured from Mercury, Stripe, Linear), plus composite tokens that combine highlight and drop in one `box-shadow`. Still no offset hard shadows anywhere. |
| 5.4 Hero card | `Card variant="block"` = card + shadow-sm. | The hero tile on Dashboard and Employer becomes the "vault card", an ink satin object (R5). Still one per screen. |
| 3.2 Dark self-check | "No glows." `--rail-glow` is the one radial glow. | Still no coloured glow behind objects, on buttons or around cards. Two small additions: edge catch lights (white hairlines, not glows) and a halo on the one highlighted chart point on ink grounds (chartreuse at 0.2 alpha). |
| 6.14 and 6.7 Motion | UI motion under 200ms; charts get only a 200ms fade. | One decorative exception: the showpiece's hover sweep (1100ms, runs once per hover, never loops) and the tilt spring. Charts stay static; their gloss is static paint. |
| 6.11 Logo tile | No rim, no shadow. | Still no rim and no outer shadow. Adds an enamel highlight inside the tile (R10). |
| 6.1 Secondary button | Surface, soft hairline, shadow-xs. | Satin card face and a darker bottom hairline (R1, R3). |
| 6.6 KPI tiles | Every tile, including the hero tile, is a surface card. | The hero tile on Dashboard and Employer is the ink vault card (R5); the other tiles stay surface cards with the satin face. |
| 7.1 NextBuyCard | Surface, radius 12, shadow-md. | Smoked glass over the stage dot grid, with an ink solid fallback (R11). |
| 3.2 Chartreuse cap | Dark theme: at most three small chartreuse marks per screen (logo tile, active marker, one data highlight). | On Dashboard the vault card's lit plan dots ARE the screen's one data highlight, so no other chart on that screen gets a chartreuse point. The cap stays three. |

docs/design/DECISIONS.md is from the V2 era (its items 6, 7, 8, 11 and 12 were already replaced by V3).
Item 3 (inline `ReviewPanel` directly above one primary button) and item 7's spirit (nothing loud next to a
balance, price, fee or transaction step) still hold and are respected here: the review panel gets no finish,
and the vault card keeps its figure on a static plate (R5).

Not amended: 1px borders only, radius scale, colour roles, type, one primary per view, "chartreuse is never
a button fill", every notice and exit rule.

Stale documents to update after sign-off (not edited here):
- docs/design/SKILLS-VETTING.md ranks redesign-existing-projects with "grain, glass, spotlight borders that
  SaveEZ forbids". That was the V2 Neon Block rule; this layer allows grain on ink and one glass chip.
- .claude/skills/refactoring-ui/SKILL.md LOCAL NOTE says SaveEZ keeps hard offset shadows and black
  outlines. V3 removed both.
- CLAUDE.md "Look" line still describes heavy black outlines and hard offset shadows.

---

## 2. Rules of the layer

### 2.1 One light

- Key light: above and slightly left. In CSS gradients the lit end is the start of `160deg` (wide surfaces)
  or `180deg` (buttons, pills). Inner highlight is always on the top edge, inner shade on the bottom edge,
  drop shadows fall down (positive y, zero x).
- Highlights in white, shades in ink or black. Never a coloured highlight, never a coloured shadow except the
  existing ink tint `rgb(15 16 13 / x)`.
- On light faces a white top highlight is invisible (refactoring-ui techniques.md: the lit lip must be
  lighter than the face). So light faces show depth through the shade side: a slightly darker bottom border
  and a two-part shadow. Ink faces show it through the lit side: a white top hairline.

### 2.2 Material ladder (what each surface is made of)

| Material | Surfaces | Finish |
|---|---|---|
| Paper | canvas, app sheet ground | flat, no grain |
| Satin card | Card, KpiTile, tables, menus, popovers | near-flat 2-stop face, darker bottom hairline, two-part contact shadow (R1) |
| Lacquer (ink) | rail, primary button (light theme), tooltip, earned badge disc, avatar disc, closing band | top inner highlight, bottom inner shade, grain on large areas (R3, R4) |
| Satin metal (ink) | the vault card, the landing stage | brushed micro-streaks, one hard-edged window reflection, key light, edge catch, hover sweep (R5) |
| Enamel | logo tile (chartreuse on ink) | inner highlight top-left, inner shade bottom (R10) |
| Smoked glass | NextBuyCard on the landing stage only | real backdrop (dot grid), blur, rim (R11) |

Rule from the skeuomorphic-ui skill that we keep: one material per component; never mix glass, satin and
lacquer on one element.

### 2.3 Showpieces: at most one per screen

A showpiece is the only element on a screen that moves on its own terms (tilt, sweep). Static finish (grain,
edge catch, gloss) is not a showpiece.

| Screen | Showpiece | Notes |
|---|---|---|
| Landing | hero stage (tilt, floor, reflection) | closing band gets static lacquer only |
| Dashboard (Personal) | vault card (net worth) | hover sweep |
| Employer | treasury vault card | hover sweep |
| /xp | level card in vault material | hover sweep; confetti rules unchanged |
| Gifts | the gift box illustration (existing) | no new motion |
| Invest, Sell, Borrow, Risk, Pay, withdraw, repay, /start, Markets, Research | none | satin cards and lacquer button only |

### 2.4 Where shine and depth never go

- Never on or across a number, fee, rate, amount field, health value or the delta pill. On the vault card
  the window reflection and the sweep are confined to the card's right part (where the plan dots sit) and
  faded out before the figure column, so every figure sits on a static, evenly lit plate. Shine layers also
  sit under content (`z-index: 0`, content `z-index: 1`).
- Never on `ReviewPanel`, `ReviewRow`, `TxStatus`, transaction step lists, confirm sheets, the sticky
  `[data-action-bar]`, form fields, or the chat action and receipt cards. These stay V3-flat.
- Never on notices (`Notice`, `RiskNote`, `GeoNotice`, `SiteNotices`), the testnet strip or the launch
  strip. The strip stays solid, server rendered and always visible.
- Never a sweep or tilt while a value is loading or changing (skeleton, pending transaction).
- No gradient text (avoid-ai-design C6), no glow behind the product mock (M3), no lift-on-hover cards (M8),
  no floating 3D coins or glass objects (Dribbble R9 and the "3D glass" trend below).

---

## 3. Tokens to add to web/app/globals.css

Add to `:root`, and to BOTH dark blocks (`@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) }`
and `:root[data-theme="dark"]`). Literal values live only here; components use the names. Shadow tokens
that a utility needs go into `@theme inline` as `--shadow-*`.

### 3.1 Light (`:root`)

```css
:root {
  /* Light geometry */
  --light-angle: 160deg;

  /* Refined shadows (same names as V3, layered, ink-tinted). Two-part: contact + cast. */
  --shadow-xs: 0 1px 1px rgb(15 16 13 / 0.04), 0 1px 2px -1px rgb(15 16 13 / 0.06);
  --shadow-sm: 0 1px 1px rgb(15 16 13 / 0.04), 0 2px 4px -1px rgb(15 16 13 / 0.05), 0 6px 14px -6px rgb(15 16 13 / 0.07);
  --shadow-md: 0 1px 2px rgb(15 16 13 / 0.06), 0 6px 12px -4px rgb(15 16 13 / 0.08), 0 16px 32px -12px rgb(15 16 13 / 0.18);
  --shadow-lg: 0 2px 4px rgb(15 16 13 / 0.06), 0 12px 24px -8px rgb(15 16 13 / 0.12), 0 32px 64px -20px rgb(15 16 13 / 0.30);

  /* Satin card */
  --card-face: linear-gradient(180deg, #ffffff 0%, #fcfcfa 100%);
  --line-under: rgb(15 16 13 / 0.12);          /* bottom border of raised light surfaces */
  --shadow-card: var(--shadow-sm);
  --shadow-card-hover: 0 1px 1px rgb(15 16 13 / 0.05), 0 3px 6px -2px rgb(15 16 13 / 0.07), 0 10px 20px -8px rgb(15 16 13 / 0.10);

  /* Lacquer (ink faces, used on light pages) */
  --hi-ink: rgb(255 255 255 / 0.14);           /* 1px inner top highlight on ink */
  --lo-ink: rgb(0 0 0 / 0.40);                 /* 1px inner bottom shade on ink */
  --catch: rgb(255 255 255 / 0.22);            /* edge catch light on ink edges (R2) */
  --catch-sheet: rgb(255 255 255 / 0.70);      /* edge catch where a light sheet meets ink */

  /* Primary button (ink in light theme) */
  --primary-face: linear-gradient(180deg, #2a2c26 0%, #0f100d 100%);
  --primary-sheen: linear-gradient(180deg, rgb(255 255 255 / 0.08), rgb(255 255 255 / 0) 70%);
  --primary-ring: #0f100d;
  --primary-shadow:
    inset 0 1px 0 rgb(255 255 255 / 0.16),
    inset 0 -1px 0 rgb(0 0 0 / 0.50),
    0 0 0 1px var(--primary-ring),
    0 1px 2px rgb(15 16 13 / 0.24),
    0 6px 14px -6px rgb(15 16 13 / 0.40);
  --primary-shadow-press:
    inset 0 2px 4px rgb(0 0 0 / 0.45),
    0 0 0 1px var(--primary-ring);

  /* Vault card and stage (satin metal on ink; same in both themes except --vault-base) */
  --vault-base: linear-gradient(180deg, #1d1e1a 0%, #0e0f0c 100%);
  --vault-key: radial-gradient(120% 90% at 0% 0%, rgb(255 255 255 / 0.10), rgb(255 255 255 / 0) 55%);
  --vault-window: linear-gradient(115deg, transparent 0 34%, rgb(255 255 255 / 0.05) 34.5% 41%, transparent 41.5%);
  --vault-brush: repeating-linear-gradient(0deg, rgb(255 255 255 / 0.014) 0 1px, transparent 1px 3px);
  --vault-sweep: linear-gradient(105deg, transparent 42%, rgb(255 255 255 / 0.07) 50%, transparent 58%);
  --shadow-vault: 0 1px 2px rgb(15 16 13 / 0.10), 0 10px 20px -8px rgb(15 16 13 / 0.20), 0 28px 56px -24px rgb(15 16 13 / 0.45);
  --shadow-sheet-on-ink: 0 0 0 1px rgb(0 0 0 / 0.35), 0 18px 36px -18px rgb(0 0 0 / 0.55), 0 40px 80px -24px rgb(0 0 0 / 0.60);

  /* Grain: white specks, baked alpha (about 0.05 average). Ink surfaces only. CSP allows data: images. */
  --grain: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.8' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 .1 0 0 0 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");

  /* Rail */
  --rail-sheen: linear-gradient(180deg, rgb(255 255 255 / 0.035), rgb(255 255 255 / 0) 30%);
  --rail-key: radial-gradient(140% 50% at 0% 0%, rgb(255 255 255 / 0.04), rgb(255 255 255 / 0) 60%);
  --rail-key-active: inset 0 1px 0 rgb(255 255 255 / 0.06), 0 1px 2px rgb(0 0 0 / 0.40);
  --rail-vignette: radial-gradient(150% 90% at 50% 40%, transparent 55%, rgb(0 0 0 / 0.28) 100%);

  /* Gloss for data marks and pills (static) */
  --gloss: rgb(255 255 255 / 0.22);
  --gloss-pill: linear-gradient(180deg, rgb(255 255 255 / 0.22), rgb(255 255 255 / 0) 55%);
  --bead-hi: rgb(255 255 255 / 0.38);          /* the specular dot on filled dot-grid dots */
  --point-halo: color-mix(in oklab, var(--data-1) 16%, transparent);

  /* Focus light: removed (December 2026). Keyboard focus is the one 2px ring, see R12. */

  /* Motion */
  --ease-out-quart: cubic-bezier(0.25, 1, 0.5, 1);
}
```

### 3.2 Dark (both dark blocks)

```css
  --shadow-xs: 0 1px 2px rgb(0 0 0 / 0.40);
  --shadow-sm: 0 1px 2px rgb(0 0 0 / 0.40), 0 4px 10px -4px rgb(0 0 0 / 0.45);
  --shadow-md: 0 2px 4px rgb(0 0 0 / 0.45), 0 16px 32px -12px rgb(0 0 0 / 0.65);
  --shadow-lg: 0 4px 8px rgb(0 0 0 / 0.45), 0 32px 64px -20px rgb(0 0 0 / 0.75);

  --card-face: linear-gradient(180deg, #181915 0%, #141512 100%);
  --line-under: rgb(255 255 255 / 0.12);        /* dark: used as the brighter TOP edge, see R1 */
  --shadow-card: inset 0 1px 0 rgb(255 255 255 / 0.05), var(--shadow-sm);
  --shadow-card-hover: inset 0 1px 0 rgb(255 255 255 / 0.07), var(--shadow-sm);

  --hi-ink: rgb(255 255 255 / 0.10);
  --lo-ink: rgb(0 0 0 / 0.50);
  --catch: rgb(255 255 255 / 0.18);
  --catch-sheet: rgb(255 255 255 / 0.16);

  /* Primary is near-white on dark: shade the bottom, no top highlight (it would be invisible). */
  --primary-face: linear-gradient(180deg, #ffffff 0%, #e2e4dc 100%);
  --primary-sheen: linear-gradient(180deg, rgb(255 255 255 / 0.5), rgb(255 255 255 / 0) 70%);
  --primary-ring: rgb(0 0 0 / 0.60);
  --primary-shadow:
    inset 0 -1px 0 rgb(15 16 13 / 0.16),
    0 0 0 1px var(--primary-ring),
    0 1px 2px rgb(0 0 0 / 0.50),
    0 6px 16px -6px rgb(0 0 0 / 0.70);
  --primary-shadow-press:
    inset 0 2px 3px rgb(15 16 13 / 0.18),
    0 0 0 1px var(--primary-ring);

  --vault-base: linear-gradient(180deg, #1a1b18 0%, #10110e 100%);
  --shadow-vault: 0 0 0 1px rgb(255 255 255 / 0.06), 0 2px 4px rgb(0 0 0 / 0.45), 0 28px 56px -24px rgb(0 0 0 / 0.80);
  --shadow-sheet-on-ink: 0 0 0 1px rgb(255 255 255 / 0.06), 0 40px 80px -24px rgb(0 0 0 / 0.80);

  --gloss: rgb(255 255 255 / 0.16);
  --bead-hi: rgb(255 255 255 / 0.30);
  --point-halo: color-mix(in oklab, var(--data-1) 22%, transparent);
```

Contrast checks (WCAG 2, computed): white on the lightest primary stop `#2a2c26` is about 14:1; ink
`#0f100d` on the darkest dark-primary stop `#e2e4dc` is about 14.8:1. Rail ink `#f3f4ef` on the vault card
at its brightest sweep frame (base about `#1d1e1a` plus 0.10 key plus 0.07 sweep, roughly `#3a3b37`) stays
above 10:1. Re-measure each pairing in the browser after implementation; the alphas above are starting
points.

### 3.3 Fallback blocks (append after everything above)

```css
@media (prefers-contrast: more) {
  /* :root:root:root (0,3,0) beats both dark blocks (0,2,0), whatever the source order. */
  :root:root:root { --card-face: none; --primary-face: none; --primary-sheen: none; --grain: none;
          --vault-window: none; --vault-brush: none; --vault-sweep: none; --rail-sheen: none; --rail-key: none; --rail-vignette: none; }
}
@media (prefers-reduced-transparency: reduce) {
  .glass-smoke { background: var(--rail-card) !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
}
@media (forced-colors: active) {
  .finish-catch::before, .face-primary::before, .vault-shine, .stage-floor, .stage-contact, .stage-reflection { content: none; display: none; }
  .face-primary { box-shadow: none; border: 1px solid ButtonText; }
}
```

`prefers-reduced-transparency` is not Baseline (Chromium 118+, Firefox behind a flag, Safari no), so every
translucent element is built solid-first and only enhanced inside `@supports (backdrop-filter: blur(1px))`.

---

## 4. Recipes

All class names below are new utility classes in globals.css (`@layer components`), so components keep
using tokens only.

### R1. Satin card (Card, KpiTile, menus, tables)

```css
.surface-card {
  background: var(--card-face), var(--surface);
  border: 1px solid var(--line);
  border-bottom-color: var(--line-under);     /* light: shade side darker */
  box-shadow: var(--shadow-card);
}
:root[data-theme="dark"] .surface-card { border-bottom-color: var(--line); border-top-color: var(--line-under); }
/* plus the same rule inside the prefers-color-scheme dark block */
.surface-card[data-variant="block"] { box-shadow: var(--shadow-md); }
```

- No hover lift on cards. Clickable cards (Markets rows, plan cards that link) change `box-shadow` to
  `--shadow-card-hover` in 150ms ease, inside `@media (hover: hover) and (pointer: fine)`.
- Popovers and menus: `.surface-card` plus `--shadow-md`. Modals and sheets: `--shadow-lg`.
- Source: make-interfaces-feel-better surfaces.md (layered transparent shadows), refactoring-ui
  techniques.md (two-part shadows, shade side on light faces), Mercury's three-layer ink-tinted shadow
  (`rgba(28,28,35,0.02) 0 10px 16px, 0.04 0 6px 10px, 0.09 0 0 3px`, measured).

### R2. Edge catch light (the Linear hairline)

Measured on linear.app: an extra 1px border at `rgba(255,255,255,0.08)` on top of the frame's own border,
masked by `radial-gradient(200px 200px at 0 0, #000 0%, rgba(0,0,0,.6) 30%, rgba(0,0,0,.2) 50%, transparent 70%)`,
so the edge brightens near one corner and fades. No `mask-composite` needed because only the border paints.

```css
.finish-catch { position: relative; isolation: isolate; }
.finish-catch::before {
  content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; z-index: 2;
  border: 1px solid var(--catch);
  -webkit-mask: radial-gradient(260px 180px at 0 0, #000 0%, rgb(0 0 0 / 0.6) 30%, rgb(0 0 0 / 0.2) 50%, transparent 70%);
          mask: radial-gradient(260px 180px at 0 0, #000 0%, rgb(0 0 0 / 0.6) 30%, rgb(0 0 0 / 0.2) 50%, transparent 70%);
}
.finish-catch[data-catch="sheet"]::before { border-color: var(--catch-sheet); }
```

Where: the landing stage, the vault card, the rail promo card, the landing product mock sheet (`data-catch="sheet"`,
because there a light sheet edge meets ink), the closing band. Not on light cards on light ground (invisible).

Gradient border alternative (when a full ring is wanted, e.g. the vault card in dark theme): the masked ring
from pedronauck glass.css, adapted:

```css
.finish-ring::before {
  content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none;
  background: linear-gradient(var(--light-angle), rgb(255 255 255 / 0.24) 0%, rgb(255 255 255 / 0.08) 32%,
              rgb(255 255 255 / 0.03) 62%, rgb(255 255 255 / 0.10) 100%);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor;
          mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);         mask-composite: exclude;
}
```

### R3. Lacquered primary button (components/styles.ts)

Measured references: Raycast's light button (`inset 0 1px 0.4px #fff`, `inset 0 -1px 0.4px rgba(0,0,0,.2)`,
a dark 2px ring); Linear's invert button (five-layer soft drop, max 0.08 alpha).

```css
.face-primary {
  position: relative; isolation: isolate;
  background: var(--primary-face), var(--primary);
  color: var(--on-primary);
  box-shadow: var(--primary-shadow);
  transition: box-shadow 120ms ease, transform 100ms ease;
}
.face-primary::before {                 /* hover sheen: animate opacity, never the gradient */
  content: ""; position: absolute; inset: 0; border-radius: inherit; z-index: -1; pointer-events: none;
  background: var(--primary-sheen); opacity: 0; transition: opacity 120ms ease;
}
@media (hover: hover) and (pointer: fine) { .face-primary:hover::before { opacity: 1; } }
.face-primary:active { transform: translateY(1px); box-shadow: var(--primary-shadow-press); }
.face-primary:active::before { opacity: 0; }
.face-primary:disabled { background: var(--sunken); color: var(--faint); box-shadow: none; transform: none; }
.face-primary:disabled::before { content: none; }
.face-primary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; } /* the ring only: no halo (R12) */
@media (prefers-reduced-motion: reduce) { .face-primary, .face-primary::before { transition: none; } .face-primary:active { transform: none; } }
```

- `buttonClass("primary")` becomes `cx("face-primary", ...)` instead of `bg-primary hover:bg-primary-hover`.
  `ink` stays an alias. `danger-solid` gets the same geometry with `--danger` (a separate `--danger-face`
  token pair if wanted; keep it flat if unsure, it only appears on the final destructive confirm).
- The inverted primary on the closing band and anywhere on ink grounds uses the dark-theme face values
  through a scoped class:

```css
.on-ink {
  --primary: #f3f4ef; --on-primary: #0f100d; --focus: var(--brand);
  --primary-face: linear-gradient(180deg, #ffffff 0%, #e2e4dc 100%);
  --primary-sheen: linear-gradient(180deg, rgb(255 255 255 / 0.5), rgb(255 255 255 / 0) 70%);
  --primary-ring: rgb(0 0 0 / 0.60);
  --primary-shadow: inset 0 -1px 0 rgb(15 16 13 / 0.16), 0 0 0 1px var(--primary-ring), 0 1px 2px rgb(0 0 0 / 0.50), 0 6px 16px -6px rgb(0 0 0 / 0.70);
  --primary-shadow-press: inset 0 2px 3px rgb(15 16 13 / 0.18), 0 0 0 1px var(--primary-ring);
}
```
- Secondary: satin card face (`--card-face`), `--line-under` bottom border, `--shadow-xs`. Ghost: unchanged.
- Never chartreuse. Text 14 to 15px, weight 500, unchanged.

### R4. Ink rail: sheen, key light, grain

```css
.rail-finish {
  background-color: var(--rail);
  background-image: var(--rail-sheen), var(--rail-key), var(--rail-vignette), var(--grain);
  background-size: auto, auto, auto, 160px 160px;
}
.rail-finish [aria-current="page"] { box-shadow: var(--rail-key-active); }   /* RailNav sets aria-current (shell.tsx line 952) */
```

- Static. The chartreuse active bar and icon stay as V3 6.10.
- The account switcher button and the user row get `box-shadow: inset 0 1px 0 var(--hi-ink)`.
- Rail promo card: keep its one radial glow, add `.finish-catch`. Its background is set by an inline
  `style={{ backgroundImage: ... }}` in `RailPromo`, so add the grain there:
  `backgroundImage: "radial-gradient(120% 80% at 100% 0%, var(--rail-glow), transparent 60%), var(--grain)"`.
- The ink frame behind the sheet is the flex row's `lg:bg-rail` (Shell, shell.tsx line 1129): give it the
  same `.rail-finish` layers so rail and frame read as one lacquered piece.
- The app sheet (shell.tsx line 1133, canvas with `lg:my-2 lg:mr-2 lg:rounded-xl lg:border`) sits on that
  ink frame: add `box-shadow: var(--shadow-sheet-on-ink)` and `.finish-catch[data-catch="sheet"]` from `lg`
  up only, so the light sheet reads as a lit object resting on ink (the MindBridge composition). Phones have
  no ink frame and get neither.

### R5. The vault card (showpiece in the app)

An ink satin-metal object for the one hero figure. The idea comes from 3d-metal-material: metal reads as
metal only when a dark surround holds a few bright, hard-edged things to reflect, with roughness that varies.
In CSS that is: a dark base, one key light, one crisp-edged "window" band, a faint brushed streak, an edge
catch, and a highlight that moves only when the person hovers.

```css
.vault {
  position: relative; isolation: isolate; overflow: hidden;
  border-radius: var(--r-xl);                       /* 16px */
  /* Scoped remap: KpiTile's text-ink, text-muted, text-icon-quiet and text-cents read these tokens
     (the @theme inline block emits var(--ink) etc.), so they flip to rail colours inside the card. */
  --ink: var(--rail-ink); --ink-soft: var(--rail-ink-soft); --muted: var(--rail-muted);
  --faint: var(--rail-muted); --icon-quiet: var(--rail-muted); --cents: var(--rail-muted);
  --focus: var(--brand); --line: var(--rail-line);
  color: var(--rail-ink);
  background-color: var(--rail);
  background-image: var(--vault-key), var(--vault-brush), var(--grain), var(--vault-base);
  background-size: auto, auto, 160px 160px, auto;
  box-shadow: var(--shadow-vault), inset 0 1px 0 var(--hi-ink), inset 0 -1px 0 var(--lo-ink);
}
.vault > * { position: relative; z-index: 1; }
/* The figure column (left ~55%) is a static plate. Reflection and sweep live only in a fixed window
   on the right: <span class="vault-shine" aria-hidden><i /></span> as the card's first child. */
.vault-shine {
  position: absolute !important; top: 0; bottom: 0; left: 55%; right: 0; z-index: 0 !important;
  overflow: hidden; pointer-events: none;
  background: var(--vault-window);                                  /* hard-edged window reflection, static */
  -webkit-mask: linear-gradient(90deg, transparent, #000 25%);
          mask: linear-gradient(90deg, transparent, #000 25%);
}
.vault-shine > i {                                                  /* specular sweep, hover only */
  position: absolute; inset: 0 -100%; background: var(--vault-sweep);
  opacity: 0; transform: translateX(-50%);
}
@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {
  .vault:hover .vault-shine > i { opacity: 1; transform: translateX(50%);
    transition: transform 1100ms var(--ease-out-quart), opacity 200ms ease; }
}
@media (max-width: 639px) { .vault-shine { display: none; } }       /* one column: the figure spans the card */
```

- Leaving hover has no transition, so the band resets invisibly; it never sweeps backwards and never loops.
- The window (`.vault-shine`) never moves and clips its child; only the inner band translates, so the
  motion is compositor-only and can never reach the figure, the label or the delta pill.
- Content: label, the figure at display-1 with `DimCents`, "Put in $X", and the existing `DeltaPill` (its
  soft grounds are opaque, so its contrast holds). The token remap above handles the colours.
- Signature: if the person has a running plan, the real dot grid of the largest plan (`runsDone`,
  `buysLeft`) in the card's lower right, filled dots chartreuse (light on ink), with its text line. No plan:
  no dots. Never decorative fake progress inside a data card.
- Focus inside the card uses `.focus-on-ink` (chartreuse ring, 16:1).
- Same object on Employer (treasury balance and coverage meter) and on /xp (level card). One per screen.

### R6. Landing tilt (product mock and NextBuyCard)

No motion library is installed (package.json has none), so a small client hook writes `transform` directly on
the tilt group. Spring parameters follow apple-design (critically damped, damping ratio 1) and emil-design-eng
(springs for decorative pointer tracking). Max 6deg Y, 4deg X; perspective 1400px.

```tsx
"use client";
import { useEffect, useRef, type RefObject } from "react";

const MAX_X = 4, MAX_Y = 6, K = 170, C = 2 * Math.sqrt(K); // critically damped

export function useTilt<T extends HTMLElement>(stageRef: RefObject<HTMLElement | null>) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const stage = stageRef.current, el = ref.current;
    if (!stage || !el) return;
    const ok = matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (min-width: 1024px)");
    const s = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };
    let raf = 0, last = 0, rect: DOMRect | null = null;
    const reset = () => { cancelAnimationFrame(raf); raf = 0; last = 0; Object.assign(s, { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 }); el.style.transform = ""; };
    const step = (t: number) => {
      const dt = Math.min((t - (last || t)) / 1000, 1 / 30); last = t;
      s.vx += (K * (s.tx - s.x) - C * s.vx) * dt; s.x += s.vx * dt;
      s.vy += (K * (s.ty - s.y) - C * s.vy) * dt; s.y += s.vy * dt;
      el.style.transform = `rotateX(${s.x.toFixed(3)}deg) rotateY(${s.y.toFixed(3)}deg)`;
      const rest = Math.abs(s.tx - s.x) + Math.abs(s.ty - s.y) + Math.abs(s.vx) + Math.abs(s.vy) < 0.005;
      if (rest) { raf = 0; last = 0; } else raf = requestAnimationFrame(step);
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(step); };
    const enter = () => { rect = stage.getBoundingClientRect(); };          // measure once, not per frame
    const stale = () => { rect = null; };                                   // scroll or resize: re-measure lazily
    const move = (e: PointerEvent) => {
      if (!ok.matches || e.pointerType !== "mouse") return;
      rect ??= stage.getBoundingClientRect();
      s.ty = ((e.clientX - rect.left) / rect.width - 0.5) * 2 * MAX_Y;
      s.tx = -((e.clientY - rect.top) / rect.height - 0.5) * 2 * MAX_X;
      kick();
    };
    const leave = () => { s.tx = 0; s.ty = 0; kick(); };
    const io = new IntersectionObserver(([e]) => { if (!e.isIntersecting) reset(); });
    const media = () => { if (!ok.matches) reset(); };
    io.observe(stage);
    stage.addEventListener("pointerenter", enter);
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerleave", leave);
    window.addEventListener("resize", stale);
    window.addEventListener("scroll", stale, { passive: true });
    ok.addEventListener("change", media);
    return () => {
      reset(); io.disconnect();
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
```

The scroll listener only nulls a cached value (no reads, no writes), so it costs nothing per frame.

Wiring: hero.tsx and product-mock.tsx stay server components. Add a small client wrapper,
`web/components/landing/tilt-stage.tsx` (`"use client"`), that renders the stage `div`, calls `useTilt`
(new `web/lib/useTilt.ts`) and takes the server-rendered `ProductMock` as `children` inside the tilt group.
The stage keeps `overflow-hidden`; the tilt group itself has no overflow (or 3D flattens), its parent has
`perspective: 1400px`. `NextBuyCard` stays outside the tilt group (see R11). The rAF loop stops when the
spring settles, when the stage leaves the viewport, and when the media query stops matching. Touch, pen,
keyboard, reduced motion and widths under 1024px get the static V3 composition.

The "Sample data" badge stays top-left on the mock; at 6deg it stays legible. Check that.

### R7. Floor, contact shadow and reflection (landing)

The mock currently bleeds off the stage bottom, so there is no floor. Amend the composition: keep the right
bleed, end the mock at least 56px above the stage's bottom edge on lg and up, and add three static layers
inside the stage, under the tilt group:

```css
.stage-floor {          /* light pool on the floor, Linear's hero ends in a lit floor (measured) */
  position: absolute; inset: auto 0 0 0; height: 45%; pointer-events: none;
  background: radial-gradient(60% 70% at 50% 100%, rgb(255 255 255 / 0.07), transparent 70%);
}
.stage-contact {        /* contact shadow under the sheet, follows nothing, never moves */
  position: absolute; height: 28px; pointer-events: none;
  background: radial-gradient(50% 50% at 50% 50%, rgb(0 0 0 / 0.55), transparent 70%);
}
.stage-reflection {     /* the sheet's bright mass mirrored, no content duplicated */
  position: absolute; height: 72px; pointer-events: none;
  background: linear-gradient(180deg, color-mix(in oklab, var(--canvas) 14%, transparent), transparent);
  -webkit-mask: linear-gradient(90deg, transparent, #000 15%, #000 85%, transparent);
          mask: linear-gradient(90deg, transparent, #000 15%, #000 85%, transparent);
}
```

- Position `.stage-contact` and `.stage-reflection` with the mock's left offset and width, top at the mock's
  bottom plus 4px. They are `aria-hidden` divs, not a DOM clone, so no sample numbers are duplicated and
  screen readers hear nothing new.
- Not `-webkit-box-reflect` (no Firefox support, reflects the tilt and costs a full extra paint).
- If the owner keeps the bottom bleed, ship `.stage-floor` only.

### R8. Grain

- Ink surfaces only: rail, vault card, stage, rail promo, closing band. Applied as a background layer (the
  `--grain` token), never as a fixed full-page overlay and never over light text areas or forms.
- Strength baked in the token (alpha coefficient `.1` on the red channel, about 0.05 average). Tune between
  `.06` and `.12`. Awwwards color.md gives 0.04 to 0.10 for CSS grain; pedronauck keeps 1 to 3 percent visible.
- Check at 100 percent and 125 percent Windows scaling that it reads as texture, not dirt.

### R9. Chart gloss (components/charts/*)

All static paint. Values stay in text (legend, labels), as V3 6.7 requires.

- **Dot grid beads** (dot-grid.tsx): each filled dot gets a second circle offset up-left (`cx - r*0.3`,
  `cy - r*0.3`, `r*0.38`) filled `var(--bead-hi)`. No gradient ids needed, server-safe. On ink grounds
  filled dots are chartreuse with the same bead. The next dot keeps its plain ring.
- **Highlighted column ramp** (MindBridge): when a column or segment is the highlighted one, fill it with a
  vertical ramp from `--data-1` at the bottom to `--data-2` at the top; others stay flat `--data-3`/`--data-4`.
- **Donut satin** (donut.tsx): one absolutely positioned div over the ring, no SVG ids:
  `background: radial-gradient(80% 80% at 30% 15%, var(--gloss), transparent 60%)`, masked to the ring with
  `mask: radial-gradient(circle closest-side, transparent calc(100% - 16px), #000 calc(100% - 15.5px), #000 calc(100% - 0.5px), transparent 100%)`
  (`closest-side` makes 100% the ring's outer radius; replace 16px with `stroke`). The 2px surface gaps stay visible.
- **Segmented meter and XP bar**: filled segments `background-image: var(--gloss-pill)` over the fill colour.
- **Highlighted point**: light grounds: 4px `--data-1` dot, 2px `--surface` ring, a 10px circle behind it
  filled `--point-halo`. Ink grounds: 4px chartreuse dot with a 2px ink ring and a 12px halo
  `color-mix(in oklab, var(--brand) 20%, transparent)`. Never a CSS `filter` glow, never chartreuse on light.
- **Area fill**: keep the V3 `--chart-area` to transparent gradient; add a 1px `--gloss` line 1px under the
  stroke only on ink grounds.
- **Tooltip**: `background: var(--tooltip)` plus `box-shadow: var(--shadow-md), inset 0 1px 0 var(--hi-ink)`.

### R10. Small lacquer and enamel objects

- Logo tile (chartreuse on ink): `background-image: radial-gradient(120% 90% at 30% 0%, rgb(255 255 255 / 0.45), transparent 60%)`
  and `box-shadow: inset 0 -1px 0 rgb(0 0 0 / 0.18)`. On light grounds (ink tile, chartreuse S) use the
  lacquer `inset 0 1px 0 var(--hi-ink)`.
- Earned badge disc and avatar disc: Raycast's dock key (measured `radial-gradient(79% 79% at 42% 0, #787878, #282828)`
  plus `inset 0 1px 0 rgba(255,255,255,.19)`), redone in our ink: `radial-gradient(80% 80% at 40% 0%, #34362f, var(--outline))`
  as a token `--disc-face`, plus `inset 0 1px 0 var(--hi-ink)`.
- Count badge on the rail and the segmented "strong" thumb: `inset 0 1px 0 var(--hi-ink)`.

### R11. One glass chip (landing NextBuyCard)

The only translucent surface in the product, because it is the only one floating over a backdrop with real
detail (the stage dot grid). Glass over flat canvas just reads as a grey box (pedronauck, awwwards).

```css
.glass-smoke {                                      /* solid twin first: an ink chip, rail-ink text, both themes */
  background: var(--rail-card);
  color: var(--rail-ink);
  --ink: var(--rail-ink); --muted: var(--rail-muted);
  border: 1px solid var(--rail-line);
  box-shadow: inset 0 1px 0 var(--hi-ink), var(--shadow-md);
}
@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .glass-smoke {
    background: rgb(20 21 18 / 0.58);
    -webkit-backdrop-filter: blur(12px) saturate(1.4);
            backdrop-filter: blur(12px) saturate(1.4);
    border-color: rgb(255 255 255 / 0.10);
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.12), inset 0 -1px 0 rgb(0 0 0 / 0.30), var(--shadow-md);
  }
}
```

The reduced-transparency block in 3.3 switches it back to `var(--rail-card)` (not `--popover`, which is
white in light theme). Never animate the blur. Keep the chip outside the tilt group's 3D context: blur
inside `preserve-3d` is unreliable and would re-blur every frame. If parallax is wanted, the tilt hook may
write a small 2D `translate3d(x, y, 0)` (at most 4px) on the chip. The marketing header, the app top bar and
the phone action bars stay solid.

### R12. Focus and hover light

- Focus: the V3 2px `--focus` outline with a gap is the only focus mark on buttons, chips, tabs and cards.
  The soft `--focus-halo` planned here was built and then removed (December 2026): next to the ring it
  doubled the mark, and on chips and tabs it replaced their own shadow, so they jumped on focus. After a
  mouse or touch interaction no ring is drawn (`components/focus-modality.tsx`); text fields keep their
  border-and-edge focus from V3 6.2. Ink grounds keep `.focus-on-ink`.
- Hover on cards: no lift, no scale. Clickable cards change shadow (R1). The vault card sweeps (R5).
- Hover on list rows and nav: V3 tints unchanged.
- No pointer-following spotlight borders anywhere (avoid-ai-design K10). The landing tilt is the only
  pointer-driven effect.

---

## 5. Performance and accessibility rules

- Animate only `transform` and `opacity`: tilt (transform on the group), sweep (transform and opacity on a
  pseudo-element), hover sheen (opacity). Never animate a gradient, `background-position`, `box-shadow`
  on large surfaces, blur, or a CSS variable on a parent with children (emil-design-eng, fixing-motion-performance).
- The tilt hook measures on `pointerenter` and resize only, writes transform only, and stops its loop when
  settled or offscreen. No scroll listeners.
- `backdrop-filter`: only R11, one small element. Never on scrolling regions, the sheet, the rail or the top bar.
- No `will-change` unless a shift or dropped frames are measured; then only on the tilt group.
- Grain is a 160px repeating background tile, painted once; no full-viewport fixed layers.
- Reduced motion: no tilt, no sweep, no press translate; state changes still happen instantly.
- Touch and pen: no tilt, no hover sweep (`(hover: hover) and (pointer: fine)` gate plus `pointerType === "mouse"`).
- Reduced transparency: R11 becomes solid. `prefers-contrast: more`: gradients, grain and sheens off,
  cards keep borders. `forced-colors`: every decorative pseudo-element off.
- Contrast stays WCAG AA: measure text against the lightest gradient stop and the brightest sweep frame.
  `--line` and the catch lights stay decorative; no control depends on them.
- Motion never delays a number: figures render at once; the sweep is hover-only and under the text.
- Budget check after implementation: Lighthouse shows no "non-composited animations", CLS stays 0 on the
  landing hero (the floor and reflection are absolutely positioned inside a fixed-height stage).

## 6. Brand rules kept

- Semantic tokens only in components; literal colours live in globals.css.
- Chartreuse is never a button fill and appears only as light on ink (logo tile, active rail marker, dot
  beads on ink, the one highlighted point on ink with its halo).
- Cobalt is data and focus. No purple, no multi-hue gradients, no gradient text.
- No em dashes in user-facing copy (this layer adds no copy).
- The testnet strip stays solid and visible; jurisdiction notices, risk notes and site notices keep their
  wording and get no finish. Nothing adds a step or a delay in front of sell, withdraw or repay; Sell stays
  under Invest in the rail.
- Sample numbers on the landing mock keep the "Sample data" badge, visible at every tilt angle.

## 7. Posh versus slop: the discriminators

| Technique | Slop version (avoid) | SaveEZ version |
|---|---|---|
| 3D tilt | every card tilts, big angles, idle wobble ("3D Card" kit) | one object (the landing stage), 6deg max, pointer only, springs back |
| Shine sweep | looping shimmer on buttons ("Shimmer Button") | hover-only, once, one showpiece per screen, under content |
| Glass | glass on everything, glass over flat colour | one smoked chip over the dot grid, solid fallback |
| Glow | coloured halos behind products and buttons | none; a 0.2 alpha halo only on the one chart point on ink |
| Gradient borders | rainbow or animated borders ("Border Beam") | white hairline catch light from one corner, one light direction |
| Metal | fake 3D coins, chrome blobs, iridescence | graphite satin card with one window reflection, as a container for real data |
| Grain | grain over the whole page and text | ink surfaces only, about 5 percent |
| Depth | `rounded-2xl shadow-lg` on every card | material ladder: satin cards, lacquer ink, one raised object |

## 8. File-by-file implementation (ordered by visual impact)

Do not start before sign-off of section 1. Each step ships on its own.

1. **web/app/globals.css**: tokens from section 3 (both dark blocks too), expose `--shadow-vault`,
   `--shadow-card-hover`, `--shadow-sheet-on-ink` in `@theme inline`; add `.surface-card`, `.finish-catch`,
   `.finish-ring`, `.face-primary`, `.rail-finish`, `.vault`, `.glass-smoke`, `.stage-floor`,
   `.stage-contact`, `.stage-reflection`, `.on-ink`, and the fallback blocks. Refined shadow values alone
   change every screen.
2. **web/components/styles.ts** `buttonClass`: primary and ink use `face-primary`; secondary gets the satin
   face and `--line-under`; sizes, weight and radius unchanged.
3. **web/components/shell.tsx** `Rail` and the `Shell` frame row (`lg:bg-rail`): `rail-finish` on both;
   active nav item key shadow; `AccountSwitcher` and user row inner highlight; `RailPromo` adds
   `finish-catch` and grain in its inline style; `LogoMark` enamel (R10); `Avatar` disc face; the sheet
   wrapper gets `--shadow-sheet-on-ink` and the sheet catch from `lg` up.
4. **web/components/ui.tsx**: `Card` uses `.surface-card` (block variant `--shadow-md`); `KpiTile` uses
   `.surface-card` and gets `material="vault"` for the hero tile (R5): the `.vault` class (its token remap
   flips the text colours) and an `aria-hidden` `<span className="vault-shine"><i /></span>` as first child; `Segmented`
   strong thumb and count badges get `--hi-ink`; `HealthMeter` and `SplitBar` fills get `--gloss-pill`;
   tooltip (`InfoTip`) gets the inner highlight. `ReviewPanel`, `ReviewRow`, `Notice`, `RiskNote`, `TxStatus`,
   `Field`, `Select` stay untouched.
5. **web/components/landing/hero.tsx**: stage gets `vault`-style background minus the sweep
   (`--vault-key`, `--grain`, base; no `.vault` class, so no token remap and no shine window),
   `finish-catch`, the floor, contact and reflection layers (R7), and the tilt through the new client wrapper
   `web/components/landing/tilt-stage.tsx` plus `web/lib/useTilt.ts` (R6). Composition amended so the mock
   ends 56px above the floor; `NextBuyCard` stays outside the tilt group.
6. **web/components/landing/product-mock.tsx**: sheet gets `--shadow-sheet-on-ink` and
   `finish-catch data-catch="sheet"`; `NextBuyCard` becomes `.glass-smoke` with rail-ink text; inner tiles use
   the satin card face automatically through `KpiTile`.
7. **web/app/(app)/dashboard/page.tsx**: net worth tile as the vault card with the real plan dot grid.
   **web/app/(app)/employer/page.tsx**: treasury tile as the vault card. **app/xp/page.tsx**: level card.
8. **web/components/charts/dot-grid.tsx** (beads, ink variant), **donut.tsx** (ring satin overlay),
   **segmented-meter.tsx** (pill gloss, highlighted ramp), **compare-bars.tsx** (value bar gloss pill; the
   hatched put-in bar stays flat); **web/components/price-chart.tsx** tooltip only (the TradingView frame is
   not ours to style).
9. **web/components/fx/game-ui.tsx**: earned badge disc face (R10), level chip unchanged.
10. **web/components/marketing-shell.tsx** and the landing closing band in **sections.tsx**: closing band
    gets `--vault-key`, grain and `finish-catch`; its inverted primary uses `.on-ink`.

Checks after each step: both themes, 375px and 1440px, Windows at 125 percent, reduced motion, high
contrast (`prefers-contrast: more`), forced colors, keyboard through the rail and the account menu,
`npm run build`, and contrast re-measured for every new pairing.

---

## 9. Skills: what was used and vetted

Nothing was installed, executed or copied into .claude or node_modules. Downloaded skill files went to
`C:\Users\Admin\AppData\Local\Temp\claude\ca08293dc175f9d2\9a94c58a-1b58-41fc-9420-bbce7f5d30be\scratchpad\skills-vet\`;
two helper files sit beside it in the scratchpad (`decoded\mengto-demo-inner.html.txt`, the MengTo demo's
base64 page decoded to text, and `mengto-tree.txt`, that repo's file list). A pattern scan (network calls,
shell commands, install commands, base64, eval, "ignore previous") ran over all 191 files in
`C:\Users\Admin\.claude\skills` (excluding the synced claude.ai folder), the project's refactoring-ui and
every downloaded file. Hits were only documentation: `npm install gsap` (gsap-react), `npm i lenis` (lenis),
`npx` and `uvx` lines in awwwards and avoid-ai-design docs, and the skills' own "ignore previous
instructions" warnings. No design skill ships an executable file (the only script files in user skills are
algorithmic-art's template and webapp-testing's Python helpers, not design skills).

### 9.1 Installed skills

| Skill | Read | Source | Scripts | Findings | What it gives this layer | Verdict |
|---|---|---|---|---|---|---|
| make-interfaces-feel-better | SKILL.md, surfaces.md fully; 4 other files not read | not stated in the files read | none | clean | layered transparent shadows, concentric radii, press feedback | use |
| refactoring-ui (project) | SKILL.md, techniques.md fully; tokens.css, diagnose.md, systems.md not read this pass | s0xDk, MIT, pinned (see SKILLS-VETTING.md) | none | clean; LOCAL NOTE is stale (V2) | lit lip must be lighter than the face, two-part shadows, hand-picked highlight colours | use, update the note |
| apple-design | fully | from WWDC talks, author not stated | none | clean | materials and hierarchy, bright top edge, reduced transparency and contrast, damping 1.0 springs | use |
| emil-design-eng | fully | Emil Kowalski's philosophy | none | clean | springs for decorative pointer tracking, hover gating, blur under 20px, CSS over JS under load | use |
| redesign-existing-projects | fully | not stated (taste-skill family) | none | suggests picsum stock photos (network, stock imagery): skip that part | tinted shadows, one light direction, grain, inner border on glass | use the audit, skip imagery advice |
| frontend-design | fully | Anthropic, LICENSE.txt | none | clean | spend boldness in one place, avoid second-order defaults | use |
| avoid-ai-design | SKILL.md fully; ai-tells-catalog.md and aesthetic-directions.md read fully by a subagent; design-md-template.md not read | ungspirit, MIT | none shipped (`scripts/detect.mjs` referenced, not installed); `npx @google/design.md` in a doc | clean | the slop list behind section 7 | use as the gate |
| awwwards-web-design | SKILL.md plus webgl-3d, color, motion, interaction, quality-gates read fully by a subagent; imagery, directions, casebook partly; layout, typography, jury-lens, content-voice keyword-searched only | owenisas, MIT | none shipped; documented network steps (`uvx ... playwright install`, `npx lighthouse`, axe from a CDN), not run | clean | grain 0.04 to 0.10, glass only over real backdrops, Q0 rule for WebGL, hover gating | use for the landing only |
| 3d-metal-material | SKILL.md, PROMPT.md fully | not stated; provenance "KIBORI" | none; PROMPT.md asks to build a demo that loads three from unpkg | clean | the mechanism behind R5 (dark surround, hard-edged reflections, varied roughness) | idea only, no WebGL |
| fixing-motion-performance | fully | not stated | none | clean | blur at most 8px, never animate blur on large surfaces | use |
| animation-performance | keyword-searched only | not seen | none | scan clean | `will-change` only after measuring | use |
| color-expert | keyword-searched only; its references/ folder is not installed | not seen (THIRD_PARTY_NOTICES.md present, not read) | none | scan clean | gradients in oklab, relative colour syntax | optional |
| learn-taste | fully | not stated | none | clean | not relevant (writes DESIGN.md rules) | not used |
| Installed but not opened for this task: animate, choreograph, review-animations, improve-animations, find-animation-opportunities, animation-vocabulary, improve-ui, design-critique, web-design-guidelines, mobile-native, accessibility-review, fixing-accessibility, break-ui, icon-set-generator, logo-design, algorithmic-art, gsap-core, gsap-performance, gsap-react, gsap-timeline, lenis, threejs-* (8), r3f-* (4), 3d-high-resolution-textures, 3d-retina-resolution, camera-lenses | scan only | not seen | none in design folders | scan clean (install docs only) | not needed: no motion library, no WebGL in this layer; improve-ui and web-design-guidelines are useful for the post-implementation review | not used now |
| frontend-design, plugin copy | not opened | `plugins\marketplaces\claude-plugins-official\plugins\frontend-design` | not checked | not checked | same name as the user skill read above | not used |

### 9.2 Third-party skills found on the web

| Skill | Source | Files read | Scripts | Verdict |
|---|---|---|---|---|
| glassmorphism | github.com/pedronauck/skills, `skills/mine/glassmorphism` @ `fe8dc64b`, Pedro Nauck, MIT | I read SKILL.md and assets/glass.css fully; a subagent read all 7 references and material-lab.html | ships scripts: `scripts/validate-lab.mjs` (Playwright harness, read as text, not saved); material-lab.html is a JS demo | **ships scripts: adapt values only.** The source for R2's ring, R11 and the fallback blocks. Its glass.css sets raw hex on `:root` and a global `:focus-visible`, so never drop it in. |
| skeuomorphic-ui | github.com/MengTo/Skills, `agent-skills/web-design/skeuomorphic-ui` @ `a207db3b`, Meng To, MIT | SKILL.md fully (by me); demo files by a subagent | demo/index.html decodes base64 and fetches runtime scripts (Tailwind CDN, GSAP, iconify) | **SKILL.md safe text-only; demo rejected.** Gave the raised/pressed recipe and "one material per component". |
| css-border-gradient | same repo and commit | SKILL.md fully (by me) | same demo as above | **SKILL.md safe text-only; demo rejected.** Its default stop is purple `rgba(125,92,255,.36)`; we use white only. Weakest of the three. |
| holo | github.com/arla6ka/design.how, `vault/holo/skill` | first 45 lines and file list only (subagent) | ships a React template and `scripts/check.mjs`, and SKILL.md tells the agent to run it | **not vetted, not used** |
| taste-skill, MengTo liquid-metal-border, MengTo shade-glass and refract, bergside glassmorphism, Wcc723 tilt cards, GithubAnant shine-sweep | various | not downloaded | install.sh / npm install / WebGL / no licence / 0 stars | **rejected without download** |

## 10. References: what was actually seen

### 10.1 Opened in a browser, computed styles read with a script (about 956px wide, mostly above the fold)

| Product | What it showed (measured) | Used in |
|---|---|---|
| Raycast | light button: `inset 0 1px 0.4px #fff`, `inset 0 -1px 0.4px rgba(0,0,0,.2)`, 2px dark ring; frame `inset 0 0.5px 0 rgba(255,255,255,.3)`; dock key `radial-gradient(79% 79% at 42% 0, #787878, #282828)` with `inset 0 1px 0 rgba(255,255,255,.19)` | R3, R10 |
| Linear | corner "shine": extra 1px border at 0.08 white masked by a 200px radial; hero background ending in a lit floor `linear-gradient(#08090a 10%, #d0d6e0)` with a radial vignette; field highlight `linear-gradient(135deg, rgba(255,255,255,.15), rgba(255,255,255,.05) 25%)`; five-layer soft button drop | R2, R7, R3 |
| Mercury | three-layer ink-tinted shadows (`rgba(28,28,35,…)`), feathered blur masked with linear gradients, photographic hero | R1 |
| Stripe | blue-tinted deep shadow `rgba(50,50,93,.25) 0 30px 60px -10px`; the gradient art is a WebGL canvas | section 3 shadow shape, WebGL decision |
| Ramp | dot-grid canvas faded in with a vertical mask, product on a warm grey panel | supports the V3 dot grid; optional mask fade on stage dots |
| Apple Card | one very soft shadow `0 12px 40px 6px rgba(0,0,0,.09)`; nav glass `saturate(1.8) blur(20px)`; the titanium card itself is a photograph | R1 restraint; metal objects in real products are images, not CSS |
| Revolut (plans page) | only a cookie banner (not touched) and one radially masked video element; no metal card was seen | nothing (noted only) |

### 10.2 Dribbble shots opened

| Shot | Verdict |
|---|---|
| MindBridge, SlabPixel (owner's screenshot, V3 R1) | the "shine" is device photography, one gradient promo card and a blue ramp in the dot bars; the UI is flat. Informs R7 and R9. |
| Fintech Trading Infrastructure, UI cards, 3D glass, Andrii Boichuk, dribbble.com/shots/27552427 | negative: rendered chrome and glass objects on a sky photo, glass panels. Exactly the trend to avoid. |
| Virtual Cards, Arif Al Islam, dribbble.com/shots/22447522 | mixed: the fluted-glass card texture is a good premium cue (possible later variant for gift cards); tilted floating phones are not. |

Seen only as titles in a Dribbble search result (not opened): "Premium Dark Fintech Dashboard (glass + soft
glow)", "Liquid Glass Fintech App UI", "Payroll Analytics Widget Cards", "Liquid Glass Widget Components".

### 10.3 Articles (opened by the research subagent)

Josh Comeau "Designing Beautiful Shadows in CSS" (layered, hue-tinted shadows) and "backdrop-filter" (blur
layer with mask); CSS-Tricks "Grainy Gradients" (feTurbulence 0.65, 3 octaves) and "Gradient Borders in CSS";
jvinhit "CSS 3D: interactive tilt and parallax" (perspective 800px, 14deg max: we cap far lower);
bholmesdev "a shiny-on-hover effect that follows your mouse"; MDN browser-compat data for
`prefers-reduced-transparency`. Seen only as snippets: the classic left-to-right shine timing (500 to 650ms),
simeydotme/pokemon-cards-css (GPL-3.0, not used).

### 10.4 Not accessed

Vercel, Arc, Family, Rainbow, Uniswap, Behance and Mobbin were not opened. Logged-in product screens of any
of the products above were not seen. Measurements were taken at one narrow viewport and mostly above the
fold, so treat the numbers as starting points, not specs.

## 11. On WebGL

Not used. Awwwards webgl-3d.md's Q0 rule: 3D only when it carries the subject, else spend the budget on type
and a crafted SVG scene. Stripe's hero art is a WebGL canvas and Apple uses photographs for the titanium
card (both measured); SaveEZ's subject is the plan running, which the dot grid and the real product mock already
carry. If the owner later wants one richer piece, the only candidate is a lazy-loaded satin-metal version of
the vault card on the landing stage (three.js, the 3d-metal-material recipe), loaded after LCP and idle,
`aria-hidden`, DPR capped at 2, paused offscreen, and with the CSS vault card from R5 as the static fallback
and the reduced-motion version. Budget: under 1.5 MB before first interaction on mobile; skip on touch.

---

## 12. Implementation notes (2026-12-02)

Implemented per section 8. Deviations and why:

1. **Vault card figure column.** On the vault card the sub line (put in, compare bars, delta pill) is held to
   the left 55% (`sm:max-w-[55%]`) so no number can reach the shine window, which starts at 55% and is masked
   to transparent over its first quarter. The plan dots sit in `.vault-aside` at the bottom right, inside the
   window. `.vault-busy` (set while the portfolio loads) removes the sweep layer.
2. **Inside the vault, `--data-1` maps to chartreuse** so the real plan dots (and the treasury coverage meter
   and /xp bar on those screens) are the screen's one chartreuse highlight; the compare-bars "worth now" bar
   switches to rail ink there (`.vault .compare-value`) so it does not add a second chartreuse mark.
3. **/xp level card** shows the page's own worked example (`FIRST_PLAN_EXAMPLE`) and carries the "Sample data"
   badge, because /xp is a marketing page with no wallet.
4. **Landing stage height.** The product mock measured 432px tall, so the stage is 672px tall from `lg` up to
   leave the 56px floor under it (plus the reflection). Below `lg` the V3 static composition (bottom bleed)
   stays, as R6 says.
5. **Logo tile on light grounds** (`.logo-lacquer`): lacquer highlight in light theme; in dark theme the
   same tile is chartreuse, so it switches to the enamel highlight.
6. **Not done:** the rail count badge and the tooltip inner highlight (R10, R9 tooltip) were left as V3;
   the highlighted-point halo and area-fill gloss (R9) have no host yet (no line chart exists).
