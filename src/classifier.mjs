export const CLASSIFICATION_RULE_VERSION = "2026.07.27-v1.7";

export const PLATFORM_LABELS = Object.freeze({
  chatgpt: "ChatGPT / OpenAI",
  claude: "Claude",
  gemini: "Gemini / Google AI",
  grok: "Grok / X",
  ai_coding: "AI 编程工具",
  ai_image_video: "AI 图片 / 视频",
  ai_audio: "AI 音频",
  ai_office_search: "AI 搜索 / 办公",
  api_credit: "API / CDK / 额度",
  email_account: "邮箱 / 基础账号",
  verification: "验证 / 辅助服务",
  other: "其他 / 待分类",
});

export const DELIVERY_TYPE_LABELS = Object.freeze({
  finished_account: "成品号",
  recharge: "代充 / 直充",
  invitation_seat: "邀请 / 团队席位",
  cdk: "CDK / 卡密",
  api_credit: "API / 额度",
  rental: "租用",
  verification_service: "验证服务",
  support_service: "辅助服务",
  account: "普通账号",
  unknown: "交付未知",
});

export const ACCOUNT_MODE_LABELS = Object.freeze({
  exclusive: "独享",
  shared: "共享 / 拼车",
  parent: "母号",
  seat: "子号 / 席位",
  unknown: "形态未知",
});

const PRODUCT_LABELS = Object.freeze({
  "chatgpt-free-account": "ChatGPT 普通账号",
  "chatgpt-plus": "ChatGPT Plus",
  "chatgpt-go": "ChatGPT Go",
  "chatgpt-pro": "ChatGPT Pro",
  "chatgpt-team-business": "ChatGPT Team / Business",
  "chatgpt-k12": "ChatGPT K12 / 教育版",
  "chatgpt-pro-5x": "ChatGPT Pro 5x",
  "chatgpt-pro-20x": "ChatGPT Pro 20x",
  "chatgpt-codex": "ChatGPT Codex",
  "claude-account": "Claude 普通账号",
  "claude-pro": "Claude Pro",
  "claude-team-standard": "Claude Team Standard",
  "claude-team-premium": "Claude Team Premium",
  "claude-max-5x": "Claude Max 5x",
  "claude-max-20x": "Claude Max 20x",
  "claude-code": "Claude Code",
  "gemini-account": "Google / Gemini 普通账号",
  "gemini-pro": "Gemini Pro",
  "gemini-ultra": "Gemini Ultra",
  "gemini-flow": "Gemini Flow",
  "grok-account": "Grok 普通账号",
  "supergrok": "SuperGrok",
  "supergrok-heavy": "SuperGrok Heavy",
  "cursor-free": "Cursor 免费账号",
  "cursor-pro": "Cursor Pro",
  "github-copilot": "GitHub Copilot",
  windsurf: "Windsurf",
  kiro: "Kiro",
  replit: "Replit",
  "midjourney-subscription": "Midjourney 订阅",
  "sora-subscription": "Sora 订阅",
  "runway-subscription": "Runway 订阅",
  "kling-subscription": "可灵订阅 / 积分",
  "dreamina-subscription": "即梦订阅 / 积分",
  "suno-pro": "Suno Pro",
  "suno-premier": "Suno Premier",
  "udio-subscription": "Udio 订阅",
  "elevenlabs-subscription": "ElevenLabs 订阅",
  perplexity: "Perplexity",
  poe: "Poe",
  "notion-ai": "Notion AI",
  gamma: "Gamma",
  "openai-api": "OpenAI API / 额度",
  "claude-api": "Claude API / 额度",
  "gemini-api": "Gemini / Flow API 额度",
  "grok-api": "Grok API / 额度",
  "general-api": "通用 API / 额度",
  "gmail-account": "Gmail / Google 邮箱",
  "outlook-account": "Outlook / Hotmail 邮箱",
  "icloud-account": "iCloud 邮箱",
  "edu-email": "教育邮箱",
  "general-email": "通用邮箱",
  "phone-verification": "接码 / 手机验证",
  "kyc-verification": "KYC / 实名验证",
  "refund-service": "退款服务",
  "account-support": "账号辅助服务",
  "other-unknown": "其他 / 待分类",
});

