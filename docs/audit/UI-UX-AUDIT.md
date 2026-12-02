# SaveEZ UI/UX design audit

Date: 2026-12-01. Live site: https://saveez-sand.vercel.app (Robinhood Chain testnet build). Code: `web/` in the working tree (uncommitted changes included). This audit is read only: nothing under `web/` or `src/` was changed.

---

## 0. Scope, method and honesty notes

**What was looked at**

| Page | Rendered in a browser | Server HTML (curl) | Code read |
|---|---|---|---|
| `/` landing | Yes: desktop (about 971px wide) and phone (375px), light | Yes | Yes |
| `/start` | Yes: phone, light | Yes | Yes |
| `/dashboard` | Yes: phone, light, no wallet | Yes | Yes |
| `/invest` | Yes: phone, light, no wallet | Yes | Yes |
| `/markets`, `/markets/AAPL` | No (the browser pane was hidden mid-audit) | Yes | Yes |
| `/employer`, `/pay`, `/borrow`, `/risk`, `/sell`, `/gifts`, `/research`, `/themes`, `/xp`, `/agents`, `/admin` | No | Yes (`/sell` renders client-side only) | Yes |

**Limits you should know about**

- **Reduced motion was on in the audit browser.** `matchMedia('(prefers-reduced-motion: reduce)')` returned true, so the rendered review saw the reduced-motion version of every animation. Motion findings for everyone else come from the code.
- **Dark mode was never rendered.** Dark-mode findings come from the colour tokens in `web/app/globals.css`, with contrast ratios computed by the WCAG formula.
- **1440px desktop was not rendered.** The browser pane could not show it without cropping, so desktop was reviewed at the pane width (about 971px) plus the code.
- **No wallet could be connected.** Every rendered page shows the visitor (no wallet) state. Connected states come from the code.
- **The working tree changed during the audit.** Between 22:24 and 22:30 someone edited these files: `app/(app)/employer/page.tsx`, `app/(app)/dashboard/page.tsx`, `components/ui.tsx` and `lib/useAccount.ts`. New files also appeared: `components/business/{business-form,checklist,invitations}.tsx` and `lib/business.ts`.
  - That work adds a "Register your business" form and a first-steps checklist to `/employer`.
  - None of it is on the live site.
  - Line numbers in `ui.tsx`, `useAccount.ts`, `employer/page.tsx` and `dashboard/page.tsx` were re-checked after 22:30. Other files were not touched during the audit. Lines can still drift while that work continues, so each finding also quotes the code to search for.
  - None of those edits were made by this audit.
- **The `avoid-ai-design` scanner (`scripts/detect.mjs`) is not installed on this machine.** Only the skill's markdown was installed. Its catalogue was checked by hand with searches and screenshots.
- **Skills used:**
  - `improve-ui` for the evidence-first method. Its three-finding limit and "plans only in design-plans/" rule were set aside because the brief asked for a full report at this path.
  - `avoid-ai-design` (tells catalogue, severity by who notices).
  - `make-interfaces-feel-better`.
  - `web-design-guidelines` (pinned local copy of the Vercel interface rules), `ux-copy` (CTA, error and empty-state patterns) and `accessibility-review` (WCAG 2.1 AA checklist). Their findings are folded into sections 5 to 7.
- **Three parallel read-only code reviews** (onboarding and business, money flows, marketing and markets) fed this report. Every P0 below was checked again directly in the code or the browser.

**Severity used throughout**

| Level | Meaning |
|---|---|
| P0 | Broken, misleading, or fails a binding rule (CLAUDE.md, DESIGN.md, or WCAG AA) on a primary path. Fix before anyone else sees the site. |
| P1 | Clearly hurts polish, trust, usability or consistency. Fix in the redesign pass. |
| P2 | Polish. Fix when the file is open anyway. |

---

## 1. Verdict

**The identity is good. The execution has no hierarchy.**

The token layer in `globals.css` is careful and in places very good:
- Semantic roles, a documented contrast for each one.
- Dark and light written twice.
- 44px touch targets and live regions for transactions.

The primitives in `components/ui.tsx` and `components/styles.ts` are better built than most production apps. So is the honesty work: sample badges, warnings, no chartreuse text on light. There are no emoji, no em dashes in the copy, no gradient text, no purple, and no Inter.

It still reads as "kiddish and vibe-coded", because the loudest treatment is applied to everything at once:

| What | How much | Where |
|---|---|---|
| Heavy black outlines (`border-2 border-outline`) | 195 times | across `app/` and `components/` |
| Hard offset shadows | 91 in page files, plus the ones built into every Card, primary button, secondary button, active chip and tab | across the app |
| Chartreuse fills (`bg-brand`) | 63 | across the app |
| Text sizes | 25 different ones (11px to 56px, including 11.5, 12.5, 13.5 and 14.5) | across the app |
| Corner radii | 18 different ones | across the app |
| Decorative shapes that float forever | 13 | landing and `/start` |
| Gamification (XP bar, streak flame, level title, badges, confetti) | on Portfolio, the landing calculator, the onboarding tour and the landing phone mock-up | money screens and marketing |

When every box is a poster block, nothing is the poster. When every selected state is chartreuse, chartreuse stops meaning "do this".

**Direction: keep Neon Block, but make it a system of three loudness levels.**
1. One poster moment per screen.
2. A few outlined blocks for the things you act on.
3. Calm, flat structure for everything you read.

That alone moves the product from "toy" to "confident fintech with a strong brand". There is no need to change colours or fonts.

Separate from the look, there are also real **flow and honesty problems**:
- The business path collects nothing on the live site.
- The phone onboarding header clips its own Connect button.
- Borrowing is the primary action on a SIP product's home screen.
- Two places say "Real" on testnet.
- The landing claims every buy takes the best route, but recurring buys use one fixed pool.

These matter more than any visual fix and are listed first in the work packages.

---

## 2. Top 10 reasons it reads as "kiddish / vibe-coded"

Each reason comes with its evidence. Two of the brief's suspected causes turned out to be false, and that is said where it applies.

1. **Every element is outlined and casts a hard shadow, so there is no depth hierarchy.**
   - `globals.css:1304-1310` forces a black edge onto anything with `shadow-card/pop/lg/brand`.
   - Card (`ui.tsx:274` `rounded-[18px] border border-outline bg-surface shadow-card`), Notice and TxStatus (`border-2 border-outline`), Segmented, Chip, PillTabs, Field and Select all add their own.
   - Result: a review panel inside a card inside a page shows three nested black frames (`invest/page.tsx` review section, `sell/page.tsx` "You get at least" panel).
   - On phone `/dashboard`, the first screen alone shows 9 outlined blocks: the faucet card, three action buttons, the holdings card and its count badge, the empty-state box, and more.

2. **Chartreuse is the default selected state, not the call to action.**
   - Selected Segmented (`ui.tsx:630`), active Chip (`ui.tsx:711`), active PillTabs (`ui.tsx:683`), active nav (`shell.tsx:705`, `:739`), phone section switch, mode switch, avatar, logo, the holdings count badge (`dashboard/page.tsx:557` `bg-brand`) and the floating Ask button (`chat-dock.tsx:117` `bg-brand ... shadow-hard-2`) are all chartreuse.
   - The phone `/invest` screenshot shows 5 chartreuse fills in one viewport ("Buy on a schedule", "Weekly", "Mon", "12 buys", "Ask"). Once enabled, the real primary button ("Review plan") is the same chartreuse block as the four selected options around it.

3. **Gamification sits inside serious money flows.**
   - Portfolio puts ProgressCard (XP bar, level title, streak flame, badges) between the summary and Holdings (`dashboard/page.tsx:546`).
   - The landing calculator ends on a cobalt XP card with "+XP a buy" (`components/landing/sip-playground.tsx`).
   - The landing phone mock-up opens with a level chip (`phone-mock.tsx`).
   - The onboarding tour spends a whole card on XP (`components/onboarding/tour.tsx`).
   - Level titles are "Rookie, Saver, Stacker, Builder, Compounder, Tycoon, Legend" (`lib/game.ts:78`).
   - This is the single biggest "kiddish" signal for a product that holds securities.

4. **Decoration that moves forever.**
   - 13 `<Shape>` pieces (coins, plus signs, blocks, rings, bars, a pill), each with `fx-float fx-loop`: `hero.tsx:21-23, 66-67`, `sections.tsx:73-75, 315, 526-527`, `start/page.tsx:239-240`.
   - Add the halftone `dots` overlays, the marquee band, a floating streak flame (`game-ui.tsx`) and the gift box that bobs while idle.
   - The `pill` shape at `hero.tsx:66` renders as an unexplained white lozenge sticking out behind the phone mock-up at desktop width (seen in the screenshot).

5. **Template marketing structure.**
   - The landing has 11 sections in the cliché order: hero, marquee, how it works, calculator, badges, payday, borrow, best price, agents, extras, trust, FAQ, CTA (`app/page.tsx:77-112`).
   - It includes numbered 1-2-3 cards with an icon in a chartreuse square, stepped down diagonally (`sections.tsx:81` `i === 1 && "md:mt-10", i === 2 && "md:mt-20"`, `:85` `font-display text-[56px]` numerals).
   - There is a pill badge above the hero title (`hero.tsx:25`), three uniform icon-chip grids (Extras, Trust, FAQ), and the same header and footer copied into `/agents` and `/xp`.
   - The `avoid-ai-design` catalogue lists L5, K5, K6 and L9 as exactly these tells.

