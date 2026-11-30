import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { AI_SEARCH_BOTS, AI_TRAINING_BOTS, CONTENT_SIGNAL, agentCard, aiCatalog, apiCatalog, llmsTxt, mcpServerCard, openApi, robotsTxt } from "./discovery.ts";
import { SKILLS_SCHEMA, SKILL_NAMES, skillMarkdown, skillsIndex } from "./skills.ts";
import { TOOL_NAMES } from "./tools.ts";

const SITE = "https://saveez.example";

test("robots.txt has a wildcard group, AI bot groups, a content signal and the sitemap", () => {
  const txt = robotsTxt(SITE);
  const lines = txt.split("\n");
  assert.ok(lines.includes("User-agent: *"));
  for (const bot of ["GPTBot", "ClaudeBot", "Claude-SearchBot", "OAI-SearchBot", "PerplexityBot", "Google-Extended"]) {
    assert.ok(lines.includes(`User-agent: ${bot}`), `missing group for ${bot}`);
  }
  assert.ok(lines.includes(`Content-Signal: ${CONTENT_SIGNAL}`));
  assert.match(CONTENT_SIGNAL, /^ai-train=(yes|no), search=(yes|no), ai-input=(yes|no)$/);
  assert.ok(lines.includes(`Sitemap: ${SITE}/sitemap.xml`));
  // Every group has at least one rule and a content signal.
  const groups = txt.split(/\n\n+/).filter((g) => /^User-agent:/m.test(g));
  assert.equal(groups.length, 3);
  for (const g of groups) {
    assert.match(g, /^(Allow|Disallow): /m);
    assert.match(g, /^Content-Signal: /m);
  }
  // Every AI group may read public pages; the training preference is expressed by ai-train=no.
  for (const bot of [AI_SEARCH_BOTS[0], AI_TRAINING_BOTS[0]]) {
    const g = groups.find((x) => x.includes(`User-agent: ${bot}`))!;
    assert.match(g, /^Allow: \/$/m);
    assert.doesNotMatch(g, /^Disallow: \/$/m);
  }
  assert.match(CONTENT_SIGNAL, /ai-train=no/);
  // No private API is invited, but the agent API is.
  assert.match(txt, /^Disallow: \/api\/$/m);
  assert.match(txt, /^Allow: \/api\/agent$/m);
});

test("api-catalog is an RFC 9727 linkset with service-desc, service-doc and status", () => {
  const cat = apiCatalog(SITE);
  assert.ok(Array.isArray(cat.linkset) && cat.linkset.length > 0);
  const api = cat.linkset[0];
  assert.equal(api.anchor, `${SITE}/api/agent`);
  assert.equal(api["service-desc"][0].href, `${SITE}/openapi.json`);
  const docs = api["service-doc"].map((d: { href: string }) => d.href);
  assert.ok(docs.includes(`${SITE}/agents`) && docs.includes(`${SITE}/docs`) && docs.includes(`${SITE}/llms.txt`));
  assert.equal(api.status[0].href, `${SITE}/api/health`);
  for (const entry of cat.linkset) {
    assert.ok(entry.anchor.startsWith(SITE));
    for (const rel of ["service-desc", "service-doc", "status"] as const) {
      assert.ok(entry[rel].length > 0);
      for (const l of entry[rel]) assert.ok(l.href.startsWith("https://"));
    }
  }
});

test("MCP server card names the server, its streamable HTTP endpoint and tools", () => {
  const card = mcpServerCard(SITE);
  assert.equal(card.serverInfo.name, "SaveEZ");
  assert.equal(card.serverInfo.version, "1.1.0");
  assert.equal(card.network.chainId, 4663);
  assert.equal(card.network.cashToken, "USDG");
  assert.ok(card.whoMayBuy.attestation.startsWith("I am not a US person"));
  assert.equal(card.url, `${SITE}/mcp`);
  assert.equal(card.transport.type, "streamable-http");
  assert.equal(card.transport.endpoint, "/mcp");
  assert.equal(card.capabilities.tools, true);
  assert.deepEqual(card.tools.map((t) => t.name), TOOL_NAMES);
  assert.ok(card.description.includes("never signs"));
});

