# SaveEZ design direction v2: grown-up neo-brutalist fintech

Status: proposal for one implementation pass. Owner sign-off needed before code changes.
Scope: web/app/globals.css tokens, the shared primitives (components/styles.ts, components/ui.tsx,
components/shell.tsx, components/fx/game-ui.tsx), app/layout.tsx fonts, then a sweep of pages.
docs/DESIGN.md stays the current spec until this is approved; after that, fold this into it.

The identity stays: neon chartreuse, black outlines, hard offset shadows falling down and right,
cobalt as the second colour, chunky display type, streaks, XP and badges. What changes is how often
each of those appears. Today every element uses all of them at once, so nothing leads and the
product reads as a toy. v2 rations the loud parts so that they mean something.

---

## 1. Why the current UI reads as kiddish (evidence)

Counts are from `web/app` and `web/components` (`.tsx` only).

| # | Problem | Evidence | Why it reads as a toy or as "vibe coded" |
|---|---|---|---|
| 1 | Everything is outlined and shadowed | `border-2 border-outline` 199 times, `shadow-hard-1/2/3` 84 times, plus the globals.css rule `.shadow-card, .shadow-pop, .shadow-lg, .shadow-brand { border-color: var(--outline) !important }` that turns every older card into an outlined block | When every surface shouts, there is no hierarchy. Real products reserve the heavy edge for the one thing you should press or read first |
| 2 | Chartreuse is everywhere | `bg-brand` 110 times: active nav pill (shell.tsx DesktopNav, PhoneSections), mode switch, menu rows, count badges (dashboard Holdings count), the avatar, the logo, step numbers, "Done" chips, share bars, plan amount pills | Neon as wallpaper. The accent stops pointing at anything, and it fights the money figures for attention |
| 3 | Display face on every heading and figure | `font-display` 59 times; Dela Gothic One on `PageHeader` at 34 to 46px, card figures (`text-[28px]` "No loan"), step numbers, streak count, Personal or Business titles | Dela Gothic One is a single-weight, soft-cornered poster face. At heading sizes on every page it looks like a children's game. It has no tabular figures, so globals.css already has to swap it out for money |
| 4 | Radius soup | 14 distinct arbitrary radii: 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 22 px (`rounded-[12px]` 62, `rounded-[14px]` 58, `rounded-[10px]` 39, `rounded-[18px]` 33 ...) | Nested corners rarely match, which the eye reads as sloppy even when it cannot say why |
| 5 | Type-size soup | 545 arbitrary `text-[..px]` values, including half pixels: 11.5 (33), 12.5 (30), 13.5 (10), 14.5 (4) | No scale means no rhythm. Half-pixel sizes render inconsistently on Windows |
| 6 | Heavy weights for small text | body is 14px at weight 450; labels and buttons at 700 to 800 (`font-bold` 154, `font-extrabold` 51) | Small text in 800 looks shouty and cramped. Fintech UIs carry hierarchy with size and colour, and keep weights at 400 to 600 |
| 7 | Decoration on working screens | floating `Shape` coins, plus signs and pills (13 uses, `fx-float` loops), halftone `dots`, a cobalt slab hero with a 2 degree rotated phone (components/landing/hero.tsx), a cobalt slab plus `ProgressRing` and floating shapes on /start (app/start/page.tsx lines 237 to 260) | Stickers on a bank form. They also push the first real action down the screen |
| 8 | Gamification styled louder than money | `LevelChip` is a chartreuse block with a hard shadow and a display numeral; `StreakFlame` is an orange tile with an infinite breathing loop; `XpBar` is a 16px outlined tube (components/fx/game-ui.tsx) | The game layer looks more important than the portfolio. In a grown-up product, progress is a quiet reward next to the numbers, never above them |
| 9 | Fake 2px outlines | `--shadow-card: 0 0 0 1px outline, 4px 4px 0 1px outline` on a 1px border to fake 2px; `--shadow-pill` uses 1.5px rings | Fractional rings snap differently at 100%, 125% and 150% Windows scaling, so edges look uneven |
| 10 | Stacked coloured strips | TestnetBanner (warn fill, 2px black rule) plus LaunchBanner (chartreuse fill, 2px black rule) plus WrongModeNotice (warn fill, hard shadow) can all show at once above the page | Three loud bars before any content. They must stay (legal and safety), but they can be calm |
| 11 | Dark mode is generic navy | `--canvas: #08104a`, `--surface: #0f1a63` | Dark blue grounds are now a named default palette (avoid-ai-design catalog SD9). Black outlines also vanish on it: `#000` on `#08104a` is about 1.1:1, so the signature edge disappears in dark mode |
| 12 | Every page fades in on every navigation | `main` has `key={pathname}` and `.stagger > *` fades each section | Routine navigation should feel instant. Repeated entrances are a top "generated" tell |