function normalized(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase("zh-CN")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function has(text, pattern) {
  return pattern.test(text);
}

function detectBrand(text) {
  if (has(text, /chat\s*gpt|chatgpt|open\s*ai|openai|codex|\bgpt\b|\bgpt[-_]?(?:plus|pro|team|go|business|\d)/i)) return "chatgpt";
  if (has(text, /claude|anthropic|克劳德/i)) return "claude";
  if (has(text, /gemini|google\s*(?:ai|one)|谷歌\s*(?:ai|会员)|flow\s*api/i)) return "gemini";
  if (has(text, /super\s*grok|\bgro+k\b|\bgork\b/i)) return "grok";
  if (has(text, /cursor|copilot|windsurf|\bkiro\b|replit|codeium/i)) return "ai_coding";
  if (has(text, /midjourney|\bmj\s*(?:代充|会员|订阅|账号)|\bsora\b|runway|可灵|kling|即梦|dreamina/i)) return "ai_image_video";
  if (has(text, /\bsuno\b|\budio\b|elevenlabs/i)) return "ai_audio";
  if (has(text, /perplexity|\bpoe\b|notion\s*ai|\bgamma\b|grammarly/i)) return "ai_office_search";
  return "";
}

function isVerificationService(text) {
  if (has(text, /\bkyc\b|真人验证|实名认证|实名验证|人脸验证|persona\s*认证|cyber\s*认证/i)) return true;
  if (has(text, /退款服务|自助退款|账户退款|账号退款|退款完成/i)) return true;
  if (has(text, /接码服务|接码一次|一次成功接码|专用接码|实体卡接码|接码美国|接码api|codex\s*接码/i)) return true;
  if (has(text, /接码/i) && has(text, /接码率|无限次接码|每个号码|号码可绑|实体卡|有效期/i) && !has(text, /plus|\bpro\b|max\s*(?:5|20)x|会员|订阅|成品号/i)) return true;
  // 已接码/未接码/不接码 describe an account's verification STATE, not a
  // verification service being sold — exclude them from the service check.
  const serviceWords = has(text, /(?<![已未不])接码|手机验证|短信验证|验证码/i);
  const productWords = has(text, /成品号|账号|帐号|月卡|年卡|会员|订阅|plus|\bpro\b|max\s*(?:5|20)x|super\s*grok|邮箱|gmail|outlook|hotmail|icloud|白号|普号|\bfree\b/i);
  return serviceWords && !productWords;
}

function isApiProduct(text) {
  const apiWord = has(text, /\bapi\b|sub2\s*api|cpa\s*(?:\+|\/)?\s*sub2|json\s*发货|接口额度|中转站|中转额度|\bkey\b|令牌额度|token\s*额度|\d+\s*(?:美金|美元|刀)\s*(?:api)?额度|中转\s*\d+\s*(?:刀|美金|美元)|额度\s*\|?\s*\d+\s*(?:美金|美元|刀)/i);
  const cdkWord = has(text, /\bcdk\b|兑换码|卡密/i);
  const subscriptionWord = has(text, /月卡|年卡|会员|订阅|成品号|代充|直充|super\s*grok|plus|\bpro\b|max\s*(?:5|20)x/i);
  return apiWord || (cdkWord && !subscriptionWord);
}

function isEmailProduct(text, brand) {
  const emailWord = has(text, /邮箱|gmail|outlook|hotmail|icloud|mail\.com|教育邮|\bedu\b/i);
  if (!emailWord) return false;
  const explicitProvider = has(text, /gmail|outlook|hotmail|icloud|mail\.com|教育邮|\bedu\b|谷歌邮箱|微软邮箱|苹果邮箱/i);
  const explicitAiProduct = has(text, /chat\s*gpt|chatgpt|claude|gemini|grok|cursor|plus|\bpro\b|max\s*(?:5|20)x|会员|订阅|月卡|年卡/i);
  if (explicitProvider && !explicitAiProduct) return true;
  const membershipWord = explicitAiProduct || has(text, /成品号/i);
  return !brand || !membershipWord;
}

function explicitChatGptFreeAccount(text) {
  return has(
    text,
    /(?:chat\s*gpt|chatgpt|\bgpt\b)?\s*free\s*(?:account\b|账号|帐号|账户|号)|(?:免费|普通|普|白|裸|初始)(?:账号|帐号|账户|号)/i,
  );
}

function explicitChatGptNonPlus(text) {
  return has(
    text,
    /(?:非|不是|并非|无|没有|未开通|不带)\s*(?:chat\s*gpt\s*)?plus|(?:not|no|without)\s+(?:chat\s*gpt\s*)?plus|非会员|无会员|未开会员|未订阅|无订阅/i,
  );
}

function chatGptPlusUpgradeBase(text) {
  return has(
    text,
    /(?:开|升|充)\s*plus\s*(?:专用|底号|用)|plus\s*(?:开通|升级)?\s*(?:专用|底号)|(?:可|能)\s*(?:开通|升级)\s*plus/i,
  );
}

function chatGptPlusFulfillment(text) {
  return has(
    text,
    /(?:plus.{0,10}(?:在线代开|代开|开通|代充|直充|充值)|(?:在线代开|代开|开通|代充|直充|充值).{0,10}plus)/i,
  );
}

function paidChatGptProduct(text) {
  // Multiplier tiers appear as "Pro 20X", "20×pro", "PRO x5", "pro20x" etc.
  if (has(text, /pro\s*[-_]?\s*20\s*[x×]|pro\s*[x×]\s*20|20\s*[x×]\W{0,6}pro|pro20x|200\s*(?:刀|美金|美元)/i)) return "chatgpt-pro-20x";
  if (has(text, /pro\s*[-_]?\s*5\s*[x×]|pro\s*[x×]\s*5|5\s*[x×]\W{0,6}pro|pro5x|100\s*(?:刀|美金|美元)/i)) return "chatgpt-pro-5x";
  if (has(text, /\bk\s*[-_]?\s*12\b|k12|教育版|中小学/i)) return "chatgpt-k12";
  if (has(text, /team|business|bug\s*team/i)) return "chatgpt-team-business";
  if (has(text, /chat\s*gpt\s*go|chatgptgo|\bgpt\s*go\b/i)) return "chatgpt-go";
  // Explicit "Plus" wins over codex: listings like "PLUS 成品 codex可用" are
  // Plus accounts (codex ships with Plus); generic subscription words stay
  // below codex so "codex月卡" still classifies as codex.
  if (has(text, /plus/i)) return "chatgpt-plus";
  if (has(text, /codex/i)) return "chatgpt-codex";
  if (has(text, /\bpro\b/i)) return "chatgpt-pro";
  if (has(text, /月卡|会员|订阅/i)) return "chatgpt-plus";
  return "";
}

function resolveChatGptProduct(title, category) {
  if (explicitChatGptFreeAccount(title) || chatGptPlusUpgradeBase(title)) {
    return { product: "chatgpt-free-account", evidence: "explicit_free" };
  }
  if (explicitChatGptNonPlus(title) && !chatGptPlusFulfillment(title)) {
    return { product: "chatgpt-free-account", evidence: "explicit_free" };
  }

  const titleProduct = paidChatGptProduct(title);
  if (titleProduct) return { product: titleProduct, evidence: "title_tier" };

  const categoryProduct = paidChatGptProduct(category);
  if (categoryProduct) return { product: categoryProduct, evidence: "category_tier" };

  return { product: "chatgpt-free-account", evidence: "default_account" };
}

function canonicalFor(platform, text) {
  if (platform === "verification") {
    if (has(text, /\bkyc\b|真人验证|实名认证|实名验证|人脸验证|persona\s*认证|cyber\s*认证/i)) return "kyc-verification";
    if (has(text, /退款/i)) return "refund-service";
    if (has(text, /接码|手机验证|短信验证|验证码/i)) return "phone-verification";
    return "account-support";
  }
  if (platform === "api_credit") {
    if (has(text, /claude|anthropic/i)) return "claude-api";
    if (has(text, /gemini|google|flow\s*api/i)) return "gemini-api";
    if (has(text, /gro+k|gork/i)) return "grok-api";
    if (has(text, /chat\s*gpt|chatgpt|openai|codex|\bgpt\b/i)) return "openai-api";
    return "general-api";
  }
  if (platform === "email_account") {
    if (has(text, /教育邮|\bedu\b/i)) return "edu-email";
    if (has(text, /gmail|谷歌邮箱|google\s*(?:mail|邮箱)/i)) return "gmail-account";
    if (has(text, /outlook|hotmail|微软邮箱/i)) return "outlook-account";
    if (has(text, /icloud|苹果邮箱/i)) return "icloud-account";
    return "general-email";
  }
  if (platform === "chatgpt") {
    return resolveChatGptProduct(text, "").product;
  }
  if (platform === "claude") {
    // "Max20"/"20max" without the trailing x, "$200 (20x)" and bare "20x"
    // all mean Max 20x in real listings; same for the 5x tier.
    if (has(text, /max\s*[-_]?\s*20(?!\d)|20\s*[-_]?\s*max|\b20\s*[x×]|\$\s*200\b|200\s*(?:刀|美金|美元)/i)) return "claude-max-20x";
    if (has(text, /max\s*[-_]?\s*5(?!\d)|5\s*[-_]?\s*max|\b5\s*[x×]|\$\s*100\b|100\s*(?:刀|美金|美元)/i)) return "claude-max-5x";
    if (has(text, /team.*premium|premium\s*(?:seat|team|席位)/i)) return "claude-team-premium";
    if (has(text, /team.*standard|standard\s*(?:seat|team|席位)/i)) return "claude-team-standard";
    if (has(text, /claude\s*code/i)) return "claude-code";
    if (has(text, /\bpro\b|月卡|会员|订阅/i)) return "claude-pro";
    return "claude-account";
  }
  if (platform === "gemini") {
    if (has(text, /ultra/i)) return "gemini-ultra";
    if (has(text, /\bflow\b/i)) return "gemini-flow";
    if (has(text, /(?:^|[^a-z0-9])pro\b|\d+(?:\.\d+)+\s*pro\b|google\s*one|会员|订阅|年卡|月卡/i)) return "gemini-pro";
    return "gemini-account";
  }
  if (platform === "grok") {
    if (has(text, /heavy/i)) return "supergrok-heavy";
    if (has(text, /super\s*grok|grok\s*super|super\s+grok|会员|月卡|年卡|订阅/i)) return "supergrok";
    return "grok-account";
  }
  if (platform === "ai_coding") {
    if (has(text, /copilot/i)) return "github-copilot";
    if (has(text, /windsurf/i)) return "windsurf";
    if (has(text, /\bkiro\b/i)) return "kiro";
    if (has(text, /replit/i)) return "replit";
    if (has(text, /cursor.*(?:免费|free)|(?:免费|free).*cursor/i)) return "cursor-free";
    return "cursor-pro";
  }
  if (platform === "ai_image_video") {
    if (has(text, /midjourney|\bmj\b/i)) return "midjourney-subscription";
    if (has(text, /\bsora\b/i)) return "sora-subscription";
    if (has(text, /runway/i)) return "runway-subscription";
    if (has(text, /可灵|kling/i)) return "kling-subscription";
    return "dreamina-subscription";
  }
  if (platform === "ai_audio") {
    if (has(text, /suno.*premier|premier.*suno/i)) return "suno-premier";
    if (has(text, /suno/i)) return "suno-pro";
    if (has(text, /udio/i)) return "udio-subscription";
    return "elevenlabs-subscription";
  }
  if (platform === "ai_office_search") {
    if (has(text, /perplexity/i)) return "perplexity";
    if (has(text, /\bpoe\b/i)) return "poe";
    if (has(text, /notion/i)) return "notion-ai";
    return "gamma";
  }
  return "other-unknown";
}

function detectDelivery(text, platform) {
  if (platform === "verification") return has(text, /退款|解封|解绑|换绑/i) ? "support_service" : "verification_service";
  if (platform === "api_credit") return has(text, /\bcdk\b|兑换码|卡密/i) ? "cdk" : "api_credit";
  if (has(text, /代充|直充|充值|代开|秒充|秒冲|开通自己|开通你的|充到.*账号/i)) return "recharge";
  if (has(text, /\bcdk\b|兑换码|兑换链接|卡密|自助卡/i)) return "cdk";
  if (has(text, /邀请|席位|\bseat\b|子号|车位/i)) return "invitation_seat";
  if (has(text, /租用|出租|续租/i)) return "rental";
  if (has(text, /成品|日抛|速刷号|现货账号|现货帐号|发号/i)) return "finished_account";
  if (has(text, /账号|帐号|白号|普号|老号|free号|账户/i)) return "account";
  return "unknown";
}

function detectAccountMode(text) {
  if (has(text, /拼车|共享|合租|\d+\s*人车|车位/i)) return "shared";
  if (has(text, /独享|独立账号|个人账号/i)) return "exclusive";
  if (has(text, /母号|主号/i)) return "parent";
  if (has(text, /子号|席位|\bseat\b|邀请/i)) return "seat";
  return "unknown";
}

function durationFromText(text) {
  const cleaned = text
    .replace(/(?:质保|售后|保修)[^，,。;；]{0,12}/g, " ")
    .replace(/[^，,。;；]{0,12}(?:质保|售后|保修)/g, " ")
    .replace(/(?:卡密|cdk|兑换码)[^，,。;；]{0,8}有效期\s*\d+\s*(?:小时|h|天|日|月)/gi, " ");
  const year = cleaned.match(/(\d+(?:\.\d+)?)\s*(?:年|year)/i);
  if (year) return Math.round(Number(year[1]) * 365);
  const month = cleaned.match(/(\d+(?:\.\d+)?)\s*(?:个)?月|(?:一个月|单月|月卡|月订阅)/i);
  if (month) return month[1] ? Math.round(Number(month[1]) * 30) : 30;
  const day = cleaned.match(/(\d+)\s*(?:天|日)(?:卡|会员|订阅|有效|到期)?/i);
  if (day) return Number(day[1]);
  const week = cleaned.match(/(\d+)\s*(?:周|星期)|周卡/i);
  if (week) return week[1] ? Number(week[1]) * 7 : 7;
  return null;
}

function warrantyFromText(text) {
  if (has(text, /无质保|不质保|不保封|售出不退|不接受退款/i)) return { type: "none", days: 0 };
  if (has(text, /质保首登|首登质保|包登录|保登录/i)) return { type: "first_login", days: null };
  const before = text.match(/(?:质保|保修|售后)\s*(\d+)\s*(小时|h|天|日|个月|月|年)/i);
  const after = text.match(/(\d+)\s*(小时|h|天|日|个月|月|年)\s*(?:质保|保修|售后)/i);
  const match = before || after;
  if (!match && has(text, /质保一个月|整月质保|质保订阅|包月质保/i)) return { type: "duration", days: 30 };
  if (!match && has(text, /质保一年|整年质保/i)) return { type: "duration", days: 365 };
  if (!match) return { type: "unknown", days: null };
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === "小时" || unit === "h") return { type: "duration", days: Math.max(1, Math.ceil(amount / 24)) };
  if (unit === "个月" || unit === "月") return { type: "duration", days: amount * 30 };
  if (unit === "年") return { type: "duration", days: amount * 365 };
  return { type: "duration", days: amount };
}

