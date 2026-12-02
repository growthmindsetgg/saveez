// Builds the SaveEZ docs site from src/pages/*.html into one static index.html.
//
//   node docs-site/build.mjs                     writes docs-site/index.html and the copy the web app
//                                                serves at /guide (web/public/guide)
//   node docs-site/build.mjs --fragment <dir>     also writes a body-only copy (no doctype, html,
//                                                head or body tags) plus assets into <dir>, for
//                                                hosts that add their own document skeleton
//
// No dependencies. SaveEZ runs on Robinhood Chain (chain id 4663) only; there is no hosted test
// network. Addresses are read (read only) from the Robinhood Chain deployment record:
// deployments/robinhood.json at the repository root when it exists (written by a broadcast of
// script/DeployRobinhood.s.sol), otherwise web/lib/deployments/robinhood.json (the copy the app uses).
// deployments/robinhood.template.json is never read. Asset names and kinds come from
// docs/robinhood-assets.json. Before the deployment the SaveEZ contract addresses are empty and the
// tables say "Not deployed yet". The build fails on em or en dashes.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const pagesDir = join(here, "src", "pages");
const deploymentFile = [join(repo, "deployments", "robinhood.json"), join(repo, "web", "lib", "deployments", "robinhood.json")].find((f) => existsSync(f));
if (!deploymentFile) throw new Error("no Robinhood Chain deployment record found: expected deployments/robinhood.json or web/lib/deployments/robinhood.json");
const deployment = JSON.parse(readFileSync(deploymentFile, "utf8"));
if (deployment.chainId !== 4663) throw new Error(`${deploymentFile}: chainId ${deployment.chainId}, expected 4663 (Robinhood Chain)`);
const assetInfo = new Map(JSON.parse(readFileSync(join(repo, "docs", "robinhood-assets.json"), "utf8")).assets.map((a) => [a.symbol, a]));

// The public address of the app. "https://saveez.app" is a placeholder: change it here to the real
// domain before publishing, then rebuild. The copy served by the app itself links to its own origin.
const APP_URL = "https://saveez.app";
// Robinhood Chain's official block explorer (Blockscout).
const SCAN = "https://robinhoodchain.blockscout.com/address/";