What is already good and must be kept: semantic tokens with both themes, focus rings and the
`focus-on-brand` / `focus-on-cobalt` helpers, the `.dtable` table, tabular numerals, `press` sinking
into the shadow, reduced-motion fallbacks, 44px targets, the honest "Sample" badges, the legal notices.

---

## 2. The core rule: three loudness levels

Every surface is exactly one of these. If you cannot say which, it is Flat.

| Level | What it looks like | Where it is allowed | Budget |
|---|---|---|---|
| **Poster** | Chartreuse or cobalt field, 3px black edge, 6px hard shadow, Dela Gothic One `.block-type` lettering | Landing hero, the gift box opening, a milestone celebration sheet, the 404 page | At most one per screen. Never on a screen that shows a balance, a price, a fee or a transaction step |
| **Block** | 2px black edge (`--rim`), 2px or 4px hard shadow, solid fill | The primary action, a selected option card, the one hero card per app screen (for example the portfolio total), modals and sheets, toasts, the active onboarding step | At most one 4px-shadow Block per screen; any number of 2px Block buttons, but only one primary (chartreuse) button per view |
| **Flat** | White or sunken surface, 1px hairline (`--line`) or no border, no shadow, Public Sans text, figures in the figure style | Everything else: lists, tables, stats, forms, settings, nav, secondary cards, notices | Default |

**Money screens are Flat.** Dashboard holdings, Invest review, Borrow and Repay, Sell, Payroll
run and claim, Earn, every review or confirm step and every transaction status are Flat. The only
loud things on them are the primary button (Block) and, on the dashboard, the portfolio total card
(Block, 4px). No Poster, no idle motion, no confetti until a confirmed receipt, no counting numbers
on review screens (already a rule).

Chartreuse budget: as a FILL only, on the primary button, a selected state, a single data highlight
(one bar, one chart point, the "you are here" marker) and Poster moments. Never as a nav state,
count badge, avatar ground, table bar fill or decorative chip. Cobalt carries links, the chart line
in light mode and the Poster slab on the landing page.

---

## 3. Tokens (exact values, mapped to existing names in globals.css)

Write every change in all three places globals.css already uses: `:root`, the
`@media (prefers-color-scheme: dark) :root:not([data-theme="light"])` block and
`:root[data-theme="dark"]`. Also update `themeColor` in web/app/layout.tsx to the new canvas values.

### 3.1 Colour

Contrast ratios below were computed (WCAG 2) for this proposal; re-check after implementation.