function detectRegion(text) {
  const regions = [
    ["us", /美区|美国|usa|\bus\b/i],
    ["turkey", /土区|土耳其/i],
    ["india", /印区|印度|\bupi\b/i],
    ["nigeria", /尼区|尼日利亚/i],
    ["netherlands", /荷兰/i],
    ["europe", /欧区|欧洲/i],
    ["global", /全球|不限区|全区/i],
  ];
  return regions.find(([, pattern]) => has(text, pattern))?.[0] || "unknown";
}

function detectBinding(text) {
  if (has(text, /未绑|可换绑|未绑定/i)) return "unbound";
  if (has(text, /全绑|不可换绑/i)) return "fully_bound";
  if (has(text, /2fa|双重验证/i)) return "two_factor";
  if (has(text, /已接码|手机已验证|绑手机号/i)) return "phone_verified";
  if (has(text, /绑邮箱|邮箱登录|邮箱注册/i)) return "email_bound";
  return "unknown";
}

function riskFlags(text) {
  const flags = [];
  if (has(text, /拼车|共享|合租/i)) flags.push("shared");
  if (has(text, /日抛|速刷|当日抛|\d+天必死/i)) flags.push("short_lived");
  if (has(text, /无质保|不质保|质保首登|首登质保/i)) flags.push("short_warranty");
  if (has(text, /不退款|不接受退款|售出不退/i)) flags.push("no_refund");
  if (has(text, /手动发货|人工发货|需排队|预定/i)) flags.push("manual_delivery");
  if (has(text, /限.*区|地区限制|仅.*区/i)) flags.push("region_restricted");
  if (has(text, /\bkyc\b|实名|人脸/i)) flags.push("kyc");
  if (has(text, /中转|反代|cpa|sub2/i)) flags.push("transit_or_proxy");
  return [...new Set(flags)];
}

