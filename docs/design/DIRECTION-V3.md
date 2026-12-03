# SaveEZ design direction v3: a real fintech product

Status: proposal, decisive. Replaces docs/design/DIRECTION-V2.md (do not merge the two). Owner sign-off
needed before code changes. Scope: every surface in web/.

One sentence: SaveEZ becomes a calm, ink-and-paper investing app with a dark sidebar, one professional
sans, soft layered depth, cobalt for data and links, and chartreuse used only as light on ink: the logo,
the active marker, the signature dot grid and one highlight per chart.

What stays: the brand colours (chartreuse and cobalt), the name and promise ("Stock SIPs, made ez."),
semantic tokens with both themes, tabular money, the review-then-one-button commit pattern, 44px touch
targets, reduced-motion fallbacks, streaks/XP/levels/badges, every legal, jurisdiction, risk and testnet
notice, and nothing that blocks an exit (sell, withdraw, repay).

What goes: 2px black outlines, hard offset shadows, Dela Gothic One, stretched heavy Archivo headings, the
cobalt poster slab, chartreuse buttons and chartreuse selected states, the navy dark theme.

---

## 0. Why v2 changed nothing you could see

v2 kept every signature tell on the most visible elements and only removed them from secondary ones. The
logo, the primary button on every screen, the menus, the hero and every heading still carried the outline,
the hard shadow and the poster type, so every screen still read as the same product. v3 changes the tokens
those elements read from, so step 1 alone changes every screen.

---

## 1. Why the current UI reads as kidish (tied to code)

| # | Tell | Where (file, classes) | Why it reads as a toy |
|---|---|---|---|
| 1 | Hard offset black shadows | `--hard-1/2/3` and `--shadow-pop: 4px 4px 0 var(--outline)` in web/app/globals.css; `shadow-hard-*` 13 hits in 9 files; `.press:active { transform: translate(2px,2px) }` | The sticker/comic look. No shipped fintech we measured uses an offset shadow (section 3). |
| 2 | Heavy outlines | `border-2` 34 hits in 15 files, `border-[3px]` in components/landing/hero.tsx and app/not-found.tsx, `border-rim` 16 hits; the account menu panel `border-2 border-rim ... shadow-pop` (components/shell.tsx line 510), the same in components/asset-select.tsx line 173, and `rounded-[14px] border-2 border-outline ... shadow-hard-2` across components/chat/action-card.tsx, composer.tsx, receipt-card.tsx, empty-state.tsx, info-cards.tsx, chat-dock.tsx | Outlines everywhere flatten hierarchy and look like a colouring book. |
| 3 | Poster type | `.block-type` (Dela Gothic One, `-webkit-text-stroke`, `text-shadow: 0.06em 0.07em 0`) on the hero h1 and the 404; `font-poster` on the wordmark in shell.tsx `Logo` and marketing-shell.tsx `Wordmark` | Single-weight rounded poster face with an outline and drop: a children's game title. |
| 4 | Stretched heavy headings | `.font-display { font-weight: 800; font-stretch: 115% }` (Archivo) on `PageHeader` (`text-display-2`, 30 to 36px) and `SectionHead` (`text-display-1`, 36 to 48px) | Weight 800 at 115% width is chunky. Measured fintech headlines sit at 300 to 600 (section 3). |
| 5 | Chartreuse as a button | `buttonClass("primary")`: `border-2 border-rim bg-brand shadow-hard-1` (components/styles.ts); `SELECTED.brand` and `Badge tone="brand"` in components/ui.tsx; the composer send button | The fill alone is not childish (Robinhood and Ramp ship flat lime CTAs). The rim, the shadow and the bold weight on top of it are. And see 3.3: `#D4FF1F` is almost Robinhood's own `#CCFF00`. |
| 6 | The cobalt slab hero | components/landing/hero.tsx: `rounded-xl border-[3px] border-rim bg-cobalt shadow-hard-3` with 56 to 140px block letters | A poster, not a product. No product picture above the fold on desktop except a phone sketch beside it. |
| 7 | Website chrome, not app chrome | components/shell.tsx: a 64px top bar with seven text links over a 1120px column of stacked cards | Reads as a marketing site with forms. Every reference app has a persistent sidebar or app frame. |
| 8 | Navy dark theme | `--canvas: #0a0f2e; --surface: #121a45` | Generic "night blue"; black rims vanish on it, so v2 had to invent `--edge`. |
| 9 | Game layer styled like a game | components/fx/game-ui.tsx: `LevelChip` black square with chartreuse digits, orange `--flame` tile, toasts with `border-2 border-rim shadow-hard-1` | Gamification shouts louder than the money. |
| 10 | Greenish canvas and chartreuse selection | `--canvas: #f6f7f1`, `::selection { background: var(--brand) }`, `.highlight` | A tint that makes white cards look grey-green and selected text neon. |
| 11 | Four testnet signals on one screen | `TestnetBanner`, `NetworkChip` in warning colours, the "Get test funds" card (components/app/testnet-faucet.tsx), "Test deployment" badges (components/price-chart.tsx line 122, app/(app)/risk/page.tsx line 332) | Repetition reads as nervous, not safe. |
| 12 | The account menu bugs | section 6.12 | Overflowing rows and a ring on mouse open are the clearest "vibe coded" signals. |

---

## 2. References

### 2.1 Dribbble (concept shots: treat as mood, not as proof)

Tiers are honest: "image viewed" means I opened the shot page in a browser and looked at the full image.

| # | Shot, author, URL | Tier | What makes it look premium (or not) |
|---|---|---|---|
| R1 | Dashboard UI Design for AI API Gateway: MindBridge, SlabPixel Designer for SlabPixel, https://dribbble.com/shots/27926522-Dashboard-UI-Design-for-AI-API-Gateway-MindBridge | Page opened; image from the owner's screenshot | The owner's anchor. Near-black sidebar with grouped nav, muted 11 to 12px group labels, a count badge, one gradient promo card, user row at the foot. White content sheet with a large radius. KPI tiles: 16px icon + muted label, 22 to 28px tight number, muted "vs last month", a small coloured delta. Dot-matrix bar chart in one blue ramp with a dark tooltip, single-hue donut with a percent legend, striped segmented meters. Black primary button. One sans. |
| R2 | Investment Portfolio Dashboard with Scenario Analysis: Scenara, Emote Agency, https://dribbble.com/shots/27891497 | Image viewed | Big KPI ($128.4M) at about 600 weight with tiny muted labels and a red/green delta line; black pill primary; a dropdown with icons, right-aligned counts and a section label (a model for our account menu); the one gradient lives inside the chart area. |
| R3 | TrustVest: Modern Fintech Finance Dashboard UI, Alamin Hossen, https://dribbble.com/shots/27765645 | Image viewed | Grouped sidebar with nested items, list rows as 1px-bordered 10px cards, and lime used maturely: a soft lime fill with dark text on one button, never as a border. |
| R4 | Peepulse: HR Payroll Dashboard, Hatypo Studio, https://dribbble.com/shots/25693052 | Image viewed | Payroll KPI tiles (cost, net salary, deductions) with delta pills; hatched "planned" bars next to solid "actual" bars; a dot-ring donut; a single blue pill primary ("New Payroll"). |
| R5 | Fintech Banking Dashboard UI Design, Alamin Hossen, https://dribbble.com/shots/27892428 | Image viewed | Mini dot-matrix sparklines inside KPI tiles, a dot-plot money-flow chart, greeting header, ink "Deposit" pill. Negative: the cloud photo background and glass panels. |
| R6 | Spending Analytics Dashboard: Personal Finance, Tamim Al Arafat for Tenso UI UX Agency, https://dribbble.com/shots/27226789 | Image viewed | Segmented control with an ink thumb; donut with surface gaps; outlined secondary buttons. Negative: five category hues and all-caps buttons. |
| R7 | midasmind: AI Investing Roboadvisor App, finterface, https://dribbble.com/shots/25044952 | Image viewed | Large net worth with small dimmed cents, a quiet timeframe segmented row. Negative: orange glow gradients and tilted phones. |
| R8 | Digital Investing Platform, Alamin Hossen, https://dribbble.com/shots/27487674 | Image viewed | **Negative reference.** Neon green on black phones with a green glow: exactly the "near-black plus acid green" cliché, and very close to Robinhood's look. SaveEZ's dark mode must not end up here. |
| R9 | Investment Platform / Wealth Management Website, Jabel for Trexa Lab, https://dribbble.com/shots/27697149 | Image viewed | **Negative reference.** Lime 3D coins, stock photos on grass, lime pills everywhere: how chartreuse turns into slop. |
| R10 | Fintech Dashboard: Sovran, Shiftr Tech for Shiftr Design and Technology Co., https://dribbble.com/shots/27682271 | Image viewed (small) | Dark and gold, generic. Useful only as "what everyone else does". |
| R11 | CapitalFlow: Investment Dashboard UI, UIX Maruf Hossen, https://dribbble.com/shots/27384803 | Page opened, image did not load | Not used. |
| R12 | Trellis: Global Payroll, HR and Payroll Platform UI, Mahima Mahajan, https://dribbble.com/shots/27605101 | Page opened, image did not load | Not used. |

