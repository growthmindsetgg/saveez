# SaveEZ web: accessibility, performance and UX-polish audit

Date: 2026-11-29. Build: production `next start` on http://localhost:3100 (Base Sepolia). Read-only audit: no source files were changed.

## Method and how to read this

- **Pages:** `/`, `/start`, `/agents`, `/markets`, `/markets/AAPL`, `/dashboard?view=<sample wallet>` (read-only demo), `/invest`, `/borrow`, `/pay`, `/gifts`, `/research` (plus `/research/mAAPL`), `/themes`, `/risk`, `/employer` and `/docs` (redirects 307 to `/guide/index.html`). The phone menu sheet and the "Ask" chat dock were opened at 375px in both themes.
- **Viewports:** 1366x850 and 375x812, each in light and dark (`prefers-color-scheme` emulation).
- **Contrast:** an injected script read every visible text node's computed `color` and composited the real background stack. Entrance animations were force-finished first (`document.getAnimations().finish()`), so fade-ins don't produce false failures. Hits on segmented-control thumbs (absolutely positioned siblings) were checked by hand and dropped.
- **Focus:** real keyboard Tab presses on `/` (65 stops, dark theme), logging `document.activeElement`, `:focus-visible` and the computed outline. The ring colour was compared with the background behind it.
- **Sizes:** curl with `Accept-Encoding: br, gzip`. The local server answers with **gzip**, so all "gz" figures are gzip. Production hosting will likely serve brotli, roughly 15-20% smaller.
- **Tags:** each finding is marked **[measured]** (seen in the running build) or **[source]** (read from code, not rendered in this session, for example because it needs a connected wallet). Source lines are cited with a snippet, because the tree is being edited while the build may lag behind.

**Priority rubric**
- **P1 (must fix before launch):** a WCAG 2.1 Level A failure; an AA failure on a primary surface or primary CTA; or a Core Web Vital in the "poor" band on a page linked from the landing page.
- **P2 (should fix):** an AA failure on a secondary or latent surface; a DESIGN.md hard-rule violation; a notable performance cost; copy that confuses users.
- **P3 (nice to have):** polish, consistency, minor copy.

**Limits (not covered)**
- Wallet-connected states and real transaction flows did not render, because there was no wallet.
- No screen reader was used. Live-region findings come from reading the code.
- LCP could not be measured reliably: the browser pane was occluded, giving FCP of 2.0-3.5s against DOMContentLoaded under 0.5s on localhost. Run Lighthouse in a foreground Chrome before launch.
- Reduced motion was checked by reading the CSS, not by emulating it.

---

## P1: must fix before launch

