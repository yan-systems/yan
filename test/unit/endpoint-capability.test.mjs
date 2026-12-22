import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { load } from "./harness.mjs";

const openai = createRequire(import.meta.url)("../../server/model/openai.js");
const payload = { model: "qwen", messages: [{ role: "user", content: "test" }], reasoning_effort: "medium" };
const profile = (baseUrl, api = "openai") => ({ id: "p", model: "qwen", baseUrl, api, apiKey: "synthetic" });

test("通用中转中的厂商字符串不是接口能力：保留原思考字段、不附加目录筛选", () => {
  for (const url of [
    "https://relay.test/v1/siliconflow-router",
    "https://relay.test/v1?source=siliconflow",
    "https://not-siliconflow.example/v1",
    "https://siliconflow.cn.other.test/v1",
    "https://my-vllm.aliyuncs.com/v1",
    "https://relay.test/dashscope/v1",
    "https://dashscope.aliyuncs.com.other.test/v1",
    "https://workspace.cn-beijing.maas.aliyuncs.com.other.test/v1"
  ]) {
    const c = profile(url);
    const result = openai.request(payload, c);
    assert.equal(result.reasoning_effort, "medium", url);
    assert.equal(result.enable_thinking, undefined, url);
    assert.equal(openai.levels(c), null, url);
    assert.equal(openai.modelsUrl(c, "").searchParams.has("sub_type"), false, url);
  }
});

test("保留硅基流动官方域名与用户明确选择；保留百炼旧域名、Coding Plan、地域工作空间", () => {
  for (const c of [
    profile("https://api.siliconflow.cn/v1"),
    profile("https://api.siliconflow.com/v1"),
    profile("https://relay.test/v1", "siliconflow")
  ]) {
    const result = openai.request(payload, c);
    assert.equal(result.reasoning_effort, undefined);
    assert.equal(result.thinking_budget, 8192);
    assert.equal(openai.modelsUrl(c, "").searchParams.get("sub_type"), "chat");
  }
  for (const host of [
    "dashscope.aliyuncs.com",
    "dashscope-intl.aliyuncs.com",
    "dashscope-us.aliyuncs.com",
    "cn-hongkong.dashscope.aliyuncs.com",
    "coding-intl.dashscope.aliyuncs.com",
    "workspace.cn-beijing.maas.aliyuncs.com",
    "trial.ap-southeast-1.maas.aliyuncs.com",
    "token-plan.ap-southeast-1.maas.aliyuncs.com"
  ]) {
    const c = profile("https://" + host + "/compatible-mode/v1");
    assert.equal(openai.request(payload, c).thinking_budget, 8192, host);
    assert.deepEqual(openai.levels(c), ["low", "medium", "high", "max"], host);
  }
});

test("旧配置的 Anthropic 推定只认正式域名；明示协议优先", () => {
  const f = load(["profileApi"]);
  assert.equal(f.profileApi({ baseUrl: "https://api.anthropic.com" }), "anthropic");
  assert.equal(f.profileApi({ baseUrl: "https://generic.test/v1?source=anthropic.com" }), "openai");
  assert.equal(f.profileApi({ baseUrl: "https://api.anthropic.com.other.test/v1" }), "openai");
  assert.equal(f.profileApi(profile("https://api.anthropic.com")), "openai");
  assert.equal(f.profileApi(profile("https://relay.test/v1", "anthropic")), "anthropic");
});

test("能力记录属于真实协议、地址和模型：前一配置的 none 不在新探测失败时生效", () => {
  const f = load(["reasoningProbeKey", "profileReasoningLevels", "reasoningProbed", "normalizeStoreData"]);
  const p = profile("https://relay.test/v1");
  p.reasoningLevels = "none";
  p.reasoningProbed = f.reasoningProbeKey(p);
  assert.deepEqual(f.profileReasoningLevels(p), []);
  for (const api of ["siliconflow", "chatgpt", "anthropic"]) {
    const next = { ...p, api };
    assert.notEqual(f.reasoningProbeKey(next), p.reasoningProbed);
    assert.equal(f.reasoningProbed(next), false);
    assert.deepEqual(f.profileReasoningLevels(next), ["low", "medium", "high", "max"]);
  }
  assert.deepEqual(f.profileReasoningLevels({ ...p, model: "another" }), ["low", "medium", "high", "max"]);
  // A newly scoped manual record stays valid after loading.
  const manual = { ...p, api: "siliconflow", reasoningLevels: "low" };
  manual.reasoningProbed = "manual|" + f.reasoningProbeKey(manual);
  const loaded = f.normalizeStoreData({ profiles: [manual] }).profiles[0];
  assert.equal(loaded.reasoningProbed, manual.reasoningProbed);
  assert.deepEqual(f.profileReasoningLevels(loaded), ["low"]);
});

test("旧键按旧版在同一个接口下会写的拼法迁移；跨接口的旧键不认", () => {
  const f = load(["reasoningProbeKey", "profileReasoningLevels", "profileReasoningText", "reasoningProbed", "normalizeStoreData"]);
  const endpoint = "https://relay.test/v1",
    model = "qwen";
  // 旧版非 Anthropic 一律写 openai|地址|模型（硅基流动、ChatGPT 订阅在内）：按当前接口迁到新键
  for (const api of ["openai", "chatgpt", "siliconflow"]) {
    for (const prefix of ["", "manual|"]) {
      const p = { ...profile(endpoint, api), reasoningLevels: "none", reasoningProbed: prefix + "openai|" + endpoint + "|" + model };
      const restored = f.normalizeStoreData({ profiles: [p] }).profiles[0];
      assert.equal(restored.reasoningProbed, prefix + f.reasoningProbeKey(restored), api + prefix);
      assert.equal(f.reasoningProbed(restored), true, api + prefix);
      assert.equal(f.profileReasoningText(restored), "none", api + prefix);
      assert.deepEqual(f.profileReasoningLevels(restored), []);
    }
  }
  for (const prefix of ["", "manual|"]) {
    const p = {
      ...profile(endpoint, "anthropic"),
      reasoningLevels: "low",
      reasoningProbed: prefix + "anthropic|" + endpoint + "|" + model
    };
    const restored = f.normalizeStoreData({ profiles: [p] }).profiles[0];
    assert.equal(restored.reasoningProbed, prefix + f.reasoningProbeKey(restored));
    assert.equal(f.reasoningProbed(restored), true);
    assert.deepEqual(f.profileReasoningLevels(restored), ["low"]);
  }
  // 当前接口与旧键的拼法对不上（旧时换过接口）：不迁移，等重探
  for (const [api, oldPrefix] of [
    ["anthropic", "openai"],
    ["openai", "anthropic"],
    ["siliconflow", "anthropic"]
  ]) {
    const p = { ...profile(endpoint, api), reasoningLevels: "none", reasoningProbed: oldPrefix + "|" + endpoint + "|" + model };
    const restored = f.normalizeStoreData({ profiles: [p] }).profiles[0];
    assert.equal(f.reasoningProbed(restored), false, api);
    assert.equal(f.profileReasoningText(restored), "", api);
    assert.deepEqual(f.profileReasoningLevels(restored), ["low", "medium", "high", "max"], api);
  }
});