Seen only as search snippets (not opened, not used for decisions): Fintech Dashboard Design
(dribbble.com/shots/24498517), WealthWise (25293643), Payroll Web Platform (21260327), Payrole (22385784),
Stock Portfolio App UI Research #3 (10176120), Stock Market App UI Research (10001747). Direct fetches of
Dribbble pages returned empty bodies; the shots above were viewed through a real browser instead. Mobbin,
Land-book, Godly and Awwwards were not needed and not visited.

### 2.2 Shipped products (measured)

I opened each public marketing homepage in a browser at 1440px, read computed styles with a script and
looked at the hero. These are marketing heroes only: I did not see logged-in product screens. Linear's
hero rendered blank (styles were still readable). Rippling and the Stripe dashboard were not seen.

| Product | UI / heading face | Headline | Primary action | Radius | Notes |
|---|---|---|---|---|---|
| Robinhood | Capsule Sans Text / Martina Plantijn (serif) | 110px, 400, -0.5px | `#CCFF00` fill, `#110E08` text, 13px 400, 44px tall | 36px pill | Black page, chartreuse CTA, no border, no shadow. |
| Ramp | Lausanne | 64px, 400, line-height 1.0 | Lime `#E4F222` (converted from lab) with near-black text, 14 to 16px 400, 34 to 52px | 6 to 8px | White page, ink secondary, product shown on a warm grey panel with a faint dot grid. |
| Mercury | Arcadia / Arcadia Display | 49px, 480 | `#5266EB` indigo, white text, 16px 420, 40px | 32px pill | Money with small dimmed cents. Dark product panels. |
| Stripe | Söhne | 48px, 300, -0.96px (-0.02em), two-tone (ink then slate) | `#533AFD` indigo, 16px 400, 48px | 4px | Colour lives in one gradient artwork. |
| Wealthsimple | the-future | 64px, 500 | Ink `#1C1B1B` on `#FCFCFC`, 14px 500, 44px | full pill | |
| Public | Inter / Denton (serif) | 48px, 300 | Ink black, 14 to 16px 400 to 500, 42 to 54px | full pill | Hairline `#DCE2EA` on secondary. |
| Revolut | system UI / Aeonik Pro | 88px, 500, -2.08px | Ink `#1F1F1F`, 16px 400 to 500, 40px | full pill | |
| Linear | Inter Variable | 64px, 510, -1.41px (-0.022em) | `#E5E5E6` on `#08090A`, 16px 510, 44px | full pill | |
| Deel (payroll page) | Inter / Bagoss Condensed | 52px, 500 | Ink `#1B1B1B`, 14 to 16px 500, 40 to 56px | full pill | A floating KPI card ("$360,450, payroll complete") over the hero image. |

### 2.3 The shared pattern (what "professional" measurably means)

1. Headline weight 300 to 600. Nobody ships 800 or a stretched width.
2. Primary action is flat: ink (5 of 9), one indigo/blue (2 of 9) or lime (2 of 9). Never a border plus an offset shadow.
3. Button text 13 to 16px at 400 to 510. Bold buttons read cheap.
4. One radius language per product: either pills or 4 to 8px, applied everywhere.
5. Neutrals do the work; one accent, used sparingly. Depth comes from hairlines and soft shadows.
6. The product itself (real-looking screens, real-looking numbers) is the hero art.
7. Lime is not the problem: Robinhood and Ramp use it flat. The outline, the shadow, the weight and the poster face are.

---

## 3. Colour system

### 3.1 Principles

- **Ink is the action colour.** Primary buttons are ink on light, near-white on dark.
- **Cobalt is information**: links, focus, the selected tab marker on light, and the data ramp for charts.
- **Chartreuse is light on ink.** It is 1.16:1 against white, so it can never be an edge, an indicator or a
  text colour on a light surface. It appears only on ink grounds (the sidebar, the dark theme, the landing
  stage, the logo tile, the avatar, the earned-badge disc) and as one highlighted data point that always has
  an ink ring. It is never a button fill.
- **Why ink, not chartreuse, for the primary:** `#D4FF1F` is a hair from Robinhood's `#CCFF00`, which
  Robinhood uses as its own CTA colour. SaveEZ sells Robinhood tokens and must read as independent and not
  affiliated (the site notices say so). Chartreuse buttons would make SaveEZ look like a Robinhood skin.
- Status colours always come with a sign, arrow or word, never colour alone.

### 3.2 Tokens (replace the values in web/app/globals.css; names in bold are new)

Light (`:root`):

```css
:root {
  /* Neutrals: a near-neutral warm grey, not cream, not green. */
  --canvas: #f6f6f3;        /* page and app sheet */
  --surface: #ffffff;       /* cards, tables */
  --popover: #ffffff;       /* menus, tooltips, sheets */
  --sunken: #eeeeea;        /* tracks, skeletons, review panels, neutral chips */
  --ink: #0f100d;
  --ink-soft: #34362f;
  --muted: #5c5e56;
  --faint: #6b6d65;
  --icon-quiet: #84867e;    /* icons and chevrons, 3:1 */
  --cents: #84867e;         /* dimmed cents, large text only */
  --line: rgb(15 16 13 / 0.08);       /* card edges, dividers (decorative) */
  --line-soft: rgb(15 16 13 / 0.05);  /* table rows */
  --line-strong: #84867e;             /* inputs, unselected chips, checkboxes (3:1) */
  --hover: rgb(15 16 13 / 0.04);
  --press: rgb(15 16 13 / 0.07);

  /* Action */
  --primary: #0f100d;          /* NEW: primary button fill */
  --primary-hover: #2b2d27;    /* NEW */
  --on-primary: #ffffff;       /* NEW */

  /* Brand */
  --brand: #d4ff1f;            /* chartreuse: only on ink grounds, see 3.1 */
  --brand-strong: #c3f000;
  --on-brand: #0f100d;
  --brand-soft: #f1fbc9;       /* rare tint behind ink text (one XP highlight), never an indicator */
  --cobalt: #1f3bff;           /* fill: user chat bubble, data-1 */
  --cobalt-strong: #1530e0;
  --on-cobalt: #ffffff;
  --brand-ink: #1f3bff;        /* links and accent text (keeps its name so pages compile) */
  --cobalt-soft: #eef0ff;      /* NEW: info badge, selected row tint */
  --focus: #1f3bff;

  /* Sidebar (NEW): ink in both themes */
  --rail: #111210;
  --rail-ink: #f3f4ef;
  --rail-ink-soft: #c9cbc3;
  --rail-muted: #9c9e95;       /* group labels */
  --rail-line: rgb(255 255 255 / 0.08);
  --rail-hover: rgb(255 255 255 / 0.06);
  --rail-active: rgb(255 255 255 / 0.09);

  /* Status */
  --grow: #0a7a3b;   --grow-soft: #e6f4ea;
  --warn: #8a5200;   --warn-soft: #fbf1de;   --warn-dot: #e09400;
  --danger: #c4253a; --danger-soft: #fcebec;
  --zone-danger: #f6c9cf; --zone-warn: #f7e3bb;

  /* Data (NEW ramp, cobalt family) */
  --data-1: #1f3bff;
  --data-2: #5468ff;
  --data-3: #8a99ff;
  --data-4: #bcc5ff;
  --data-5: #e3e7ff;
  --data-empty: rgb(15 16 13 / 0.07);  /* unfilled dot or segment */
  --data-highlight: #d4ff1f;           /* one point per chart, always with an ink ring */
  --chart-line: var(--data-1);
  --chart-area: rgb(31 59 255 / 0.12); /* gradient start; ends at 0 */
  --chart-grid: rgb(15 16 13 / 0.06);
  --tooltip: #0f100d; --on-tooltip: #f3f4ef;

  /* Legacy names, remapped so old markup calms down by itself (see 9, step 1) */
  --rim: var(--line);
  --edge: var(--line-strong);
  --outline: #0f100d;   /* now only bg-outline (avatar disc, logo tile); no longer used for shadows or rings */
  --flame: var(--ink);  /* retired colour, kept as an alias so nothing breaks */

  /* Other live tokens, new values */
  --split-1: var(--data-1); --split-2: var(--data-2); --split-3: var(--data-3); --split-4: var(--data-5);
  --logo-ring: rgb(15 16 13 / 0.08);   /* AssetIcon ring: ui.tsx must read this instead of --outline */
  --logo-mono-bg: #0f100d; --logo-mono-fg: #ffffff;
  --mark-bg: #eeeeea; --mark-fg: #0f100d;
  --rail-card: #1b1c19;                 /* promo card on the rail */
  --rail-glow: rgb(59 86 255 / 0.35);   /* the one radial glow, promo card only */
}
```