function priceUnit(platform, deliveryType, accountMode) {
  if (platform === "api_credit") return "per_credit_package";
  if (deliveryType === "invitation_seat" || accountMode === "seat") return "per_seat";
  if (deliveryType === "verification_service" || deliveryType === "support_service") return "per_service";
  return "per_account";
}

function confidenceFor(platform, canonicalProduct, deliveryType, text, inferredFromKeyword, evidence = "", inferredFromCategory = false) {
  if (platform === "other") return 0.2;
  let score = 0.72;
  if (canonicalProduct && !canonicalProduct.endsWith("account") && canonicalProduct !== "general-api" && canonicalProduct !== "general-email") score += 0.16;
  if (deliveryType !== "unknown") score += 0.05;
  if (has(text, /chatgpt|claude|gemini|super\s*grok|cursor|midjourney|suno|gmail|outlook|icloud|\bapi\b|接码|\bkyc\b/i)) score += 0.05;
  if (canonicalProduct.endsWith("account") && has(text, /账号|帐号|账户|白号|普号|free\s*号|邮箱|gmail|outlook|hotmail|icloud/i)) score += 0.05;
  if (inferredFromKeyword) score -= 0.12;
  if (inferredFromCategory) score -= 0.1;
  if (evidence === "category_tier") score -= 0.12;
  if (evidence === "default_account") score -= 0.08;
  return Math.min(0.98, Number(score.toFixed(2)));
}

