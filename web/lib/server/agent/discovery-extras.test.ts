import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { WEBMCP_EXPLAIN_TOPICS, WEBMCP_TOOLS } from "../../../components/agent/webmcp-tools.ts";
import { faqPageData, landingFaqs } from "../../landing-faq.ts";
import { ERROR_CODES, ERROR_CODE_HELP, SERVICE_DESCRIPTION, agentCard, authMd, llmsTxt, openApi, poppyManifest } from "./discovery.ts";
import { PUBLIC_CORS, RATE_POLICY, tooMany } from "./http.ts";
import { AGENT_RULES, rateLimitExhausted, rateLimitPolicy } from "./limit.ts";
import { AGENT_TOPICS } from "./normalize.ts";
import { TOOL_META, TOOL_NAMES, type ToolName } from "./tools.ts";

const SITE = "https://saveez.example";
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("every error code is listed once, with the REST status the route really sends", () => {
  assert.ok(ERROR_CODES.includes("not_available"), "not_available is sent by get_points and must be documented");
  assert.equal(new Set(ERROR_CODES).size, ERROR_CODES.length);
  const doc = openApi(SITE) as { components: { schemas: { Error: { properties: { code: { enum: string[]; description: string } } } } } };
  assert.deepEqual(doc.components.schemas.Error.properties.code.enum, ERROR_CODES);
  for (const c of ERROR_CODES) assert.ok(doc.components.schemas.Error.properties.code.description.includes(c));
  // The REST route's own mapping (app/api/agent/[tool]/route.ts statusOf) agrees with the table.
  const route = read("../../../app/api/agent/[tool]/route.ts");
  for (const c of ERROR_CODES) {
    const http = ERROR_CODE_HELP[c].http;
    if (http === 422) continue; // the route's default branch
    assert.match(route, new RegExp(`case "${c}":[\\s\\S]*?return ${http};`), `${c} answers HTTP ${http}`);
  }
});

test("OpenAPI step and approval schemas also describe sales (stock token approved to SellRouter)", () => {
  const doc = openApi(SITE) as { components: { schemas: Record<string, { properties: Record<string, { const?: unknown; type?: string; description?: string }> }> } };
  const approval = doc.components.schemas.Approval.properties;
  assert.equal(approval.token.const, undefined, "a sale approves the stock token, so token is not always the cash symbol");
  assert.equal(approval.token.type, "string");
  assert.match(approval.spender.description!, /SellRouter/);
  assert.match(doc.components.schemas.Step.properties.to.description!, /SellRouter[\s\S]*stock token/);
  assert.match(SERVICE_DESCRIPTION, /selling/);
  assert.match(SERVICE_DESCRIPTION, /loans/);
});