Also in globals.css: `input[type="range"] { accent-color: var(--primary) }` (chartreuse sliders on white would
be invisible). `--font-hanken` is the CSS variable that `next/font` creates in layout.tsx (4.1). Any token not
listed in this section keeps its current value (`--logo-fg`, `--logo-coin`, `--warn-dot` light, the motion
easings).

Dark (both the `prefers-color-scheme` block and `[data-theme="dark"]`):

```css
  --canvas: #0b0c0a;
  --surface: #141512;
  --popover: #1b1c19;
  --sunken: #10110e;
  --ink: #f3f4ef;
  --ink-soft: #d3d5cd;
  --muted: #a2a49b;
  --faint: #8e9087;
  --icon-quiet: #6f7169;
  --cents: #8e9087;
  --line: rgb(255 255 255 / 0.08);
  --line-soft: rgb(255 255 255 / 0.05);
  --line-strong: #6f7169;
  --hover: rgb(255 255 255 / 0.05);
  --press: rgb(255 255 255 / 0.08);

  --primary: #f3f4ef; --primary-hover: #dadcd4; --on-primary: #0f100d;

  --brand: #d4ff1f; --brand-strong: #e2ff5c; --on-brand: #0f100d; --brand-soft: #23281a;
  --cobalt: #3b56ff; --cobalt-strong: #5068ff; --on-cobalt: #ffffff;
  --brand-ink: #9aa8ff;      /* links on dark are light cobalt, not chartreuse */
  --cobalt-soft: #1a1f45;
  --focus: #9aa8ff;

  --rail: #080907;           /* 1.02:1 against canvas, so the rail always has a 1px --rail-line right edge */
  --rail-card: #141512;

  --split-1: var(--data-1); --split-2: var(--data-2); --split-3: var(--data-3); --split-4: var(--data-5);
  --logo-ring: rgb(255 255 255 / 0.1);
  --logo-mono-bg: #f3f4ef; --logo-mono-fg: #0f100d;   /* not chartreuse: keeps the three-mark cap */
  --mark-bg: #22231f; --mark-fg: #f3f4ef;

  --grow: #4ade80;   --grow-soft: #10261a;
  --warn: #f5b544;   --warn-soft: #2a2214;   --warn-dot: #f5b544;
  --danger: #ff7a85; --danger-soft: #2e1517;
  --zone-danger: #4a1d24; --zone-warn: #3d3018;

  --data-1: #9aa8ff; --data-2: #6f82ff; --data-3: #3b56ff; --data-4: #2a3bb0; --data-5: #1c2566;
  --data-empty: rgb(255 255 255 / 0.07);
  --chart-area: rgb(154 168 255 / 0.14);
  --chart-grid: rgb(255 255 255 / 0.06);
  --tooltip: #f3f4ef; --on-tooltip: #0f100d;
```

Dark-theme self-check against the "near-black plus acid green" tell (R8): the dark canvas is warm graphite,
the primary is near-white, links and charts are light cobalt, and chartreuse is capped at three small marks
per screen (logo tile, active marker, one data highlight). No glows, no green gradients.

### 3.3 Contrast (WCAG 2, computed for these exact values)

Light, text (needs 4.5:1):

| Token | on canvas | on surface | on sunken |
|---|---|---|---|
| ink | 17.6 | 19.1 | 16.4 |
| ink-soft | 11.3 | 12.3 | 10.5 |
| muted | 6.1 | 6.6 | 5.7 |
| faint | 4.9 | 5.3 | 4.5 |
| brand-ink (cobalt) | 6.2 | 6.7 | 5.8 |
| grow / warn / danger | 5.0 / 5.9 / 5.3 | 5.4 / 6.4 / 5.7 | 4.7 / 5.5 / 4.9 |

Status text on its soft ground: warn 5.7, grow 4.8, danger 5.0. Cobalt on cobalt-soft 5.9.
White on primary 19.1; ink on brand 16.5; white on cobalt 6.7.

Light, UI edges (needs 3:1): line-strong and icon-quiet `#84867e` are 3.7 on surface, 3.4 on canvas, 3.2 on
sunken. Focus (cobalt) 5.8 on sunken. The primary button against canvas 17.6.

Dark, text: ink 17.7 / 16.6 / 15.5 (canvas / surface / popover); muted 7.8 / 7.3 / 6.8; faint 6.1 / 5.7 / 5.3;
links `#9aa8ff` 8.8 / 8.2 / 7.7; grow 10.5, warn 10.1, danger 7.3 on surface. Dark primary against canvas 17.7.
Dark UI edges: line-strong 4.0 / 3.7 / 3.5. Focus 7.7 on popover.

Sidebar: rail-ink 17.0 on rail, rail-muted 6.9, chartreuse 16.2.

Known limits, said plainly:
- Chartreuse on white is 1.16:1. That is why it never appears on light surfaces.
- `--line` and `--line-soft` are decorative (well under 3:1). Nothing a person must see to operate a control
  may rely on them: inputs, chips and checkboxes use `--line-strong`.
- Data ramp on white: data-1 6.7, data-2 4.4, data-3 2.6, data-4 1.7, data-5 1.2. Steps 3 to 5 fail 3:1, so
  charts using them must (a) separate adjacent parts with 2px surface gaps, (b) label values directly or in a
  legend with numbers, and (c) put the meaning in text. Lines and single-series bars use data-1 only.
- Secondary buttons and chips carry text labels, so their hairline boundary is not required by 1.4.11.

---

## 4. Typography

### 4.1 Faces

- **UI and headings: Hanken Grotesk** (Google Fonts, `next/font/google` `Hanken_Grotesk`, variable weight
  100 to 900; its project README lists tabular figures `tnum`, which I saw in a search summary of that
  README, not by opening the font). One family for everything, like R1. Before step 1 lands, confirm `tnum`
  renders by viewing "1,111.11" over "8,888.88" with `tabular-nums`: the columns must line up. Fallback if it
  does not: Instrument Sans (also lists `tnum`, weights 400 to 700).
  Chosen over Inter (the most common generated-UI default), Geist (create-next-app's default, so it reads
  "vibe coded") and Public Sans (current, flat and government-like). It is a clean grotesque close in feel to
  Lausanne (Ramp) and Söhne (Stripe).
- **Addresses and IDs only: Geist Mono** (already loaded).
- **Dela Gothic One: retired.** It does not survive, not even in the wordmark. Archivo: retired.
  In web/app/layout.tsx remove `Dela_Gothic_One` and `Archivo`; add
  `Hanken_Grotesk({ variable: "--font-hanken", subsets: ["latin"] })`; keep `Geist_Mono`.
  `--font-sans`, `--font-display` and `--font-poster` all point at `var(--font-hanken)`.
- **Wordmark:** "SaveEZ" in Hanken Grotesk 700, 17px, letter-spacing -0.02em, next to the mark (6.11).

Weights used: 400 (body), 500 (labels, buttons, nav), 600 (headings, figures). 700 only in the wordmark.
Never 800 or 900. `font-synthesis: none`.

### 4.2 Scale (px, whole pixels)

Token names stay so pages keep compiling; values change.

| Token | Size / line height | Letter spacing | Weight | Use |
|---|---|---|---|---|
| caption | 12 / 16 | 0.005em | 500 | labels, table heads, deltas, badges |
| small | 13 / 18 | 0 | 400 / 500 | secondary text, nav, buttons sm |
| body | 14 / 20 (phones 15 / 22) | 0 | 400 | default |
| subhead | 16 / 24 | -0.005em | 600 | card titles |
| heading | 18 / 26 | -0.01em | 600 | section titles in the app |
| title | 22 / 28 | -0.015em | 600 | KPI values, sheet titles |
| display-2 | 28 / 34 (phones 26 / 32) | -0.02em | 600 | page titles (`PageHeader`) |
| display-1 | 40 / 44 (phones 32 / 38) | -0.025em | 600 | the net worth figure; landing section titles |
| hero (NEW, replaces poster) | clamp(40px, 5.2vw, 68px) / 1.04 | -0.03em | 600 | landing h1 only |

Rules: sentence case everywhere, no all caps (group labels in the sidebar are sentence case 12px 500).
Paragraphs max 64ch. `text-wrap: balance` on headings stays.

### 4.3 Money

- `.figure` and `.num`: Hanken Grotesk, `font-variant-numeric: tabular-nums`, weight 600, -0.02em.
- Cents dimmed with `--cents` on the one hero figure only (`DimCents`), same size (no superscript: it breaks
  copy and screen reader reading).
- Signs: "+$12.40" in grow with an up arrow, "−$3.10" in danger with a down arrow, never colour alone.
- Remove the `.font-display.tabular-nums` override (no longer needed, one family).

---

## 5. Surfaces, depth, spacing

### 5.1 Borders