6. **No type scale.**
   - 25 different arbitrary sizes: 13px used 291 times, then 12, 14, 11.5, 11, 12.5, 15, 16, 34, 13.5, 17, 40, 28, 22, 20, 30, 26, 14.5, 32, 18, 46, 19, 9, 56 and 24.
   - Half-pixel sizes (11.5, 12.5, 13.5, 14.5) are the clearest sign of a page tuned by eye, not by system.
   - Body text is 14px at weight 450 (`globals.css:361-362`), which is small for a money app.
   - **Not a cause:** money figures do not render in the display face. `font-display tabular-nums` is redirected to heavy Public Sans (`globals.css:1313-1318`).
   - The real misuses of Dela Gothic One are smaller:
     - "No loan" at 28px (`dashboard/page.tsx:382`).
     - The level number at 12px (`game-ui.tsx:40`).
     - Option titles on `/start` at 24px.
     - Step numbers on `/start` (`start/page.tsx:74`).

7. **No radius scale.**
   - 18 different radii, including 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 22, 24, 30 and 38px.
   - DESIGN.md says 10-12px for buttons and 14-18px for cards. Against that:
     - The large button is 14px (`styles.ts:26`).
     - The `/start` hero and tour are 22px.
     - The landing hero is 24px.

8. **Everything is a card, at the same weight.**
   - `/risk` stacks 9 equal cards, and asset research stacks 14 (`components/research/asset-research.tsx`).
   - `/employer` stacks Treasury, Team, Pay, Schedules, Attendance and Past paydays, with up to five dashed "dots" empty boxes in a row.
   - `/themes` titles its cards "1. Pick your themes" to "5. Rebalance".
   - There is no grouping, no section headings, and no "this is the one thing to do here".

9. **The copy is cute where it should be plain.**
   - "Prove it is yours", "Which side are you on?", "send a share of it to work", "A bot pays", "Your first quest", "Make the habit fun", "Watch the streak grow", "Stacker".
   - The hint chips on the pay split, "A good start" and "Builds faster" (`components/split-picker.tsx:10-11`), are a tone problem and a compliance problem (see P0-5).
   - **Not a cause:** there are no em dashes, almost no all-caps (one, `game-ui.tsx:247`), and no "Elevate" marketing words. The copy is mostly plain and honest. The cute spots stand out because the rest is good.

10. **Banners, notices and test chrome push the content down.**
    - On phone `/dashboard` the first 400px are: header, section switch, the testnet strip, the page title, a "Connect a wallet" notice, a five-line "Get test funds" card, and only then net worth.
    - The disclaimers also repeat in the footer of every page.
    - In dark mode the black outline (1.2 to 1.6:1 on the navy surfaces) almost disappears, so the identity turns into flat, muddy blocks (see 7.1).
    - A real product shows the main figure first.

---

## 3. What is already good (keep it)

- **Tokens:**
  - Semantic colour roles, written for both themes.
  - Muted and faint text pass AA (checked: muted 6.5:1 and faint 5.0:1 on the light canvas; dark muted 7.5:1).
  - A `focus-on-brand` / `focus-on-cobalt` ring swap for coloured bands.
  - A global `:focus-visible` ring.
- **Primitives:**
  - 44px phone targets in `buttonClass`, Chip, Segmented and PillTabs.
  - Inputs at 16px or more, so iOS does not zoom.
  - The `hit` class for small links.
  - A careful InfoTip (hover delay, Escape to close, works inside a dialog, WCAG 1.4.13).
  - TxStatus with permanent polite and alert regions.
- **Honesty:**
  - Every sample figure is badged.
  - Gains always carry a sign, with `sr-only` text.
  - Confetti fires only on confirmed receipts.
  - The sell switch-off row and the attestation are present.
- **Motion:** only transform and opacity animate, and there are reduced-motion fallbacks for nearly everything.
- **Good screens:**
  - The `/invest` form itself is clear on a phone: segmented "schedule vs once", amount chips, rhythm, day, number of buys.
  - The `/risk` visitor simulator is the best empty state in the app.
  - The Markets and Gifts empty and error states tell people what to do.

---

## 4. Design direction (the rules the work packages apply)

Add these to `docs/DESIGN.md` in WP0, so every engineer applies the same rules.

**4.1 Three loudness levels**

| Level | Treatment | Used for | Per screen |
|---|---|---|---|
| Poster | `block-type` or a cobalt slab with `shadow-hard-3` | the landing hero, the onboarding header, the 404 | 0 or 1 |
| Block | `border-2 border-outline` plus `shadow-hard-2`, chartreuse fill allowed | the primary button, the one feature card (net worth, the order ticket), the selected option of a major choice | 1 to 3 |
| Structure | `border-2 border-outline`, **no shadow**, surface fill; or no border with a hairline divider | every other card, inputs, secondary buttons, notices, tables, chips | everything else |

- Hard shadows mean "you can press this, or this is the hero". Nothing else gets one.
- Inner panels inside a card never get an outline. Use `bg-sunken` or a `border-t border-line` divider.

**4.2 Chartreuse means "act here"**

- Use it on: the primary button, the selected state of the main mode switch, and the active nav item. That is all.
- Every other selected state becomes ink on sunken, or an ink outline:
  - Chips, amount presets, day pickers: selected = `bg-ink text-canvas border-outline`.
  - Count badges and status badges: neutral.
- At most one chartreuse field per viewport region (DESIGN.md already says at most two hues per viewport).

**4.3 Type scale (tokens in `globals.css`, no more bracket sizes)**

Use new token names. Do not redefine Tailwind's own `text-xs` to `text-3xl`: `INPUT_TEXT = "text-base sm:text-sm"` (`ui.tsx:483`) relies on `text-base` being 16px to stop iOS zooming into inputs, and changing the defaults would silently resize every file in every package.

| Token (Tailwind `--text-*` theme key) | Size / line height | Use |
|---|---|---|
| `text-badge` | 11/14 | badges only |
| `text-caption` | 12/16 | captions, table headers, hints |
| `text-ui` | 13/18 | secondary UI |
| `text-body` | 15/22 | body and UI default (body text up from 14/450) |
| `text-lead` | 17/24 | lead paragraphs, card titles |
| `text-title` | 20/26 | section titles |
| `text-figure` | 28/32 | figures |
| `text-hero` | 40/44 | hero figure |
| display | clamp(34px, 5vw, 56px) | page titles and posters, Dela Gothic One only |

- Inputs keep `INPUT_TEXT` (16px on phones) unchanged.
- Dela Gothic One is used only for h1 and h2 page or section titles at 28px and above, and for poster lettering.
- Never for status words, step numbers, option titles or level numbers.

**4.4 Radius scale**

| Token | Size | Use |
|---|---|---|
| `--r-xs` | 6 | badges |
| `--r-sm` | 10 | buttons, chips, inputs, nav pills |
| `--r-md` | 14 | inner panels, notices |
| `--r-lg` | 18 | cards, sheets |
| (exceptions) | | the phone mock-up and logo discs |

Nested corners follow outer = inner + padding.

**4.5 Gamification lives in one place**

- XP, streaks, levels and badges stay (CLAUDE.md requires them).
- They move to `/xp` and to one compact row on Portfolio ("Level 3 · 4 buys in a row · Badges"), placed below Holdings.
- They leave the landing calculator, the onboarding tour, the landing phone mock-up and confirm screens.
- Renaming the level titles is an owner decision (section 10).

**4.6 Motion**

- Keep: press sink, the sheet, the transaction check mark, and confetti on real milestones.
- Remove: all `fx-float` shapes on daily screens and onboarding, the marquee, the infinite streak-flame loop, and the idle gift bob.
- Landing: at most one entrance per section, never on numbers.
- Under reduced motion, nothing loops, not even "breathe".

---

## 5. Findings by page and component

Format: **ID · severity · problem**, then evidence, then fix. Proposed copy is in quotes and has no em dashes.