test("A2A agent card has the required fields", () => {
  const card = agentCard(SITE);
  for (const k of ["name", "version", "description"] as const) assert.ok(card[k]);
  assert.deepEqual(card.supportedInterfaces[0], { url: `${SITE}/a2a`, protocolBinding: "JSONRPC", protocolVersion: card.protocolVersion });
  assert.ok(card.capabilities);
  assert.ok(card.defaultInputModes.length && card.defaultOutputModes.length);
  assert.ok(card.skills.length >= 1);
  for (const s of card.skills) for (const k of ["id", "name", "description"] as const) assert.ok(s[k]);
  for (const s of card.skills) assert.ok(Array.isArray(s.tags) && s.tags.length);
});

test("ai-catalog entries have urn:air ids and exactly one of url or data", () => {
  const cat = aiCatalog(SITE);
  assert.ok(cat.specVersion);
  assert.equal(cat.host.identifier, "did:web:saveez.example");
  assert.ok(cat.entries.length > 0);
  for (const e of cat.entries as Record<string, unknown>[]) {
    assert.match(String(e.identifier), /^urn:air:saveez\.example:[a-z0-9-]+:[a-z0-9-]+$/);
    assert.equal(("url" in e ? 1 : 0) + ("data" in e ? 1 : 0), 1);
    assert.ok(e.displayName && e.type);
    const q = e.representativeQueries as string[];
    assert.ok(q.length >= 2 && q.length <= 5);
  }
});

test("agent-skills index uses the v0.2.0 schema and each digest is the sha256 of the bytes served", () => {
  const idx = skillsIndex(SITE);
  assert.equal(idx.$schema, SKILLS_SCHEMA);
  assert.equal(idx.$schema, "https://schemas.agentskills.io/discovery/0.2.0/schema.json");
  assert.deepEqual(idx.skills.map((s) => s.name), SKILL_NAMES);
  for (const s of idx.skills) {
    assert.match(s.name, /^[a-z0-9-]+$/);
    assert.equal(s.type, "skill-md");
    assert.equal(s.url, `/.well-known/agent-skills/${s.name}/SKILL.md`);
    const served = skillMarkdown(s.name, SITE);
    assert.ok(served && served.startsWith(`---\nname: ${s.name}\n`));
    const hex = createHash("sha256").update(new TextEncoder().encode(served)).digest("hex");
    assert.equal(s.digest, `sha256:${hex}`);
    assert.ok(!served.includes("\r"), "no CR bytes in a served skill");
  }
  // Same site, same bytes: digest is stable; a different site changes both together.
  assert.deepEqual(skillsIndex(SITE), idx);
  assert.equal(skillMarkdown("nope", SITE), undefined);
});

test("OpenAPI 3.1 describes every agent tool and only GETs for read tools", () => {
  const doc = openApi(SITE) as { openapi: string; servers: { url: string }[]; paths: Record<string, Record<string, unknown>> };
  assert.equal(doc.openapi, "3.1.0");
  assert.equal(doc.servers[0].url, SITE);
  for (const t of TOOL_NAMES) assert.ok(doc.paths[`/api/agent/${t}`]?.post, `missing POST /api/agent/${t}`);
  assert.ok(doc.paths["/api/agent/search_markets"].get);
  assert.equal(doc.paths["/api/agent/prepare_buy"].get, undefined);
  assert.ok(doc.paths["/api/health"].get);
});

test("llms.txt starts with an H1 and links the agent surface", () => {
  const txt = llmsTxt(SITE);
  assert.match(txt, /^# SaveEZ\n/);
  for (const p of ["/mcp", "/openapi.json", "/.well-known/api-catalog", "/llms-full.txt"]) assert.ok(txt.includes(`${SITE}${p}`));
});