test("llms.txt opens with a quickstart, gives loans their own section and lists every error code", () => {
  for (const deployed of [false, true]) {
    const txt = llmsTxt(SITE, deployed);
    const quick = txt.indexOf("## Quickstart");
    assert.ok(quick > 0 && quick < txt.indexOf("## Who may buy"), "quickstart comes before the long rules");
    assert.ok(txt.includes(`${SITE}/api/agent/list_assets`) && txt.includes(`${SITE}/api/agent/get_quote?ticker=AAPL&usdg=25`));
    assert.match(txt, /^## Loans$/m);
    assert.doesNotMatch(txt, /^Loans: /m);
    const errors = txt.slice(txt.indexOf("## Error codes"), txt.indexOf("## Limits"));
    for (const c of ERROR_CODES) assert.ok(errors.includes(`\`${c}\` (HTTP ${ERROR_CODE_HELP[c].http})`), `llms.txt lists ${c}`);
    assert.ok(txt.includes(`${SITE}/auth.md`));
  }
});

test("auth.md says plainly that no authentication exists and never invites a secret", () => {
  const md = authMd(SITE);
  assert.match(md, /^# SaveEZ auth\.md\n/);
  for (const h of ["## Audience", "## Registration", "## Supported methods", "## Credentials"]) assert.ok(md.includes(h), h);
  assert.match(md, /No authentication/);
  assert.match(md, /never asks for a private key, seed phrase/);
  assert.ok(md.includes(`${SITE}/mcp`) && md.includes(`${SITE}/openapi.json`));
  // The rate limits quoted are the ones the code enforces.
  assert.ok(md.includes(`\`prepare_*\` ${AGENT_RULES.prepare.limit} calls a minute`));
  // No made-up OAuth endpoints or registration URI.
  assert.doesNotMatch(md, /register_uri|token_endpoint|authorization_endpoint/);
});

test("poppy.json is a website-only declaration for the site's own domain", () => {
  assert.deepEqual(poppyManifest(SITE), { protocol_version: "0.1", organization: { name: "SaveEZ", domain: "saveez.example" }, web: {} });
  assert.equal(poppyManifest("https://www.saveez.example").organization.domain, "saveez.example");
  const m = poppyManifest(SITE) as Record<string, unknown>;
  assert.ok(!("auth" in m) && !("agent" in m) && !("apis" in m), "declares nothing it does not implement");
});

test("discovery aliases and new documents have route handlers", () => {
  for (const f of ["../../../app/auth.md/route.ts", "../../../app/well-known/poppy.json/route.ts", "../../../app/well-known/agent.json/route.ts"]) {
    assert.ok(existsSync(new URL(f, import.meta.url)), f);
  }
  // /.well-known/agent.json serves the very same card as agent-card.json.
  assert.match(read("../../../app/well-known/agent.json/route.ts"), /discoveryJson\(agentCard\(siteFor\(request\.url\)\)\)/);
  assert.ok(agentCard(SITE).url.endsWith("/a2a"));
});

test("WebMCP tools are read-only and use the same names and arguments as REST and MCP", () => {
  assert.ok(WEBMCP_TOOLS.length >= 4);
  for (const t of WEBMCP_TOOLS) {
    assert.ok((TOOL_NAMES as string[]).includes(t.name), `${t.name} is a REST/MCP tool`);
    assert.equal(TOOL_META[t.name as ToolName].readOnly, true, `${t.name} is read only`);
    assert.equal(t.annotations?.readOnlyHint, true);
    const props = Object.keys((t.inputSchema.properties ?? {}) as Record<string, unknown>);
    const real = Object.keys(TOOL_META[t.name as ToolName].example);
    for (const p of props) assert.ok(real.includes(p) || p === "query", `${t.name}.${p} is a real argument`);
  }
  assert.deepEqual([...WEBMCP_EXPLAIN_TOPICS], AGENT_TOPICS);
  // Only GET calls to the public agent API, never a prepare tool.
  const src = read("../../../components/agent/webmcp-tools.ts");
  assert.doesNotMatch(src, /prepare_|method: "POST"/);
});

test("RateLimit-Policy headers name the limits the code enforces", () => {
  assert.equal(rateLimitPolicy(AGENT_RULES.read), `"agent-read";q=${AGENT_RULES.read.limit};w=60`);
  assert.equal(rateLimitPolicy(AGENT_RULES.rpc, AGENT_RULES.prepare), `"agent-rpc";q=60;w=60, "agent-prepare";q=20;w=60`);
  assert.equal(rateLimitExhausted(AGENT_RULES.prepare, 17), `"agent-prepare";r=0;t=17`);
  assert.equal(RATE_POLICY.prepare["RateLimit-Policy"], `"agent-prepare";q=20;w=60`);
  const res = tooMany(9, AGENT_RULES.prepare);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("Retry-After"), "9");
  assert.equal(res.headers.get("RateLimit"), `"agent-prepare";r=0;t=9`);
  assert.equal(tooMany(9).headers.get("RateLimit"), null);
  // Browsers on other sites can read them from the public read endpoints.
  assert.match(PUBLIC_CORS["Access-Control-Expose-Headers"], /RateLimit-Policy/);
  // Prepare answers on REST, MCP and A2A carry them.
  assert.match(read("../../../app/api/agent/[tool]/route.ts"), /RATE_POLICY\.prepare/);
  assert.match(read("../../../app/mcp/route.ts"), /RATE_POLICY\.rpc/);
  assert.match(read("../../../app/a2a/route.ts"), /RATE_POLICY\.rpc/);
});

test("the home page FAQ structured data is exactly the visible FAQ", () => {
  const faqs = landingFaqs("0.15%");
  const data = faqPageData("0.15%");
  assert.equal(data["@type"], "FAQPage");
  assert.equal(data.mainEntity.length, faqs.length);
  faqs.forEach((f, i) => {
    assert.equal(data.mainEntity[i].name, f.q);
    assert.equal(data.mainEntity[i].acceptedAnswer.text, f.a);
  });
  assert.ok(faqs.some((f) => f.a.includes("0.15%")));
  // Rendered on the home page only, next to the visible FAQ.
  assert.match(read("../../../app/page.tsx"), /<Faq recurringFee=\{RECURRING_FEE\} \/>\s*<FaqJsonLd recurringFee=\{RECURRING_FEE\} \/>/);
  assert.doesNotMatch(read("../../../app/layout.tsx"), /FaqJsonLd/);
  assert.match(read("../../../components/landing/sections.tsx"), /landingFaqs\(recurringFee\)/);
});