export function classifyProduct({ name, categoryName = "", matchedKeyword = "" }) {
  const title = normalized(name);
  const category = normalized(categoryName);
  const text = `${title} ${category}`.trim();
  // Detect the brand from the TITLE first. Supplier categories are often
  // catch-alls like "GPT | Gemini | Claude | Grok" and must never override
  // an explicit brand in the product title.
  const titleBrand = detectBrand(title);
  const categoryBrand = detectBrand(category);
  const inferredFromCategory = !titleBrand && Boolean(categoryBrand);
  let brand = titleBrand || categoryBrand;
  const inferredFromKeyword = !brand && Boolean(detectBrand(normalized(matchedKeyword)));
  if (inferredFromKeyword) brand = detectBrand(normalized(matchedKeyword));
  // When the category names a DIFFERENT brand than the title, its tier words
  // (Pro/Max/...) belong to the wrong product line — classify from the title only.
  const canonicalText = titleBrand && categoryBrand && categoryBrand !== titleBrand ? title : text;
  let platform = brand;
  let reason = brand
    ? inferredFromKeyword
      ? `标题品牌不明确，使用采集关键词辅助：${PLATFORM_LABELS[brand]}`
      : inferredFromCategory
        ? `标题未识别品牌，使用货源分类判定：${PLATFORM_LABELS[brand]}`
        : `识别品牌：${PLATFORM_LABELS[brand]}`
    : "未识别品牌";

  if (isVerificationService(title)) {
    platform = "verification";
    reason = "服务词优先：识别为验证或辅助服务";
  } else if (isApiProduct(title)) {
    platform = "api_credit";
    reason = "交付词优先：识别为 API、CDK 或额度商品";
  } else if (isEmailProduct(title, brand)) {
    platform = "email_account";
    reason = "邮箱商品且未识别到明确会员商品";
  } else if (!platform) {
    platform = "other";
  }

  const productResolution = platform === "chatgpt"
    ? resolveChatGptProduct(title, categoryBrand && categoryBrand !== "chatgpt" ? "" : category)
    : { product: canonicalFor(platform, canonicalText), evidence: "" };
  const canonicalProduct = productResolution.product;
  if (productResolution.evidence === "explicit_free") {
    reason += "；标题明确标注 Free、普通号、白号或非 Plus";
  } else if (productResolution.evidence === "category_tier") {
    reason += "；标题未标注套餐，使用货源分类辅助识别";
  } else if (productResolution.evidence === "default_account") {
    reason += "；未发现付费套餐词，归入普通账号待复核";
  }
  const canonicalLabel = PRODUCT_LABELS[canonicalProduct] || PRODUCT_LABELS["other-unknown"];
  const deliveryType = detectDelivery(title, platform);
  const accountMode = detectAccountMode(title);
  const durationDays = durationFromText(title);
  const warranty = warrantyFromText(title);
  const region = detectRegion(title);
  const bindingState = detectBinding(title);
  const unit = priceUnit(platform, deliveryType, accountMode);
  const risks = riskFlags(title);
  const confidence = confidenceFor(
    platform,
    canonicalProduct,
    deliveryType,
    title,
    inferredFromKeyword,
    productResolution.evidence,
    inferredFromCategory,
  );
  const classificationStatus = confidence >= 0.85 ? "auto" : confidence >= 0.6 ? "review" : "unclassified";
  const comparable = platform !== "other" && canonicalProduct !== "other-unknown";
  const comparisonKey = comparable
    ? [canonicalProduct, deliveryType, accountMode, durationDays ?? "unknown", region, unit].join("|")
    : null;

  return {
    platform,
    canonicalProduct,
    canonicalLabel,
    deliveryType,
    accountMode,
    durationDays,
    warrantyType: warranty.type,
    warrantyDays: warranty.days,
    region,
    bindingState,
    priceUnit: unit,
    riskFlags: risks,
    comparisonKey,
    classificationConfidence: confidence,
    classificationStatus,
    classificationReason: `${reason}；标准商品：${canonicalLabel}`,
    classificationRuleVersion: CLASSIFICATION_RULE_VERSION,
    manualOverride: 0,
  };
}

