import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_TOPICS, normalizeTopic } from "./normalize.ts";
import { explainText, runTool, type AgentDeps } from "./tools.ts";
import { fakeChain, fakeMarkets, fakeState } from "./test-fakes.ts";
import { EXPLAIN_TOPICS } from "../../chat/tools.ts";

const deps = (): AgentDeps => ({ chain: fakeChain(fakeState()), markets: fakeMarkets, now: () => 1_750_000_000_000 });

test("explain topic business: account types, registration and team lists, done in the app, never through the API", async () => {
  assert.ok(AGENT_TOPICS.includes("business"));
  // Agent-only topic: the chat assistant's strict enum is unchanged.
  assert.ok(!(EXPLAIN_TOPICS as readonly string[]).includes("business"));
  const text = explainText("business");
  for (const must of [/Individual/, /Business/, /register/i, /SaveEZ ID/, /off chain/, /not through this API/, /invitation/i]) assert.match(text, must);
  assert.doesNotMatch(text, /—/, "no em dashes");
  for (const topic of ["business", "payroll", "employees", "team", "invitations", "business registration", "account type"]) {
    const r = (await runTool("explain", { topic }, deps(), { site: "https://saveez.example" })) as unknown as { ok: boolean; topic: string; text: string };
    assert.equal(r.ok, true, topic);
    assert.equal(r.topic, "business", topic);
    assert.equal(r.text, text);
  }
});

test("business synonyms resolve through the shared topic normalizer", () => {
  const r = normalizeTopic("Payroll");
  assert.ok(r.ok);
  assert.equal(r.ok && r.value, "business");
});
