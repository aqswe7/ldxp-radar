import test from "node:test";
import assert from "node:assert/strict";
import { classifyProduct } from "../src/classifier.mjs";

test("classifies a ChatGPT Plus finished account without treating descriptive phone verification as a service", () => {
  const result = classifyProduct({
    name: "ChatGPT Plus 独享成品号 1个月 已接码 质保7天",
  });
  assert.equal(result.platform, "chatgpt");
  assert.equal(result.canonicalProduct, "chatgpt-plus");
  assert.equal(result.deliveryType, "finished_account");
  assert.equal(result.accountMode, "exclusive");
  assert.equal(result.durationDays, 30);
  assert.equal(result.warrantyDays, 7);
});

test("keeps explicitly free ChatGPT accounts out of Plus even when the source category says Plus", () => {
  const examples = [
    {
      name: "谷歌邮箱注册 ChatGPT Free账号 AT令牌+2FA已绑",
      categoryName: "【ChatGPT Plus】",
    },
    {
      name: "ChatGPT 高质量普号（白号）非Plus",
      categoryName: "GPT PLUS",
    },
    {
      name: "ChatGPT 免费号，可升级 Plus",
      categoryName: "AI会员分区",
    },
  ];

  for (const example of examples) {
    const result = classifyProduct(example);
    assert.equal(result.platform, "chatgpt", example.name);
    assert.equal(result.canonicalProduct, "chatgpt-free-account", example.name);
    assert.match(result.classificationReason, /标题明确标注/);
  }
});

test("keeps real Plus trial and activation goods in the Plus category", () => {
  const trial = classifyProduct({
    name: "GPT Plus Outlook邮箱 1月成品试用号",
    categoryName: "ChatGPT",
  });
  const activation = classifyProduct({
    name: "ChatGPT Plus 在线代开，需自带非Plus账号",
    categoryName: "ChatGPT",
  });

  assert.equal(trial.canonicalProduct, "chatgpt-plus");
  assert.equal(activation.canonicalProduct, "chatgpt-plus");
});

test("marks a Plus tier inferred only from the source category for review", () => {
  const result = classifyProduct({
    name: "pix支付 ChatGPT",
    categoryName: "ChatGPT Plus成品号",
  });

  assert.equal(result.canonicalProduct, "chatgpt-plus");
  assert.equal(result.classificationStatus, "review");
  assert.match(result.classificationReason, /货源分类辅助识别/);
});

test("gives phone verification and API products priority over brand membership", () => {
  const verification = classifyProduct({ name: "ChatGPT Codex 美区实体卡接码服务" });
  assert.equal(verification.platform, "verification");
  assert.equal(verification.canonicalProduct, "phone-verification");

  const api = classifyProduct({ name: "Claude API 500美元额度 CDK" });
  assert.equal(api.platform, "api_credit");
  assert.equal(api.canonicalProduct, "claude-api");
  assert.equal(api.deliveryType, "cdk");

  const reusableNumber = classifyProduct({
    name: "美区20天实体卡 ChatGPT接码 接码率98% 期限内可无限次接码",
  });
  assert.equal(reusableNumber.platform, "verification");
});

test("uses the collection keyword only as a low-confidence fallback", () => {
  const result = classifyProduct({
    name: "K12 Team 子号 含RT 仅反代",
    matchedKeyword: "ChatGPT",
  });
  assert.equal(result.platform, "chatgpt");
  assert.equal(result.canonicalProduct, "chatgpt-k12");
  assert.equal(result.classificationStatus, "review");
});

test("recognizes private transit API vocabulary", () => {
  const result = classifyProduct({
    name: "谷歌 GPT K12 成品1个 Sub2API JSON格式发货",
    matchedKeyword: "API",
  });
  assert.equal(result.platform, "api_credit");
  assert.equal(result.canonicalProduct, "openai-api");
});

test("separates specific subscription levels and comparison keys", () => {
  const pro20 = classifyProduct({ name: "ChatGPT Pro 20X 月卡 拼车3人车 质保30天" });
  const pro5 = classifyProduct({ name: "ChatGPT Pro 5X 月卡 独享 质保30天" });
  assert.equal(pro20.canonicalProduct, "chatgpt-pro-20x");
  assert.equal(pro20.accountMode, "shared");
  assert.equal(pro5.canonicalProduct, "chatgpt-pro-5x");
  assert.notEqual(pro20.comparisonKey, pro5.comparisonKey);
});

test("does not mistake card-key validity for subscription duration", () => {
  const result = classifyProduct({
    name: "ChatGPT Plus 月订阅 在线代开 卡密有效期3天",
  });
  assert.equal(result.durationDays, 30);
});

test("title brand beats a catch-all supplier category naming other brands", () => {
  const catchAll = "GPT | Gemini | Claude | Grok";
  const grok = classifyProduct({
    name: "Super Grok 稳定特殊渠道月卡独享成品号（质保首登）",
    categoryName: catchAll,
  });
  assert.equal(grok.platform, "grok");
  assert.equal(grok.canonicalProduct, "supergrok");

  const gemini = classifyProduct({
    name: "Gemini Pro 稳定特殊渠道年卡老号成品号（质保首登）",
    categoryName: catchAll,
  });
  assert.equal(gemini.platform, "gemini");
  assert.equal(gemini.canonicalProduct, "gemini-pro");

  const claude = classifyProduct({
    name: "克劳德 Claude Max 20X 月卡 2-3人拼车 成品号",
    categoryName: "ChatGPT",
  });
  assert.equal(claude.platform, "claude");
  assert.equal(claude.canonicalProduct, "claude-max-20x");
});