// ---------- Generated tables ----------
const ZERO = "0x0000000000000000000000000000000000000000";
const ZERO32 = "0x" + "0".repeat(64);
const isAddr = (a) => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a) && a !== ZERO;
const NOT_DEPLOYED = '<span class="pill plan">Not deployed yet</span>';
const addr = (a) => (isAddr(a) ? `<a class="addr" href="${SCAN}${a}" rel="noopener" target="_blank">${a}</a>` : NOT_DEPLOYED);
const pct = (wad) => `${(Number(BigInt(wad) / 10n ** 13n) / 1000).toString()}%`;
const table = (head, rows, numCols = []) =>
  `<div class="table-wrap"><table><thead><tr>${head
    .map((h, i) => `<th${numCols.includes(i) ? ' class="num"' : ""}>${h}</th>`)
    .join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c, i) => `<td${numCols.includes(i) ? ' class="num"' : ""}>${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table></div>`;
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const symbols = deployment.assetSymbols;
// Borrowable = the asset has a Morpho market in the record. The lending adapters are only deployed
// with the SaveEZ contracts (empty before that), so they cannot decide this.
const hasMarket = (s) => {
  const id = deployment[`${s}MarketId`];
  return typeof id === "string" && /^0x[0-9a-fA-F]{64}$/.test(id) && id !== ZERO32;
};
const borrowable = symbols.filter(hasMarket);
const investOnly = symbols.filter((s) => !borrowable.includes(s));
const deployed = isAddr(deployment.payroll) && isAddr(deployment.sipRouter) && isAddr(deployment.vaultFactory);

const generated = {
  assets: table(
    ["Token", "Name", "Kind", "Token address", "Can borrow against", "Liquidation limit"],
    symbols.map((s) => {
      const info = assetInfo.get(s) || {};
      const b = borrowable.includes(s);
      return [
        `<code>${s}</code>`,
        esc(info.name || s),
        info.kind === "etf" ? "ETF" : "Stock",
        addr(deployment[s]),
        b ? '<span class="pill live">Yes</span>' : '<span class="pill plan">Invest only</span>',
        b ? pct(deployment[`${s}Lltv`]) : "None",
      ];
    }),
    [5]
  ),
  core: table(
    ["Contract", "What it does", "Address"],
    [
      ["Payroll", "Employer treasuries, paydays, claims, payday plans, emergency rule", addr(deployment.payroll)],
      ["SipRouter", "One-time buys and recurring plans from your own wallet", addr(deployment.sipRouter)],
      ["GiftBox", "Gift boxes: holds USDG until opened, then buys into the recipient's vault", addr(deployment.giftBox)],
      ["VaultFactory", "Creates one vault per person; holds the fixed fee settings", addr(deployment.vaultFactory)],
      ["EmployeeVault (implementation)", "The code every personal vault runs", addr(deployment.vaultImplementation)],
      ["PriceGuard", "Price age limit and on-chain minimum for recurring buys and the emergency rule", addr(deployment.priceGuard)],
      ["Price adapter (Chainlink)", "Reads each asset's Chainlink price feed", addr(deployment.priceAdapter)],
      ["Swap adapter (UniswapV3SwapAdapter)", "Buys each asset from its one fixed Uniswap v3 TOKEN/USDG pool", addr(deployment.swapAdapter)],
      ["Interest adapter (ERC-4626)", "Puts idle vault USDG into the Steakhouse USDG vault", addr(deployment.yieldAdapter)],
      ["Keeper (trigger bot wallet)", "Fixed in SipRouter at deployment; may run due recurring buys", addr(deployment.keeper)],
    ]
  ),
  external: table(
    ["Protocol or token", "Address"],
    [
      ["USDG (Global Dollar, issued by Paxos), the cash token, 6 decimals", addr(deployment.usdg || deployment.usdc)],
      ["Chainlink USDG / USD price feed", addr(deployment.usdgFeed)],
      ["Morpho Blue (the lending protocol)", addr(deployment.morpho)],
      ["Morpho interest rate model (AdaptiveCurveIrm)", addr(deployment.morphoIrm)],
      ["Morpho oracle factory (MorphoChainlinkOracleV2)", addr(deployment.morphoOracleFactory)],
      ["Uniswap v3 factory", addr(deployment.uniswapV3Factory)],
      ["Uniswap SwapRouter02", addr(deployment.swapRouter02)],
      ["Uniswap v3 QuoterV2", addr(deployment.quoterV2)],
      ["Steakhouse USDG vault (steakUSDG, a Morpho Vault V2)", addr(deployment.yieldVault)],
      ["Robinhood stock-token registry (shared beacon, blocklist and global pause)", addr(deployment.stockTokenRegistry)],
      ["Multicall3", addr(deployment.multicall3)],
      ["Permit2", addr(deployment.permit2)],
      ["WETH", addr(deployment.weth)],
    ]
  ),
  markets: table(
    ["Market", "Liquidation limit", "Oracle", "Morpho market id", "Lending adapter"],
    borrowable.map((s) => [
      `${s} / USDG`,
      pct(deployment[`${s}Lltv`]),
      addr(deployment[`${s}Oracle`]),
      `<span class="addr">${deployment[`${s}MarketId`]}</span>`,
      addr(deployment[`${s}LendingAdapter`]),
    ]),
    [1]
  ),
  fees: table(
    ["Setting", "Value"],
    [
      ["Recurring buy fee (sipFeeBps)", `${deployment.sipFeeBps} bps = ${deployment.sipFeeBps / 100}%`],
      ["Borrow fee (borrowFeeBps)", `${deployment.borrowFeeBps} bps = ${deployment.borrowFeeBps / 100}% a year`],
      ["Earn fee (earnFeeBps)", `${deployment.earnFeeBps} bps = ${deployment.earnFeeBps / 100}% a year`],
      ["Fee wallet", isAddr(deployment.feeRecipient) ? addr(deployment.feeRecipient) : "Set at deployment"],
      ["Shortest payroll rhythm (minScheduleInterval)", Number(deployment.minScheduleInterval) === 86400 ? "1 day" : `${deployment.minScheduleInterval} seconds`],
      ["Oldest price allowed (maxPriceAge)", `${Number(deployment.maxPriceAge) / 3600} hours`],
      ["Chain id", `${deployment.chainId} (Robinhood Chain)`],
    ]
  ),
  counts: `${symbols.length} assets, ${borrowable.length} of them can be borrowed against`,
  borrowableList: borrowable.join(", "),
  investOnlyList: investOnly.join(", "),
};

// Repeated bits of page markup, written once here.
const snippets = {
  PLAIN:
    '<p class="plain-label"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3Z"/></svg>In plain words</p>',
  INFO:
    '<svg class="note-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  WARN:
    '<svg class="note-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17v.5"/></svg>',
};

// ---------- Pages ----------
const files = readdirSync(pagesDir).filter((f) => f.endsWith(".html")).sort();
const pages = files.map((f) => {
  let html = readFileSync(join(pagesDir, f), "utf8").replace(/\r\n/g, "\n");
  html = html.replace(/<!--@(\w+)-->/g, (m, key) => {
    if (!(key in generated)) throw new Error(`${f}: unknown placeholder ${m}`);
    return generated[key];
  });
  if (/\{\{REPO\}\}/.test(html)) throw new Error(`${f}: {{REPO}} is no longer supported`); // {{APP}} is filled per output below
  html = html.replace(/\{\{(PLAIN|INFO|WARN)\}\}/g, (m, k) => snippets[k]);
  const open = html.match(/<article\b[^>]*>/);
  if (!open) throw new Error(`${f}: no <article>`);
  const attr = (n) => (open[0].match(new RegExp(`${n}="([^"]*)"`)) || [])[1];
  const id = attr("id"), title = attr("data-title"), section = attr("data-section");
  if (!id || !title || !section) throw new Error(`${f}: article needs id, data-title and data-section`);
  return { file: f, id, title, section, html: html.trim() };
});