### 5.1 Shell and navigation (`web/components/shell.tsx`, `web/components/chat/chat-dock.tsx`)

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| SH-1 | P1 | **Sell has no place in the navigation.** Sell is only in the account menu's EXTRA list (`shell.tsx:93-98`). No role's bar includes it (`NAVS`, `:75-82`). Selling is the way out of a position. Burying it in the account menu, while Borrow is a top-level tab, makes leaving look harder than staying (audit judgment). | Add Sell to every personal and owner bar next to Invest, and to the phone menu's top group. Suggested bar: Portfolio, Invest, Sell, Markets, Borrow, Research, Gifts. |
| SH-2 | P1 | **The phone section switch promotes Borrow over Markets and Sell.** `SEGMENTS.individual = [portfolio, invest, borrow]` (`:85`). | Use Portfolio, Invest, Markets. Borrow and Sell go in the menu's first group. Owner: Payroll, Portfolio, Invest. Employee: Portfolio, Payday, Invest. |
| SH-3 | P1 | **Chrome stacks above the content on phones.** Header, section switch, `TestnetBanner` (`:256-263`), `LaunchBanner` (`:636-643`), `WrongModeNotice`, `GeoNotice`, then the page. On `/dashboard` the testnet strip and then a faucet card push net worth below the first 450px (screenshot). | Merge the testnet strip into the network chip's sheet: one line "Test money, no real value" inside the chip popover, plus a slim strip only on the first visit to each session. Keep `LaunchBanner` as is (it is build-time and removed on deploy). |
| SH-4 | P1 | **The floating Ask button is a second primary button on every page.** Chartreuse with `shadow-hard-2` (`chat-dock.tsx:117`). On phone `/invest` it covers the Review plan button and the Health figure on `/dashboard` (screenshots). | Make it a structure-level button (`bg-surface border-2 border-outline`, no shadow, icon plus "Ask"). On pages with a sticky action bar or a primary form button in reach, raise it above that bar, or collapse it to a 44px icon. |
| SH-5 | P2 | **Scroll listener with setState.** `shell.tsx:769-773` uses `window.addEventListener("scroll")` to toggle the header rule. DESIGN.md says "No scroll listeners". | Use an IntersectionObserver on a 1px sentinel at the top of `<main>`. |
| SH-6 | P2 | **Chat header icon buttons are 40px** (`chat-dock.tsx:139` `h-10 w-10`). | `h-11 w-11` on phones. |
| SH-7 | P2 | **Menu rows use a "›" glyph for every link** (`shell.tsx:377-379`). This is the stapled-arrow tell. | Drop the glyph. The row hover and active state is enough. |
| SH-8 | P2 | **The footer disclaimer is three sentences on every page** (`SiteNotices`, `:670-685`) and repeats the page-level notices. | Keep it (it is required), but at `text-xs text-faint`, one line on desktop, with the link "Notices". |

### 5.2 Landing `/` (`web/app/page.tsx`, `web/components/landing/*`)

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| LD-1 | **P0** | **The claim about routing is wrong for recurring buys.** `hero.tsx:48-49`: "Every buy is priced by Chainlink, takes the best price across Robinhood Chain venues". `sections.tsx:257-262`: "Best price, checked every buy ... Each buy compares them, takes the route that gets you the most", with a "$25 into SPY" example. Per CLAUDE.md, recurring buys use one fixed Uniswap v3 pool per asset. Only one-time buys on Markets use the best route, and that buying is off unless `NEXT_PUBLIC_MARKETS_BUY=1`. | Hero: "Every buy is checked against the Chainlink price and lands in a vault only you control." Best price section: retitle it "Fair prices, checked every buy" and say "Recurring buys go through a deep Uniswap pool for each asset and are refused if the price is off from Chainlink. One-time buys on Markets compare venues for the best route." Change the sample to a one-time buy. |
| LD-2 | P1 | **11 floating shapes plus halftone dots** (`hero.tsx:20-23, 66-67`, `sections.tsx:73-75, 315, 526-527`, `shapes.tsx:35` `fx-float fx-loop`). A white pill sticks out behind the phone (`hero.tsx:66`, screenshot). | Delete all Shapes in `sections.tsx`. In the hero keep at most one coin, `still`, inside the slab. Delete the `pill`. Drop `dots` or set `opacity-20`. |
| LD-3 | P1 | **A pill badge above the h1** (`hero.tsx:25-28`): a black pill with chartreuse text and a dot. | Delete it. The lead paragraph already says "Robinhood stock and ETF tokens". |
| LD-4 | P1 | **Numbered 1-2-3 cards with icon chips, stepped diagonally** (`sections.tsx:81-86`). | One strip: `<ol>` in a single outlined container, `md:grid-cols-3 md:divide-x-2 divide-outline`. "Step 1" in `text-xs font-bold text-muted`, a title, one line of text. No icons, no offsets, no shadow. |
| LD-5 | P1 | **11 sections, gamification in the middle of the pitch.** BadgesPreview "Make the habit fun", the XP card in the calculator (`sip-playground.tsx`, cobalt card with ProgressRing, `fx-float-up` "+XP", `fx-pop` badges), ClosingCta "Watch the streak grow", and LevelChip as the first item in the phone mock-up. | New order: hero, how it works (strip), calculator, payday (for teams), borrow, trust, FAQ, CTA. Remove BadgesPreview and Extras. Mention streaks once in the FAQ: "Streaks and badges reward regular buys, never amounts." End the calculator on numbers and the warning. The phone mock-up opens with "Your vault" plus a "Sample data" badge. CTA: "Set it once. It runs on its own." |
| LD-6 | P1 | **The marquee band** (`page.tsx:79`, `ticker.tsx`, `marquee.tsx`) is a second chartreuse field right under the cobalt hero, and every item nests an outlined tag. Under reduced motion it turns into a native horizontal scrollbar (`motion-reduce:overflow-x-auto`), which shows as a raw grey scrollbar under the band (screenshot). | Remove it. Under the hero buttons, show a static row of 6 asset logos plus "+16 more" linking to Markets. |
| LD-7 | P1 | **Three uniform icon-chip grids** (Extras, Trust with six identical shield chips, FAQ "+" in chartreuse chips). | Trust becomes a two-column `<dl>` with `border-t border-line` rows and no icons. FAQ "+" in `text-ink`, `<details>` with no shadow. |
| LD-8 | P1 | **The header and footer are hand-copied** into `app/agents/page.tsx` and `app/xp/page.tsx`. | Extract `components/marketing-shell.tsx` (MarketingHeader, MarketingFooter) and use it on `/`, `/agents` and `/xp`. |
| LD-9 | P2 | **A hand-rolled CTA button** (`sections.tsx` ClosingCta, `press inline-flex min-h-13 ... rounded-[14px] ... bg-brand`). | `buttonClass("primary","lg")` (or "ink" on the chartreuse slab). |
| LD-10 | P2 | **18 text sizes and 13 radii in landing files alone.** | Map onto the 4.3 and 4.4 scales. |
| LD-11 | P2 | **The scroll reveal** (`globals.css:1394-1400`, range `entry 5% cover 28%`) keeps text partly transparent while it is already readable in the lower viewport. | Range `entry 0% entry 60%`, or reveal only section headings. |

### 5.3 Onboarding `/start` (`web/app/start/page.tsx`, `web/components/onboarding/tour.tsx`)

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| ON-1 | **P0** | **At 375px, the header's "Connect wallet" button is clipped off the right edge.** It spans 279px to 402px on a 375px screen (measured in the browser). The header packs the Logo, a three-button ThemeToggle and the WalletButton (`start/page.tsx:220-228`). Step 1 also has a large Connect button, so the header button is a duplicate. | On phones, hide the header WalletButton until connected (Step 1 owns connecting), and move ThemeToggle into a small menu or the footer. Also show the testnet chip on phones: it is hidden there today (`hidden sm:inline-flex`, `:224`), so `/start` on a phone has no testnet signal at all. |
| ON-2 | **P0** | **Business onboarding collects nothing on the live site.** The owner name and description fields only render when `session.configured` (`:188` `ownerNeedsName = ... && database`). The live site has no database: the dashboard shows "Sign-in is not available right now" (`dashboard/page.tsx:88-92`). So choosing Business, then "I run the business", leads straight to the attestation and "Open Business: payroll". There is no company name, country, description or team step on either path. Details and the proposed flow are in 6.2. | Add a "Your business" step that works without the database (saved on this device, synced later), plus an optional "Add your team" step. See 6.2. |
| ON-3 | P1 | **The jurisdiction check comes last, below the account choice** (`:343`), and the finish button disables without saying why (`:373`). | Make "Where you live" its own step before the account type. Under a disabled button, show the missing item: "Tick the box above to continue" or "Add your business name". Errors get `role="alert"` (`:378`). |
| ON-4 | P1 | **The header always says "Next up: your first buy"** (`:256`), even for owners and employees. Step 3 is always `done={false}` (`:286`), so the ring never completes. | Make the next step depend on the role: "Next up: set up payroll" or "Next up: share your ID". Replace the ProgressRing with plain "Step 2 of 4". |
| ON-5 | P1 | **Five nested outlined boxes in step 3:** step section (`:68`), option card with a hard shadow (`:119-120`), icon tile (`:136`), check circle (`:126`), fieldset (`:343`), plus the ID pill (`:288`). Option titles are in Dela at 24px (`:296`). Diamond bullets (`:303`). A "Done" chartreuse pop badge repeats the tick (`:88-92`). | Steps become structure level (no shadow, active step only gets `border-outline`). Options: `border-2`, no shadow until selected, then `shadow-hard-1`. Titles in `text-lead font-extrabold` (Public Sans). Drop the icon tiles, diamonds and "Done" badge. |
| ON-6 | P1 | **The tour sells XP to everyone, including payroll owners** (`tour.tsx`, XP card) and ends in "Your first quest". | Cards by role. Owners: payroll, treasury, claims, fees. Everyone: vault and safety. The XP card is cut to one sentence on the last card: "You earn XP for regular buys. See it on your portfolio." Replace "quest" with "First step". |
| ON-7 | P1 | **Employees are sent to the wrong next step.** Their quest is "Start your first plan" on `/invest` (`start/page.tsx:24-29`). The button says "Open Business: my pay" but `homeFor` sends them to `/dashboard` (`lib/useAccount.ts:319`). | Employee first step: "Share your SaveEZ ID with your employer", landing on `/pay`. The button reads "Continue". |
| ON-8 | P2 | **Copy:** "Prove it is yours", "Which side are you on?", "Open Business: payroll", radiogroup name "Interface" (`:293`). | "Sign in with your wallet", "What is your role?", "Continue to payroll", `aria-label="Account type"`. |
| ON-9 | P2 | **Option cards are `role="radio"` buttons with no arrow-key support**, and each one's accessible name reads all its bullets (`:113-144`). | Real `<input type="radio">` inside `<label>`, with bullets linked by `aria-describedby`. |
| ON-10 | P2 | **Decoration on the header:** floating coin and block (`:239-240`), dots (`:238`), radius 22px (`:237`). | Remove the shapes and dots, use radius `--r-lg`, and keep the one `block-type` title (allowed: one poster per screen). |

