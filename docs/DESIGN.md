# SaveEZ design system: "Neon Block" v2

Same brand, grown up. Neon chartreuse, black edges, hard offset shadows falling down and right, cobalt
as the second colour, chunky display type, streaks, XP and badges. What changed in v2 is how often each
loud part appears: today's rule is that loud things are rationed so they mean something.

These are the rules every page follows. Sources: docs/design/DIRECTION-V2.md (wins where it differs
from the audit), docs/audit/UI-UX-AUDIT.md sections 4 and 7, and the owner choices in
docs/design/DECISIONS.md. Tokens live in web/app/globals.css; primitives in web/components/ui.tsx and
web/components/styles.ts. Never raw hex in components: hex only appears inside the token definitions
in globals.css.

## 1. Three loudness levels

Every surface is exactly one of these. If you cannot say which, it is Flat.

| Level | What it looks like | Classes | Where | Budget |
|---|---|---|---|---|
| **Poster** | Chartreuse or cobalt field, 3px black edge, 6px hard shadow, `.block-type` lettering (Dela Gothic One) | `border-[3px] border-rim shadow-hard-3`, `block-type` | Landing hero, the gift box opening, a milestone celebration sheet, the 404 | 0 or 1 per screen. Never on a screen that shows a balance, a price, a fee or a transaction step. Money screens (Invest, Sell, Borrow, Pay, Payroll) have none |
| **Block** | 2px black rim, 2px or 4px hard shadow, solid fill, chartreuse allowed | `border-2 border-rim shadow-hard-1` (controls) or `shadow-hard-2` (the hero card) | The primary button, a selected option card, the ONE hero card per screen (portfolio total, active onboarding step), modals and sheets, toasts | One chartreuse primary button per view. At most one 4px Block per screen |
| **Flat** | Surface or sunken fill, 1px hairline or no border, no shadow | `border border-line bg-surface` or `bg-sunken` | Everything else: lists, tables, stats, forms, inputs, secondary buttons, notices, chips, nav, secondary cards, review panels | Default |

- A hard shadow means "you can press this" or "this is the hero". Nothing else gets one.
- Inner panels inside a card never get an outline. Use `bg-sunken` (ReviewPanel) or a `border-t border-line` divider.
- Money screens are Flat apart from the primary button. No Poster, no idle motion, no confetti until a confirmed receipt, no counting numbers on review screens.
- A Block gets its edge from explicit classes (`border-2 border-rim`), never from a side effect. The old rule that forced a black edge onto anything with `shadow-card/pop/lg/brand` is gone, and those shadow names now render Flat.

## 2. Chartreuse means "act here"

- As a FILL only: the primary button, the selected state of the main mode switch of a screen (`tone="brand"`), one data highlight (one bar, the "you are here" marker) and Poster moments.
- Never as a nav state, count badge, avatar ground, table bar fill, decorative chip or text colour on light surfaces (1.06:1 on canvas). Accent text is `text-brand-ink` (cobalt on light, chartreuse on dark).
- Every other selected state is ink: `bg-ink text-canvas` (the default `tone="ink"` on Chip, Segmented and PillTabs). Count and status badges are neutral (`Badge` default).
- At most one chartreuse field per viewport region, and at most two hues per viewport (chartreuse + cobalt) plus ink and status colours.
- A chartreuse fill on light is visible only through its black rim, so a chartreuse element always keeps `border-rim`.
- Cobalt carries links, the light-mode chart line and the landing Poster slab.
- SaveEZ must never look like a Robinhood product: keep cobalt, the black rim and the blocky S next to chartreuse; no black page with chartreuse pill buttons. The "not affiliated" notice stays.

## 3. Tokens

### 3.1 Colour (use the role, not the hue)