export function manualClassification(input, existing = {}) {
  const platform = String(input?.platform || "");
  const canonicalProduct = String(input?.canonicalProduct || "");
  const deliveryType = String(input?.deliveryType || "");
  const accountMode = String(input?.accountMode || "");
  if (
    !Object.prototype.hasOwnProperty.call(PLATFORM_LABELS, platform)
    || !Object.prototype.hasOwnProperty.call(PRODUCT_LABELS, canonicalProduct)
    || !Object.prototype.hasOwnProperty.call(DELIVERY_TYPE_LABELS, deliveryType)
    || !Object.prototype.hasOwnProperty.call(ACCOUNT_MODE_LABELS, accountMode)
  ) {
    return null;
  }
  const durationDays = Number.isFinite(existing.durationDays) ? existing.durationDays : null;
  const region = existing.region || "unknown";
  const unit = priceUnit(platform, deliveryType, accountMode);
  const comparable = platform !== "other" && canonicalProduct !== "other-unknown";
  const comparisonKey = comparable
    ? [canonicalProduct, deliveryType, accountMode, durationDays ?? "unknown", region, unit].join("|")
    : null;
  return {
    platform,
    canonicalProduct,
    canonicalLabel: PRODUCT_LABELS[canonicalProduct],
    deliveryType,
    accountMode,
    durationDays,
    warrantyType: existing.warrantyType || "unknown",
    warrantyDays: Number.isFinite(existing.warrantyDays) ? existing.warrantyDays : null,
    region,
    bindingState: existing.bindingState || "unknown",
    priceUnit: unit,
    riskFlags: Array.isArray(existing.riskFlags) ? existing.riskFlags : [],
    comparisonKey,
    classificationConfidence: 1,
    classificationStatus: "manual",
    classificationReason: "人工指定分类",
    classificationRuleVersion: CLASSIFICATION_RULE_VERSION,
    manualOverride: 1,
  };
}

export function classificationCatalog() {
  return {
    ruleVersion: CLASSIFICATION_RULE_VERSION,
    platformLabels: PLATFORM_LABELS,
    productLabels: PRODUCT_LABELS,
    deliveryTypeLabels: DELIVERY_TYPE_LABELS,
    accountModeLabels: ACCOUNT_MODE_LABELS,
  };
}