### P1-1. Level chip and badge toast become unreadable in dark mode (1.09:1) [measured]
- **Where:** `/` (hero phone mock and "Make the habit fun" section) and `/dashboard` ("Your progress"), dark theme, both widths.
- **Evidence:** `span.grid.h-6.min-w-6` showing the level number ("3", "15") has text `rgb(212,255,31)` on `rgb(245,248,255)`, a ratio of **1.09:1** (12px/700, needs 4.5:1). The cause is `bg-ink`: `--ink` flips to near-white (#f5f8ff) in "cobalt night", while `text-brand` stays chartreuse.
- **Source:**
  - `web/components/fx/game-ui.tsx:39`: `<span className="grid h-6 min-w-6 … bg-ink px-1 font-display text-[12px] text-brand">{level}</span>`
  - The same pattern in `web/components/fx/game-ui.tsx:226` (the AchievementToasts icon tile, `bg-ink text-brand`). In dark mode the badge icon is invisible (non-text contrast 1.09:1, needs 3:1).
- **Fix:** use the fill that stays black in both themes: `bg-outline text-brand` (17:1 in both themes). Grep for any other `bg-ink` that sits under `text-brand`.

### P1-2. Twelve routes share one generic page title (WCAG 2.4.2, Level A) [measured]
- **Evidence:** `document.title` is "SaveEZ | Stock SIPs, made ez" on `/start`, `/markets/AAPL` (and any ticker), `/dashboard`, `/invest`, `/borrow`, `/pay`, `/gifts`, `/research`, `/research/[asset]`, `/themes`, `/risk` and `/employer`. Only `/`, `/markets`, `/agents` and `/docs` have their own titles. Screen-reader users, browser history and tabs can't tell the pages apart.
- **Source:** these `page.tsx` files start with `"use client"`, so they can't export `metadata`: `app/(app)/{borrow,dashboard,employer,gifts,invest,pay,risk,themes}/page.tsx` and `app/start/page.tsx`. `app/(app)/research/page.tsx` and `app/(app)/markets/[ticker]/page.tsx` export nothing. The root already defines a template, `app/layout.tsx:17` `title: { default: …, template: "%s | SaveEZ" }`.
- **Fix:** add a server `layout.tsx` beside each client page with `export const metadata = { title: "Invest" }` (and so on). For `markets/[ticker]` and `research/[asset]`, use `generateMetadata` to return `"AAPL"` or `"Apple research"`. This follows the bundled guide `node_modules/next/dist/docs/01-app/01-getting-started/14-metadata-and-og-images.md`.

### P1-3. Keyboard focus ring is invisible on three landing CTAs (1.00:1) [measured]
- **Evidence:**
  - **Dark (Tab-walked):** the closing call-to-action "Start your SIP" and "View a demo" (at y≈7488). The ring is `2px solid rgb(212,255,31)` with a 2px offset, drawn on the chartreuse band `rgb(212,255,31)`: **1.00:1**.
  - **Light (computed):** "See markets" in the "Best price" band. The ring is cobalt `#1f3bff` on a `bg-cobalt` `#1f3bff` section: **1.00:1**.
  - In both cases the button's own black edge and shadow look the same with and without focus, so nothing visibly changes on focus (WCAG 2.4.7).
  - All other 60+ stops on `/` showed a ring at 4.6:1 to 15:1.
- **Source:**
  - `web/app/globals.css:412-416`: `:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; … }`
  - `web/components/landing/sections.tsx:512`: closing CTA card `… bg-brand …`, with links at `:520` and `:523-528`.
  - `web/components/landing/sections.tsx:244` (`<Wrap … className="bg-cobalt …">`) and `:254` ("See markets").
  - `buttonClass` in `web/components/styles.ts` has no focus override.
- **Fix:** add a contextual ring on coloured bands. For example, give the band containers `[--focus:var(--outline)]`, which makes the ring black on chartreuse and on cobalt. Or add `focus-visible:outline-outline` to these three links.

### P1-4. The landing ticker moves forever with no pause control (WCAG 2.2.2, Level A) [measured + source]
- **Evidence:** the "Assets you can buy" strip runs a 38s infinite marquee. It pauses only on mouse `:hover`. Keyboard and touch users can't stop it. Reduced-motion users are covered (the animation is removed), but 2.2.2 applies to everyone else too.
- **Source:**
  - `web/components/landing/ticker.tsx:24-25`: `<section aria-label="Assets you can buy" className="fx-marquee-wrap …"><div className="fx-marquee">`
  - `web/app/globals.css:1402-1409`: `.fx-marquee { animation: fx-marquee 38s linear infinite; }` and `.fx-marquee-wrap:hover .fx-marquee { … paused }`
- **Fix:** add a visible pause/play toggle button (with `aria-pressed`) that sets `animation-play-state: paused`. Also pause on `:focus-within`. Or stop the loop after one or two passes (under 5s of motion would also pass).

### P1-5. Layout shift: `/markets/AAPL` CLS 0.54 desktop and 0.17 phone; dashboard 0.135 [measured]
- **Evidence (layout-shift entries):**
  - **`/markets/AAPL` at 1366:** one shift of **0.543** at about 1.7-3.4s. Sources are `MAIN` (724→780px tall), the header and `FOOTER.site-footer` (y 794→off-screen). The 160px loading skeleton is replaced by about 1530px of detail. A vertical scrollbar then appears and every element reflows 15px sideways, so even the header counts as moved.
  - **`/markets/AAPL` at 375:** **0.167**, with no scrollbar involved. The footer is pushed from y=676.
  - **`/dashboard?view=…`:** **0.135** at 1366 (sources: `MAIN`, the header's right cluster and the scrollbar) and **0.071** at 375. The read-only banner and chip are inserted after hydration and push `MAIN` 118→164px.
  - Pages that measured CLS 0: `/`, `/start`, `/agents`, `/research`.
- **Source:**
  - `web/components/markets/stock-detail.tsx:246`: `{isLoading && <div aria-busy="true" className="skeleton h-40 w-full rounded-[18px]" />}`
  - `web/components/shell.tsx:598-602`: the testnet and read-only banner come from the client-only `useViewer()`. The `xl:` chip is at `shell.tsx:730`.
  - `web/app/globals.css` has no `scrollbar-gutter` rule.
- **Fix:**
  1. Make the AAPL skeleton match the real layout: price-card row, issuer table and buy panel blocks with fixed heights, or give the container a `min-h` close to the loaded height.
  2. Render the read-only banner from `searchParams` on the server, or reserve its 30px line from the first paint.
  3. Add `html { scrollbar-gutter: stable; }` so the scrollbar appearing doesn't shift the layout on Windows and Linux desktops.

---

## P2: should fix

1. **Transaction status is not in a persistent live region [source].**
   - **Evidence:** `TxStatus` returns `null` when idle, then mounts a new `<p role="status">` once busy. React updates that same `<p>` in place for busy→done, so that change will likely be announced. But the first idle→busy mount ("Approve…. Confirm in your wallet.") is often not announced: VoiceOver ignores live regions that arrive already filled. And busy→error swaps `role` from `status` to `alert` on the same node, which screen readers handle unreliably. Used in 14 places. DESIGN.md requires aria-live on transaction status.
   - **Source:** `web/components/ui.tsx:873-902`.
   - **Fix:** always render a wrapper `<div aria-live="polite" aria-atomic="true">` (and a separate always-present `role="alert"` container for errors), and swap only the content inside them.
2. **The landing page ships the whole wallet stack; about 400KB gz of JS+CSS on every page [measured].**
   - **Evidence:**
     - `/` loads 23 JS/CSS files totalling 404KB gz, then 6 more chunks after hydration (38 requests, about 1.9MB of decoded JS+CSS).
     - App pages load 25-27 files totalling 473-494KB gz.
     - The landing page includes wagmi, viem and connector code, plus the secp256k1 crypto chunk (`19lcxmzkvxj5s.js`, 43KB gz).
     - Largest chunks: `0eq2qk_4dpflg.js` 72KB gz / 223KB raw (react-dom); `36ujbzq41ifta.js` 66KB gz / 215KB raw (lazy, zod-heavy, 387 zod references); `2t8z2xkwikr17.js` 45KB gz / 165KB raw.
     - CSS: two files of 95KB and 78KB raw (33KB and 15KB gz).
   - **Source:** `web/app/layout.tsx` wraps every route, including the marketing pages, in `<Providers>` (wagmi/react-query).
   - **Fix:**
     - Move `Providers` into `app/(app)/layout.tsx`. Give `/` and `/agents` a light provider tree, or load the wallet providers dynamically when a connect button is first used.
     - Check why zod is pulled into a client chunk on `/`.
     - Split the 78KB stylesheet, which looks like route-specific CSS loaded globally.
3. **Skeleton shimmer breaks the motion rules and is silent to screen readers [source + measured].**
   - **Evidence:** it animates `background-position` (not composite-only), has no `prefers-reduced-motion` fallback, and the skeleton blocks have no accessible text. `aria-busy` sits on an empty div, so screen-reader users hear nothing while data loads (seen on `/markets`, `/markets/AAPL` and the dashboard).
   - **Source:** `web/app/globals.css:466-472` (`.skeleton { … animation: var(--animate-shimmer); }`), `web/components/ui.tsx:977-978`.
   - **Fix:** under `@media (prefers-reduced-motion: reduce)`, set `.skeleton { animation: none; }`, or use an opacity pulse instead. Add visually hidden "Loading market data…" text inside a polite live region.
4. **The global focus rule changes element shape [source].**
   - **Evidence:** focusing a 12px-radius button, a 14px card or a round avatar reshapes it to 8px corners.
   - **Source:** `web/app/globals.css:415`: `border-radius: 0.5rem` inside `:focus-visible { … }`.
   - **Fix:** remove `border-radius` from the rule. Outlines already follow the element's own radius in current browsers.
5. **The 404 page is the unbranded Next.js default [measured].**
   - **Evidence:** `/nope` returns 404 "This page could not be found." on a black background. The only link is the skip link, with no way home, and its `#main` target doesn't exist on this page. `/markets/ZZZZ` and `/research/nope` return 200 with in-page messages.
   - **Source:** `web/app/` has no `not-found.tsx` and no `error.tsx`.
   - **Fix:** add a branded `app/not-found.tsx` (links to home, markets and dashboard) and an `app/error.tsx` with a retry button and copy that says what to do.
6. **Developer copy and mainnet wording on a testnet build, `/markets/AAPL` [measured].**
   - **Evidence:** router rows show "LI.FI / 0x / 1inch: Needs key. Set an API key to compare." The page also says "Live mainnet prices. Buying here needs SaveEZ on Base mainnet." while the header says "Base Sepolia · Testnet".
   - **Fix:** hide routers that are not configured. Reword to something like "Prices from Base. Buying here opens when SaveEZ launches on Base; on the test network use Invest."
7. **Low-contrast "faint" text and placeholders [source].** `--faint` is #a6aa98 on white (**2.38:1**) and #5d68a8 on #0f1a63 (**2.97:1**).
   - Placeholders: `web/components/gifts/send-gift.tsx:41` (`placeholder:text-faint`), and `web/components/collateral-basket.tsx:486`, `:605` and `:715`. The 32px amount placeholders need 3:1; the 14-16px one needs 4.5:1.
   - Body text, latent (not rendered in this session): `web/components/research/asset-research.tsx:130` (`text-xs text-faint` "Confirmed {time}") and `web/components/ui.tsx:947` (`text-xs text-faint` "to").
   - **Fix:** use `text-muted` (7.09:1 light, 6.48:1 dark on popover). Keep `faint` for decoration only, as the globals.css header already says.
8. **Chat dock empty-state descriptions at 3.81:1 in light [measured].**
   - **Evidence:** `li > p.text-muted` ("Buy once or on a schedule", 12px) sits inside a card at `opacity-80` when no wallet is connected, giving 3.81:1 on sunken (needs 4.5:1). The disabled chips (`opacity: 0.6`) are exempt as disabled controls, but they look broken.
   - **Source:** `web/components/chat/empty-state.tsx:119` (`${locked ? "opacity-80" : ""}`).
   - **Fix:** don't dim the description text. Show the locked state with an icon or a "Connect to use" label instead of opacity.
9. **Phone targets under DESIGN.md's 44px rule [measured at 375px].** WCAG 2.1 AA has no target-size criterion, so these are DESIGN.md violations.
   - Header logo link is 120x24 on every app page.
   - `/research`: 23 "Data" `<summary>` toggles at 103-111x32, and asset links at 72-141x20.
   - `/invest`: 8 chart-range radios at 37x44, and asset chips at 60-90x40.
   - `/markets/AAPL`: contract-address links at 79-81x17, and the "Markets" breadcrumb at 48x16.
   - `/dashboard`: "Set a plan" (58x16) and "Repay" (36x16) links.
   - Infotip buttons are fine: they are 24px but get a 44px hit area under `pointer: coarse` (`globals.css:538-544`). The `.hit` class gives 44px (`globals.css:634-643`).
   - **Fix:** apply the existing `hit` class to these links and summaries, and use `min-h-11` on the chips.

## P3: nice to have

1. **`/borrow` h1 accessible name is "USDCYour vault"** (no separator) [measured]. Source: `app/(app)/borrow/page.tsx:75`. The visual divider is an `aria-hidden` span. Add `<span className="sr-only">, </span>` or write "USDC against your vault".
2. **`/themes` h1 reads "Research"**, the same as `/research` [measured]. Source: `app/(app)/themes/page.tsx:549` (`<PageHeader title="Research" …>`). Use "My themes".
3. **Not-found and invalid-input states.**
   - `/markets/ZZZZ` shows "No tokenized ZZZZ found on Base." with a "Try again" button, which can't help [measured]. Offer "See all markets" instead.
   - `/dashboard?view=0x123` (an invalid address) silently falls back to the connect-wallet state [measured]. Say "That address isn't valid."
4. **Unexplained jargon:** "mAAPL", "Test token, stands in for AAPLc", "Health 4.61 / Liquidation at 1.00", "ERC-4626 wrapper", "Route: KyberSwap" [measured]. "Test token, stands in for AAPLc" is also truncated at 375px (`span.truncate`, 180>139px) on `/invest` and `/borrow`. Add infotips, or plain words like "Apple (test token)".
5. **The read-only demo dashboard still shows Buy, Repay and Borrow actions**, plus an "Your account: Sign-in is not available right now" card. This happens because `session.configured` is false in this build (`app/(app)/dashboard/page.tsx:137-141`). Hide the account card and the action buttons in read-only view.
6. **Sticky header takes 118px of an 812px phone screen (15%)** [measured]. Consider collapsing the second row on scroll.
7. **Geist Mono is preloaded on every page** (one of the 3 preloaded fonts, which total 63KB) but only used for addresses and code [source `app/layout.tsx:10`]. Set `preload: false` on it.
8. **DESIGN.md drift [source].**
   - Card radii above 18px: `sections.tsx:512` (24px), `:152`, `:187` and `:259` (20px), `phone-mock.tsx:21` (38px, acceptable for a device mock).
   - Raw hex `bg-[#ff7a1a]` in `game-ui.tsx:80` (add a token).
   - Glassmorphism `.glass` (`backdrop-filter: blur`) on the borrow action bar, `collateral-basket.tsx:848`.
   - The arbitrary classes `animate-[var(--animate-pop)]` (7 uses, including `TxStatus`) bypass the reduced-motion override list, which only targets `.animate-pop`. The motion is small, but add the selector or use `motion-safe:`.
9. **Docs:** heading jumps h2→h4 at `public/guide/index.html:61` ("Anyone who wants to invest a little, often"). Also, `/guide/assets/site.css?v=…` and `site.js` are served with `Cache-Control: max-age=0` even though they are versioned. Make them immutable.
10. **Dashboard makes 35 RPC calls to sepolia.base.org on load** [measured]. Batch them via multicall or wagmi `batch: { multicall: true }`.
11. **`X-Powered-By: Next.js` header** [measured]. Set `poweredByHeader: false`.
12. **Console:** no errors on any page. Repeated "Canvas2D: Multiple readback operations using getImageData…" warnings come from a dependency: there is no `getImageData` call in `web/` source.
13. **Hero LCP:** the hero lettering is `aria-hidden` block type that enters from `opacity: 0` (`fx-enter`), so the LCP candidate falls back to the logo text. Check it in Lighthouse. If LCP is late, start the hero heading visible.

## What passed

- `lang="en"` on every page.
- A skip link is the first Tab stop on every page and targets an existing `#main`.
- Exactly one `<main>` per page.
- No positive `tabindex`.
- No unnamed buttons or links, and no unlabeled inputs.
- No `<img>` without `alt`. Decorative SVGs are `aria-hidden`.
- Landing h1 has correct sr-only text plus `aria-hidden` lettering.
- **No horizontal overflow at 375px on any page** in either theme (`scrollWidth` equals `innerWidth` on all 15 pages).
- Body, muted, links, badges and disabled states pass AA in both themes. Muted on canvas is 6.49:1 (light) and 8.51:1 (dark); disabled buttons use muted.
- Inputs are 16px on phones (`text-base sm:text-sm`) and amounts use `inputMode="decimal"`.
- Input focus rings are drawn on the shell via `focus-within`.
- Dialogs: the phone menu is a native `<dialog>`. The chat dock has `role="dialog" aria-modal`, a Tab trap and Escape.
- Every `fx-*` class has a reduced-motion fallback.
- No em dashes in rendered copy or in source strings.
- All internal links return 200: 40 hrefs from server-rendered HTML plus the live nav on `/`, `/dashboard` and `/docs`. `/docs` returns 307 to `/guide/index.html`. All landing and guide `#anchors` exist.
- No third-party scripts on load.
- Fonts are self-hosted via next/font with preload and swap.
- Server response (TTFB) is 11-113ms.
- Long tasks: at most one per page, ≤100ms.

## Performance snapshot

| Page | HTML gz / raw | JS+CSS files, gz | CLS (1366 / 375) | Notes |
|---|---|---|---|---|
| `/` | 30.9KB / 205KB | 23 files, 404KB (+6 lazy) | 0 / 0 | wallet stack on landing; 1 long task, 100ms |
| `/start` | 7.0KB / 30KB | 23, 404KB | 0 / – | |
| `/agents` | 34.4KB / 208KB | 22, 401KB | 0 / – | |
| `/markets` | 8.7KB / 42KB | 25, 473KB | – | rows load client-side behind a skeleton |
| `/markets/AAPL` | 9.0KB / 42KB | 25, 476KB | **0.543 / 0.167** | P1-5 |
| `/dashboard?view=` | 9.5KB / 50KB | 27, 494KB | **0.135 / 0.071** | 35 RPC fetches |
| `/invest` | 11.4KB / 60KB | 25, 478KB | – | |
| `/borrow` | 9.8KB / 48KB | 25, 479KB | – | |
| `/pay` | 8.4KB / 42KB | 26, 484KB | – | |
| `/gifts` | 8.6KB / 41KB | 25, 477KB | – | |
| `/research` | 8.5KB / 41KB | 25, 482KB | 0 / – | 1,363 DOM nodes |
| `/themes` | 15.6KB / 97KB | 26, 494KB | – | |
| `/risk` | 12.7KB / 69KB | 25, 475KB | – | |
| `/employer` | 10.5KB / 54KB | 26, 481KB | – | |
| `/docs` (guide) | 62–67KB / 229KB | 0 (6KB CSS, 15KB JS) | – | static, single page |

"–" means not measured. Fonts: 3 preloaded woff2 files, 63KB in total.

## Scorecard per page

Good = no AA issues found; Fair = minor issues; Needs work = has a P1.

| Page | A11y | Perf | UX polish | Main items |
|---|---|---|---|---|
| `/` landing | Needs work | Fair | Good | P1-1 (dark level chip), P1-3 (3 CTA focus rings), P1-4 (marquee), P2-2 (wallet JS) |
| `/start` | Fair | Fair | Good | P1-2 (title) |
| `/agents` | Good | Fair | Fair | mainnet/testnet wording is dense but accurate |
| `/markets` | Good | Fair | Good | skeleton is silent to screen readers (P2-3) |
| `/markets/AAPL` | Fair | Needs work | Fair | P1-2, P1-5 (CLS 0.54), P2-6 (dev copy), P2-9 (17px address links) |
| `/dashboard` (demo) | Needs work | Fair | Fair | P1-1, P1-2, P1-5 (0.135), P3-5 (read-only CTAs), 35 RPCs |
| `/invest` | Fair | Fair | Good | P1-2, P2-1 (TxStatus), 37px range radios |
| `/borrow` | Fair | Fair | Fair | P1-2, P3-1 (h1 name), faint placeholders, `.glass` bar |
| `/pay` | Fair | Fair | Good | P1-2. Disconnected empty states read well |
| `/gifts` | Fair | Fair | Good | P1-2, faint placeholders in send form (source) |
| `/research` | Fair | Fair | Good | P1-2, 32px "Data" toggles, 20px asset links |
| `/themes` | Fair | Fair | Fair | P1-2, h1 "Research" (P3-2) |
| `/risk` | Fair | Fair | Good | P1-2 |
| `/employer` | Fair | Fair | Good | P1-2 |
| `/docs` | Good | Good | Good | h2→h4 skip, assets not cached (P3-9) |
| Chat dock / phone menu | Fair | – | Good | dimmed empty-state text 3.81:1 (P2-8). Menu passes |

---

## Fix status

Updated 2026-11-29. These are source fixes only. Nothing has been re-measured in a production build yet, so check CLS, titles and focus rings with `next build` + `next start`.

**Checks run:**
- `npx tsc --noEmit`: no errors in the files below. Errors remain from parallel work in `app/(app)/invest/page.tsx`, `app/api/keeper/register/route.ts`, `lib/actions*`, `lib/chat/*` and `lib/server/agent/*`.
- `npx eslint` on every changed file: clean.
- `npm test`: 719 pass, 12 fail. All failures are in `lib/actions`, `lib/chat` and `lib/server/agent`, none in the files below.

### P1

**P1-1. Level chip and badge toast: fixed**
- `components/fx/game-ui.tsx`: the `LevelChip` number and the `AchievementToasts` icon tile now use `bg-outline text-brand`. That fill is black in both themes (17:1).
- There is no other `bg-ink` under `text-brand` in the codebase.

**P1-2. Page titles: fixed**
- New server `layout.tsx` files that only set `metadata.title`:

  | Route | Title |
  |---|---|
  | `/start` | Get started |
  | `/dashboard` | Portfolio |
  | `/invest` | Invest |
  | `/borrow` | Borrow |
  | `/pay` | Payday |
  | `/gifts` | Gifts |
  | `/research` | Research |
  | `/research/plans` | Research plans |
  | `/research/portfolio` | Portfolio check |
  | `/research/review` | Research review |
  | `/themes` | My themes |
  | `/risk` | Risk |
  | `/employer` | Payroll |
  | `/demo` | Testnet tools |

- `markets/[ticker]/layout.tsx` and `research/[asset]/layout.tsx` use `generateMetadata`. They return "AAPL", "Apple research" or "Research not available".
- `/markets` already had its own title, so it gets no layout.
- The root template adds "| SaveEZ".
- **Build check needed:** with `cacheComponents` on, the two dynamic titles depend on `params`. Both pages already defer that part inside Suspense, so they should prerender cleanly, but confirm with a build.

**P1-3. Focus rings on coloured bands: fixed**
- `globals.css` adds two classes:
  - `.focus-on-brand`: the ring is `--outline`, black on chartreuse (17:1).
  - `.focus-on-cobalt`: the ring is `--on-cobalt`, white.
- **Change from the suggested fix:** black on light cobalt is only 2.93:1 and blends into the button's black shadow. So the cobalt band uses white instead (6.71:1 light, 5.30:1 dark).
- Applied to:
  - the closing CTA card;
  - the "Best price" text column only, not the whole band, so the white sample card keeps the normal ring;
  - the ticker band;
  - the new 404 panel.

**P1-4. Ticker: fixed**
- `components/landing/marquee.tsx` (new, client) wraps the server-rendered strip.
- It adds a 44px pause/play button with `aria-pressed` and a fixed label, "Pause the moving list".
- The button sits in its own cell, outside the moving track and outside the `aria-hidden` copy. So pressing Play resumes the strip even while the button is hovered or focused.
- CSS pauses the strip on `:hover`, on `:focus-within` and when `[data-paused]` is set.
- Reduced motion: there is no animation (as before), the button is hidden and the duplicate list is removed.

**P1-5. Layout shift: partly fixed**
- Fixed: the scrollbar and the read-only banner. The markets detail page is left to its owner (see the notes for other owners).
- **Scrollbar:** added `html { scrollbar-gutter: stable; }`.
- **Read-only banner (`components/shell.tsx`):**
  - Rendering it on the server is not possible from the shell. The `?view=` address is read in an effect after hydration, the pages are prerendered, and layouts get no `searchParams`.
  - Reserving a line would leave an empty band on every mainnet page. At 375px the strip wraps to about 46px anyway.
  - Instead, the full-width strip now depends only on build-time values. It shows only before the contracts are live (testnet, or "launching soon"), so it is either in the first paint or not there at all.
  - The read-only state moves into header space that is already sized:
    - xl: a "Viewing 0x… (read-only)" chip;
    - lg: a "Read-only" chip;
    - phone: "Read-only" text.
  - Each of these is the first item of a right-aligned group, so nothing next to it moves when it appears.
  - The header nav no longer switches from the full list to the Personal list once `?view=` is read. That switch made the nav jump too. Read-only visitors now see the same full list as any visitor without a wallet.
  - **Tradeoff:** a read-only visitor on a deployed network no longer sees the amber full-width strip. The testnet warning stays in the network chip, and the read-only state stays in the header and the menu.

### P2

**P2-1. TxStatus live region: fixed**
- `components/ui.tsx`: each `TxStatus` has two live regions. A polite one carries progress and success; a `role="alert"` one carries errors.
- Both stay mounted, and only their text changes.
- They stay where `TxStatus` is rendered, so one inside the chat dock (`aria-modal`) or a `<dialog>` is still announced. Portalling them to `<body>` was rejected for that reason.
- They are visually hidden and absolutely positioned, so they add no box and no flex or grid gap.
- None of the 14 call sites has `TxStatus` as the last child of a `space-y` or `divide-*` container, so no sibling margins change either. Keep it that way, or wrap `TxStatus` in a `<div>`.
- The visible box no longer has a role, so nothing is read twice.
- **Markets owner:** `components/markets/buy-panel.tsx:146` wraps `TxStatus` in its own `<div aria-live="polite">`. Remove that wrapper; otherwise the visible text is announced twice.

**P2-2. Wallet JS on the landing page: not in scope**
- `app/layout.tsx` and `Providers` belong to another engineer.

**P2-3. Skeleton: fixed in shared code (owner follow-ups noted)**
- `.skeleton` is now an opacity pulse (composite-only) with an opaque fill. It stops under reduced motion.
- `Skeleton` takes an optional `label`, rendered as `role="status"` with sr-only text. Give it to one skeleton per loading group.
- The label puts the loading state in the accessibility tree. It is not reliably announced, because the status mounts already filled.
- For a guaranteed announcement, the page can keep its own live region mounted and set "Loading…" in it.
- The `Money` placeholder no longer reads "0" to screen readers. It is `aria-hidden`, with sr-only "Loading" next to it.

**P2-4. Focus rule changes shape: fixed**
- Removed `border-radius` from the global `:focus-visible` rule.
- The FAQ `summary` radius now matches its card (14px), so its ring follows the card.

**P2-5. 404 page: fixed (`error.tsx` not done)**
- New `app/not-found.tsx`, titled "Page not found". It has:
  - its own header with the logo;
  - `<main id="main">`, so the skip link works;
  - a cobalt panel with the "404" block lettering and plain copy;
  - links to Home, Markets and Portfolio.
- `app/error.tsx` was not on my file list.

**P2-6. Developer and mainnet copy: not in scope**
- It lives in `components/markets/**`.

**P2-7. Faint text: fixed via the token**
- `--faint` is raised to #676b5a (light) and #939ed9 (dark) in all three theme blocks.
- So every existing `text-faint` and `placeholder:text-faint` now passes 4.5:1. They are in `send-gift.tsx`, `collateral-basket.tsx` and `asset-research.tsx`.
- New ratios:
  - Light: 5.49 on surface, 5.03 on canvas, 4.56 on sunken.
  - Dark: 6.03 on surface, 5.23 on popover, 6.87 on canvas, 6.45 on sunken.
- The token comment no longer says "decorative only".
- `BeforeAfter`'s arrow is now `aria-hidden` and `text-muted`, with sr-only "to".

**P2-8. Chat empty state: fixed**
- `components/chat/empty-state.tsx`: locked tiles are no longer dimmed.
- Each locked tile shows a lock icon and says "Connect to use", "Sign in to use" or "Not available".
- The disabled chips keep the shared disabled style.

**P2-9. Phone tap targets: fixed where shared**
- `Logo` gets the `hit` class: a 44px touch area without making the header or footer taller.
- `TextLink` ("Set a plan", "Repay") and `AddressLink` (contract addresses) get `hit` too.
- `Chip size="sm"` is 44px on phones (was 40px).
- The rest are listed in the notes for other owners.

### P3 done in my files

- P3-8:
  - `#ff7a1a` is now the `--flame` token (`bg-flame`).
  - Landing card radii are 18px (were 20px and 24px).
  - The reduced-motion override now also covers the arbitrary classes `animate-[var(--animate-pop)]` and `animate-[var(--animate-rise)]`, which are used across the app.
  - `TxStatus` and the account menu now use the `animate-pop` class.
- Not done, because they belong to other owners:
  - P3-1 and P3-2 (h1 text in the `borrow` and `themes` pages);
  - P3-3 to P3-5;
  - P3-7 (font preload in `app/layout.tsx`);
  - the `.glass` bar in `collateral-basket.tsx`;
  - P3-9 to P3-12.
- Skipped although in my files, because they are not cheap:
  - P3-6 (collapse the phone header's second row on scroll, in `shell.tsx`). This needs a design decision and scroll-linked behaviour.
  - P3-13 (start the hero lettering visible, in `hero.tsx`). Measure LCP in Lighthouse first.

### Notes for other owners

**Markets** (`components/markets/stock-detail.tsx:246`, `market-table.tsx:99`, `app/(app)/markets/[ticker]/page.tsx:22`)
- The 160px `skeleton h-40` causes the 0.54 CLS. Replace it with blocks shaped like the loaded page (the price-card row, the issuer table and the buy panel) with fixed heights. Or give the container a `min-h` close to the loaded height, about 1500px on desktop.
- Replace the empty `aria-busy` divs with `<Skeleton label="Loading market data" … />` on one block per group.
- Add `hit` to the breadcrumb and the contract links.
- Hide routers that are not configured, and reword the mainnet copy (P2-6).

**Research** (`app/(app)/research/[asset]/page.tsx:34`)
- Same skeleton note as Markets.
- The "Data" `<summary>` toggles and the asset links need `hit` or `min-h-11`.

**Dashboard** (`app/(app)/dashboard/page.tsx:488` and `:594`)
- Add a label to one skeleton per group.
- Hide the action buttons and the account card in read-only view (P3-5).

**Invest / price chart**
- The compact range radios are 37px wide at 375px. Show fewer options, or use two rows, on phones.

**Root layout**
- Move `Providers` off the marketing pages (P2-2).
- Set `preload: false` on Geist Mono (P3-7).
- Add `app/error.tsx` with a retry button.

**Shell: still open**
- `WrongModeNotice` still appears after hydration when a connected wallet opens a page from the other interface. It is a smaller shift and affects connected users only.
