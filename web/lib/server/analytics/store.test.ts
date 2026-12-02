import { test } from "node:test";
import assert from "node:assert/strict";
import { analyticsNamespace, memoryStore, redisConfigFrom, upstashStore } from "./store.ts";

test("redis config: Upstash names first, Vercel KV names as fallback, https only", () => {
  assert.equal(redisConfigFrom({}), null);
  assert.deepEqual(redisConfigFrom({ UPSTASH_REDIS_REST_URL: "https://a.upstash.io/", UPSTASH_REDIS_REST_TOKEN: "t1" }), { url: "https://a.upstash.io", token: "t1" });
  assert.deepEqual(redisConfigFrom({ KV_REST_API_URL: "https://kv.upstash.io", KV_REST_API_TOKEN: "t2" }), { url: "https://kv.upstash.io", token: "t2" });
  assert.deepEqual(
    redisConfigFrom({ UPSTASH_REDIS_REST_URL: "https://a.upstash.io", UPSTASH_REDIS_REST_TOKEN: "t1", KV_REST_API_URL: "https://kv.upstash.io", KV_REST_API_TOKEN: "t2" })?.token,
    "t1",
  );
  assert.equal(redisConfigFrom({ UPSTASH_REDIS_REST_URL: "http://a.upstash.io", UPSTASH_REDIS_REST_TOKEN: "t" }), null);
  assert.ok(redisConfigFrom({ UPSTASH_REDIS_REST_URL: "http://localhost:8079", UPSTASH_REDIS_REST_TOKEN: "t" }));
  assert.equal(redisConfigFrom({ UPSTASH_REDIS_REST_URL: "https://a.upstash.io" }), null);
});

test("namespace is per environment, not per deployment", () => {
  assert.equal(analyticsNamespace({ VERCEL_ENV: "production" }), "saveez:an:production:");
  assert.equal(analyticsNamespace({ VERCEL_ENV: "preview" }), "saveez:an:preview:");
  assert.equal(analyticsNamespace({}), "saveez:an:dev:");
});

test("upstash client sends one pipeline POST and maps per-command errors to undefined", async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  const fake = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify([{ result: 3 }, { error: "WRONGTYPE" }, { result: ["a", "1"] }]), { status: 200 });
  }) as unknown as typeof fetch;
  const store = upstashStore({ url: "https://x.upstash.io", token: "secret-token" }, fake);
  const r = await store.exec([["INCR", "k"], ["HGETALL", "s"], ["HGETALL", "h"]]);
  assert.deepEqual(r, [3, undefined, ["a", "1"]]);
  assert.equal(seen?.url, "https://x.upstash.io/pipeline");
  assert.equal((seen?.init.headers as Record<string, string>).Authorization, "Bearer secret-token");
  assert.deepEqual(JSON.parse(String(seen?.init.body)), [["INCR", "k"], ["HGETALL", "s"], ["HGETALL", "h"]]);
});

test("upstash client throws when the store is unreachable", async () => {
  const fake = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
  await assert.rejects(upstashStore({ url: "https://x.upstash.io", token: "t" }, fake).exec([["INCR", "k"]]));
});

test("memory store: counters, hashes, sets, HyperLogLog and sorted sets answer like Redis", async () => {
  let t = 1_000_000;
  const s = memoryStore(() => t);
  const r = await s.exec([
    ["INCR", "c"],
    ["INCR", "c"],
    ["HINCRBY", "h", "pv", 2],
    ["HINCRBY", "h", "pv", 1],
    ["HGETALL", "h"],
    ["SADD", "set", "a"],
    ["SADD", "set", "a"],
    ["SCARD", "set"],
    ["PFADD", "hll1", "x"],
    ["PFADD", "hll1", "x"],
    ["PFADD", "hll2", "x", "y"],
    ["PFCOUNT", "hll1", "hll2"],
    ["ZINCRBY", "z", 1, "/a"],
    ["ZINCRBY", "z", 2, "/b"],
    ["ZINCRBY", "z", 1, "/c"],
    ["ZREVRANGE", "z", 0, 1, "WITHSCORES"],
    ["ZREMRANGEBYRANK", "z", 0, -3],
    ["ZREVRANGE", "z", 0, -1],
    ["SET", "nx", 0, "EX", 10, "NX"],
    ["SET", "nx", 0, "EX", 10, "NX"],
    ["TTL", "nx"],
    ["HINCRBY", "c", "x", 1],
  ]);
  assert.deepEqual(r, [1, 2, 2, 3, ["pv", "3"], 1, 0, 1, 1, 0, 1, 2, "1", "2", "1", ["/b", "2", "/c", "1"], 1, ["/b", "/c"], "OK", null, 10, undefined]);
  t += 11_000;
  assert.deepEqual(await s.exec([["EXISTS", "nx"], ["TTL", "nx"]]), [0, -2]);
});

test("memory store: EXPIRE removes keys when due", async () => {
  let t = 0;
  const s = memoryStore(() => t);
  await s.exec([["INCR", "k"], ["EXPIRE", "k", 5]]);
  t = 4_000;
  assert.deepEqual(await s.exec([["GET", "k"]]), ["1"]);
  t = 5_000;
  assert.deepEqual(await s.exec([["GET", "k"]]), [null]);
});