### 5.4 Portfolio `/dashboard` (`web/app/(app)/dashboard/page.tsx`)

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| DB-1 | P1 | **Borrowing is the primary action of a SIP product.** Desktop header: Buy (secondary), Repay (secondary), "Borrow USDG" (primary) (`:455-465`). Phone: Buy, **Borrow** (primary), Repay (`:526-536`, screenshot). Repay shows with no loan. 3 of 5 summary figures are about the loan (Loan, Health, Available to borrow, `:507-523`). | Primary "Start a SIP" (to `/invest`), secondary "Buy once" and "Sell". Show Repay only when `p.totalDebt > 0n`. Show the Health and Available to borrow figures only with a loan. Otherwise show "Plans running: N" and "Next buy: Fri". |
| DB-2 | P1 | **The visitor state is a dead end.** A "Connect a wallet" notice (`:468`), then the faucet card, then $0.00 figures, an empty holdings box, "Payday plan" (a business concept in personal mode), "No loan" and "Your account: Sign-in is not available right now" (screenshots). | With no wallet, render one empty-state card instead of the figures: title "See your portfolio", text "Connect a wallet to see what you hold, your plans and your next buy.", buttons Connect wallet (primary) and See markets (secondary). Hide the Payday plan, Loan and Account cards until connected. |
| DB-3 | P1 | **ProgressCard sits between the summary and Holdings** (`:541-546`), with a 236px skeleton reserved for it. | Move it below Holdings and the plans as a one-row summary linking to `/xp`. |
| DB-4 | P1 | **The figure hierarchy is flat.** Net worth is not clearly larger than the four other figures on desktop (`Figure hero`, `lg:grid-cols-[1.25fr_1fr_1fr_0.8fr_1.1fr]`). | Net worth `text-hero` (40px), the others `text-title`. On desktop, keep at most three secondary figures. |
| DB-5 | P1 | **The holdings table hides value and return.** Value is a grey pill under the quantity, with no gain or loss per row, and an outlined chartreuse allocation bar. | Columns: Asset, Value (right-aligned), Return (signed, grow or danger), Allocation (thin `bg-ink/70` bar, no border). The count badge `bg-brand` (`:557`) becomes a neutral Badge. |
| DB-6 | P2 | **"No loan" in Dela at 28px** (`:382`) sits next to Public Sans figures. | `text-lead font-bold text-muted` "No loan". |
| DB-7 | P2 | **Personal lead copy talks about debt:** "Your investments, plans and loans." (`:454`). The business lead: "What your pay has bought, and what you owe against it." | Personal: "What you hold and what runs next." Business employee: "What your pay has bought." |