- 1px only. 2px and 3px borders are removed everywhere (the selected option card uses a 1px ink border plus
  a 1px inset ink ring, see 6.4).
- Cards and panels: 1px `--line`. Functional controls: 1px `--line-strong`. Dark theme surfaces always keep the
  hairline (shadows barely show on dark).

### 5.2 Radius (rename values in `--r-*`)

| Step | px | Use |
|---|---|---|
| xs | 4 | bars, meter segments, tooltips' arrow, skeleton |
| sm | 6 | badges in tables, small tiles, menu items inside a 12px panel |
| md | 8 | buttons, inputs, segmented track, nav items |
| lg | 12 | cards, KPI tiles, menus, notices |
| xl | 16 | the app sheet (content panel), sheets, modals, the landing product frame inner |
| 2xl (NEW) | 24 | the landing stage |
| full | 9999 | chips, badges, avatars, asset logos, delta pills |

Nested corners: inner radius = outer radius minus the gap.

### 5.3 Shadows (soft, layered, ink-tinted; no offset black shadows, no exceptions)

```css
--shadow-xs: 0 1px 2px rgb(15 16 13 / 0.05);
--shadow-sm: 0 1px 2px rgb(15 16 13 / 0.05), 0 2px 6px -2px rgb(15 16 13 / 0.06);
--shadow-md: 0 2px 4px -1px rgb(15 16 13 / 0.06), 0 10px 24px -6px rgb(15 16 13 / 0.14);  /* menus, popovers, tooltips */
--shadow-lg: 0 4px 8px -2px rgb(15 16 13 / 0.08), 0 24px 48px -12px rgb(15 16 13 / 0.24); /* modals, sheets, landing mock */
/* dark: the same geometry with rgb(0 0 0 / 0.35 to 0.6), always together with the 1px hairline */
```

Legacy remaps (so every page changes at once): `--hard-1 → var(--shadow-xs)`, `--hard-2 → var(--shadow-sm)`,
`--hard-3 → var(--shadow-lg)`, `--shadow-pop` and `--shadow-md → var(--shadow-md)`, `--shadow-lg → var(--shadow-lg)`,
`--shadow-card → var(--shadow-xs)`, `--shadow-brand → none`.

### 5.4 Card or no card

- Card (surface, 1px line, radius 12, shadow-xs): a block of related data with a title: KPI tiles, holdings
  table, a plan, a form.
- No card: page headers, notices, the review panel (sunken, no border, inside the form card), lists inside a
  card, the XP row, settings rows. Never a card inside a card; use a sunken panel or a divider.
- Elevated (shadow-md): only things that float (menus, popovers, toasts, the chat sheet). Modal: shadow-lg.
- `Card variant="block"` becomes "the hero card": same as a card plus shadow-sm. Still one per screen.

### 5.5 Spacing and density

- 4px grid. Steps: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 96.
- App sheet padding 32px (desktop), 16px (phone). Content max width 1200px inside the sheet.
- Card padding 20px (desktop), 16px (phone). KPI tile padding 16px 20px.
- Vertical rhythm: 24px between cards in a grid, 32px between page sections.
- Rows: table 52px, list 48px, menu 36px, form control 40px (44 on phones).
- Density target: the dashboard's first screen at 1440x900 shows the net worth, three KPI tiles, the
  allocation and the first holdings rows without scrolling.

---

## 6. Components

All values below use tokens; components never contain raw hex.

### 6.1 Buttons (components/styles.ts `buttonClass`)

Base: `inline-flex items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap` (weight 500),
letter-spacing -0.005em, transition background-color and color 120ms, focus ring from 6.13.

| Variant | Light | Dark | Hover | Disabled |
|---|---|---|---|---|
| primary | bg `--primary` (ink), text `--on-primary`, no border, no shadow | near-white with ink text | `--primary-hover` | bg `--sunken`, text `--faint` |
| ink | alias of primary (kept so pages compile) | | | |
| secondary | bg surface, 1px `color-mix(in srgb, var(--line-strong) 45%, transparent)`, text ink, shadow-xs | same tokens | bg `--hover` | text faint |
| ghost | no border, text ink-soft | | bg `--hover`, text ink | text faint |
| danger | bg surface, 1px danger at 30%, text danger | | bg `--danger-soft` | |
| danger-solid (NEW) | bg danger, white text, only for the final destructive confirm | | | |

Sizes: sm 32px desktop / 44px phone, px 12, 13px. md 40px / 44px, px 16, 14px. lg 48px, px 20, 15px.
Press: `translateY(1px)` for 100ms (`.press` and `.press-flat` both become this; nothing under reduced motion).
Icon buttons: square, same heights, 18px icon, `aria-label`.
One primary per view stays the rule. Chartreuse is never a button fill.

### 6.2 Inputs (`Field`, `TextArea`, `Select`)

- Height 40px desktop, 48px phone (amount fields 48px everywhere), radius 8, bg surface, 1px `--line-strong`.
- Text 16px on phones (no iOS zoom), 14px from 640px; amounts 500 weight tabular.
- Placeholder `--faint`. Label above: 13px 500 ink-soft, 6px gap. Hint below: 12px muted.
- Hover border ink-soft. Focus: border `--focus` plus `box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 18%, transparent)`;
  no outline offset ring on fields (the border change is the 3:1 indicator at 5.8:1).
- Error: border danger, the same 3px halo in danger, message 12px danger with a 14px icon.
- Suffix ("USDG") 13px muted inside the field, 12px right padding.

### 6.3 Segmented control (`Segmented`, `PhoneSections`, theme switch)

- Track: bg sunken, radius 8, padding 2px, height 36px (44px phones).
- Thumb: bg surface, radius 6, `--shadow-xs` plus `0 0 0 1px var(--line)`; text ink 500. Unselected text muted, hover ink.
- Tone "brand" is removed; map it to a new tone "strong": thumb `--primary`, text `--on-primary`. Use only
  for the main mode switch of a screen (Once / Recurring on Invest, Market / Limit on Sell).
- The thumb slides with transform 180ms ease-in-out (none under reduced motion).

### 6.4 Chips, badges, option cards

- Chip (filter, amount preset, day picker): height 32px desktop / 44px phone, radius full, px 12, 13px 500,
  1px `--line-strong`, bg surface. Selected: bg `--primary`, text `--on-primary`, border transparent.
- Badge (status): height 20px, radius full, px 8, 12px 500. Tones: neutral (sunken, ink-soft), info (NEW,
  cobalt-soft, cobalt text: replaces "brand"), grow, warn, danger (soft ground, own text colour). A count
  badge is neutral. A leading 6px dot is allowed for live states.
- Option card (account type on /start, attestation): surface, 1px line, radius 12, padding 16. Selected:
  1px ink border plus `box-shadow: inset 0 0 0 1px var(--ink)`, a 20px ink check disc. No chartreuse, no shadow.

### 6.5 Tables (`.dtable`)

- Header row 36px, 12px 500 muted, sentence case, bg surface, bottom 1px `--line`. Sticky inside scrolling cards.
- Rows 52px, 14px, hairline `--line-soft`, hover `--hover`. Numbers right-aligned, tabular.
- First column: 28px asset logo, name 14px 500 ink, ticker 12px muted under it.
- Change column: delta pill (6.6). Row actions: ghost icon button visible on hover and always on touch.

### 6.6 KPI tiles (`Stat` gets a `tile` form; NEW `KpiTile`)

Anatomy from R1, built only on data the app really has (no history is stored; see 6.7):

```
[16px icon] Label (13px 500 muted)                 [(i)]
$12,480.32            (title 22/28, 600, tabular; hero tile: display-1 40/44)
Put in $11,900.00     (12px muted)        [▲ 4.9%] (delta pill)
```

- Tile: card (surface, 1px line, radius 12, shadow-xs), padding 16px 20px, min height 112px.
- Icon: 16px, 1.75 stroke, `--icon-quiet`. No coloured icon squares.
- Delta pill: height 20, radius full, px 6, 12px 500, arrow glyph + value; grow on grow-soft, danger on
  danger-soft, neutral on sunken for zero. Always says what it compares to in the subline.
- Grid: 4 across at 1280px+, 2 across at 640px+, 1 on phones (the hero tile spans 2 on desktop).

Dashboard tiles (Personal): Net worth (hero: value, "Put in $X", delta vs put in), Plans running (count,
subline "Next buy Fri 9:00"), Cash earning interest or Loan (when there is a loan: Health with the meter),
Available to borrow (only where borrowing exists). Business owner adds a Payroll row (6.7).

### 6.7 Charts (NEW components/charts/*: plain SVG, no library)

No portfolio-value-over-time chart: lib/usePortfolio.ts keeps no history and nothing may be mocked. Charts
use only real data: allocation, put-in vs value, buys done of N, treasury vs commitments, loan health.
Price history stays the sandboxed TradingView frame on Markets (its theme is passed in the frame address).