| Token | Light now | Light v2 | Dark now | Dark v2 | Notes |
|---|---|---|---|---|---|
| `--canvas` | #f4f6ec | **#f6f7f1** | #08104a | **#0a0f2e** | Calmer, less green paper; dark moves from generic navy toward ink blue |
| `--surface` | #ffffff | #ffffff | #0f1a63 | **#121a45** | |
| `--popover` | #ffffff | #ffffff | #16237a | **#1a2456** | |
| `--sunken` | #e8ecda | **#eceee4** | #0b145a | **#0d1338** | |
| `--ink` | #0b0b0b | #0b0b0b | #f5f8ff | **#f2f4ff** | 18.3:1 on light canvas, 17.1:1 on dark canvas |
| `--ink-soft` | #2b2c27 | #2b2c27 | #d3dafb | **#d3d8f0** | 11.8:1 on dark surface |
| `--muted` | #565a4c | **#56594d** | #a7b1e6 | **#a3abd6** | 7.2:1 light surface, 6.7:1 light canvas; 7.4:1 dark surface, 6.5:1 dark popover |
| `--faint` | #676b5a | **#686b5f** | #939ed9 | **#8f98c9** | 5.4:1 light surface, 4.7:1 on sunken; 6.0:1 dark surface |
| `--line` | rgb(11 11 11 / .14) | **rgb(11 11 11 / .10)** | rgb(255 255 255 / .14) | **rgb(255 255 255 / .12)** | Flat card edges and dividers (decorative) |
| `--line-soft` | .08 | **.06** | .08 | **.07** | Table rows |
| `--line-strong` | .28 | **#8a8d80** (solid) | .26 | **#6a74b3** (solid) | Functional edges: input outlines, checkbox edges. 3.4:1 on white; 3.8:1 on dark surface, 3.3:1 on dark popover (WCAG 1.4.11 needs 3:1) |
| `--outline` | #0b0b0b | #0b0b0b | #000000 | #000000 | Hard shadows only from now on |
| **`--rim`** (new) | | #0b0b0b | | **#000000** | The Block edge. Keep separate from `--outline` so dark mode can be tuned later without touching shadows |
| `--brand` | #d4ff1f | #d4ff1f | #d4ff1f | #d4ff1f | Unchanged. Black on it 17:1 |
| `--brand-strong` | #c3f000 | #c3f000 | #e2ff5c | #e2ff5c | Hover |
| `--brand-soft` | #f1ffc2 | **#f4ffd6** | #24315f | **#1f2a5c** | Selected-row tint only, not a card ground |
| `--brand-ink` | #1f3bff | #1f3bff | #d4ff1f | #d4ff1f | 6.7:1 on white, 6.2:1 on canvas; 14.4:1 dark surface |
| `--cobalt` | #1f3bff | #1f3bff | #3b56ff | #3b56ff | White on it 6.7:1 (light), 5.3:1 (dark) |
| `--grow` / `--danger` | #087a32 / #c81e36 | same | #5dff9a / #ff7a8a | same | 5.5:1 and 5.7:1 on white; 12.9:1 and 6.7:1 on dark surface |
| `--chart-area` | rgb(31 59 255 / .09) | **rgb(31 59 255 / .05)** | rgb(212 255 31 / .12) | **rgb(212 255 31 / .07)** | Area fill barely there |
| `--glass` | | remove use | | remove use | Header is solid (it already is); delete `.glass` users when touched |

Dark-mode edge rule: in dark mode a Block surface is identified by its lighter fill plus the black
hard shadow, and Flat surfaces get `--line`. Do not rely on a black border to separate a dark
surface from a dark canvas (about 1.1:1).

Robinhood's own call-to-action lime on robinhood.com is very close to `--brand`. Keep cobalt,
the black rim and the blocky S visible next to chartreuse so SaveEZ is never mistaken for a
Robinhood product (the "not affiliated" notice stays). Do not build a black page with chartreuse
pill buttons: that is literally their homepage.

### 3.2 Shadows and edges (whole pixels only)

```css
--hard-1: 2px 2px 0 var(--outline);   /* Block controls: primary button, selected option, toast */
--hard-2: 4px 4px 0 var(--outline);   /* the one hero Block per screen, modals, sheets */
--hard-3: 6px 6px 0 var(--outline);   /* Poster only */

/* Older names now mean Flat, so legacy markup calms down by itself. Promote the few real Blocks by hand. */
--shadow-card: none;
--shadow-pop: 4px 4px 0 var(--outline);   /* menus and popovers: the 2px rim comes from the class */
--shadow-pill: none;
--shadow-xs: none;
--shadow-sm: none;
--shadow-md: var(--shadow-pop);
--shadow-lg: 6px 6px 0 var(--outline);
--shadow-brand: var(--hard-1);
```

Edge widths: 1px (`--line`, Flat), 2px (`--rim`, Block), 3px (Poster only). No 1.5px anywhere,
no ring-plus-border tricks.

**Delete** the rule `.shadow-card, .shadow-pop, .shadow-lg, .shadow-brand { border-color: var(--outline) !important; }`.
A Block gets its edge from explicit classes (`border-2 border-rim`), never from a side effect.
Add `--color-rim: var(--rim)` to `@theme inline` so `border-rim` exists.

### 3.3 Radius (five values)