### 5.5 Invest `/invest` (`web/app/(app)/invest/page.tsx`)

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| IN-1 | P1 | **The one-time buy review shows "You get about" and "Max price move 1%" (`:403-408`) but not the guaranteed minimum.** Sell shows "You get at least" (`sell/page.tsx:406`). The plan review shows the fee only as a percentage (`:515` "0.15% of each buy"). | Add the row "You get at least" with the computed minimum. Plan review: "Fee: $0.04 per buy, $0.45 in total (0.15%)", plus "Each buy gets at least the Chainlink price minus 1%". |
| IN-2 | P1 | **One TxStatus for the whole page** (`:527`, inside "Place your buy"). Run now, Cancel, Lower approval, the keeper switch and Start earning all report there, often off screen. | Each card that sends a transaction gets its own `useTx` and TxStatus. Borrow's withdraw card already does this. |
| IN-3 | P1 | **The chart and a "Best price" link sit inside step 1 of the buy flow.** A 240 to 320px TradingView chart (`invest/page.tsx:326`), and a dashed link with a cobalt "Best price" pill (`:327-338`) to Markets, where buying is off by default. | Put the chart behind "Show chart" (or in the right column on lg). Move the Markets link to the bottom of the page. |
| IN-4 | P1 | **"Review plan" and "Review buy" disable silently** (`invest/page.tsx:381`, `:475`). | The disabled label states the reason: "Connect a wallet", "Enter an amount", "Confirm where you live first". |
| IN-5 | P1 | **Every selected option is chartreuse** (rhythm, day, buy count, mode), 5 fills in one phone viewport. | Selected = ink (see 4.2). Only "Review plan" stays chartreuse. |
| IN-6 | P2 | **"Earn interest" is a separate product at full weight** on the invest page (`invest/page.tsx:650`, three Stats and two buttons). | Collapse it into a `<details>` "Earn interest on idle USDG" at the bottom of the page (stays in WP5's file). Moving it to Portfolio is a later WP4 change. |
| IN-7 | P2 | **Two confetti bursts on the first plan** (`invest/page.tsx:212-213`). | One burst (DESIGN.md allows it after a confirmed receipt). |
| IN-8 | P2 | **The amount input shows "$" and "tUSDG" at once** (`components/app/amount-input.tsx`, screenshot "$ 0 ... tUSDG"). | Keep "$" as the prefix, and show the token in the hint ("Paid in tUSDG"). |

### 5.6 Sell `/sell` (`web/app/(app)/sell/page.tsx`)

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| SL-1 | P1 | **Commit patterns differ between flows.** Sell sends on the first click (`:415` "Sell now"). Invest has Review, then Confirm. | Pick one pattern for every money action. Recommended: inline summary (already present) plus one button, with the review rows always visible. Then drop the separate Review step from Invest, or add it to Sell, Borrow and Withdraw. Do not keep both. |
| SL-2 | P1 | **The same setting has two names.** "Price limit" (`:345`, next to "Limit sell") vs "Max price move" on Invest vs "Price limit" on the borrow emergency rule. | "Max price drop" everywhere, with the tip: "The most below the reference price you accept. If the exchange pays less, nothing happens." |
| SL-3 | P1 | **Mode switch:** PillTabs in the card header (`:200`) vs Segmented in the body on Invest. | Segmented in the body on both. |
| SL-4 | P1 | **Too much text on the limit tab.** `<Notice>{LIMIT_NOTE}</Notice>` always shows (`:500`), plus up to three warning notices and notes under expiry and price drop. | Fold LIMIT_NOTE into one line of the review rows. Show warnings only when they apply. |
| SL-5 | P1 | **One TxStatus for the page** (`:298`). Switch off, cancel, fill and the keeper switch report far from their buttons. | As IN-2. |
| SL-6 | P2 | **"Selling is switched on for your vault" is a full card with a chartreuse badge** (`sell/page.tsx:148`). | Keep the text and the one-click Switch off (CLAUDE.md requires both) as a single structure-level row at the top of the page. |
| SL-7 | P2 | **"Who can fill my orders" (keeper switch) has the same weight as the sale** (`sell/page.tsx:312`). | `<details>` "Advanced". |
| SL-8 | P2 | **"Checking..." uses three dots** (`sell/page.tsx:578`). Loading text should end with the ellipsis character. | "Checking…" |

### 5.7 Borrow `/borrow` and Risk `/risk`

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| BR-1 | **P0** | **"Real" badges on a testnet build.** `risk/page.tsx:306` `<RealBadge>Real Morpho contracts</RealBadge>` and `components/price-chart.tsx:104` `<RealBadge>Real market price</RealBadge>` have no `IS_TESTNET` check. On testnet, Morpho comes from fixtures, and the price used for buys is a settable test feed that can differ from the TradingView chart. CLAUDE.md: "Be honest about what is real." | When `IS_TESTNET`: "Test deployment" (warn badge) and "Listed share price, not the test feed" (neutral badge). |
| BR-2 | P1 | **A one-off header** ("tUSDG / against your vault", a hand-built h1 and breadcrumb) instead of PageHeader (`borrow/page.tsx:72` `Borrow <span aria-hidden>/</span> <b ...>{CASH.symbol} against your vault</b>`). | `<PageHeader title="Borrow" lead="Borrow USDG against your stocks instead of selling them." />` |
| BR-3 | P1 | **"Take assets out" (withdraw) lives on Borrow and looks enabled to visitors** (`borrow/page.tsx:104`). | Render it only with a wallet. Later, move withdraw to the holdings rows on Portfolio. |
| BR-4 | P1 | **The phone action bar uses `.glass` with `backdrop-filter: blur(12px)`** (`collateral-basket.tsx:849`, `globals.css:472-476`). DESIGN.md: "No glassmorphism". | `bg-canvas border-t-2 border-outline` instead of the `glass` class. WP0 then deletes `.glass`. |
| BR-5 | P1 | **The risk-level choice is three heavy shadowed tiles** (`collateral-basket.tsx:448` `active ? "bg-brand text-on-brand shadow-hard-2" : "bg-popover shadow-hard-1 ..."`). | Segmented with a sub-label for each option. |
| BR-6 | P1 | **`/risk` is 9 equal cards** with no reading order. | Top: "Your loan" plus the stress table. Merge cost and limits. Put "Market" (addresses) and "Price freshness" in `<details>`. |
| BR-7 | P2 | **"MAX" in capitals (`collateral-basket.tsx:502`, `:619`) vs "Max"; the borrow fee only as a yearly %; "Est." twice; the hard-coded "Blockscout"** (`risk/page.tsx:340`). | "Max". "About $X a year on this loan". One "Est.". "the explorer". |
| BR-8 | P2 | **The emergency rule copy is 60 words of tooltip in the form body** (server HTML). | Two sentences visible, the rest in the tip: "If your loan health drops to your threshold, this share of your next salary buys more collateral. If the price is old or too far off, you get the cash instead." |

### 5.8 Payroll `/employer` and Payday `/pay`

Note: an uncommitted "Register your business" form and checklist were being added to `/employer` during this audit (`components/business/*`, `lib/business.ts`). The findings describe the live site plus that work.

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| PY-1 | **P0** | **The claim screen pre-selects investing 10% of salary and nudges it.** `pay/page.tsx:59` `useState<Split>({ pct: 10, symbols: [ASSETS[0].symbol] })`. `split-picker.tsx:10-11` hints "A good start" and "Builds faster". CLAUDE.md: "SIP share is optional". A default of 10% into a security, with nudging copy, is the opposite of optional, and it blocks the claim for anyone who has not confirmed where they live (`pay/page.tsx:99` `claimBlocked = invests && !elig.canBuy`) until they lower the share to 0%. The amount above the Claim button counts up (`pay/page.tsx:193` `<Money>`), which DESIGN.md forbids on confirm screens. | Default `pct: 0`. Remove the hints. Label: "Invest part of this pay? (optional)". Show the amount as static text (`Money static` from WP0). |
| PY-2 | P1 | **Section order fights the job.** Live order: Treasury (half of it "Private balance: Not available yet"), Team, Pay the team, Your schedules, Attendance, Past paydays. A new employer is asked to fund before knowing the cost, and sees up to five dashed empty boxes. | The new checklist (in progress) should drive the order: 1 Register, 2 Add your team, 3 Fund the treasury (show "needs X USDG per payday"), 4 Start payroll. Below it: Team, Treasury, Pay, Schedules. Merge Past paydays and the payday log into one "History" card, hidden while empty. Collapse Attendance. |
| PY-3 | P1 | **Private pay is a dead feature in prime spots.** `PRIVATE_PAY_AVAILABLE` is false on this chain (`lib/confidential.ts:42`), yet the treasury card gives half its width to "Private balance: Not available yet" (`employer/page.tsx:502`), `/pay` has a whole "Private pay" card (`pay/page.tsx:342` `<PrivateCollect>`), and the schedule tip mentions it (`employer/page.tsx:760`). | Render nothing when it is off. The treasury card goes full width. Remove the sentence from the tip. |
| PY-4 | P1 | **Adding a team member:** on the live site the wallet address is required even when people search exists (the in-progress code adds a "Wallet address" option at `employer/page.tsx:677`). "Salary per payday" (`:704`) is asked before the rhythm, which is chosen in another card. Remove (`:658`) acts at once, with no confirm or undo (web-design-guidelines: destructive actions need confirmation). | Search first, then "Paste a wallet address instead". Label "Salary per payday (weekly)". Confirm: "Remove Maya from your team? Schedules already running keep paying until you pause them." |
| PY-5 | P1 | **Starting a schedule makes the first payday due right away without saying so** (the success text at `employer/page.tsx:441` is the first mention). "Your treasury covers" shows "…" with no team, and decimals such as "3.2 paydays" (`:748`, `:515`). | Summary row "First payday: today, then every week". With no team: "Add your team first". Round down to whole paydays. |
| PY-6 | P1 | **`/pay` with nothing to claim is a dead end** ("Connect a wallet to see your salary." twice, then "Private pay"). | Connected but no pay: "No pay yet. Give your employer your SaveEZ ID: EZ-XXXX [Copy]. Invites show up here." Use the new `components/business/invitations.tsx` here (owned by WP3). |
| PY-7 | P2 | **Copy:** "A bot pays" (`employer/page.tsx:760`), "Release pay" (`pay/page.tsx:178`), "How much of this salary should go to work?" (`pay/page.tsx:211`), "Payday rhythm", and "$" mixed with "USDG" on one screen. The split picker's "Adjust" link is 36px on phones (`split-picker.tsx:126` `min-h-9`). | "Our keeper pays", "Get this payday", "invest part of it", "How often", and amounts in one unit (USDG on payroll screens). "Adjust" gets `min-h-11 sm:min-h-9`. |
| PY-8 | P2 | **The new business-profile states use hand-rolled sections** (`employer/page.tsx`, `BusinessHeader`: `rounded-[18px] border-2 ... shadow-card` and one `shadow-hard-2`) instead of Card, and the Team heading is a different size from other card titles. | Use `Card`. One `Card variant="feature"` at most per screen. |

### 5.9 Markets `/markets`, `/markets/[ticker]` (`web/components/markets/*`)

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| MK-1 | P1 | **The 24h change disappears on phones** (`market-table.tsx:76-78` `hidden ... lg:block`). The phone row shows price and premium only. | In the phone price cell, add the signed 24h change in grow or danger under the price, and move the premium to the second line. |
| MK-2 | P1 | **No sort affordance on headers.** Sorting is a Select (`market-table.tsx:154-163`), and the headers are plain spans (`:183-190`). | Desktop: header buttons with `aria-sort` and a caret. Keep the Select for phones. |
| MK-3 | P1 | **Liquidity is left-aligned among right-aligned numbers** (`:72`). | `text-right`, with 24h volume under it in muted. |
| MK-4 | P1 | **Low density and badge noise across 205 rows** (`market-table.tsx:44` `min-h-[68px]`; tier, borrow, freshness, venues and liquidity in one cell at `:79-89`). The 205 rows render without virtualization or `content-visibility: auto`. | `min-h-14`. Tier badge only for buyable tiers. Freshness as a small dot with sr-only text. Venues only on the detail page. Add `content-visibility: auto` with an intrinsic row size. |
| MK-5 | P1 | **The detail page leads with a uniform 8-stat grid** (`detail-skeleton.tsx:12` `STAT_GRID ... grid-cols-2 ... sm:grid-cols-4`), and the 24h change is buried in a hint (`stock-detail.tsx`). | A hero row (price `text-hero`, signed 24h change, freshness), then 4 secondary stats. Move the rest to Token facts. A sparkline needs price history the API does not have yet (data gap). |
| MK-6 | P2 | **The table explanation is a 70-word tooltip** (Card `tip`). | "How to read this table" `<details>` under the table. |
| MK-7 | P2 | **The venue table scrolls sideways on phones** without a sticky first column. | `sticky left-0 bg-surface` on the row header. |

### 5.10 Research `/research`, Themes `/themes`

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| RS-1 | P1 | **`/themes` shows the page title "Research"** (`themes/page.tsx:563`) and numbered card titles "1. Pick your themes" (`:570`) to "5. Rebalance with new money" (`:252`). | Title "Themes". Card titles without numbers. |
| RS-2 | P1 | **Outlined `bg-popover` boxes inside Cards:** `themes/page.tsx:77, 652, 680` and `weekly-report.tsx:55, 101, 134, 159`. | `border-t border-line pt-4` sections or `divide-y` lists. |
| RS-3 | P1 | **Asset research is 14 equal Cards** (`components/research/asset-research.tsx`, 14 `<Card` uses). | Three h2 groups ("This week's view", "Market and news", "Data and facts"). Cards only for the view and the scorecard. |
| RS-4 | P2 | **The lead (`weekly-report.tsx:393`) lists 4 borrowable assets** ("NVIDIA, Apple, Alphabet and the S&P 500 ETF") while there are 5 (SPCX is missing). It also frames research as "you can borrow against", which pulls a SIP product toward debt. | "The Monday report on the most traded stocks and ETFs on SaveEZ. Open one for its chart read and scenarios." |
| RS-5 | P2 | **The "Real assets" theme mentions gold** (GLD is buy-once, preview only), while CLAUDE.md says "No crypto, no gold" for vault assets. | Owner check: rename it "Commodities" and drop GLD from the copy, or keep it clearly labelled as preview. |
| RS-6 | P2 | **"Full read →"** (`weekly-report.tsx:90`) has a stapled arrow, and the rank chip is `bg-brand`. | "Read the full view". Rank in `text-muted tabular-nums`. |

### 5.11 Gifts, XP, Agents, Admin, 404

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| GF-1 | P2 | **Received amounts appear after about 700ms of animation** (`gift-box.tsx` `cardDelay`, `globals.css:916-922`), and the explorer link waits longer. | First card at 250ms or less, stagger 50ms, transaction link with no delay. |
| GF-2 | P2 | **Under reduced motion the pending box still "breathes" forever** (`globals.css:937`). | Static. |
| XP-1 | P1 | **Small Dela text in LevelChip** (`game-ui.tsx:40` `font-display text-[12px]`). | `font-sans font-extrabold tabular-nums`. |
| XP-2 | P2 | **The one all-caps eyebrow** (`game-ui.tsx:247` "Badge unlocked"). StreakFlame loops forever. Confetti uses raw hex `#ffffff` and a pink `#ff5fa2` (`confetti.ts:5`): a third hue and a raw-hex rule break. | Sentence case. Flame plays once per change. Confetti: `var(--surface)`, and drop the pink. |
| XP-3 | P2 | **`/xp` has a second poster hero** (cobalt slab, `block-type`, dots). | A display h1 on canvas. |
| AG-1 | P1 | **`/agents` has five pill badges above the h1** and copies the marketing header and footer. | Keep only the "not live" warn badge, and move the facts into the lead. Use MarketingShell (LD-8). |
| AD-1 | none | `/admin` is plain and token-based. It is fine. | No change. |
| NF-1 | none | The 404 uses one poster number. It is fine. | No change. |

### 5.12 Shared primitives (`web/components/ui.tsx`, `web/components/styles.ts`, `web/app/globals.css`)

| ID | Sev | Problem and evidence | Fix |
|---|---|---|---|
| UI-1 | P1 | **Card always has a hard shadow** (`ui.tsx:274`), and `.shadow-card` forces the black edge (`globals.css:1304-1310`). | Card default: `border-2 border-outline`, no shadow. Add `variant="feature"` with `shadow-hard-2`. Remove the `!important` edge override once pages stop relying on it. |
| UI-2 | P1 | **Secondary buttons have a shadow** (`styles.ts:18` `shadow-hard-1`), so secondary and primary look equally loud. | Secondary: no shadow. Hover stays a colour change. |
| UI-3 | P1 | **Chip, Segmented and PillTabs selected = chartreuse** (`ui.tsx:630, 683, 711`). | Add a `tone` prop. The default selected state is ink (`bg-ink text-canvas`). `tone="brand"` only for the main mode switch. |
| UI-4 | P1 | **Notice and TxStatus use a 2px black outline,** so they compete with buttons (`ui.tsx:911` STATUS_BOX, `ui.tsx:990` Notice). | `border border-current/25`, radius `--r-md`. |
| UI-5 | P1 | **There is no ReviewPanel primitive,** so each flow hand-rolls nested outlined review boxes (invest, sell, borrow). A `TextArea` primitive appeared at `ui.tsx:525` during the audit, but `/start` still uses its own textarea (`start/page.tsx:331-338`). | Add `ReviewPanel` (`bg-sunken rounded-[--r-md] px-4 py-1`, no border, holds `Row`s). WP2 switches `/start` to the existing `TextArea`. |
| UI-6 | P1 | **`Money` calls setState on every animation frame** (`ui.tsx:349-381`, `setShown` at `:375`). DESIGN.md says "No setState per frame" and "Never animate numbers on review/confirm screens", but there is no way to switch it off. | Write the eased value into a ref'd span's `textContent` with rAF (no React state), and add `static` to render the value at once. |
| UI-7 | P2 | **Stat values use `truncate`** (`ui.tsx:424`), which can show "$12,4…" for a balance. | Remove truncate. Use a clamp size or wrap. |
| UI-8 | P2 | **`Empty` paints halftone dots behind muted text** (`ui.tsx:1049`). | Drop `dots`. Dashed border plus text plus an optional action. |
| UI-9 | P2 | **The lg button radius is 14px** (`styles.ts:26`), while DESIGN.md says 10-12px. | `--r-sm` for every button size. |
| UI-10 | P2 | **Unused or forbidden utilities remain:** `.glass` (blur), `.hero-grid` (faint grid behind hero), `.feature`, and the old shadow names. | Drop the blur from `.glass` now and delete the class after WP6. Delete `.hero-grid`. Keep the aliases until the pages are migrated, then delete them. |

---

## 6. Information architecture and flows

### 6.1 Onboarding today (`/start`)

As built, a visitor sees:
1. Connect wallet.
2. "Prove it is yours" (sign a message; skipped when there is no database, which is the live state).
3. "Choose how you use SaveEZ": the Personal or Business cards, then the jurisdiction checkbox, then "Open Personal" or "Open Business: payroll".
4. A five-card tour (SIP, vault, plans, **XP**, safety), then "Your first quest".

**Problems:**
- The legal attestation is an afterthought at the bottom.
- Business is a single click with no data.
- The tour is the same for every role.
- On phones the header CTA is clipped (ON-1).

**Proposed order (Personal):**
1. Connect.
2. Where you live (attestation, with the reason visible in one line).
3. Account type.
4. One short screen: "You are set. Start your first SIP" with buttons "Start a SIP" and "Look around first".

The XP explanation moves to `/xp`.

### 6.2 Business onboarding: what it should include

The owner is right about the live site. Choosing Business, then "I run the business", asks for nothing (ON-2). A real business onboarding for a payroll product should cover the following. All of it works without the database: data is saved on this device and synced after sign-in, as the team list already is.

1. **Your business** (required, about 30 seconds):
   - Legal or trading name (2 to 60 characters).
   - Country of registration (a select; it also feeds the jurisdiction check, because a business in a restricted country must be stopped here, not at payday).
   - What it does (one line, optional).
   - Website (optional).
   - Team size (1, 2-10, 11-50, 51+).
   - Payday rhythm (weekly, every two weeks, monthly).
   - Copy: "Tell us about your business. Your team sees this name on every payday."
   - Note: `components/business/business-form.tsx`, added during this audit, already has name, description, website, industry, team size and pay rhythm. It lacks country of registration. `/start` should reuse it rather than build a second form.
2. **Who signs for it** (required):
   - The connected wallet is the payroll owner.
   - One line: "Payroll is run from this wallet. Funds sit in the payroll contract and only this wallet can withdraw them."
   - The person also confirms they are allowed to act for the business (checkbox). This is not legal proof; say so in the tip.
3. **Add your team** (optional, skippable):
   - Paste SaveEZ IDs or wallet addresses, or "Skip for now".
   - For each person: name, role (optional), salary per payday in the chosen rhythm.
   - Show the running total: "Each payday costs 3,200 USDG."
4. **Fund the treasury** (optional, skippable): the amount pre-filled to one payday, with "Covers 1 payday" next to it.
5. **Done screen:** "Payroll is ready" with a checklist (Register, Team, Treasury, First payday) that `/employer` keeps showing until all four are done. `components/business/checklist.tsx` (in progress) is the right component for this.

**Employee path:**
1. Connect.
2. Where you live (needed only before investing a share; claiming cash is always open).
3. A screen that shows the SaveEZ ID large, with Copy and "Send this to your employer".
4. Land on `/pay`, showing pending invites (`components/business/invitations.tsx`).

**What stays out of onboarding:** registration numbers, tax IDs and KYB documents. SaveEZ does not verify them, so asking for them would suggest a check that does not happen. If the owner wants KYB later, it is a separate, explicit step with its own legal text.

### 6.3 Employer and payroll

See PY-2 to PY-5. The main structural change: one checklist at the top while setup is incomplete, then Team, Treasury, Pay and Schedules. Hide dead features (private pay) and empty history.

### 6.4 Invest flow

The form is the strongest flow in the app. Its problems:
- Commitment details: no "at least" row, and the fee only as a percentage (IN-1).
- Status placement (IN-2).
- A chart in the middle of the form (IN-3).
- Silent disabled buttons (IN-4).

Recommended layout on desktop: a two-column order ticket (form left, live review panel right, sticky). On phones: the form, then a sticky bottom bar with the amount and "Review plan".

### 6.5 Sell flow

There are market and limit modes, a required switch-on row, a keeper switch and order management on one page. Order of fixes:
1. One commit pattern across flows (SL-1).
2. One name for the price guard (SL-2).
3. Move the keeper switch into Advanced (SL-7).
4. Collapse the limit notes (SL-4).
5. Put Sell in the navigation (SH-1).

### 6.6 Empty states

The pattern to use everywhere: a sentence saying what goes here, a sentence saying how it gets filled, and one action button. Today:
- Good: Markets, Gifts, the `/risk` simulator.
- Dead ends: Portfolio (DB-2), Pay (PY-6), Employer (PY-2, five dashed boxes).
- Dashed boxes with halftone dots everywhere (UI-8).

### 6.7 Navigation

- Sell is missing from every bar (SH-1).
- Borrow is in the three phone segments while Markets is in the menu (SH-2).
- `/themes` says "Research" (RS-1).
- The landing, `/agents` and `/xp` each copy their own header (LD-8).
- The account menu mixes identity, mode switch, copy actions, pages, theme and disconnect in one popover. That is fine, but the pages list should come first for visitors with no wallet.

### 6.8 Mobile

- `/start` CTA clipped (ON-1).
- Content pushed down by chrome (SH-3).
- The Ask button covers primary actions (SH-4).
- The 24h change is missing on Markets (MK-1).
- The venue table has no sticky column (MK-7).
- Good: 44px targets, no input zoom, the bottom sheet menu, safe-area insets.

---

## 7. Cross-cutting

### 7.1 Accessibility

| Item | Result | Evidence and fix |
|---|---|---|
| Chartreuse text on light | **Pass** | No `text-brand` on light surfaces found. `brand-ink` is cobalt (6.2:1 on canvas). |
| Chartreuse fill vs page | Note | Chartreuse on white is 1.16:1 and on canvas 1.06:1. A chartreuse element is visible **only** through its black outline. Keep the outline on every chartreuse fill, and use fewer chartreuse fills rather than dropping outlines. |
| Dark mode component boundaries | **P0 (computed, not rendered)** | The black outline on the dark surface (#0f1a63) is 1.35:1, on popover (#16237a) 1.56:1, and on canvas 1.18:1. Input background vs card is 1.15:1. Inputs, chips, segmented tracks and cards therefore fail WCAG 1.4.11 (3:1 for component boundaries) in dark mode, and the brand's outlines disappear. Fix (DA-1, WP0): add an `--edge` token (light: #0b0b0b; dark: about #8c9bff, which gives 6.1:1 on #0f1a63 and 5.3:1 on #16237a). Wire it in `globals.css` only, so no page file changes: in `@theme inline`, point `--color-outline` at `var(--edge)` (so all 195 `border-outline` uses pick it up), and keep `--hard-1/2/3` and `--shadow-*` on `var(--outline)` (still black), so the offset shadow stays a black cutout. Then check the few `bg-outline` and `divide-outline` uses (for example the SplitBar gaps at `ui.tsx` SplitBar, the landing hero pill) and decide per use. This changes DESIGN.md's "outline: black in both themes", so it is listed as an owner decision (section 10). |
| Muted, faint and cents text | Pass, with one note | Muted 6.5:1, faint 5.0:1 (4.56 on sunken). Cents at 3.85:1 are for large text only, which is how they are documented. Keep it. |
| Status text on soft fills | Pass | warn 5.9, grow 4.8, danger 4.9 (light); 9.6 and 6.0 (dark). |
| Focus | Pass | Global `:focus-visible` 2px plus offset. Band-aware swap classes. Check that the cobalt slab's controls use `focus-on-cobalt` (the landing BestPrice section does). |
| Touch targets | Mostly pass | DA-2 (WP1): theme toggle buttons are 32px (measured on `/start`; `components/theme.tsx:90-106`), so give them `min-h-11 min-w-11` on phones. DA-3 (WP3): the split picker's "Adjust" is `min-h-9` (`split-picker.tsx:126`). DA-4 (WP1): chat header buttons are 40px (`chat-dock.tsx:139`). |
| Live regions | Mostly pass | TxStatus is good. DA-5 (WP2): add `role="alert"` to the `/start` errors (`start/page.tsx:269`, `:283`, `:378`). DA-6 (WP3): the `/employer` add-member error and the FindPeople hint need `role="alert"` or `aria-live="polite"`. |
| Reduced motion | Mostly pass | The marquee fallback shows a raw scrollbar (LD-6). The gift box still "breathes" (GF-2). `Money` jumps correctly. |
| Radio semantics | P2 | `/start` options (ON-9). |

### 7.2 Typography

- One display face (Dela Gothic One) and one UI face (Public Sans) is a strong pairing. Keep it.
- Fix the scale (4.3).
- Raise the body text to 15px at weight 450-500.
- Stop using Dela below 28px.
- Use `tabular-nums` on every figure (already mostly done).
- Headings already use `text-wrap: balance`, and paragraphs use `pretty`. Good.

### 7.3 Spacing

- The 4px grid is respected, but there is no rhythm. Every card uses `p-4 sm:p-5`, and every stack uses `space-y-6`.
- Introduce section rhythm: 32px between page sections, 16px within a card, 8px between a label and its value.
- Use section headings (`text-title`) to group cards on long pages (`/risk`, research, `/employer`).

### 7.4 Colour usage

- Rule 4.2: chartreuse is for acting.
- Cobalt is the second colour for links and the one key figure in light mode. It also appears as a full slab on the landing hero, BestPrice, the `/start` header, the `/xp` hero and the calculator XP card. Keep the landing hero slab, and make the others canvas or surface.
- Status colours are used well.
- The split and allocation ramp (`--split-*`) is calm and good.

### 7.5 Iconography

- The custom BadgeIcon set (crown, coin, stack, sprout, rocket, gift) is drawn at a consistent stroke and is not emoji. That is good.
- The problem is placement: icons in chartreuse rounded-square chips on landing cards, the `/start` options and the trust and FAQ grids (catalogue K6).
- Use icons inline at text size with `currentColor`, without a chip, and only where they add meaning (badges, the gift box, the asset logos).

### 7.6 Data display

- **Good:** signed changes, `tabular-nums`, skeletons shaped like the content, honest "Sample" badges.
- **Fix:**
  - The 24h change on phones (MK-1).
  - Right-align numbers (MK-3).
  - Value and return columns in holdings (DB-5).
  - Truncated figures (UI-7).
  - The count-up on confirm screens (PY-1, UI-6).
  - One placeholder for empty values ("–"). Today "-", "–" and "…" are all used.
  - One money format: "$1,234.56" for values, "1,234.56 USDG" only where the token itself matters.
- Charts: the TradingView embed is a third-party look inside a strongly branded app. If the price history API arrives, a small native sparkline in tokens fits the design system better (MK-5 data gap).

### 7.7 Consistency across pages

| Pattern | Variants found | Make it |
|---|---|---|
| Page header | PageHeader on most pages. A hand-built one on Borrow. Poster slabs on `/start` and `/xp`. | PageHeader everywhere in the app. A poster only on `/` and the onboarding header. |
| Mode switch | Segmented (Invest) vs PillTabs (Sell) | Segmented |
| Amount entry | AmountInput, AMOUNT_BOX (borrow), plain Field (sell) | AmountInput with a `unit` prop |
| Price guard name | "Max price move", "Price limit" | "Max price drop" |
| Commit pattern | Review then Confirm (Invest) vs one click (Sell, Borrow) | One pattern (SL-1) |
| Transaction status | one per page vs one per card | one per card that sends |
| Marketing header | 3 copies | MarketingShell |

---

## 8. Prioritized implementation plan (work packages)

Rules for these packages:
- **WP0 lands first.** Every other package depends on its tokens and primitives. After WP0, WP1 to WP10 can run in parallel.
- **Each file has exactly one owner package.** If a package needs a change in a file it does not own, it asks the owner, or waits for the follow-up noted below.
- New files are listed under the package that creates them.
- Run `npm test` and `npm run build` in `web/` after each package. Check light, dark, 375px and 1440px, and reduced motion.

### Order of work

1. **WP0 Foundation** (blocks the rest).
2. **The P0 fixes inside their packages:** ON-1 and ON-2 (WP2), PY-1 (WP3), LD-1 (WP7), BR-1 (WP5 for the price chart, WP6 for risk), and the dark-mode edge token (WP0).
3. All other P1 items.
4. P2 items.

### WP0 Foundation: tokens, primitives, design rules

- **Owns:**
  - `web/app/globals.css`
  - `web/components/ui.tsx`
  - `web/components/styles.ts`
  - `docs/DESIGN.md`
- **Does:**
  - Type scale tokens (4.3) and radius tokens (4.4).
  - The dark-mode `--edge` token for borders, wired through `--color-outline` (DA-1 in 7.1).
  - Body text to 15px.
  - Card default with no shadow plus `variant="feature"` (UI-1).
  - Secondary button with no shadow (UI-2).
  - A `tone` prop on Chip, Segmented and PillTabs, with ink as the default selected state (UI-3).
  - Lighter Notice and TxStatus (UI-4).
  - New `ReviewPanel` (UI-5). `TextArea` already exists (`ui.tsx:525`).
  - `Money` with no per-frame state, plus a `static` prop (UI-6).
  - Stat without truncate (UI-7). Empty without dots (UI-8). Button radius (UI-9).
  - Remove the blur from `.glass` (it becomes a solid `var(--canvas)` background), and delete `.hero-grid` (UI-10, BR-4 CSS part). Delete `.glass` itself only after WP6 has removed its last use (`collateral-basket.tsx:849`).
  - Gift timings, and no "breathe" under reduced motion (GF-1 CSS part, GF-2).
  - Marquee reduced-motion fallback with no visible scrollbar (in case WP7 keeps the strip).
  - Scroll-reveal range (LD-11).
  - Write sections 4.1 to 4.6 into `docs/DESIGN.md`.
- **Risk:** UI-1 to UI-3 change every page at once. Ship them behind no flag, but screenshot every route before and after.

### WP1 Shell, navigation and chat launcher

- **Owns:**
  - `web/components/shell.tsx`
  - `web/components/theme.tsx`
  - `web/components/chat/chat-dock.tsx`
  - `web/components/geo-notice.tsx`
  - `web/app/(app)/layout.tsx`
- **Does:** SH-1 to SH-8 (Sell in the nav, phone segments, chrome stack, Ask button, IntersectionObserver instead of the scroll listener, 44px chat buttons, menu glyphs, footer notices), DA-2 (44px theme toggle) and DA-4.
- **Depends on:** WP0.

### WP2 Onboarding

- **Owns:**
  - `web/app/start/page.tsx`
  - `web/components/onboarding/tour.tsx`
  - `web/components/app/eligibility.tsx`
- **Does:**
  - ON-1 to ON-10 and DA-5, except the `homeFor` part of ON-7, which is in `lib/useAccount.ts` (WP3).
  - The `/start` part of the business onboarding in 6.2: a "Your business" step that works without the database, an optional team step, and role-specific next steps and tour cards.
  - Imports `components/business/business-form.tsx`, `saveBusiness` and `homeFor` without editing them.
  - Switches the `/start` textarea to the existing `TextArea` primitive.
- **Depends on:** WP0. WP3's business data layer (country field, local saving without the database, the employee `homeFor` change).

### WP3 Payroll, payday and business components

- **Owns:**
  - `web/app/(app)/employer/page.tsx`
  - `web/app/(app)/pay/page.tsx`
  - `web/components/private-payday.tsx`
  - `web/components/private-collect.tsx`
  - `web/components/split-picker.tsx`
  - `web/components/business/business-form.tsx`
  - `web/components/business/checklist.tsx`
  - `web/components/business/invitations.tsx`
  - `web/lib/business.ts`
  - `web/lib/useAccount.ts`
  - `web/app/api/business/route.ts`
  - `supabase/schema.sql`
- **Does:**
  - PY-1 to PY-8, DA-3 and DA-6.
  - The whole business data layer: country of registration in BusinessForm, BusinessDraft, `saveBusiness`, the API route and the `businesses` table; saving a business profile on this device when the database is off, synced after sign-in (as the team list already does).
  - The `homeFor` change for employees (ON-7): team members land on `/pay`.
  - The checklist driving the section order.
  - Invitations on `/pay`.
- **Depends on:** WP0. Land the data-layer part early, because WP2 waits on it.
- **Coordinate:** the uncommitted business work in progress already lives in these files. WP3 should start from it, not from the last commit.

### WP4 Portfolio

- **Owns:**
  - `web/app/(app)/dashboard/page.tsx`
  - `web/components/app/progress-card.tsx`
  - `web/components/app/testnet-faucet.tsx`
- **Does:**
  - DB-1 to DB-7.
  - The faucet collapses to a one-line row once the wallet holds test USDG.
- **Depends on:** WP0. If it should reuse the invite list, import `components/business/invitations.tsx` from WP3 after it lands.

### WP5 Invest

- **Owns:**
  - `web/app/(app)/invest/page.tsx`
  - `web/components/app/amount-input.tsx`
  - `web/components/app/plan-runners.tsx`
  - `web/components/asset-select.tsx`
  - `web/components/price-chart.tsx`
  - `web/components/tradingview.tsx`
- **Does:**
  - IN-1 to IN-8.
  - The `unit` prop on AmountInput (used later by WP6).
  - A type-ahead filter in AssetSelect.
  - BR-1 for the chart badge in `price-chart.tsx`.
- **Depends on:** WP0.

### WP6 Sell, borrow and risk

- **Owns:**
  - `web/app/(app)/sell/page.tsx`
  - `web/app/(app)/borrow/page.tsx`
  - `web/components/collateral-basket.tsx`
  - `web/app/(app)/risk/page.tsx`
- **Does:**
  - SL-1 to SL-7, BR-2 to BR-8.
  - BR-1 for the "Real Morpho contracts" badge in `risk/page.tsx`.
  - The SL-1 decision must be made with WP5. Agree on it before starting.
- **Depends on:** WP0. For the amount input, WP5's `unit` prop.

### WP7 Landing and marketing pages

- **Owns:**
  - `web/app/page.tsx`
  - `web/components/landing/hero.tsx`
  - `web/components/landing/marquee.tsx`
  - `web/components/landing/phone-mock.tsx`
  - `web/components/landing/sections.tsx`
  - `web/components/landing/shapes.tsx`
  - `web/components/landing/sip-playground.tsx`
  - `web/components/landing/ticker.tsx`
  - `web/app/agents/page.tsx`
  - `web/app/xp/page.tsx`
  - `web/app/not-found.tsx`
  - new `web/components/marketing-shell.tsx`
- **Does:** LD-1 to LD-11, AG-1, XP-3.
- **Depends on:** WP0.
- **Note:** `shapes.tsx` is also imported by `/start`. WP2 removes that usage, and WP7 may delete the file only after WP2 lands.

### WP8 Markets

- **Owns:**
  - `web/app/(app)/markets/page.tsx`
  - `web/app/(app)/markets/[ticker]/` (all files)
  - `web/components/markets/market-table.tsx`
  - `web/components/markets/stock-detail.tsx`
  - `web/components/markets/detail-skeleton.tsx`
  - `web/components/markets/bits.tsx`
  - `web/components/markets/format.ts`
  - `web/components/markets/buy-panel.tsx`
- **Does:** MK-1 to MK-7.
- **Depends on:** WP0.

### WP9 Research and themes

- **Owns:**
  - `web/app/(app)/research/` (all files)
  - `web/app/(app)/themes/page.tsx`
  - `web/components/research/asset-research.tsx`
  - `web/components/research/weekly-report.tsx`
  - `web/components/research/bits.tsx`
  - `web/components/research/plans-page.tsx`
  - `web/components/research/portfolio-page.tsx`
  - `web/components/research/portfolio-analysis.tsx`
  - `web/components/research/review-page.tsx`
- **Does:** RS-1 to RS-6.
- **Depends on:** WP0.

### WP10 Gamification and gifts

- **Owns:**
  - `web/components/fx/game-ui.tsx`
  - `web/components/fx/confetti.ts`
  - `web/lib/game.ts`
  - `web/app/(app)/gifts/` (all files)
  - `web/components/gifts/gift-box.tsx`
  - `web/components/gifts/gift-burst.tsx`
  - `web/components/gifts/gift-waiting.tsx`
  - `web/components/gifts/send-gift.tsx`
- **Does:**
  - XP-1, XP-2, GF-1 (the JS part).
  - A compact one-row `ProgressSummary` export in `game-ui.tsx` for WP4 to use.
  - Level titles, only once the owner decides (section 10).
- **Depends on:** WP0. WP4 uses `ProgressSummary` after WP10 lands. Until then, WP4 only moves the existing card.

### File ownership check

Every path above appears in exactly one package. Files not listed (for example `web/app/admin/*`, `web/components/chat/*` other than `chat-dock.tsx`, and `web/lib/*` other than the three named) need no change from this audit.

---

## 9. Quick wins (half a day, inside the packages above)

1. Default the pay split to 0% and remove the hints (PY-1, WP3).
2. Correct the routing claim on the landing (LD-1, WP7).
3. Show "Test deployment" instead of "Real" on testnet (BR-1, WP5 and WP6).
4. Fix the clipped Connect button on `/start` (ON-1, WP2).
5. Make "Start a SIP" the primary action on Portfolio, and show Repay only with a loan (DB-1, WP4).
6. Add Sell to the navigation (SH-1, WP1).
7. Remove all floating shapes and the hero pill badge (LD-2, LD-3, WP7).
8. Remove the shadow from secondary buttons and default Cards (UI-1, UI-2, WP0).

---

## 10. Decisions for the owner

These touch product identity or fixed rules, so they are not decided here:

1. **Level titles.** Keep "Rookie ... Legend", or use plain "Level 1 to 7", or calmer names such as "Starter, Regular, Steady, Committed, Long term, Veteran". XP itself stays (CLAUDE.md).
2. **"Made ez" in headlines.** The promise is fixed in CLAUDE.md. This audit keeps it on the hero and nowhere else.
3. **Commit pattern** (SL-1). Review-then-confirm for every money action, or an inline summary plus one button for every money action.
4. **The "Real assets" theme with gold** (RS-5).
5. **KYB for businesses.** Not recommended in onboarding (6.2) unless there is a legal reason. If it is added, it is its own step.
6. **Dark-mode edges** (DA-1). DESIGN.md says outlines are black in both themes, but black edges fail 3:1 on the cobalt-night surfaces. The proposal keeps black hard shadows and uses a light cobalt edge in dark mode only. The alternative is a lighter dark surface, which changes the whole "cobalt night" look.

---

## Appendix: counts (working tree, `web/app` and `web/components`, `.tsx` files)

| Measure | Count |
|---|---|
| `border-2 border-outline` | 195 |
| `shadow-hard-1` / `-2` / `-3` / `shadow-card` in page files | 44 / 25 / 13 / 9 |
| `font-display` | 56 |
| `bg-brand` fills | 63 |
| Distinct `text-[Npx]` sizes | 25 (top: 13px x291, 12px x48, 14px x35, 11.5px x34, 11px x32, 12.5px x30) |
| Distinct `rounded-[Npx]` radii | 18 (top: 12px x62, 14px x56, 10px x39, 18px x29, 16px x21) |
| `fx-enter` / `fx-reveal` / `fx-shake` / `fx-pop` / `fx-loop` | 26 / 14 / 12 / 6 / 3 |
| Floating `<Shape>` instances | 13 (hero 5, sections 6, `/start` 2) |
| Uppercase text classes | 1 |
| Em dashes in UI copy | 0 found |
| Emoji in UI | 0 found |