Shared style: no axis lines, horizontal grid only (1px `--chart-grid`, dashed 2 3), axis labels 12px faint
tabular, tooltip bg `--tooltip` text `--on-tooltip` 12px, radius 8, padding 6px 8px, shadow-md. Values are
always also present as text (legend, label or table). Charts draw at once; any motion is a 200ms opacity fade,
none under reduced motion, never a counting number.

1. **Signature: the dot grid (plan progress).** Built only from the plan's two integers, `runsDone` and
   `buysLeft` (lib/usePortfolio.ts); no per-buy history exists, so there are no "skipped" marks. Let
   `N = runsDone + buysLeft`. If `N <= 52`: one dot per buy, `runsDone` filled. If `N > 52`: always 52 dots,
   `floor(52 * runsDone / N)` filled, and the (i) says "Each dot is about N/52 buys" with the number worked
   out (for example "about 10 buys" for a 520-buy plan). Dots 8px, gap 4px, radius full, wrapping in rows of
   13 or 26. Filled `--data-1`, the next dot an 8px ring in `--data-1`, empty `--data-empty`. Text beside it,
   always: "12 of 52 buys, next Fri 9:00" (the text is the real value; the dots are a picture of it). On ink
   grounds (landing stage) filled dots are chartreuse.
2. **Allocation donut.** 168px, 16px stroke, 2px surface gaps, data ramp by weight (largest first, more than
   five assets fold into "Other" in data-5), centre: total (title, 600) and "in your vault" (12px muted).
   Legend list beside it: logo, name, % and value, tabular. On phones a 10px split bar replaces the donut
   (existing `SplitBar`, restyled: radius 4, 2px gaps, no border).
