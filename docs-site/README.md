# SaveEZ docs site

A standalone static documentation site for SaveEZ: every feature explained in plain words first, then in depth, with flow diagrams. Plain HTML, CSS and a little JavaScript. No dependencies, no build tools beyond Node, and nothing shared with the web app in `web/` apart from the built copy it serves.

## View it

Open `docs-site/index.html` in a browser. It works straight from the file, or from any static server:

    python -m http.server 4377 --directory docs-site

Then open http://localhost:4377.

## Change it

The pages live in `docs-site/src/pages/`, one file per page, in sidebar order by file name. Each file is one `<article class="page">` with an `id`, a `data-title` and a `data-section` (the sidebar group). After editing, rebuild (PowerShell, from the project folder):

    node docs-site/build.mjs

That writes `docs-site/index.html` and the copy the web app serves at `/guide` (`web/public/guide/`). Commit the page source and both rebuilt copies.

Keep page ids and these headings stable, because the app links to them (`web/lib/guide.ts` and the aliases in `assets/site.js`): `intro`, `payday`, `invest` (heading "Themes"), `vault`, `borrow` (heading "The emergency rule"), `private-pay`, `security`, `contracts`, `faq`, `getting-started` (heading "Local fork tools"). The app still links to the old heading id `getting-started-testnet-tools`; `assets/site.js` maps it to `getting-started-local-fork-tools`.

What the build does:

- Puts the pages into one page with the sidebar, search, "On this page" and the theme toggle.
- Fills the address, market, asset and fee tables from the Robinhood Chain deployment record, read only: `deployments/robinhood.json` at the repository root when it exists (written by a broadcast of `script/DeployRobinhood.s.sol`), otherwise `web/lib/deployments/robinhood.json`. `deployments/robinhood.template.json` is never read. Asset names and kinds come from `docs/robinhood-assets.json`. Until the SaveEZ contracts are deployed, their rows say "Not deployed yet"; the token, feed, pool and Morpho market addresses are real. An asset counts as borrowable when it has a Morpho market id in the record. Placeholders look like `<!--@markets-->` (`assets`, `core`, `external`, `markets`, `fees`, `counts`, `borrowableList`, `investOnlyList`).
- Shows "Not deployed yet" in the top bar until the record has Payroll, SipRouter and VaultFactory addresses, then "Robinhood Chain".
- `{{APP}}` becomes the app's address. `APP_URL` in `build.mjs` is the live domain (`https://saveez.app`). In the copy served by the app it becomes the app's own origin.
- Fails if any page contains an em dash or an en dash.
- Writes CRLF line endings.
- For the app copy, links assets from `/guide/assets/` and leaves out Google Fonts, because the app's security headers only allow fonts from its own origin. The CSS falls back to heavy system faces (Arial Black, Segoe UI Black) for headings there.

`node docs-site/build.mjs --fragment <folder>` also writes a body-only copy plus the assets into that folder, for hosts that add their own document skeleton.

## How it is put together

- `assets/site.css`: the "Neon Block" theme from `docs/DESIGN.md`. Chartreuse `#d4ff1f` fills with black text, black 2px outlines, hard offset shadows, cobalt `#1f3bff` links and accents, and a "cobalt night" dark mode (`#08104a`). Headings in Dela Gothic One, body in Public Sans.
- `assets/site.js`: hash routing (one page shown at a time, `#borrow` and heading links such as `#borrow-the-emergency-rule`), the "On this page" list, search over page titles and headings (press `/` or Ctrl+K), the mobile menu and the theme toggle.
- Diagrams are inline SVG drawn with theme colours, so they work in both themes and need no library. On phones they scroll sideways instead of shrinking.

## Writing rules

- Each feature page starts with an "In plain words" box (`{{PLAIN}}`), then "How it works", a diagram where it helps, then edge cases and limits.
- Be honest about status. SaveEZ is live on Robinhood Chain mainnet (chain id 4663) since 3 December 2026, and nothing is mocked there; a test version with test money runs on Robinhood Chain testnet (chain id 46630) at testnet.saveez.app. Label anything new, switched off or not built, and say plainly that the contracts are not independently audited until that changes.
- Friendly, plain, sentence case. No em dashes, no hype words. Say USDG, not another stablecoin. This is not an official Robinhood site; do not use Robinhood's logos.
