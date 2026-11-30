import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { Suspense, type ReactNode } from "react";
import { Logo, SiteNotices } from "@/components/shell";
import { buttonClass } from "@/components/styles";
import { ThemeToggle } from "@/components/theme";
import { Badge, Card, Notice } from "@/components/ui";
import { BRAND } from "@/lib/brand";
import { CASH, NETWORK_NAME } from "@/lib/network";
import { MARKET_TOOLS, NETWORK_INFO, contractsDeployed } from "@/lib/server/agent/env";
import { ATTESTATION_TEXT } from "@/lib/server/agent/jurisdiction";
import { ACCEPTED_TICKERS, MAX_CASH } from "@/lib/server/agent/normalize";
import { TOOL_META, TOOL_NAMES } from "@/lib/server/agent/tools";

/**
 * /agents: the human-facing "Connect your agent" page. Copy-paste setup for Claude, Cursor, VS Code,
 * ChatGPT and other MCP clients, curl examples, the safety model and the tool list. Tool names and
 * descriptions come from lib/server/agent/tools.ts, the same source as MCP, REST and llms.txt.
 * Before the SaveEZ contracts are deployed on Robinhood Chain, it says plainly that market data
 * works now and transaction tools open at launch.
 */

export const metadata: Metadata = {
  title: "Connect your agent",
  description: `Let Claude, Cursor, ChatGPT or your own AI agent check Robinhood stock token prices and prepare stock SIPs on ${BRAND.name}, on ${NETWORK_NAME}. It only gets unsigned transactions back; you sign in your own wallet.`,
  alternates: { canonical: "/agents" },
};

const NAV_LINK = "flex min-h-11 items-center rounded-[10px] px-3 text-[14px] font-bold text-ink-soft transition-colors hover:bg-hover hover:text-ink";
const FOOT_LINK = "flex min-h-11 items-center text-ink hover:text-brand-ink";
const DEMO_WALLET = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

/**
 * The origin to put in commands. The configured public address when NEXT_PUBLIC_SITE_URL is set;
 * otherwise (local or preview builds) the host this page was requested on, so copied commands work.
 */
async function requestOrigin(): Promise<string> {
  if (process.env.NEXT_PUBLIC_SITE_URL) return BRAND.url;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return BRAND.url;
  const local = /^(localhost|127\.0\.0\.1)(:|$)/i.test(host);
  const proto = local ? (h.get("x-forwarded-proto") === "https" ? "https" : "http") : "https";
  return `${proto}://${host}`;
}

function Code({ children, label }: { children: string; label: string }) {
  return (
    <pre aria-label={label} tabIndex={0} className="mt-3 min-w-0 overflow-x-auto rounded-[12px] border-2 border-outline bg-sunken p-3 font-mono text-[12.5px] leading-relaxed text-ink">
      <code>{children}</code>
    </pre>
  );
}

function Section({ id, title, lead, children }: { id: string; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="scroll-mt-20 px-4 py-12 sm:px-7 sm:py-16">
      <div className="mx-auto max-w-[1080px]">
        <h2 id={id} className="font-display text-[length:clamp(28px,4.4vw,42px)] leading-[0.95] text-ink">
          {title}
        </h2>
        {lead && <p className="mt-3 max-w-[680px] text-[16px] font-medium leading-relaxed text-ink-soft">{lead}</p>}
        <div className="mt-8">{children}</div>
      </div>
    </section>
  );
}

const SAFETY = [
  { title: "Unsigned only", text: `${BRAND.name} never signs, holds keys or sends anything. Your agent gets transactions back, nothing more.` },
  { title: "You sign every step", text: "Each step says in plain words what it does, which contract it calls and the exact amount it approves." },
  { title: "Fixed targets", text: `Steps only ever call SaveEZ contracts, the ${CASH.symbol} token and your own vault. An agent cannot add a recipient, a contract or calldata.` },
  { title: "Capped and exact", text: `At most ${MAX_CASH} ${CASH.symbol} per request. Approvals are for the exact amount, never unlimited.` },
];