3. **Put in vs value.** A two-bar comparison inside the net worth tile or holdings rows: 6px bars, put in
   `--data-4` with a hatched pattern (R4's "planned" bars), value `--data-1`.
4. **Segmented meter (budget, coverage, borrow limit).** 24 segments, 4px wide, 2px gap, 20px tall, radius 1.
   Filled `--data-1` (or warn / danger when the state says so), empty `--data-empty`. Value and limit as text
   on the left: "$1,240 of $3,000".
5. **Loan health.** Keep `HealthMeter` semantics; restyle: 8px track, zone colours `--zone-danger` and
   `--zone-warn`, fill grow/warn/danger, a 2px ink tick at 1.00, the marker a 12px surface circle with a 2px
   ink ring. No outline around the track.
6. **Payroll treasury coverage.** Tile: Treasury balance (value), "Covers 3 paydays" as a segmented meter with
   one segment per payday up to 12 (filled = covered paydays), warn at 1, danger at 0 with the existing
   "Top up your treasury" notice. Second tile: Next payday (date, amount committed, people). Uses the existing
   whole-paydays helper in app/(app)/employer/page.tsx.
7. Line chart (if ever needed for real series): 1.5px `--chart-line`, round joins, area gradient from
   `--chart-area` to transparent, crosshair 1px dashed ink-soft, the current point a 6px chartreuse dot with a
   2px ink ring (the one highlight).

### 6.8 Empty states (`Empty`)

Inside a card: no border, centred column, 40px sunken circle with an 18px icon-quiet glyph, title 15px 600,
one or two lines 13px muted (max 44ch), at most one secondary button. Never dashed borders, halftone or
illustrations. Example copy: "No plans yet. Pick an asset and an amount to start your first SIP."

### 6.9 Notices

`Notice`: radius 12, 1px border in the tone at 20%, soft ground, 16px icon, 13px text. Info uses sunken with
ink text. Legal and safety notices keep their wording; only the style changes.

### 6.10 App shell (components/shell.tsx)

**Desktop: move to a sidebar.** Two widths, so the content column never shrinks below today's layouts:

- 1024 to 1279px (lg): a 64px icon rail (logo mark, account switcher as a 40px avatar tile, nav icons 40px
  square with a visible tooltip on hover and focus and an `aria-label`, user avatar at the foot). Content
  stays about 944px wide, close to today's 968px, so the existing `lg:` two-column grids still fit.
- 1280px and up (xl): the full 248px rail described below; content is then at least 1016px.

Geometry: the testnet/launch strip is in normal flow at the very top. Under it, a flex row holds the rail
(`position: sticky; top: 0; height: 100dvh`) and the sheet. On load the rail starts under the strip; once the
strip scrolls away the rail sticks to the top. Nothing is `position: fixed`, so no offsets to keep in sync.

```
+--------+---------------------------------------------------------+
| RAIL   |  [testnet strip, full width, above everything]          |
| 248px  +---------------------------------------------------------+
| ink    |  sheet: canvas, radius 16, inset 8px top/right/bottom   |
|        |  top bar 64px: breadcrumb | read-only chip, chain switch|
|        |  page header, notices, content (max 1200), footer notes |
+--------+---------------------------------------------------------+
```

- Rail: fixed, full height, bg `--rail`, padding 12px, `border-right: 1px solid var(--rail-line)` (needed in
  dark, harmless in light). The page scrolls normally; the sheet is `min-height: calc(100dvh - 16px)`,
  `margin: 8px 8px 8px 0`, `border-radius: 16px`, bg canvas. On dark the sheet gets a 1px `--line` edge.
- Rail, top to bottom:
  1. Logo row, 48px: mark 24px (chartreuse tile, ink S) + wordmark in rail-ink.
  2. **Account switcher** (this is today's `ModeSwitch`): a 48px button, radius 10, bg `--rail-hover`, 1px
     `--rail-line`: 28px avatar tile, "Personal" or "Business, Acme Ltd" (13px 500 rail-ink, truncates) with
     the role under it (12px rail-muted: "Owner" / "Team member"), an up-down chevron. Opens a small menu with
     the two accounts. Not shown before setup.
  3. Nav groups. Group label 12px 500 rail-muted, 16px top margin, 8px left padding. Items 36px, radius 8,
     padding 0 10px, 18px line icon (1.75 stroke) + 14px 500 rail-ink-soft. Hover `--rail-hover`. Active:
     bg `--rail-active`, text rail-ink, icon chartreuse, a 2px x 16px chartreuse bar at the left edge (radius 2).
     Count badge (gifts waiting): right, 20px, radius full, bg `--rail-active`, 12px tabular rail-ink.
     - Personal: Overview (Portfolio), Invest, Sell, Markets / Borrowing: Borrow, Risk / Explore: Research, Gifts.
     - Business owner: Business: Payroll / Investing: Portfolio, Invest, Sell, Markets / Borrowing: Borrow, Risk / Explore: Research, Gifts.
     - Team member: Portfolio, Payday, Invest, Sell, Markets / Borrowing: Borrow, Risk / Explore: Research, Gifts.
     - No wallet yet: the "all" list, grouped the same way.
     The sidebar removes the seven-item cap: `MENU_ONLY` and `deskMore` go away, every page is in the rail,
     and Sell always sits right under Invest (exits stay one click away).
  4. Spacer.
  5. **Promo slot** (the one place for colour and fun, R1's gradient card; full rail only, hidden on the icon
     rail): 12px radius, padding 14px, bg `--rail-card`, one soft radial glow in a corner
     (`radial-gradient(120% 80% at 100% 0%, var(--rail-glow), transparent 60%)`) and a small static decorative
     chartreuse dot cluster (5x3, `aria-hidden`) in the other corner. It is not a data display and holds no
     gamification (that lives on /xp and in the one dashboard row, section 9). Content: on testnet, "Test
     funds", the wallet's real test USDG balance and "Get test funds" (white ghost button) opening the faucet
     steps. On mainnet, a product pointer: "Gift a stock" with one line and a link to /gifts. Not dismissible;
     it is small.
  6. Network line: 6px dot (warn-dot on testnet, cobalt on mainnet) + "Robinhood Chain testnet" 12px rail-muted.
  7. **User row** (the account menu trigger, replaces the header chip): 52px, avatar 32, name or role label
     13px 500 rail-ink, address 12px Geist Mono rail-muted, chevron. Opens the account menu upward (6.12).
- Top bar inside the sheet (64px, bg canvas, solid, hairline when scrolled as today): left a breadcrumb
  ("Personal / Invest", 13px muted, current page ink 500); right, in this order: `ReadOnlyChip`,
  `ChainSwitch` (danger button when on the wrong network), and an optional page action. No search field
  until a real search exists.
- Where everything goes:

| Element (today) | New home |
|---|---|
| `TestnetBanner` | Full-width 32px strip at the very top of the viewport, above rail and sheet, on every page (app and marketing, phone and desktop). See section 8. |
| `LaunchBanner` | Same strip slot, second line, same style (sunken ground, ink text, chartreuse-on-ink dot replaced by an ink dot). |
| `NetworkChip` | Rail network line (desktop); phone top bar keeps a compact neutral chip. |
| `ChainSwitch` | Sheet top bar right (desktop); phone top bar (compact) and phone menu sheet. |
| `ReadOnlyChip` | Sheet top bar, left of the actions. |
| `WrongModeNotice` | First item inside the sheet, above the page header, as a `Notice tone="warn"` with its two buttons. |
| `GeoNotice` | Inside the sheet under the top bar, above the page header, unchanged wording. |
| `SiteNotices` | Sheet footer, inside the sheet, 12px faint, left aligned. |
| Account chip + menu | Rail user row; menu opens upward. |
| `ModeSwitch` | Rail account switcher (desktop); first block of the phone menu sheet. |

**Phones and tablets (below 1024px): no sidebar.** There is no bottom navigation today: the phone has a top
bar plus the `PhoneSections` switch, and the bottom edge already belongs to `.chat-launcher` and
`[data-action-bar]` (sticky Review/Confirm bars). v3 keeps that structure on purpose and restyles it:

- Top bar 56px, bg canvas: logo mark + wordmark, compact network chip, `ChainSwitch compact`, avatar button
  that opens the menu sheet.
- Section switch under it becomes underline tabs (not a filled segmented track): 40px, 14px 500, muted;
  active ink with a 2px ink underline (light) or chartreuse underline (dark only, because it sits on ink).
- The menu sheet holds the account switcher, every page grouped as in the rail, then the account items.
- A bottom tab bar is not part of v3. It would collide with the action bars and the chat launcher.

### 6.11 Logo, avatar and other brand marks

- Mark: the existing blocky S (`LOGO_S_PATH`) on a 6px-radius tile, **no rim, no shadow**. On ink grounds
  (rail, dark theme, landing stage) chartreuse tile with ink S; on light grounds (marketing header in light
  theme) ink tile with chartreuse S. app/icon.svg follows the dark version.
- Avatar: keep the address pattern; chartreuse cells on an ink disc (that is chartreuse on ink, 16:1). Drop the
  `border-line`; on the ink rail add a 1px `--rail-line` ring.
- Gift box (globals.css `.gift-*`): it is an illustration, so ink line art may stay, but thin it to 2px strokes
  and remove every offset shadow (`box-shadow: 5px 5px 0` and `4px 4px 0` go). Body chartreuse is allowed
  here because the box has an ink stroke. Confetti: ink, cobalt and chartreuse pieces, no outlines.
- app/not-found.tsx: drop the cobalt slab and block type. A plain page: 12px muted "Error 404", display-2
  "This page does not exist", one line, primary "Go to your portfolio" and ghost "Go home".
- app/start/page.tsx: option cards as 6.4; the step bar is 4px segments: done ink, current cobalt, next sunken.

### 6.12 Account menu (fixes the owner's screenshot)

Causes, then the spec.

1. **Overflow (Personal/Business switch, Research highlight and Theme row past the right edge).** One bug.
   The panel is `w-80` (320px) with `border-2` and `p-1.5`, so content is 304px. `MenuBody` is `grid gap-1`
   with an implicit `auto` column and no `min-w-0`. The Theme row is `px-3` + "Theme" label + `gap-3` + the
   labelled `ThemeToggle` (three `flex-1` buttons with icon, gap and "System" / "Light" / "Dark" text, plus
   track padding), which adds up to roughly 320 to 330px of min-content (my estimate from the classes, not
   measured in a browser; confirm in DevTools before and after the fix). That widens the grid track past
   304px, and every row in the track (the mode switch, the Research row and its highlight) widens with it.
   Fix: `grid grid-cols-[minmax(0,1fr)]` on `MenuBody` and `min-w-0` on rows; the theme control in the menu
   becomes icon-only (3 x 28px buttons with `aria-label`s and `title`s) so the row fits at 288px.
2. **Blue ring on Research when opened with a mouse.** `AccountMenu`'s effect (shell.tsx line 462) calls
   `.focus()` on the first focusable element every time the panel opens, whatever opened it. Which element
   gets it depends on what renders first (by source order the mode switch buttons come before Research), and
   the browser may then match `:focus-visible`. Fix: record how the menu was opened. Pointer open: focus the
   panel itself (`tabIndex={-1}`, `outline: none`), so nothing shows a ring until the person presses a key.
   Keyboard open (Enter, Space or ArrowDown on the trigger): focus the first item. Escape returns focus to the
   trigger (already done).
3. **Address shown twice.** The title is `name ?? display(address)`, and `display` falls back to
   `shortAddr(address)`; the subline then appends `shortAddr(address)` again. Fix: title = the person's name
   (business name or @username) if there is one, else the role label ("Personal account", "Business owner",
   "Team member"). Subline = the short address once, in Geist Mono, with a 24px copy icon button beside it
   ("Copied" in a polite live region). The separate "Copy wallet address" row goes.
4. **Heavy black border and hard shadow** (shell.tsx line 510, also components/asset-select.tsx line 173 and
   the chat components listed in section 1): replaced by the popover style below.

Spec:

- Panel: width 288px, radius 12, bg popover, 1px `--line`, `--shadow-md`, padding 6px. Desktop: opens upward
  from the rail user row, 8px gap, aligned to the row's left edge. Entrance: 120ms opacity plus 4px translate,
  none under reduced motion.
- Header (padding 10px): avatar 36, title 14px 600 (truncate), subline address 12px mono muted + copy icon.
- Items: 36px, radius 8, padding 0 10px, 14px 500 ink, optional 16px icon-quiet glyph; hover `--hover`.
  Items: Account settings (/start), Copy SaveEZ ID (with the ID in 12px mono muted), Docs.
  Pages are no longer in the desktop menu (they live in the rail); the phone sheet keeps them.
- Theme row: "Theme" 13px muted left, icon-only segmented right (track sunken 2px padding, 28px buttons).
- Divider: 1px `--line-soft`, 4px vertical margin, full width of the content box (no negative margins).
- Disconnect: last, 14px 500 danger, hover danger-soft.
- Focus: `:focus-visible` only, drawn inside the item (`outline: 2px solid var(--focus); outline-offset: -2px`)
  so it can never poke out of the panel.
- Keep it a disclosure of links and buttons (no `role="menu"`), as today.

### 6.13 Focus

`:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px }` stays for controls on canvas and
surface. Inside menus, lists and the rail the ring is inset (offset -2px). Cobalt on the ink rail is only
about 2.8:1, so ink grounds get a scoped override: rename `.focus-on-brand` to `.focus-on-ink`
(`--focus: var(--brand)`, chartreuse, 16:1) and put it on the rail, the landing stage and the closing band.
Keep `.focus-on-cobalt` for the chat bubble only.

### 6.14 Motion

Keep the existing rules: only transform and opacity; UI under 200ms; no counting numbers except the one hero
net worth (and never on review, confirm or result screens); everything has a reduced-motion fallback.
Remove `fx-float`, `.dots` and the hero `fx-enter`. Motion never hides or delays a number, a fee or a
transaction step.

---

## 7. Landing page

### 7.1 Hero concept: "the plan, running"

Replace the cobalt slab and outlined headline with a real-looking product on an ink stage.

- Layout (lg): two columns, 5/7 split, max width 1200, 96px top padding. Phones: stacked, stage below.
- Left column:
  - Eyebrow chip: neutral badge "Robinhood stock tokens on Robinhood Chain" (12px 500).
  - h1 (hero token, 600, -0.03em), two-tone like Stripe: "Stock SIPs, made ez." in ink, then a second line
    in muted: "Invest a fixed amount on a schedule. Hold it in a vault only you control."
  - Lead (16px muted, max 52ch): "Pick NVDA, SPY or AAPL tokens, choose an amount and how often. Every buy is
    checked against the Chainlink price."
  - Actions: primary "Start investing" (lg, ink), secondary "See how it works".
  - Fine print (13px muted), unchanged in substance: "One-time buys are free. Your wallet is your login. Not
    available to US persons or in restricted countries." plus the testnet sentence on testnet.
- Right column, the **stage**: radius 24, bg `--rail` (ink in both themes), padding 32px, overflow hidden.
  - Background signature: the dot grid at stage scale, 52 dots per row (one year of weekly buys) by 7 rows,
    10px dots, 8px gaps, `rgb(255 255 255 / 0.07)`; one row lit in chartreuse partway along so it reads as
    a plan in progress. Static, decorative, `aria-hidden`. This is the funky part, and it means something (a
    SIP is many small buys); in the app the same motif shows real plan progress (6.7.1).
  - Foreground: a desktop product mock (NEW components/landing/product-mock.tsx, replaces phone-mock.tsx):
    the real dashboard composition at about 0.8 scale, built from the real components (KPI tiles, the dot
    grid plan card, holdings rows), sheet radius 16, shadow-lg, offset so it bleeds off the stage's right and
    bottom edges by 32px. Sample numbers only, with the existing `Badge tone="warn"` "Sample data" visible on
    the mock (honesty rule). No tilt, no 3D, no float animation.
  - One small floating card overlapping the mock's left edge (Deel's pattern): "Next buy: SPY, $50, Fri
    9:00" (surface, radius 12, shadow-md).
- Under the hero: the static asset strip (`AssetStrip`), restyled: 28px logos, 13px muted text, link in cobalt.

### 7.2 Sections (order and treatment)

1. Hero (above).
2. Proof strip: four plain facts in a row, 13px muted with 16px icons, no logos: "Prices checked against
   Chainlink", "One deep Uniswap pool per asset", "Your own vault contract", "Borrow on Morpho, never forced to
   repay". Hairline top and bottom.
3. How it works: three columns, each a 12px muted "Step 1" + 18px 600 title + 14px muted text + a cropped
   real-component snippet on a sunken panel (asset picker, schedule segmented, the plan dot grid).
4. Calculator (`SipPlayground`): one card on a sunken band, controls left, result right; the result chart uses
   the hatched put-in bar and the cobalt value bar. Keep "Pick your own growth rate, including 0%".
5. Fair prices: text left, the review panel component right (real `ReviewPanel` styling with sample values
   and the Sample badge).
6. Your vault: a simple diagram (wallet, your vault, SaveEZ contracts) in 1px ink-soft lines and 12px labels;
   the rule "No admin function can move your money" as the heading.
7. For teams: payroll mock card (treasury tile, coverage meter, a three-person run) with "Pay your team. Let
   them invest a share of every payday."
8. FAQ: hairline accordion, 16px 600 questions, plus icon rotating 45 degrees (instant under reduced motion).
9. Closing call: an ink band (radius 24, `--rail`), h2 in rail-ink, the chartreuse dot row as the only
   decoration, primary button inverted (near-white with ink text) and a ghost "Browse markets".
10. Footer: surface, hairline, links, and the full notices block (unchanged wording).

Marketing header (components/marketing-shell.tsx): 64px, canvas, logo (ink tile in light), section links
14px 500 muted, right: secondary "Open app", primary "Start investing". The testnet strip sits above it on
testnet.

---

## 8. Testnet signalling: one calm, sufficient pattern

The safety notice stays, once, everywhere; everything else becomes quiet context.

1. **The strip (keeps the safety notice):** 32px, full width, top of every page including the landing page
   and phones. bg `--warn-soft`, text 12px 500 ink, a 6px `--warn-dot` dot, centred. Copy: "Test network.
   Test money with no real value. You are on Robinhood Chain testnet." Not dismissible. Server rendered, so it
   never shifts the page.
2. **Network label, not a warning chip:** the rail network line (6.10) and the phone's compact chip become
   neutral (sunken ground on phones, rail-muted on the rail) with the amber dot. The strip already warns.
3. **Test funds:** on desktop, the rail promo slot (balance + "Get test funds"). On phones, the existing
   dashboard faucet card stays (it is functional: gas and USDG steps) and is folded by default once the wallet
   has funds, as it already does.
4. **"Test deployment" badges become "Test data" captions.** They are honesty markers (audit BR-1), so they are
   replaced, not removed: a neutral badge with the amber dot reading "Test data", placed in the card header of
   the price chart (components/price-chart.tsx) and the Risk market card (app/(app)/risk/page.tsx). Never a
   "Real" badge on testnet.

Result: one amber strip, one amber dot in navigation, test funds where you need them, and honest small labels
on test-fed data.

---

## 9. Gamification, grown up

Rule: progress is a quiet reward next to the money, never above it. Full detail only on /xp; elsewhere one row.

- **Dashboard row** (`ProgressSummary`, below holdings and plans, as today): a single 48px row inside a card:
  16px flame line icon + "3-week streak" (14px 500, tabular), divider, "Level 4, Steady" chip, divider, a 6px
  XP bar (track sunken, fill `--data-1`, radius full) with "620 / 800 XP" 12px muted, then "See progress" link.
- **Level chip:** neutral badge style, "Level 4" in ink 600 + title in muted. No black square, no chartreuse digits.
- **Streak:** no orange tile; `--flame` is retired. The flame is an ink line icon; when the streak grows it
  plays one 400ms scale-in (none under reduced motion).
- **Badges:** 40px circles. Earned: ink disc with a chartreuse line icon (chartreuse on ink). Locked: sunken disc
  with an icon-quiet glyph and the requirement in 12px muted. Grid 6 across on /xp.
- **XP page (app/xp/page.tsx):** a header card with level, XP bar (8px), the streak count and buys-run count
  (the integers `GameInput` really has: `streak`, `sipRuns`, `activePlans`; there is no per-week history, so
  no calendar grid), the badges grid and a plain "How XP works" list. Nothing here moves money. This section
  was specified from components/fx/game-ui.tsx and lib/game.ts; app/xp/page.tsx itself was not read line by
  line, so match its existing content when restyling.
- **Toasts** (`AchievementToasts`): popover style (6.12 panel), 40px badge disc, 14px title, 12px muted
  line, bottom-right, 4s, shadow-md. No rim, no hard shadow.
- **Confetti:** only after a confirmed transaction that completes a milestone and on /xp level-ups; 40 pieces,
  ink, cobalt and chartreuse, 700ms; off under reduced motion; never over a number before it is shown.

---

## 10. Implementation order

Each step ships on its own and must visibly change every screen it touches.

### Step 1: Foundation tokens and primitives (changes every screen)

Files: web/app/layout.tsx, web/app/globals.css, web/components/styles.ts, web/components/ui.tsx,
web/components/theme.tsx.

- layout.tsx: load Hanken Grotesk, drop Dela Gothic One and Archivo, keep Geist Mono.
- globals.css: all token values from 3.2; `--font-display`, `--font-poster`, `--font-sans` to Hanken;
  `.font-display` to weight 600, `font-stretch: normal`, -0.02em; `.block-type` and `.block-type-ink`
  redefined as plain ink display text (no stroke, no text shadow) so leftover markup calms down; type scale
  from 4.2; radius from 5.2; shadows and the legacy remaps from 5.3 (`--hard-*`, `--shadow-pop/md/lg`,
  `--rim`, `--edge`); `.press` to `translateY(1px)`; `::selection` to cobalt-soft; `.highlight` to
  cobalt-soft; `.infotip` to 1px line + shadow-md; `dialog.sheet` and `dialog.gift-sheet` to 1px line +
  shadow-lg; remove `.dots` and `fx-float`; rename `.focus-on-brand` to `.focus-on-ink`; `.dtable` per 6.5;
  keep `--text-poster` as an alias of the new hero size; `.block-type` gets `color: inherit` (not ink), so
  the hero h1 and the 404 stay white on their cobalt slab (6.7:1) until steps 3 and 4 replace them.
- ui.tsx `AssetIcon`: ring from `inset 0 0 0 1px var(--outline)` to `var(--logo-ring)`.
- components/fx/game-ui.tsx (moved into step 1 because it reads `bg-rim text-brand`, which breaks once
  `--rim` becomes a hairline): `LevelChip`, `StreakFlame` and `BadgeMark` per section 9 (earned discs use
  `bg-outline text-brand`, which stays chartreuse on ink).
- Before calling step 1 done, run the step 2 search below and confirm no `bg-rim` or `text-poster` use is
  left that the remaps would break.
- styles.ts: `buttonClass` per 6.1 (primary is ink; `ink` aliases primary).
- ui.tsx: `Card` block per 5.4; `SELECTED.brand` becomes the "strong" ink tone; `Badge` "brand" maps to info;
  `Segmented`, `Chip`, `PillTabs`, `Field`, `Select`, `Empty`, `Notice`, `Stat` per section 6; add `KpiTile`.
- theme.tsx: add an icon-only size for the menu.

### Step 2: Sweep of hard-coded loud classes (tokens cannot reach these)

Find them with these exact searches from web/ (PowerShell):

```powershell
Get-ChildItem app, components -Recurse -Filter *.tsx | Select-String -Pattern 'border-2|border-\[3px\]|shadow-hard|border-rim|border-outline|bg-rim|bg-brand\b|text-brand\b|bg-cobalt|bg-flame|rounded-\[\d+px\]|tone="brand"|font-poster|block-type|text-poster'
```

Known files: components/chat/action-card.tsx, chat-dock.tsx, composer.tsx, empty-state.tsx, info-cards.tsx,
receipt-card.tsx; components/asset-select.tsx; components/fx/game-ui.tsx; components/onboarding/tour.tsx;
components/collateral-basket.tsx; app/start/page.tsx; app/not-found.tsx; app/(app)/invest/page.tsx and
app/(app)/sell/page.tsx (`tone="brand"` to "strong"); app/admin/dashboard.tsx; components/landing/*.
Replace 2px edges with 1px `--line`/`--line-strong`, arbitrary radii with the scale, `bg-brand` with ink or
cobalt per section 3.

### Step 3: Shell and account menu

Files: web/components/shell.tsx (rail, sheet, top bar, `AccountMenu`, `MenuBody`, `ModeSwitch` as the account
switcher, `NetworkChip`, `TestnetBanner`, `LaunchBanner`, `Logo`, `LogoMark`, `Avatar`, `PhoneSections`),
web/components/theme.tsx, web/app/icon.svg, web/components/geo-notice.tsx (placement only), web/components/
app/testnet-faucet.tsx (promo slot variant), web/components/marketing-shell.tsx (header, wordmark, strip).
Splitting the rail into web/components/app/sidebar.tsx is fine. Fix the four menu bugs in 6.12 first, so they
are gone even if the rail lands later.

### Step 4: Landing

Files: web/components/landing/hero.tsx (rewrite), web/components/landing/product-mock.tsx (new, replaces
phone-mock.tsx), web/components/landing/sections.tsx, sip-playground.tsx, ticker.tsx, web/app/page.tsx
(section order), web/app/opengraph-image.tsx (ink stage, wordmark, dot row, no Dela).

### Step 5: Charts

New web/components/charts/dot-grid.tsx, donut.tsx, segmented-meter.tsx, compare-bars.tsx (SVG, tokens only,
text alternatives built in). Restyle `HealthMeter` and `SplitBar` in ui.tsx.

### Step 6: Pages

1. app/(app)/dashboard/page.tsx: KPI row (6.6), allocation (6.7.2), plan cards with the dot grid, holdings
   table, progress row (9).
2. app/(app)/employer/page.tsx and app/(app)/pay: treasury coverage and next payday tiles (6.7.6), run table.
3. app/(app)/invest, sell, borrow, risk: forms per 6.1 to 6.3, review panel unchanged in content, "strong"
   mode switch, "Test data" captions (8).
4. app/(app)/markets, research, themes, gifts (gift box per 6.11), app/xp, app/start, app/not-found.tsx.

Checks after each step: both themes, 375px and 1440px, Windows at 125%, reduced motion on, keyboard only
through the account menu, `npm run build`, and the contrast table in 3.3 against any new pairing.

---

## 11. Hard rules this direction keeps

- No em dashes in user-facing copy (all sample copy above is written without them).
- Colours only through the semantic tokens in globals.css; no raw hex in components. The few literal values
  in this document live in globals.css.
- Motion never hides or delays a number, a fee or a transaction step, and respects prefers-reduced-motion.
- The jurisdiction self-attestation, the country check, the geo notice, the risk notes and the site notices
  stay, with unchanged wording. Nothing here adds a step in front of sell, withdraw or repay; Sell stays next
  to Invest in every navigation.
- Sample numbers on marketing mocks always carry the "Sample data" badge.

---

## 12. Implementation notes (steps 1 to 4, deviations and why)

Recorded while landing steps 1 to 4. Everything not listed here follows the spec above.

1. **Hanken Grotesk figures.** Checked in the browser: Hanken loaded (`document.fonts.check` true) and
   "1111111111" and "8888888888" measure the same width (220px at 600/40px) with and without
   `tabular-nums`, so its default figures are already tabular and columns line up. Instrument Sans was
   not needed.
2. **The strip stays in view on desktop.** 6.10 has the strip in normal flow and the rail sticking at
   `top: 0` with `height: 100dvh`. That hides the bottom 32px of the rail (the user row) on load, and on
   short pages it never comes into view. Instead, from `lg` up the strip is `position: sticky; top: 0`,
   and the rail and the sheet top bar stick just under it (`top` and `height` use the strip height,
   known at build time). Still nothing is `position: fixed`. Side effect: the testnet safety notice is
   always visible on desktop. Phones keep it in normal flow.
3. **New tokens not in 3.2:** `--on-danger` (white on light, ink on dark, for `danger-solid`; white on
   the dark danger pink would be 2.3:1), `--thumb` and `--shadow-thumb` (on dark, a surface thumb on the
   sunken track was nearly invisible, so the thumb is a step lighter there: `#262722`), `--logo-tile` and
   `--logo-s` (ink tile with chartreuse S on light, chartreuse tile with ink S on dark), `--stage-dot`.
4. **`Segmented` default tone.** The default thumb is the calm surface thumb (6.3). "strong" (and the old
   name "brand") is the primary fill. `Chip` and `PillTabs` keep "ink" as the primary fill (6.4).
5. **`DotGrid` pulled forward.** A small static `components/charts/dot-grid.tsx` (the 6.7.1 rules: one dot
   per buy up to 52, else 52 scaled) landed with step 4 because the landing mock and "How it works" use it.
   It is not yet used in the app pages (step 5/6).
6. **`TestDataBadge`** (section 8.4) landed with step 3 in ui.tsx and replaces "Test deployment" on the
   price chart and the Risk market card. Neutral badge with the amber dot. No "Real" badge on testnet.
7. **/start gets the strip.** It renders outside both shells, so it now renders `TestnetBanner` and
   `LaunchBanner` itself (section 8.1, "every page").
8. **Account menu, header copy button.** The address copy control is a 24px icon button beside the address
   in the header (6.12). A keyboard open skips it and focuses the first item, "Account settings".
9. **Rail "Get test funds"** links to `/dashboard#test-funds`; the faucet card opens its steps when that
   hash is present. The card's own claim flow is unchanged.
10. **`ink` button variant.** It aliases primary as the spec says, so a few pages that used `ink` as a
    "strong secondary" next to their primary now show two dark buttons; step 6 should demote those to
    `secondary` page by page.
11. **Landing copy.** The business section heading is now "Pay your team. Let them invest a share of every
    payday." and the vault heading is "No admin function can move your money" (7.2). The old vault heading
    lives on in the lead. Legal and FAQ wording is unchanged.
12. **Hero second line.** At the hero size the long muted second line wrapped to seven lines, so it is a
    smaller muted line (22 to 28px) under the 68px promise, still part of the h1.
13. **Short screens (Windows at 125 to 150%).** Under 820px tall the rail's promo card hides (the dashboard
    faucet card still holds test funds), and under 760px tall rail items are 32px instead of 40/36px, so
    every page stays in view above the user row (checked at 1280x720 and 1150x650). The full rail's nav
    also scrolls on its own if it ever runs out of room; the icon rail does not scroll (its hover labels
    would be clipped).