| Token (add to `@theme inline` as `--radius-*`) | Value | Use |
|---|---|---|
| `xs` | 4px | bars, tiny swatches, progress tracks |
| `sm` | 8px | badges, chips, small pills inside tables |
| `md` | 10px | buttons, inputs, nav items, segmented controls |
| `lg` | 14px | cards, panels, notices, menus |
| `xl` | 20px | sheets, modals, the Poster slab |
| full | 9999px | asset logos and avatars only |

Migration map for the current arbitrary values: 2, 3, 4 to `xs`; 6, 7, 8, 9 to `sm`; 10, 11, 12 to
`md`; 14, 16, 18 to `lg`; 22, 24 to `xl`. Nested surfaces: inner radius equals outer radius minus
the padding between them (for a `lg` card with 4px inset, inner is `md`).

### 3.4 Spacing

Keep Tailwind's 4px grid but only use these steps: 4, 8, 12, 16, 24, 32, 48, 64, 96. Card padding
16 (phone) / 24 (desktop). Gap between cards 16 / 24. Section gap on app pages 32. More space
around a group than inside it (refactoring-ui hard rule 6). Page gutters stay 16 / 28px.

---

## 4. Typography

### 4.1 Faces

| Role | v1 | v2 |
|---|---|---|
| Display (page titles, hero figures, section heads on marketing) | Dela Gothic One 400 | **Archivo** (Google Fonts, variable, `wdth` 62 to 125, `wght` 100 to 900; verified present in next/font's font data). Use `wdth` 112 to 118 and `wght` 750 to 800, tracking -0.025em, line height 0.95 to 1.0. Chunky and blocky like the brand, but cut like a real grotesque, with several weights |
| Poster lettering and the wordmark | Dela Gothic One | **Dela Gothic One stays**, only for the "SaveEZ" wordmark in the logo and `.block-type` Poster lines. This keeps the recognisable shape where it is a logo, not a UI font |
| UI and body | Public Sans 450 to 800 | **Public Sans** 400 (body), 500 (labels, table text), 600 (buttons, card titles, emphasis). 700 only for primary button labels and the figure style. Nothing at 800 below 24px |
| Figures (money, prices, quantities) | Public Sans 800 via the `.font-display.tabular-nums` override | Keep the override but change it to Public Sans **650** (variable axis), `letter-spacing: -0.02em`, `font-variant-numeric: tabular-nums`. Archivo tabular figures were not verified in this pass: an engineer may switch figures to Archivo only after checking that `font-variant-numeric: tabular-nums` gives equal digit widths in it |
| Addresses, IDs | Geist Mono | Geist Mono, unchanged, 13px. Mono is for addresses and IDs only, never for labels |

next/font setup (app/layout.tsx), following the existing pattern (read web/AGENTS.md first):
`Archivo({ variable: "--font-archivo", subsets: ["latin"], axes: ["wdth"] })` and keep Dela with
`--font-dela`. In `@theme inline`: `--font-display: var(--font-archivo), var(--font-public), ui-sans-serif, system-ui, sans-serif;`
and add `--font-poster: var(--font-dela), var(--font-archivo), sans-serif;`. `.block-type` and the
`Logo` wordmark switch to `font-poster`. Set `font-stretch: 115%` (or `font-variation-settings: "wdth" 115`)
on `.font-display`.

Fallback choice if Archivo disappoints in review: Bricolage Grotesque 800 (`opsz` 96, `wdth` 90).
Neither face is named as a default in the avoid-ai-design catalog.

### 4.2 Scale (px, no half pixels)

| Step | Size / line height | Face and weight | Use |
|---|---|---|---|
| poster | clamp(56px, 12cqi, 140px) / 0.9 | Dela, `.block-type` | Poster only |
| display-1 | 48 / 1.0 (phone 36) | Archivo 800 wdth 115 | Landing section heads, the dashboard total figure uses the figure style at this size |
| display-2 | 36 / 1.0 (phone 30) | Archivo 800 wdth 115 | `PageHeader` title (was 34 to 46 Dela) |
| title | 24 / 1.15 | Archivo 750 wdth 112 | Sheet and modal titles, empty-state headline on marketing |
| heading | 18 / 1.3 | Public Sans 600 | Card titles in Block cards, step titles |
| subhead | 16 / 1.4 | Public Sans 600 | Card titles in Flat cards (was 15 extrabold) |
| body | 14 / 1.5 (phone 15) | Public Sans 400 | Default text (body weight 450 becomes 400) |
| small | 13 / 1.45 | Public Sans 400 or 500 | Table cells, secondary lines, buttons `sm` |
| caption | 12 / 1.4 | Public Sans 500 | Labels above stats, table headers, badges, footnotes |

Migration: 11 and 11.5 to 12; 12.5 to 12 or 13; 13.5 to 13 or 14; 14.5 and 15 to 14 (or 16 for a
card title); 17 to 16 or 18; 20 and 22 to 24; 26 and 28 to 24 or 30 (figures); 34 to 36; 40 and 46 to 48.
Inputs keep 16px minimum. Sentence case everywhere; no all-caps labels.

Hierarchy comes from colour and weight before size: three text colours only (ink, muted, faint).
Labels are secondary ("12 buys left", not "Buys left: 12").

---

## 5. Components

Change the primitives first; most pages follow automatically.

### Buttons (components/styles.ts `buttonClass`)

| Variant | v2 |
|---|---|
| primary | Block: `bg-brand text-on-brand border-2 border-rim shadow-hard-1 rounded-md font-bold`, hover `bg-brand-strong`, press translates 2px and drops the shadow (keep `.press`). One per view |
| ink | `bg-ink text-canvas border-2 border-ink rounded-md font-semibold`, no shadow. For strong secondary actions on a screen that already has a primary |
| secondary | Flat: `bg-surface text-ink border border-line-strong rounded-md font-semibold`, hover `bg-hover`, press `translate-y-px`. No shadow |
| ghost | text only, `hover:bg-hover`, 600 |
| danger | Flat: `text-danger border border-danger/40`, hover `bg-danger-soft`. Inside a confirm dialog the destructive action becomes the primary shape in danger colours |
| sizes | sm 36px desktop / 44px phone, 13px; md 44px, 14px; lg 52px, 16px. Radius `md` for all |

Disabled: `bg-sunken text-faint border-line`, no shadow, and a visible reason next to it (no tooltip on disabled buttons).

### Cards (components/ui.tsx `Card`)

- Default (Flat): `rounded-lg border border-line bg-surface p-4 sm:p-6`, no shadow. Title 16/600.
- `variant="block"` (new prop; replaces the dead `tone`): `border-2 border-rim shadow-hard-2`. Use for the portfolio total on /dashboard, the active onboarding step and the summary card in a review step. One per screen.
- `variant="sunken"`: `bg-sunken border-0` for grouped secondary info.
- No coloured card grounds except the selected state (`bg-brand-soft`) and status notices.

### Page header (`PageHeader`)

Title in display-2 (Archivo 36/30), lead 14 muted, max 60ch. No crumb styling beyond 12px muted.
Actions on the right are Flat secondary buttons plus at most one primary.

### Navigation (components/shell.tsx)

- Header: solid canvas, 1px `--line` bottom border once scrolled (was 2px black). Height 64 desktop, 56 phone.
- Desktop nav: items 13/500 `text-muted`, hover `text-ink bg-hover`. Active: `text-ink font-semibold` with a 2px ink underline bar 4px below the label (or a `bg-sunken` pill). No chartreuse, no shadow.
- Phone section switch and the Personal or Business switch: track `bg-sunken` no border; active segment `bg-surface text-ink` with 1px `--line` and 600 weight. No chartreuse.
- Account chip: Flat, 1px `--line-strong`, avatar 28px. Avatar ground becomes `--ink` with a chartreuse pattern (keeps the neon, loses the fill).
- Menus and popovers: `rounded-lg border-2 border-rim bg-popover shadow-pop` (Block, they float). Menu rows 44px, hover `bg-hover`; active row `bg-sunken font-semibold` with a 2px chartreuse left marker inside a black rim, never a full chartreuse row.
- Logo mark stays a chartreuse block with the S and a 2px shadow (it is the logo). Wordmark in Dela.

### Inputs (`Field`, amount inputs, selects, textarea)

- Height 48, radius `md`, `bg-surface border border-line-strong` (3.4:1), 16px text, placeholder `--faint`.
- Focus: `border-2 border-ink` (light) / `border-brand` (dark) plus the existing focus ring. No shadow.
- Amount entry: the number itself in the figure style at 36px inside a large Flat field, currency suffix in muted 16px, the balance and "Max" on one line under it.
- Errors: `border-danger` plus a message under the field that says how to fix it; `fx-shake` stays for rejected input.
- Checkbox and radio: 20px, 2px `--rim`, checked fill chartreuse with a black tick. The attestation checkbox keeps its full text, required marker and "Why we ask" tip.

### Chips and badges (`Badge`, status pills)

`h-6 rounded-sm px-2 text-[12px] font-medium`, tinted ground with dark tinted text (flip the
contrast), 1px `currentColor/20` edge. Count badges are neutral (`bg-sunken text-ink-soft`), never
chartreuse. The "Sample" and "Real" badges keep their warn and grow tones.

### Tables (`.dtable`)

Keep. Header 12/500 muted, sentence case. Rows 56px, numbers right aligned and tabular.
Holdings share bar: 4px tall, `rounded-xs`, `bg-ink-soft` on `bg-sunken`, no outline (was a 10px
outlined chartreuse tube). Value pills inside cells become plain muted text. Mobile list rows 56 to
64px, 1px `--line-soft` dividers.

### Stats and money figures

Label 12/500 muted above, figure below in the figure style. Hero total: display-1 size (48/36),
cents in `--cents`. Change figures: always sign plus arrow plus colour, 13/500. Never put a figure
inside a coloured pill.

### Steppers and onboarding (/start)

Replace the cobalt slab, floating shapes and `ProgressRing` with a plain header: title in
display-2 ("Set up your account"), one muted line, and a 3-segment progress bar (4px tall,
segments `bg-ink` done, `bg-brand` with 1px rim current, `bg-sunken` next) labelled "Step 2 of 3".
Active step: Block card (2px rim, 4px shadow). Done steps: one Flat row with a check, the step
name and a muted "Change" link. Future steps: Flat, muted title, no dashed border. Option cards
(Personal or Business): Flat with 1px `--line-strong`; selected is Block with `bg-brand-soft` and a
chartreuse check. Option titles in Archivo 24, not Dela.

### Toasts and transaction status

Toast: Block (`rounded-lg border-2 border-rim bg-popover shadow-hard-1`), 14px, icon left, one
action right, `aria-live="polite"` (already). Transaction status rows (prepare, sign, confirm,
done): Flat list, one line each, spinner or check at 16px, explorer link on the confirmed row.
`SuccessCheck` draws only after the receipt.

### Modals and sheets

`dialog.sheet`, gift sheet and any modal: `rounded-xl` (sheets top corners only),
`border-2 border-rim`, `shadow-hard-2` on desktop, none on phone sheets. Title 24 Archivo. Content
inside is Flat. Backdrop `rgb(0 0 0 / .45)`.

### Notices and legal surfaces

GeoNotice, the attestation, SiteNotices, TestnetBanner, LaunchBanner and WrongModeNotice may be
restyled, never removed, hidden or weakened. v2 style: one 32px strip area, 12/500, 1px bottom
`--line`; testnet in `bg-warn-soft text-ink`, launch notice in `bg-sunken text-ink` with a small
chartreuse dot (instead of a full chartreuse bar). In-page notices: Flat `rounded-lg` with a tinted
ground and a 16px status icon; no hard shadow.

### Gamification (components/fx/game-ui.tsx, components/app/progress-card.tsx)

Keep every feature; make it read like a reward, not a toy.

- `LevelChip`: Flat chip, `bg-sunken`, level number in Archivo 13 tabular inside a 20px ink square with chartreuse digits. No shadow.
- `XpBar`: 8px tall, `rounded-xs`, 1px `--rim`, chartreuse fill, numbers outside the bar (already).
- `StreakFlame`: 40px tile, flame fill only when the streak is live; remove the infinite `fx-flame` loop on app screens (play it once when the streak increases).
- Badges: one stroke icon set (2px stroke beside 600 text), earned tiles Block-small (2px rim, chartreuse fill), unearned Flat `bg-sunken text-faint`.
- Progress lives in its own card below the money cards on /dashboard, never above the portfolio total.
- Confetti: first plan created, first payday split and badge milestones only, after a confirmed receipt. A routine recurring buy gets `SuccessCheck`, no confetti.

### Charts (components/price-chart.tsx and any sparkline)

Line 2px `--chart-line` (cobalt light, chartreuse dark), area fill at most 5 to 7%, horizontal
gridlines only in `--chart-grid`, axis labels 12 tabular muted, no point dots except the hover
marker (8px, 2px rim). Bar charts: all bars `--ink-soft` (dark: `--split-3`) with exactly one
highlighted bar in chartreuse with a rim. Distinguish series by lightness, not hue alone.

### Empty states

Flat, left aligned in app (centred only on marketing): headline 18/600, one sentence, one primary
button. Optional single static Block shape (no float, no halftone). Hide filters and tabs that do
nothing until there is content.

### Landing page

The hero is the one Poster: cobalt slab, `.block-type` lettering, chartreuse. Remove the floating
`Shape` coins, plus signs and pills (or keep one, `still`), remove the halftone over the slab,
straighten the phone (no 2 degree rotation). Everything below the hero is Flat with Archivo
section heads; the ticker stays but pauses off-screen. One primary button per section at most.

---

## 6. Motion

Keep the existing tokens and reduced-motion fallbacks. Changes:

- App screens: remove `.stagger > *` entrance on route change (or cut it to a 120ms opacity fade on the first load only). No `fx-enter` stagger on daily screens.
- No idle loops on app screens (`fx-float`, `fx-flame` loop). Loops only on the landing hero and the gift box, paused when off-screen.
- `Money` count-up: only the dashboard total, only on first load and on a confirmed change, 400ms. Never in tables, never on review or confirm screens (already a rule).
- Interactions: color and background 120 to 150ms; press 100ms; menus and popovers 150ms scale from 0.97 with origin at the trigger; sheets 280 to 320ms `--ease-drawer`.
- Celebrations (600 to 900ms) only after a confirmed receipt or milestone.
- Motion never hides, delays or moves a number, fee or transaction step (unchanged hard rule).

---

## 7. Do and don't

Do
- Ask "Poster, Block or Flat?" for every new surface. Default Flat.
- Keep one chartreuse primary per view and one 4px Block per screen.
- Let numbers lead: the biggest thing on a money screen is a figure, in the figure style.
- Use the five radii and the nine type steps only.
- Keep cobalt for links and the light-mode chart line.
- Keep every legal notice, the attestation and the country check visible.

Don't
- Put a black outline and hard shadow on lists, stats, notices, nav items or secondary buttons.
- Use chartreuse as a nav state, count badge, table bar, avatar ground or text on light surfaces.
- Use Dela Gothic One outside the wordmark and Poster lines.
- Use weights above 600 below 24px (primary button labels excepted at 700).
- Add floating stickers, halftone fields or rotated mockups to app screens.
- Use half-pixel font sizes, 1.5px edges or ring-plus-border tricks.
- Animate on every navigation, or loop anything on a money screen.
- Write em dashes, "Elevate", "Seamless" or exclamation marks in copy.

---

## 8. Implementation order (one pass)

1. `web/app/globals.css`: colour tokens (both dark blocks), `--rim`, radius tokens, shadow values and aliases, delete the `!important` outline rule, update `.font-display.tabular-nums`, `h1.font-display`, `.block-type` (to `font-poster`), `.dtable` header weight, body weight 400, remove `.stagger` animation.
2. `web/app/layout.tsx`: add Archivo (with `wdth` axis), keep Dela as poster font, update `themeColor` hexes.
3. `web/components/styles.ts`: `buttonClass` per section 5.
4. `web/components/ui.tsx`: `Card` variants, `Badge`, `PageHeader`, `Field`, notices, `Money` count-up rule.
5. `web/components/shell.tsx`: header rule, nav active states, mode switch, menus, banners.
6. `web/components/fx/game-ui.tsx` and `components/app/progress-card.tsx`: gamification rules.
7. Pages: `app/start/page.tsx` (stepper), `app/(app)/dashboard/page.tsx` (Flat, one Block total card, share bars), `components/landing/hero.tsx` (one Poster, no stickers), then sweep the rest with the radius and type migration maps.
8. Verify: `npm run build`, `npm test`, light and dark at 375px and 1280px, 100% and 125% Windows scaling, reduced motion on, contrast spot checks against the table in 3.1.

---

## 9. References (what to take, not what to copy)

Inspected in this pass (screenshots in the in-app browser, 2026-12-01/02):

| Source | What to take |
|---|---|
| https://dribbble.com/search/neobrutalism-fintech | Anti-reference. Most shots outline and colour every card in a different pastel with illustrations: exactly the toy look to leave behind |
| https://dribbble.com/search/lime-green-fintech | The premium lime shots use lime as one accent (an active day, one highlighted bar, a progress ring) on white and grey, with dark neutral bars; the bold ones put black bars on a single lime field. Lime as highlight, not wallpaper |
| https://dribbble.com/search/investing-app | Calm hierarchy: one big figure, small muted labels, one accent per screen |
| https://dribbble.com/search/neubrutalism-dashboard | Anti-reference for density: thick outlines on every tile make dashboards unreadable |
| https://gumroad.com | The best grown-up neo-brutalist reference: 1px black hairlines, square black primary button, warm off-white canvas, medium-weight grotesque headlines; all the playfulness lives in a few illustrations |
| https://robinhood.com/us/en/ | Their lime CTA is nearly our chartreuse (affiliation risk, see 3.1). Takeaway: lime appears in two or three small places (CTA, promo strip, one icon) on a calm dark ground with a serif headline and plain sans body; very little else is coloured |
| https://mercury.com | Restraint: one accent colour for the primary action, everything else neutral |
| https://www.neobrutalism.dev (repo ekmas/neobrutalism-components, lime style JSON read) | Typical neo-brutalist kit values: 2px black border, 4px 4px hard shadow, 5px radius, body 500, headings 700. SaveEZ v2 uses these only for Block, not as the default |

Not inspected in this pass (look at these before or during implementation; no values above were taken from them):

| Source | What to look for |
|---|---|
| https://linear.app | Type scale discipline, 13px UI text, hairline dividers, near-zero decoration |
| https://cash.app | One bold colour used as a field in a single moment, big confident figures |
| https://www.revolut.com | Figure styling, chart restraint, onboarding steps |
| https://ramp.com | Dense but calm finance tables, label and value hierarchy |
| https://config.figma.com | A loud display face confined to headlines next to calm UI text |
| https://github.com/raunofreiberg/interfaces (README read) | Interaction details: no weight change on hover, tabular figures, inline copy confirmation, hover only on `(hover: hover)` |
| https://github.com/vercel-labs/web-interface-guidelines | Forms, focus, loading and number formatting rules (already installed as a skill) |

---

## 10. Which skill to use for which part

Full vetting record: docs/design/SKILLS-VETTING.md.

| Part of the work | Skill (where it lives) | Note |
|---|---|---|
| Spacing, type scale, hierarchy, "looks off" diagnosis | `refactoring-ui` (project: .claude/skills/refactoring-ui) | This document wins on shadows, radius and black |
| Removing generic tells, keeping one system across pages | `avoid-ai-design` (user skills) | Run in `detect` mode on each page after the pass; treat SaveEZ's own brand choices as the brief |
| Polishing primitives: radii, optical alignment, tabular figures, press states | `make-interfaces-feel-better` (user skills) | Ignore its "shadows instead of borders" advice for Block surfaces |
| Planning the page-by-page sweep as handoff plans | `improve-ui` (user skills) | Read-only planner, good for splitting work between agents |
| Interaction feel: popover origin, tooltips, transitions | `emil-design-eng`, `animate`, `choreograph`, `review-animations`, `improve-animations` (user skills) | Use review-animations on fx changes |
| Phone polish: safe areas, hover on touch, 100dvh | `mobile-native` (user skills) | |
| Forms, focus, a11y checks | `web-design-guidelines` (user skills, pinned Vercel copy), `fixing-accessibility`, `accessibility-review` | Vercel's "Title Case" copy rule does not apply: SaveEZ uses sentence case |
| Copy for buttons, errors, empty states | `ux-copy` (user skills) | No em dashes |
| Palette and contrast questions | `color-expert` (user skills) | |
| Landing hero only | `frontend-design`, `awwwards-web-design` (user skills) | Not for app screens |
| Charts | `dataviz` | Listed in the session, but no SKILL.md was found on disk under C:\Users\Admin\.claude; check availability before relying on it |