| Role | Light | Dark | Tailwind |
|---|---|---|---|
| Page | #f6f7f1 | #0a0f2e | `bg-canvas` |
| Card | #ffffff | #121a45 | `bg-surface` |
| Popover (tooltips, menus) | #ffffff | #1a2456 | `bg-popover` |
| Sunken (tracks, skeletons, review panels, neutral chips) | #eceee4 | #0d1338 | `bg-sunken` |
| Text, strongest to quietest | ink, ink-soft, muted, faint | same roles | `text-ink`, `text-ink-soft`, `text-muted`, `text-faint` |
| Hairline (Flat edges, dividers; decorative) | rgb(11 11 11 / .10) | rgb(255 255 255 / .12) | `border-line`, `border-line-soft` |
| Functional edge (inputs, selects, unselected chips, checkboxes) | #7d8074 | #6a74b3 | `border-line-strong` |
| Block rim (2px Block edge) | #0b0b0b | #000000 | `border-rim` |
| Hard shadows | #0b0b0b | #000000 | `shadow-hard-1/2/3`; `bg-outline` is also black |
| Older `border-outline` / `divide-outline` | #0b0b0b | #6a74b3 (`--edge`) | legacy only, see 3.5 |
| Brand fill | #d4ff1f | #d4ff1f | `bg-brand` + `text-on-brand` (black) |
| Accent text, links | #1f3bff | #d4ff1f | `text-brand-ink` |
| Second colour fill | #1f3bff | #3b56ff | `bg-cobalt` + `text-on-cobalt` |
| Status | grow / warn / danger (+ `-soft`) | same roles | gains always carry a sign or arrow, never colour alone |

Contrast (WCAG 2, computed for these values):

| Pair | Light | Dark |
|---|---|---|
| ink on canvas | 18.3:1 | 17.1:1 |
| muted on surface / canvas / sunken (or popover) | 7.2 / 6.7 / 6.1 | 7.4 / 8.4 / 6.5 |
| faint on surface / canvas / sunken (or popover) | 5.4 / 5.1 / 4.7 | 6.0 / 6.7 / 5.2 |
| line-strong (and dark edge) on surface / canvas / sunken (or popover) | 4.0 / 3.7 / 3.4 | 3.8 / 4.3 / 3.3 |
| brand-ink on surface | 6.7 | 14.4 |
| status text on its soft fill (warn / grow / danger) | 5.9 / 4.8 / 4.9 | 8.1 / 9.6 / 6.0 |
| cents (large figures only) | 3.9 on surface | 6.2 on surface |

Text needs 4.5:1 and borders that identify a control need 3:1, in both themes. Re-run the numbers when
a token changes.

### 3.2 Dark mode

Surfaces are a deep ink blue (not generic navy). Hard shadows stay black. A dark Block is identified by
its lighter fill plus the black shadow; Flat surfaces use the soft hairline; functional edges use the
solid light cobalt `--line-strong` that reaches 3:1. Never rely on a black border to separate a dark
surface from a dark canvas (about 1.1:1).

### 3.3 Shadows and edges (whole pixels only)

| Token | Value | Use |
|---|---|---|
| `shadow-hard-1` | 2px 2px 0 black | Block controls: primary button, selected option card, toast |
| `shadow-hard-2` | 4px 4px 0 black | The one hero Block per screen, modals, desktop sheets |
| `shadow-hard-3` | 6px 6px 0 black | Poster only |
| `shadow-pop` | 4px 4px 0 black | Menus and popovers (with `border-2 border-rim`) |
| `shadow-card`, `shadow-pill`, `shadow-xs`, `shadow-sm` | none | Older names, now Flat |
| `shadow-md`, `shadow-lg`, `shadow-brand` | pop, 6px, hard-1 | Older names |

Edge widths: 1px (Flat hairline, functional edges), 2px (Block rim), 3px (Poster). No 1.5px, no
ring-plus-border tricks.

### 3.4 Radius (five steps)

| Utility | Token | Size | Use |
|---|---|---|---|
| `rounded-xs` | `--r-xs` | 4px | bars, tracks, tiny swatches |
| `rounded-sm` | `--r-sm` | 8px | badges, chips, segments inside a track |
| `rounded-md` | `--r-md` | 10px | buttons (every size), inputs, selects, nav items, segmented tracks, review panels |
| `rounded-lg` | `--r-lg` | 14px | cards, notices, status boxes, menus, empty states |
| `rounded-xl` | `--r-xl` | 20px | sheets, modals, the Poster slab |
| `rounded-full` | | | asset logos and avatars only |