const PROMPTS = [
  "What can I buy on SaveEZ?",
  "What is the best price for Apple stock?",
  "Set up a $25 weekly SIP into Apple for 12 weeks for my wallet 0x...",
  "Buy $10 of Nvidia once for my wallet 0x...",
  `Put 50 ${CASH.symbol} to work earning interest.`,
  `What is in wallet ${DEMO_WALLET.slice(0, 10)}...'s SaveEZ portfolio?`,
];

function Content({ site }: { site: string }) {
  const mcp = `${site}/mcp`;
  const live = contractsDeployed().ok;
  const setups: { name: string; how: ReactNode; code: string }[] = [
    { name: "Claude Code", how: "Run this once in your terminal.", code: `claude mcp add --transport http saveez ${mcp}` },
    {
      name: "Claude (desktop and web)",
      how: "Open Settings, then Connectors, then Add custom connector. Name it SaveEZ and paste this URL. No sign-in is needed.",
      code: mcp,
    },
    { name: "Cursor", how: "Add this to ~/.cursor/mcp.json (or .cursor/mcp.json in a project).", code: JSON.stringify({ mcpServers: { saveez: { url: mcp } } }, null, 2) },
    { name: "VS Code", how: "Add this to .vscode/mcp.json.", code: JSON.stringify({ servers: { saveez: { type: "http", url: mcp } } }, null, 2) },
    {
      name: "ChatGPT and other MCP clients",
      how: "Add a remote MCP server (in ChatGPT: a custom connector, where your plan offers it). Transport: streamable HTTP. Authentication: none.",
      code: mcp,
    },
    {
      name: "No MCP? Use REST or A2A",
      how: "Every tool is also a plain HTTP endpoint, with the same arguments and answers.",
      code: `GET  ${site}/api/agent            (tools, schemas, examples)\nPOST ${site}/api/agent/<tool>     (JSON body)\nPOST ${site}/a2a                  (A2A message/send)\n     ${site}/openapi.json         (OpenAPI 3.1)`,
    },
  ];
  const curls = [
    { title: "What can SaveEZ buy?", code: `curl ${site}/api/agent/list_assets` },
    { title: "Best price for Apple", code: `curl "${site}/api/agent/get_quote?ticker=AAPL&usdg=25"` },
    {
      title: `Prepare a $25 weekly SIP, 12 buys (unsigned${live ? "" : ", opens at launch"})`,
      code: `curl -X POST ${site}/api/agent/prepare_sip_plan \\\n  -H "Content-Type: application/json" \\\n  -d '{"wallet":"0xYOUR_WALLET","ticker":"AAPL","usdg":25,"every":"weekly","buys":12}'`,
    },
    {
      title: "The same over MCP",
      code: `curl -X POST ${mcp} \\\n  -H "Content-Type: application/json" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_quote","arguments":{"ticker":"AAPL"}}}'`,
    },
  ];
  const machine = [
    { href: "/llms.txt", label: "llms.txt", text: "Quickstart for models, with worked examples" },
    { href: "/llms-full.txt", label: "llms-full.txt", text: "Every tool's input schema" },
    { href: "/openapi.json", label: "openapi.json", text: "OpenAPI 3.1 for the REST mirror" },
    { href: "/.well-known/mcp/server-card.json", label: "MCP server card", text: "Endpoint, transport and tools" },
    { href: "/.well-known/agent-card.json", label: "A2A agent card", text: "For agent-to-agent clients" },
    { href: "/.well-known/api-catalog", label: "API catalog", text: "RFC 9727 linkset" },
    { href: "/.well-known/agent-skills/index.json", label: "Agent skills", text: "SKILL.md files" },
  ];

  return (
    <>
      <section className="border-b-2 border-outline px-4 pb-12 pt-10 sm:px-7 sm:pb-16 sm:pt-14">
        <div className="mx-auto max-w-[1080px]">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand">For AI agents</Badge>
            <Badge>No sign-up, no API key</Badge>
            <Badge>MCP, REST and A2A</Badge>
            <Badge>{NETWORK_NAME}</Badge>
            {!live && <Badge tone="warn">Market data now, buys at launch</Badge>}
          </div>
          <h1 className="mt-5 font-display text-[length:clamp(40px,7vw,72px)] leading-[0.92] tracking-[-0.01em] text-ink">Connect your agent</h1>
          <p className="mt-5 max-w-[680px] text-[17px] font-medium leading-relaxed text-ink-soft">
            Let Claude, Cursor, ChatGPT or your own agent check prices and prepare stock SIPs for you. It only gets unsigned transactions back. You read every step and sign in your own wallet.
          </p>
          <div className="mt-7 min-w-0 max-w-[720px]">
            <p className="text-[13px] font-bold text-muted">Fastest start (Claude Code)</p>
            <Code label="Claude Code command">{`claude mcp add --transport http saveez ${mcp}`}</Code>
          </div>
          <div className="mt-6 max-w-[720px] space-y-3">
            {!live && (
              <Notice tone="warn">
                {BRAND.name} contracts are not deployed on {NETWORK_NAME} yet. Market data tools work now ({MARKET_TOOLS.join(", ")}). Transaction tools and the portfolio open at launch; until then they answer &quot;not deployed&quot;.
              </Notice>
            )}
            <Notice tone="info">
              {BRAND.name} runs on {NETWORK_NAME} (chain id {NETWORK_INFO.chainId}) and every amount is in {CASH.symbol}. Robinhood stock tokens are not offered to US persons or in restricted countries. Before buying, you confirm: &quot;{ATTESTATION_TEXT}&quot; Agents must not help anyone who cannot confirm it.
            </Notice>
          </div>
        </div>
      </section>

      <Section id="safety-title" title="How it stays safe" lead="Your agent can prepare. Only you can sign.">
        <ul className="grid gap-4 sm:grid-cols-2">
          {SAFETY.map((s) => (
            <li key={s.title} className="min-w-0 rounded-[16px] border-2 border-outline bg-surface p-5 shadow-hard-2">
              <h3 className="text-[16px] font-extrabold text-ink">{s.title}</h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-ink-soft">{s.text}</p>
            </li>
          ))}
        </ul>
        <p className="mt-6 max-w-[680px] text-[14.5px] leading-relaxed text-muted">
          Never give an agent your seed phrase or private key. {BRAND.name} never asks for one. If your agent has no wallet, every prepared answer includes a link to finish in the {BRAND.name} app.
        </p>
      </Section>

      <div className="border-y-2 border-outline bg-sunken">
        <Section id="setup-title" title="Set it up" lead={`One URL works everywhere: ${mcp}`}>
          <div className="grid gap-5 lg:grid-cols-2">
            {setups.map((s) => (
              <Card key={s.name} title={s.name}>
                <p className="text-[14px] leading-relaxed text-ink-soft">{s.how}</p>
                <Code label={`${s.name} setup`}>{s.code}</Code>
              </Card>
            ))}
          </div>
        </Section>
      </div>

      <Section id="try-title" title="Try it" lead="Ask your agent in plain words. Tickers in any case, amounts like $25 or 25 USDG, all work.">
        <ul className="flex flex-wrap gap-2">
          {PROMPTS.map((p) => (
            <li key={p} className="rounded-[10px] border-2 border-outline bg-surface px-3 py-2 text-[14px] font-semibold text-ink">
              {p}
            </li>
          ))}
        </ul>
        <div className="mt-8 grid gap-5 lg:grid-cols-2">
          {curls.map((c) => (
            <div key={c.title} className="min-w-0">
              <h3 className="text-[15px] font-extrabold text-ink">{c.title}</h3>
              <Code label={c.title}>{c.code}</Code>
            </div>
          ))}
        </div>
        <p className="mt-6 max-w-[720px] text-[14.5px] leading-relaxed text-muted">
          A prepared answer lists the steps to sign in order, with the network, the fees, the risks and what to do next. Wallets that support EIP-5792 can take the whole batch at once from <code className="font-mono text-ink">walletSendCalls</code>.
        </p>
      </Section>

      <div className="border-y-2 border-outline bg-sunken">
        <Section id="tools-title" title="The tools" lead={`${TOOL_NAMES.length} tools. Read tools change nothing. Prepare tools return unsigned transactions${live ? "" : " and open at launch"}. Tickers SaveEZ buys on ${NETWORK_NAME}: ${ACCEPTED_TICKERS.join(", ")}.`}>
          <ul className="grid gap-4 md:grid-cols-2">
            {TOOL_NAMES.map((n) => {
              const t = TOOL_META[n];
              return (
                <li key={n} className="min-w-0 rounded-[16px] border-2 border-outline bg-surface p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="font-mono text-[14px] font-bold text-ink">{n}</code>
                    {t.readOnly ? <Badge tone="grow">Read only</Badge> : <Badge tone="warn">Prepares unsigned</Badge>}
                    {!live && (!t.readOnly || n === "get_portfolio") && <Badge>At launch</Badge>}
                  </div>
                  <p className="mt-2 text-[14px] leading-relaxed text-ink-soft">{t.description.split(". ").slice(0, 2).join(". ").replace(/\.?$/, ".")}</p>
                  <p className="mt-2 break-words font-mono text-[12px] text-muted">{JSON.stringify(t.example)}</p>
                </li>
              );
            })}
          </ul>
        </Section>
      </div>

      <Section id="machine-title" title="For agents and developers" lead="Machine-readable descriptions of the same surface.">
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {machine.map((m) => (
            <li key={m.href}>
              <a href={m.href} className="flex min-h-11 flex-col rounded-[12px] border-2 border-outline bg-surface px-4 py-3 hover:bg-brand-soft">
                <span className="text-[14px] font-extrabold text-ink">{m.label}</span>
                <span className="text-[13px] text-muted">{m.text}</span>
              </a>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

async function ContentForRequest() {
  return <Content site={await requestOrigin()} />;
}

export default function AgentsPage() {
  return (
    <div className="min-h-dvh overflow-x-clip">
      <header className="sticky top-0 z-30 border-b-2 border-outline bg-canvas">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-7">
          <div className="flex items-center gap-6">
            <Logo />
            <nav aria-label="Sections" className="hidden items-center gap-0.5 lg:flex">
              <a href="#safety-title" className={NAV_LINK}>
                Safety
              </a>
              <a href="#setup-title" className={NAV_LINK}>
                Set up
              </a>
              <a href="#tools-title" className={NAV_LINK}>
                Tools
              </a>
              <a href="/docs" className={NAV_LINK}>
                Docs
              </a>
            </nav>
          </div>
          <div className="flex items-center gap-2">
            <div className="hidden xl:block">
              <ThemeToggle />
            </div>
            <span className="hidden sm:block">
              <Link href="/dashboard" className={buttonClass("secondary", "sm")}>
                Open app
              </Link>
            </span>
            <Link href="/start" className={buttonClass("primary", "sm")}>
              Start
            </Link>
          </div>
        </div>
      </header>

      <main id="main">
        <Suspense fallback={<Content site={BRAND.url} />}>
          <ContentForRequest />
        </Suspense>
      </main>

      <footer className="site-footer border-t-2 border-outline bg-surface">
        <div className="mx-auto flex max-w-[1180px] flex-col gap-6 px-4 py-10 sm:px-7">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="space-y-3">
              <Logo />
              <p className="max-w-[300px] text-[13px] text-muted">Stock SIPs, made ez. Recurring buys of Robinhood stock tokens into a vault only you control, on {NETWORK_NAME}.</p>
            </div>
            <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-1 text-[14px] font-bold sm:grid-cols-3">
              <Link href="/" className={FOOT_LINK}>
                Home
              </Link>
              <a href="/docs" className={FOOT_LINK}>
                Docs
              </a>
              <a href="/llms.txt" className={FOOT_LINK}>
                llms.txt
              </a>
              <Link href="/markets" className={FOOT_LINK}>
                Markets
              </Link>
              <Link href="/start" className={FOOT_LINK}>
                Get started
              </Link>
            </nav>
            <ThemeToggle />
          </div>
          <SiteNotices />
        </div>
      </footer>
    </div>
  );
}