14. **`Empty` is centred by default** (6.8). Pass `align="start"` for a left-aligned column.
15. **At `lg` (1024 to 1279px)** the content column is narrower than the old header layout by the 64px
    rail; wide tables (Portfolio holdings) scroll inside their card there, as they already did on phones.

### Steps 5 and 6 (charts and pages)

16. **Charts landed as plain SVG/CSS components** in web/components/charts: `dot-grid.tsx`, `donut.tsx`
    (`Donut`, `DonutLegend`, `foldParts`), `segmented-meter.tsx`, `compare-bars.tsx`. No tooltip layer:
    every value is already in text beside the chart (legend, label or sentence), so a hover tooltip would
    only repeat it. `CompareBars` sits in the net worth tile (put in, hatched, against worth now).
17. **Dashboard.** The old hero card became the KPI row (6.6). The hero tile spans two columns, so the row
    uses a 5-column grid at xl when "Available to borrow" exists and 4 otherwise. The action buttons (one
    primary, "Start a SIP") moved into the page header. Holdings and Allocation sit side by side from xl;
    the holdings table sizes its columns by the card's own width (a container query), not the viewport,
    because the card is narrowest beside the donut on wide screens (about 580 to 770px). The Allocation
    column only shows when the card is at least 50rem wide (in practice the one-column layout, where the
    donut is below), cells tighten to 12px and Collateral becomes a lock icon under 46rem, and below the
    table's minimum width it scrolls inside the card. (December 2026: the old 2xl breakpoint let the
    columns spill past the card when the browser was zoomed out.)
18. **Plan dot grid uses SipRouter's lifetime `runsDone`** for the asset (that is the only "done" integer on
    chain), so after a replaced or ended plan the dots count every recurring buy of that asset. The sentence
    under the dots says "N of M buys" with the same numbers, so text and picture always agree.
19. **Signed zero.** Changes under one cent read "−<$0.01", under 0.1% "−<0.1%"; no change reads "$0.00"
    in muted ink. Display only.
20. **Wrong-interface notice.** A team member on Payroll (or an owner on Payday) is in the right interface
    but the wrong role, so the notice now says "This page is for business owners in the Business
    interface..." and only offers "Back to Business" (a switch to Personal would not help).
21. **Theme flash.** `apply()` in theme.tsx adds `theme-switching` to <html> (transition: none on
    everything) and removes it two frames later. There is still no inline script (CSP), so a visitor
    whose saved choice differs from the system theme can see the system theme for the first paint, but
    nothing fades between the two any more.
22. **Price chart on localhost.** The TradingView frame does not finish loading from http://localhost in
    the test browser (same code loads on the deployed site), so after 15 s the chart shows its designed
    unavailable state; while loading it says "Loading chart…" instead of a blank box. Not a code change in
    the frame itself.