Do not use `rounded-2xl` / `rounded-3xl` (Tailwind's 16 and 24px sit outside the scale) or bracket
radii. Nested corners: inner radius = outer radius minus the padding between them. Migration map for
old bracket values: 2, 3, 4 to `xs`; 6, 7, 8, 9 to `sm`; 10, 11, 12 to `md`; 14, 16, 18 to `lg`;
22, 24 to `xl`. Exceptions: the landing phone mock-up and the logo disc.

### 3.5 Legacy names that still work (migrate when you touch a file)

- `border-outline`, `divide-outline`: draw `--edge` (black on light, light cobalt on dark) so old
  outlined markup stays visible in dark mode. New code: `border-rim` (Block), `border-line-strong`
  (functional), `border-line` (Flat).
- `bg-outline`, `stroke-outline`, `fill-outline`: black in both themes (chartreuse text on `bg-outline` keeps 17:1).
- `shadow-card`, `shadow-pill`, `shadow-xs`, `shadow-sm`: no shadow.
- `.feature`: a Flat card. `.glass`: a solid canvas ground (no blur); delete once collateral-basket.tsx stops using it.
- `.stagger`: no animation. `text-brand-dark`: same as `text-brand-ink`. `--ease-out-quint`, `--ease-in-out-soft`: kept.
- `Card tone="feature"`: renders as `variant="block"`. `tone="ink"`: Flat.
- `.dots` (halftone): still defined, but not for app screens or empty states.

## 4. Type

### 4.1 Faces

| Role | Face | Notes |
|---|---|---|
| Display: page titles, section heads, sheet titles | Archivo (`font-display`), weight 800, width 115%, tracking -0.025em | Set in the base layer, so a utility can still change weight |
| Poster lettering and the SaveEZ wordmark | Dela Gothic One (`font-poster`, `.block-type`, `.block-type-ink`) | Nowhere else |
| UI and body | Public Sans (`font-sans`) | 400 body, 500 labels and table text, 600 buttons, card titles and emphasis, 700 only for the primary button label. Nothing at 800 below 24px |
| Figures: money, prices, quantities | Public Sans 650, tabular digits (`.figure`, or `font-display tabular-nums`, which globals.css redirects) | Never the display face |
| Addresses, IDs | Geist Mono (`font-mono`), 13px | Never for labels |

**Switching the display face back to Dela Gothic One** (one line): in web/app/globals.css, inside
`@theme inline`, change

```css
--font-display: var(--font-archivo), var(--font-public), ui-sans-serif, system-ui, sans-serif;
```

to

```css
--font-display: var(--font-dela), var(--font-public), ui-sans-serif, system-ui, sans-serif;
```

Nothing else changes: `.font-display` sets `font-synthesis-weight: none`, so the single-weight Dela is
not drawn as fake bold, and the width setting is ignored. Archivo is loaded in web/app/layout.tsx
(`--font-archivo`); it can stay loaded or be removed there.

### 4.2 Scale (nine steps, whole pixels)

| Utility | Size / line height | Face and weight | Use |
|---|---|---|---|
| `text-poster` | clamp(56px, 12cqi, 140px) / 0.9 | Dela, `.block-type` | Poster only |
| `text-display-1` | 48 / 1 (phone 36) | `font-display` | Landing section heads; the dashboard total in `.figure` |
| `text-display-2` | 36 / 1 (phone 30) | `font-display` | `PageHeader` title, big Stat figure |
| `text-title` | 24 / 28 | `font-display` or `.figure` | Sheet and modal titles, marketing empty-state headline, Stat figure |
| `text-heading` | 18 / 24 | Public Sans 600 | Block card titles, step titles, empty-state headline |
| `text-subhead` | 16 / 22 | Public Sans 600 | Flat card titles, large button |
| `text-body` | 14 / 1.5 (phone 15) | Public Sans 400 | Default text (the `body` default), medium button |
| `text-small` | 13 / 18 | Public Sans 400 or 500 | Table cells, secondary lines, small button, labels, notices |
| `text-caption` | 12 / 16 | Public Sans 500 | Labels above stats, table headers, badges, hints, footnotes |

- Tailwind's own `text-xs` to `text-3xl` are unchanged on purpose: `INPUT_TEXT = "text-base sm:text-sm"`
  relies on `text-base` being 16px so iOS never zooms into inputs. Inputs keep `INPUT_TEXT`.
- No bracket sizes and no half pixels in new code. Migration: 11 and 11.5 to 12; 12.5 to 12 or 13;
  13.5 to 13 or 14; 14.5 and 15 to `text-body` (or 16 for a card title); 17 to 16 or 18; 20 and 22 to
  24; 26 and 28 to 24 or 30 (figures); 34 to 36; 40 and 46 to 48.
- The display face is for page and section titles at 24px and above. Never for status words, step
  numbers, option titles or level numbers.
- Hierarchy comes from colour and weight before size: three text colours (ink, muted, faint).
- Sentence case everywhere, no all-caps labels. Plain words. No "Elevate", "Seamless", "Unleash", no
  exclamation marks, no em dashes in copy.
- Headings use `text-wrap: balance`, paragraphs `pretty` (globals.css). `tabular-nums` on every figure.

### 4.3 Spacing

Tailwind's 4px grid, steps 4, 8, 12, 16, 24, 32, 48, 64, 96 only. Card padding 16 (phone) / 24
(desktop). Gap between cards 16 / 24. Section gap on app pages 32. 8px between a label and its value.
More space around a group than inside it. Page gutters 16 / 28px. Long pages group cards under
`text-title` section headings instead of stacking equal cards.

## 5. Primitives (web/components/ui.tsx, web/components/styles.ts)

Use these before hand-rolling markup. Defaults are in brackets.

- `buttonClass(variant ["primary"], size ["md"], className)` and `<Button variant size>`.
  - `primary`: Block, chartreuse, `border-2 border-rim shadow-hard-1`, bold. One per view.
  - `ink`: ink fill, 2px ink edge, no shadow. A strong secondary action next to a primary.
  - `secondary`: Flat, `border border-line-strong bg-surface`, no shadow.
  - `ghost`: text only. `danger`: Flat, danger text and a 1px solid danger edge (5.7:1 light, 6.7:1 dark).
  - Sizes: `sm` 44px phone / 36px desktop, 13px; `md` 44px, `text-body`; `lg` 52px, 16px. Every size `rounded-md`.
  - Disabled: sunken, faint text, no shadow. Put the reason next to it in text (no tooltip on a disabled button).
- `<Card title badge action tip flush variant ["flat"] className>`: `flat` (hairline, no shadow),
  `block` (2px rim, 4px shadow: the one hero card), `sunken` (no border). `variant="feature"` = `block`.
  Old `tone` prop still accepted.
- `<ReviewPanel title items note className>` with `items: { label, value, tip?, hint?, emphasis?, tone? }[]`,
  or `<ReviewRow ...>` children. The commit pattern for every money action (section 7).
- `<Money value decimals [2] prefix ["$"] dimCents [false] static [false]>`: counts up 400ms only when
  not `static`. Keep the count-up for the one hero figure; pass `static` in tables and on review,
  confirm and result screens. Inside a ReviewPanel it is always static.
- `<Stat label value hint tip big tone>`: label 12/500 muted, value in `.figure` (`text-title`, or
  `text-display-2` when `big`). Never truncated: long values wrap.
- `<Chip active size ["md"] tone ["ink"]>`, `<Segmented value onChange options label ariaLabel compact tone ["ink"]>`,
  `<PillTabs value onChange options ariaLabel tone ["ink"]>`: `tone` is `"ink"` (default),
  `"brand"` (only the main mode switch of a screen) or `"quiet"` (surface on the sunken track).
- `<Badge tone ["neutral"]>`: 24px, 12/500, tinted ground, 1px edge in its own colour. Counts stay neutral.
- `<Notice tone ["info"] icon [true]>`: Flat, `rounded-lg`, tinted ground, 16px status icon.
- `<TxStatus state>`: Flat status box, no entrance animation; two permanent live regions.
- `<Empty title action align ["start"]>children</Empty>`: dashed hairline, no halftone. A sentence
  saying what goes here, a sentence saying how it gets filled, one action.
- `<Field>`, `<TextArea>`, `<Select>`: 48px, `rounded-md`, `border-line-strong`, ink edge and focus ring on
  focus, 16px text on phones (`INPUT_TEXT`).
- `<PageHeader title lead aside crumb>`: title in `font-display text-display-2`, lead `text-body` muted, max 60ch.
- `Row`, `BeforeAfter`, `SplitBar` (Flat: 1px line-strong edge, no black outline), `HealthMeter`, `RiskNote`, `InfoTip`, `LabelTip`,
  `AssetIcon`, `AssetStack`, `Skeleton`, `Spinner`, `TextLink`, `FillAmount`, `AddressLink`: unchanged APIs.

## 6. Gamification lives in one place

- XP, streaks, levels and badges stay (CLAUDE.md requires them). Level titles: Starter, Regular,
  Steady, Committed, Long term, Veteran, Legend.
- They live on /xp and in one compact row on Portfolio, placed below Holdings and never above the
  portfolio total.
- They leave the landing calculator, the onboarding tour, the landing phone mock-up and confirm screens.
- Style them as a quiet reward, not a toy: Flat level chip, 8px XP bar, no looping flame, earned badges
  as small Blocks, unearned Flat.
- Confetti only after a confirmed receipt on a real milestone (first plan, first payday split, badge
  milestones). A routine recurring buy gets the check mark, not confetti.

## 7. Money actions: one commit pattern

An inline summary (`ReviewPanel`: what you pay, what you get, fees, network, the price guard) directly
above ONE primary button. No extra confirm screen, no hidden numbers, no count-up, no entrance
animation on the panel or its values. The transaction status (`TxStatus`) sits under that button, one
per card that sends. The price guard is always called "Max price drop".

## 8. Motion

Durations: press 100 to 140ms, colour 120 to 150ms, UI under 300ms, sheets 280 to 320ms
(`--ease-drawer`), celebration 600 to 900ms. Easing: `--ease-out` for enter and exit, `--ease-in-out`
for moves on screen, `--ease-back` only for rare celebratory pops.

Keep: press sink (`.press` for Block buttons, `.press-flat` for Flat controls), the sheet, the
transaction check mark, confetti on real milestones.

Remove from daily screens and onboarding: `fx-float` shapes, the marquee, looping flames, the idle gift
bob, page entrances on every navigation (`.stagger` no longer animates), `fx-enter` staggers.
Landing: at most one entrance per section, never on numbers. Loops only on the landing hero and the
gift box, and never on a money screen.

Classes in globals.css: `fx-enter` (+ `--i`), `fx-reveal` (scroll driven, fully visible once 60% in),
`fx-pop`, `fx-float fx-loop`, `fx-marquee` in `fx-marquee-wrap`, `fx-shake` (rejected input),
`fx-fill` (scaleX bars), `fx-float-up` ("+25 XP"), `fx-flame` (plays once), `press`, `press-flat`,
`block-type`, `block-type-ink`, `highlight`, `figure`.

Components: `components/fx/confetti.ts` (`fireConfetti()`, `fireConfettiFrom(el)`: ONLY after a
confirmed receipt or a real milestone, never on submit), `components/fx/game-ui.tsx`, `lib/game.ts`
(derived from on-chain state only).

Hard rules:
- Motion never hides, delays or moves a number, fee or transaction step the person is reading or acting on.
- Under `prefers-reduced-motion: reduce` nothing loops (not even a "breathe"), nothing travels, and
  numbers appear at once. Every fx class has a fallback.
- Gift opening: received cards start at 200ms, about 50ms apart; the transaction link has no delay.
- Only transform and opacity animate. No `transition: all`. No scroll listeners. No React state per frame.
- Celebrations fire on confirmed state only.

## 9. Accessibility and mobile

- Focus ring: 2px `var(--focus)` with a 2px gap, on every control (global `:focus-visible`).
  On a chartreuse band add `focus-on-brand`, on a cobalt band `focus-on-cobalt`.
- Targets at least 44px on phones (`hit` for small links). Inputs at least 16px, `inputmode="decimal"` for amounts.
- `aria-live` for transaction status and toasts. Errors say how to fix and use `role="alert"`.
- 100svh hero, 100dvh app shell, safe-area insets, never disable zoom.
- Legal and safety surfaces (GeoNotice, the attestation, site notices, testnet and launch banners,
  wrong-mode notice) may be restyled, never removed, hidden or weakened. On testnet badges say
  "Test deployment", never "Real".

## 10. Do and don't

Do: ask "Poster, Block or Flat?" for every surface (default Flat); keep one chartreuse primary per view
and one 4px Block per screen; let numbers lead (the biggest thing on a money screen is a figure); use
only the five radii and nine type steps; keep cobalt for links and the light chart line.

Don't: put a black edge and hard shadow on lists, stats, notices, nav items or secondary buttons; use
chartreuse as a nav state, count badge, table bar, avatar ground or light-surface text; use Dela Gothic
One outside the wordmark and Poster lines; use weights above 600 below 24px (primary button label
excepted); add floating stickers, halftone fields or rotated mock-ups to app screens; use glassmorphism,
glow shadows, gradient text, coloured left-border cards, an accented single word in headlines, a
centred hero over three cards, or bento by default; animate on every navigation or loop anything on a
money screen.
