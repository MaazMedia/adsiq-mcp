import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startMock } from "./mock.js";

let mock: Awaited<ReturnType<typeof startMock>>;
let client: Client;

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0].text;
  return { error: res.isError === true, text, json: () => JSON.parse(text) };
};
const last = () => mock.calls.at(-1)!;

const AD = {
  name: "Summer", companyName: "Acme", platform: "Meta", objective: "Sales", budget: 5000, duration: 30,
  audience: { ageRange: "25-44", interests: ["fitness"], location: "Sydney" },
  creative: { headline: "Hi", copy: "Buy now", cta: "Shop Now", format: "Video" },
};

before(async () => {
  mock = await startMock();
  client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/index.ts"],
    env: { PATH: process.env.PATH!, ADSIQ_API_URL: mock.url, ADSIQ_SUPABASE_URL: mock.url, ADSIQ_SUPABASE_ANON_KEY: "anon" },
  }));
});
after(async () => { await client.close(); mock.close(); });

test("lists tools and marks the risky ones", async () => {
  const { tools } = await client.listTools();
  const hint = (n: string) => tools.find((t) => t.name === n)?.annotations;
  assert.equal(hint("predict_ad")?.readOnlyHint, true);
  assert.equal(hint("admin_delete_user")?.destructiveHint, true);
});

test("asks for sign in, then signs in", async () => {
  const before = await call("list_campaigns");
  assert.ok(before.error);
  assert.match(before.text, /sign_in/);
  assert.equal((await call("sign_in", { email: "test@example.com", password: "x" })).error, false);
});

test("predict_ad sends the ad fields the API reads", async () => {
  const res = await call("predict_ad", { input: AD });
  assert.equal(res.error, false, res.text);
  assert.equal(res.json().result.overallScore, 77);
  assert.equal(last().body.endpoint, "predict");
  assert.deepEqual(last().body.input.creative, AD.creative);
  assert.deepEqual(last().body.input.audience, { ...AD.audience, gender: "All" });
});

test("the old creative field names still work, and empty ad text is refused", async () => {
  await call("predict_ad", { input: { ...AD, creative: { headline: "Hi", description: "Old copy", callToAction: "Go" } } });
  assert.equal(last().body.input.creative.copy, "Old copy");
  assert.equal(last().body.input.creative.cta, "Go");
  const sent = mock.calls.length;
  assert.ok((await call("predict_ad", { input: { ...AD, creative: { headline: "Hi" } } })).error);
  assert.equal(mock.calls.length, sent);
});

test("run_agent and generate_dco load a saved campaign", async () => {
  for (const [tool, endpoint] of [["run_agent", "agent"], ["generate_dco", "dco"]]) {
    assert.equal((await call(tool, { campaignId: "c1" })).error, false);
    assert.equal(last().body.endpoint, endpoint);
    assert.equal(last().body.input.formData.creative.copy, "Buy now");
  }
});

test("list_campaigns returns real scores", async () => {
  const { count, campaigns } = (await call("list_campaigns")).json();
  assert.equal(count, 1);
  assert.equal(campaigns[0].overallScore, 81);
  assert.equal(campaigns[0].predictedROAS, 3.2);
});

test("create_campaign saves the ad and its prediction", async () => {
  const res = await call("create_campaign", { formData: AD, prediction: { overallScore: 77 } });
  assert.equal(res.error, false, res.text);
  assert.equal(last().body.companyName, "Acme");
  assert.equal(last().body.prediction.overallScore, 77);
});

test("log_ai_usage uses the API's field names", async () => {
  await call("log_ai_usage", { prompt_tokens: 1, completion_tokens: 2, model: "m", campaignId: "c1" });
  assert.equal(last().body.campaign_id, "c1");
  assert.equal(last().body.endpoint, "mcp");
});

test("renews an expired session once and retries", async () => {
  const old = last().auth;
  mock.flags.expireNext = true;
  assert.equal((await call("list_campaigns")).error, false);
  assert.notEqual(last().auth, old);
});