const sections = [];
for (const p of pages) {
  let s = sections.find((x) => x.name === p.section);
  if (!s) sections.push((s = { name: p.section, pages: [] }));
  s.pages.push(p);
}
const nav = sections
  .map(
    (s) =>
      `<div class="nav-group"><p class="nav-title">${s.name}</p><ul class="nav-list">${s.pages
        .map((p) => `<li><a class="nav-link" href="#${p.id}">${p.title}</a></li>`)
        .join("")}</ul></div>`
  )
  .join("\n");

const icon = {
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  search: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  sun: '<svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  moon: '<svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>',
};
const mark =
  '<svg class="brand-mark" viewBox="0 0 64 64" aria-hidden="true"><rect x="3" y="3" width="58" height="58" rx="16" fill="#d4ff1f" stroke="#0b0b0b" stroke-width="5"/><g transform="translate(12.16 12.16) scale(1.6533)" fill="none" stroke="#0b0b0b" stroke-width="3" stroke-linecap="round"><path d="M5 17h14M7 12h10M9 7h6"/></g></svg>';

// Shared arrowheads for every diagram. Kept in an always-rendered SVG so diagrams on hidden pages
// still find them.
const defs = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
<marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="d-head" d="M0 0L10 5L0 10z"/></marker>
<marker id="ah-acc" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="d-head acc" d="M0 0L10 5L0 10z"/></marker>
<marker id="ah-bad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="d-head bad" d="M0 0L10 5L0 10z"/></marker>
<marker id="ah-good" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="d-head good" d="M0 0L10 5L0 10z"/></marker>
</defs></svg>`;

const fonts =
  '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Dela+Gothic+One&family=Geist+Mono:wght@400;500&family=Public+Sans:wght@400;500;600;700;800&display=swap">';

const body = `<a class="skip-link" href="#main">Skip to content</a>
${defs}
<header class="topbar">
  <button class="icon-btn menu-btn" id="menu-btn" type="button" aria-label="Open the page menu" aria-expanded="false" aria-controls="sidebar">${icon.menu}</button>
  <a class="brand" href="#${pages[0].id}" aria-label="SaveEZ docs home">${mark}<span class="brand-name">SaveEZ</span><span class="brand-tag">Docs</span></a>
  <button class="search-trigger" id="search-btn" type="button" aria-label="Search the docs">${icon.search}<span>Search the docs</span><span class="kbd">/</span></button>
  <div class="top-actions">
    ${deployed ? '<span class="net-badge" title="SaveEZ runs on Robinhood Chain (chain id 4663).">Robinhood Chain</span>' : '<span class="net-badge" title="SaveEZ is built for Robinhood Chain (chain id 4663). Its contracts are not deployed yet.">Not deployed yet</span>'}
    <button class="icon-btn theme-btn" id="theme-btn" type="button" aria-label="Switch theme">${icon.sun}${icon.moon}</button>
    <a class="app-link" href="{{APP}}/dashboard">Open app</a>
  </div>
</header>
<div class="layout">
  <nav class="sidebar" id="sidebar" aria-label="Docs pages">
${nav}
  </nav>
  <main class="content" id="main" tabindex="-1">