test("recognizes Claude Max tiers without the trailing x marker", () => {
  assert.equal(classifyProduct({ name: "Claude Max20 CDK自助激活 [质保订阅]" }).canonicalProduct, "claude-max-20x");
  assert.equal(classifyProduct({ name: "Claude 20max成品（质保一月订阅版）" }).canonicalProduct, "claude-max-20x");
  assert.equal(classifyProduct({ name: "Claude max $200订阅 20x 有质保 人工交付" }).canonicalProduct, "claude-max-20x");
  assert.equal(classifyProduct({ name: "Claude max $100订阅 5x 有质保 人工交付" }).canonicalProduct, "claude-max-5x");
  assert.equal(classifyProduct({ name: "Claude Pro 月卡成品号" }).canonicalProduct, "claude-pro");
});

test("recognizes ChatGPT Pro multiplier variants and bare Pro", () => {
  assert.equal(classifyProduct({ name: "ChatGPT 20×pro 一个月" }).canonicalProduct, "chatgpt-pro-20x");
  assert.equal(classifyProduct({ name: "ChatGPT 5×pro 一个月" }).canonicalProduct, "chatgpt-pro-5x");
  assert.equal(classifyProduct({ name: "Chatgpt PRO x5 一卡一充 代开一个月" }).canonicalProduct, "chatgpt-pro-5x");
  assert.equal(classifyProduct({ name: "ChatGPT 5x pro 代充 质保三十天" }).canonicalProduct, "chatgpt-pro-5x");
  assert.equal(classifyProduct({ name: "ChatGPT Pro iOS内购带账单" }).canonicalProduct, "chatgpt-pro");
});

test("routes dollar-amount quota and transit listings to api_credit", () => {
  const claudeQuota = classifyProduct({ name: "🔥Claude Max额度｜2000美金｜ claude fable 5" });
  assert.equal(claudeQuota.platform, "api_credit");
  assert.equal(claudeQuota.canonicalProduct, "claude-api");

  const transit = classifyProduct({ name: "GPT与Claude中转500刀" });
  assert.equal(transit.platform, "api_credit");

  const gptQuota = classifyProduct({ name: "🔥ChatGPT Pro额度｜1000美金｜ GPT 5.6-sol" });
  assert.equal(gptQuota.platform, "api_credit");
  assert.equal(gptQuota.canonicalProduct, "openai-api");
});

test("recognizes bare GPT, hyphen/bracket variants and codex as ChatGPT", () => {
  assert.equal(classifyProduct({ name: "GPT-PLUS--最新渠道--Codex未接码--质保首登" }).canonicalProduct, "chatgpt-plus");
  assert.equal(classifyProduct({ name: "谷歌注册GPT【plus】" }).canonicalProduct, "chatgpt-plus");
  assert.equal(classifyProduct({ name: "gpt PROx20官网充值（升级人工充值）" }).canonicalProduct, "chatgpt-pro-20x");
  const concatenated = classifyProduct({ name: "【质保首登】自营GPTPlus成品号1个月【icloud邮箱】" });
  assert.equal(concatenated.platform, "chatgpt");
  assert.equal(concatenated.canonicalProduct, "chatgpt-plus");
  const codex = classifyProduct({ name: "codex额度卡【新用户体验卡】" });
  assert.equal(codex.platform, "chatgpt");
  assert.equal(codex.canonicalProduct, "chatgpt-codex");
  const kyc = classifyProduct({ name: "GPT Cyber认证【Persona认证】" });
  assert.equal(kyc.platform, "verification");
  assert.equal(kyc.canonicalProduct, "kyc-verification");
});

test("verification-state words on accounts do not trigger the verification platform", () => {
  const account = classifyProduct({ name: "GPT 白号 已接码 带RT 未开会员" });
  assert.equal(account.platform, "chatgpt");
  assert.equal(account.canonicalProduct, "chatgpt-free-account");

  const service = classifyProduct({ name: "codex接码美国实卡api长效15-25天（gpt接码）" });
  assert.equal(service.platform, "verification");
  assert.equal(service.canonicalProduct, "phone-verification");
});

test("keeps email-only goods separate from AI memberships registered with email", () => {
  const email = classifyProduct({ name: "2024年 Gmail 谷歌邮箱带2FA" });
  const membership = classifyProduct({ name: "Gemini Pro 一年会员成品号 谷歌邮箱注册" });
  assert.equal(email.platform, "email_account");
  assert.equal(email.canonicalProduct, "gmail-account");
  assert.equal(membership.platform, "gemini");
  assert.equal(membership.canonicalProduct, "gemini-pro");
});


test("treats Plus-upgrade base accounts as Free inventory", () => {
  for (const name of [
    "ChatGPT 开plus专用号",
    "GPT 白号 可升级 Plus",
    "ChatGPT Plus开通专用底号",
  ]) {
    const result = classifyProduct({ name, categoryName: "ChatGPT Plus" });
    assert.equal(result.platform, "chatgpt");
    assert.equal(result.canonicalProduct, "chatgpt-free-account");
  }
});

test("recognizes compact Gemini version Pro names", () => {
  const result = classifyProduct({ name: "Gemini 3.1pro 成品号 月卡" });
  assert.equal(result.platform, "gemini");
  assert.equal(result.canonicalProduct, "gemini-pro");
});

test("explicit email provider titles beat an unrelated AI category", () => {
  const gmail = classifyProduct({ name: "Gmail 邮箱老号带 2FA", categoryName: "ChatGPT Plus" });
  const outlook = classifyProduct({ name: "Outlook 邮箱成品号", categoryName: "Gemini Pro" });
  assert.equal(gmail.platform, "email_account");
  assert.equal(gmail.canonicalProduct, "gmail-account");
  assert.equal(outlook.platform, "email_account");
  assert.equal(outlook.canonicalProduct, "outlook-account");
});