${pages.map((p) => p.html).join("\n\n")}
    <footer class="site-foot">
      <p>SaveEZ is an independent app built for Robinhood Chain. It is not an official Robinhood site. ${deployed ? "Its contracts are deployed on Robinhood Chain mainnet." : "Its contracts are not deployed on mainnet yet, so the SaveEZ mainnet contract addresses here say so."} A test version runs on Robinhood Chain testnet with test money that has no value.</p>
      <p>Nothing here is investment advice. The contracts have not been independently audited yet. Robinhood stock tokens are Reg S securities: they may not be offered to US persons and are restricted in Canada, the UK, Switzerland and other countries.</p>
    </footer>
  </main>
  <aside class="toc" aria-label="On this page">
    <p class="toc-title">On this page</p>
    <ol id="toc-list"></ol>
  </aside>
</div>`;

// Cache-busting version for the stylesheet and script, from their contents.
const ver = createHash("sha256")
  .update(readFileSync(join(here, "assets", "site.css")))
  .update(readFileSync(join(here, "assets", "site.js")))
  .digest("hex")
  .slice(0, 10);

const title = "SaveEZ Docs";
const description = "How SaveEZ works, in plain words first and then in depth: stock and ETF SIPs on Robinhood Chain, best-price markets, your own vault, payday investing, borrowing instead of selling, streaks and badges, and the agent API.";

// A full document. `base` is where the assets live, `app` the app's address ("" when the guide is
// served by the app itself), `withFonts` whether to load Google Fonts (the app's security headers
// allow fonts from its own origin only, so its copy uses the heavy system fallback fonts in site.css).
const page = ({ base, app, withFonts, cacheBust }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="${base}favicon.svg" type="image/svg+xml">
${withFonts ? fonts : ""}
<link rel="stylesheet" href="${base}site.css${cacheBust}">
</head>
<body>
${body.replace(/\{\{APP\}\}/g, app)}
<script src="${base}site.js${cacheBust}"></script>
</body>
</html>
`;
const full = page({ base: "assets/", app: APP_URL, withFonts: true, cacheBust: `?v=${ver}` });
const inApp = page({ base: "/guide/assets/", app: "", withFonts: false, cacheBust: `?v=${ver}` });

const fragment = `<title>${title}</title>
<meta name="claude:viewport-fit-sides" content="cover">
${fonts}
<link rel="stylesheet" href="assets/site.css">
${body.replace(/\{\{APP\}\}/g, APP_URL)}
<script src="assets/site.js"></script>
`;

// ---------- Checks ----------
const banned = [new RegExp("\u2014"), new RegExp("\u2013"), new RegExp("&" + "mdash;"), new RegExp("&" + "ndash;")];
const toCheck = [["index.html", full], ["web/public/guide/index.html", inApp], ...["site.css", "site.js"].map((f) => [f, readFileSync(join(here, "assets", f), "utf8")])];
for (const [name, text] of toCheck) {
  for (const re of banned) {
    const m = text.match(re);
    if (m) {
      const at = text.slice(Math.max(0, m.index - 60), m.index + 60).replace(/\s+/g, " ");
      throw new Error(`${name}: em or en dash found near "${at}"`);
    }
  }
}
const ids = new Set();
for (const p of pages) {
  if (ids.has(p.id)) throw new Error(`duplicate page id ${p.id}`);
  if (/^(settings|sidebar|customize|upgrade|downloads|comment-)/.test(p.id)) throw new Error(`reserved page id ${p.id}`);
  ids.add(p.id);
}

const crlf = (s) => s.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
writeFileSync(join(here, "index.html"), crlf(full));

// The copy the web app serves at /guide (web/public/guide), so the guide ships with the site.
const pub = join(repo, "web", "public", "guide");
mkdirSync(join(pub, "assets"), { recursive: true });
writeFileSync(join(pub, "index.html"), crlf(inApp));
for (const f of ["site.css", "site.js", "favicon.svg"]) copyFileSync(join(here, "assets", f), join(pub, "assets", f));
console.log(`docs-site/index.html: ${pages.length} pages, ${(full.length / 1024).toFixed(0)} KB, ${generated.counts}`);

const fi = process.argv.indexOf("--fragment");
if (fi > 0) {
  const out = process.argv[fi + 1];
  mkdirSync(join(out, "assets"), { recursive: true });
  writeFileSync(join(out, "index.html"), fragment);
  for (const f of ["site.css", "site.js", "favicon.svg"]) copyFileSync(join(here, "assets", f), join(out, "assets", f));
  console.log(`fragment written to ${out}`);
}
