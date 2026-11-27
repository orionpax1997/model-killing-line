// openrouter.mjs — 模型名归一化 + OpenRouter 详情页链接
//
// 背景：AA 榜模型名带 effort 后缀（`GPT-5.6 Luna (max)`、`Claude Opus 5 (high)`…），
//   Vals AI 榜是「品牌全名 + org 前缀」（`Claude Sonnet 5.5` / `anthropic_claude-sonnet-5-5`），
//   CommandCode 榜是 `MiMo V2.6 Flash` 这种空格名，都不能直接拼 URL。
//   OpenRouter 详情页形如 https://openrouter.ai/<org>/<slug>（如 meta/muse-spark-1.3），
//   本模块做两件事：归一化（去括号后缀 → 小写 hyphen slug）+ 按 creator/前缀/页面路径定 org。
//
// 链接策略：
//   - 能精确命中的拼详情页（已用 curl 逐个验证 title 非软 404，见下 OVERrides/SEARCH_ONLY 注释）；
//   - 命中不了的（如 `Quasar 438B`、`Qwen3.8-Flash-Next` 在 OR 无详情页）回退到
//     https://openrouter.ai/models?q=<name> 搜索页，保证每个模型名都可点。
//
// 用法: import { normalizeSlug, aaLink, dsLink } from './openrouter.mjs';
//
// ⚠ 厂商前缀：榜名带前缀时（'Tencent Hy4'）OR 的 slug 不带（'hy4'）。
//   厂商名单只写在 lib/canon.mjs（stripVendor）——这里不再抄一份。
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { outputDir } from './net-fetch.mjs';
import { stripVendor } from './canon.mjs';

const normKey = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** 去括号 effort 后缀 → 小写 hyphen slug（保留版本号里的点） */
export const normalizeSlug = (name) => {
  let s = name.toLowerCase().replace(/\(.*?\)/g, ' ');
  s = s.replace(/\binstant\b/g, ' '); // `GPT-5.5 Instant (June 2026)` → `gpt-5.5`
  return s.replace(/[^a-z0-9.]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
};

// AA creator（feeds/aa.mjs 抓到的 Creator 列）→ OpenRouter org
const CREATOR_TO_ORG = new Map(Object.entries({
  'openai': 'openai',
  'google': 'google',
  'anthropic': 'anthropic',
  'deepseek': 'deepseek',
  'z ai': 'z-ai',
  'kimi': 'moonshotai',
  'moonshotai': 'moonshotai',
  'spacexai': 'x-ai',
  'x-ai': 'x-ai',
  'alibaba': 'qwen',
  'meta': 'meta',
  'nvidia': 'nvidia',
  'thinking machines': 'thinkingmachines',
  'tencent': 'tencent',
  'xiaomi': 'xiaomi',
  'minimax': 'minimax',
  'inclusionai': 'inclusionai',
  'mistral': 'mistralai',
  'stepfun': 'stepfun',
  'cohere': 'cohere',
  'upstage': 'upstage',
  'ibm': 'ibm',
  'reflection': 'reflection',
}));

// DeepSWE 榜无 creator 列，按模型前缀推 org（与 logos.mjs 的前缀映射同构）
// （fetch.mjs 已被 fetch-vc.mjs 取代，dsLink 只剩 CommandCode 榜的 PLANS_LINK 在用）
const PREFIX_TO_ORG = [
  ['gpt-', 'openai'],
  ['gemini', 'google'],
  ['claude', 'anthropic'],
  ['glm-', 'z-ai'],
  ['kimi', 'moonshotai'],
  ['grok', 'x-ai'],
  ['qwen', 'qwen'],
  ['muse', 'meta'],
  ['deepseek', 'deepseek'],
  ['mimo-', 'xiaomi'],
  ['minimax', 'minimax'],
  ['mistral', 'mistralai'],
  ['hy3', 'tencent'],
  ['inkling', 'thinkingmachines'],
  ['nemotron', 'nvidia'],
  // OpenCode Go 榜的模型名是「品牌 + 空格」写法（`LongCat-2.0` / `Hy4` / `Step 5 Preview`），
  // 上面那批 `gpt-` / `mimo-` 连写前缀匹配不到——dsLink 会先把空格压成 `-` 再匹配，
  // 所以这里补的是「归一化之后」的前缀。
  ['longcat', 'meituan'],
  ['hy3', 'tencent'],
  ['hy4', 'tencent'],
  ['step-', 'stepfun'],
];

// 归一化后仍与 OR 实际 slug 有出入的个例（curl 验证过右侧 200 且 title 正常）
const SLUG_OVERRIDE = {
  'deepseek-v4-flash-vision': 'deepseek-v4-flash-vision-exp',
  // OR 上只有版本化 slug（API 返回 canonical_slug `nvidia/nemotron-3-ultra-550b-a55b-20260604`），短 slug 是软 404
  'nemotron-3-ultra': 'nemotron-3-ultra-550b-a55b',
  // DS 简写名 → OR 实际带日期 slug 的手动映射（DS 的 `deepseek-v4-flash` 对应 OR 上
  // 原版创建于 0731 的 entry；`deepseek-v4-pro` 对应 0813 的 entry。这种 DS→OR 加日期的
  // 方向无法用 strip 启发式归一化，只能 dict）。AA 的 normalizeSlug 输出是
  // `deepseek-v4-flash-0731`/`deepseek-v4-pro-0813`（本身带日期），不会命中下面两条 key。
  'deepseek-v4-flash': 'deepseek-v4-flash-0731',
  'deepseek-v4-pro': 'deepseek-v4-pro-0813',
  // Vals AI（Vibe Code Bench）的 slug 与 OR 实际 id 的出入（已用 https://openrouter.ai/api/v1/models
  // 的 452 个 id 逐个核对；核对不上的模型统一走搜索页，不猜详情页）
  'mistral-large-4': 'mistral-large-4-0',
  'mistral-medium-3.5': 'mistral-medium-3-5',
  'qwen3.8-max': 'qwen3.8-max-0902',
  'qwen3.8-max-0902': 'qwen3.8-max-0902',
  'beam-1.0': 'beam-1.0-501b-a23b',
  // 带评测日期的老版本（OR 只保留 -preview 后缀的 entry）
  'gemini-3-flash': 'gemini-3-flash-preview',
  // vals 的 `Muse Spark 1.3 Max` 在 OR 上只有基础版详情页（max 是同一页的 effort 变体）
  'muse-spark-1.3-max': 'muse-spark-1.3',
  // AA 的 `Tencent Hy4` → OR 上是 `tencent/hy4`（不带品牌前缀）
  'tencent-hy4': 'hy4',
};
// OR 无详情页（打开是软 404，title 只有 `OpenRouter`），只能走搜索页
const SEARCH_ONLY = new Set(['qwen3.8-flash-next', 'quasar-438b', 'ling-3.1-flash-1019']);

export const searchUrl = (name) => `https://openrouter.ai/models?q=${encodeURIComponent(name)}`;

// ---- OR 真实模型 id 清单（详情页链接的「存在性」判据）----
// 手写 SLUG_OVERRIDE / SEARCH_ONLY 会漏：AA 上新模型一上榜，拼出来的详情页就是软 404
// （本轮实测 9 个：meta/muse-wonder-full、nvidia/nvidia-nemotron-3-nano-4b…）。
// openrouter.mjs 这个源每次 fetch 会把 https://openrouter.ai/api/v1/models 的 id 清单
// 落成 or-ids.json；有了它，build() 才能判断「这个 org/slug 在 OR 上真的存在吗」——
// 不存在就退回搜索页（宁可搜索页，也不要点进去是个软 404）。
// 没有清单文件（还没跑 fetch）→ 保持旧行为：能拼就拼。
let OR_IDS = null;          // Set<string>，小写
let OR_BY_SLUG = null;      // Map<string, string>：slug → 完整 id（org 猜错时能纠正）
let OR_IDS_TRIED = false;
const orIdsPath = () => {
  try { return path.join(outputDir(), 'or-ids.json'); } catch { return null; }
};
const loadOrIds = () => {
  if (OR_IDS_TRIED) return OR_IDS;
  OR_IDS_TRIED = true;
  try {
    const p = orIdsPath();
    if (!p || !existsSync(p)) return null;
    const j = JSON.parse(readFileSync(p, 'utf8'));
    const ids = (Array.isArray(j) ? j : (j.ids ?? [])).map((s) => String(s).toLowerCase());
    if (!ids.length) return null;
    OR_IDS = new Set(ids);
    OR_BY_SLUG = new Map();
    for (const id of ids) {
      const s = id.includes('/') ? id.slice(id.indexOf('/') + 1) : id;
      if (!OR_BY_SLUG.has(s)) OR_BY_SLUG.set(s, id);   // 同 slug 多 org 时取第一个
    }
    return OR_IDS;
  } catch { return null; }
};

/** 这个 org/slug 在 OR 上真的存在吗？返回修正后的 id，或 null（该走搜索页）。
 *  1. 直接命中（org/slug，或它的 :free / :batch 变体）；
 *  2. org 猜错但 slug 存在 → 用 OR 上真实的那个 id（`nvidia-nemotron-3-nano-4b` → `nvidia/nemotron-3-nano-4b`）。 */
const orRealId = (org, slug) => {
  const ids = loadOrIds();
  if (!ids) return null;                       // 没有清单 → 不校验
  const id = `${org}/${slug}`.toLowerCase();
  if (ids.has(id)) return id;
  if (ids.has(id + ':free') || ids.has(id + ':batch')) return id;
  const bySlug = OR_BY_SLUG.get(slug.toLowerCase());
  if (bySlug) return bySlug;
  return null;
};

const build = (displayName, slug, org) => {
  // OR 的 qwen 命名不带「qwen-」后面那个横线（qwen3.8-omni-flash / qwen4-max），
  // 榜上的名字是空格写法（'Qwen 3.8 Omni Flash' → 'qwen-3.8-omni-flash'）→ 去掉。
  // 2.5 及更老在 OR 上确实是 qwen-2.5-…（带横线），所以只改 3.x / 4.x。
  const qwenFixed = slug.replace(/^qwen-(?=[34](?:\.|-|$))/, 'qwen');
  const finalSlug = SLUG_OVERRIDE[qwenFixed] ?? qwenFixed;
  if (!org || SEARCH_ONLY.has(finalSlug)) {
    return { slug: finalSlug, url: searchUrl(displayName), exact: false };
  }
  const real = orRealId(org, finalSlug);
  // 有清单且查不到 → 这个模型 OR 上没有（或 slug 对不上）→ 退搜索页，不给软 404
  if (real === null && loadOrIds()) {
    return { slug: finalSlug, url: searchUrl(displayName), exact: false };
  }
  const realOrg = real ? real.slice(0, real.indexOf('/')) : org;
  const realSlug = real ? real.slice(real.indexOf('/') + 1) : finalSlug;
  return { slug: realSlug, url: `https://openrouter.ai/${realOrg}/${realSlug}`, exact: true };
};

/** AA 行：aaLink(model, creator)，如 ('Muse Spark 1.3 (max)', 'Meta') → meta/muse-spark-1.3 */
export const aaLink = (model, creator) =>
  build(model, normalizeSlug(model), CREATOR_TO_ORG.get(normKey(creator ?? '')) ?? null);

// AA 榜的模型名带品牌前缀（`Tencent Hy4`），而 OR / 编码榜 / 订阅榜写 `hy4`——
// 归一化后是两个不同的 key。这里给出别名，让别处的 `hy4` 能认到 AA 那一行。
export const AA_CANON_ALIAS = Object.freeze({ 'tencent-hy4': ['hy4'] });

// Vals AI 详情页路径里的 org 前缀 → OpenRouter org。核对不上的（devin/ant 等 OR 侧
// 没有同名 org 的）故意不写 → build() 拿到 null org，自动回退搜索页。
const VALS_ORG_TO_OR = new Map(Object.entries({
  anthropic: 'anthropic',
  google: 'google',
  openai: 'openai',
  deepseek: 'deepseek',
  meta: 'meta',
  xiaomi: 'xiaomi',
  kimi: 'moonshotai',
  zai: 'z-ai',
  alibaba: 'qwen',
  ant: 'inclusionai',
  minimax: 'minimax',
  stepfun: 'stepfun',
  nvidia: 'nvidia',
  thinkingmachines: 'thinkingmachines',
  inception: 'inception',
  fireworks: 'fireworks',
  reflection: 'reflection',
  mistralai: 'mistralai',
  grok: 'x-ai',
  cursor: 'cursor',
  poolside: 'poolside',
  baseten: 'baseten',
  tencent: 'tencent',
}));

/** Vals AI 行：vcLink(model, org)，org 取自详情页路径 `/models/<org>_<slug>`，
 *  如 ('Claude Sonnet 5.5', 'anthropic') → anthropic/claude-sonnet-5.5。
 *  Vibe Code Bench 与 Terminal-Bench 4.0 两个榜同构，都用这个函数。
 *  没有 org（老版本数据）时回退搜索页（build 拿到 null org 自动处理）。 */
export const vcLink = (model, org) => {
  const o = VALS_ORG_TO_OR.get(String(org ?? '').toLowerCase()) ?? null;
  // OR 上 Qwen 的 id 是 `qwen3.8-27b`（品牌与版本连写），Vals/AA 写 `Qwen 3.8 27B`
  const slug = normalizeSlug(model).replace(/^qwen-/, 'qwen');
  return build(model, slug, o);
};

/** Terminal-Bench 4.0 行（Vals AI 同站同源）：tbLink(model, org) = vcLink 的同义别名。
 *  旧 tbench.ai 榜模型名不带品牌前缀、org 是 'Anthropic'/'Z.ai' 这种 Creator 列，
 *  那时走 aaLink；换源后 TB 与 Vibe Code Bench 一样是 `/models/<org>_<slug>` 详情页，
 *  统一按 Vals org 前缀拼链接。 */
export const tbLink = vcLink;

/** 订阅套餐类行（CommandCode / OpenCode Go）：dsLink(model)，如 'gemini-3.8-flash' → google/gemini-3.8-flash
 *  先把空格/下划线压成连字符再匹配前缀：OpenCode 写 `GPT 6 Luna` / `MiMo-V2.6-Flash`，
 *  不归一化会漏掉 `gpt-`（名字里是空格）这一整批，表现为「同一模型在 AA tab 有详情页、在 OpenCode tab 只有搜索页」。 */
export const dsLink = (model) => {
  // 先用原名试一次，再用 canon.stripVendor 剥掉厂商前缀试一次。
  // 以前只用原名：'Tencent Hy4' 匹配不到前缀表里的 ['hy4','tencent']（前缀表记的是**归一化后**
  // 的写法），于是回退搜索页——同一个模型在 AA tab 有详情页、在订阅两榜 tab 只有搜索页，
  // 解读里的链接也跟着变搜索页。厂商名单用 canon 的，别在这儿再抄一份。
  for (const cand of [model, stripVendor(model)]) {
    const s = cand.toLowerCase().replace(/[\s_]+/g, '-');
    const org = (PREFIX_TO_ORG.find(([p]) => s.startsWith(p)) ?? [])[1] ?? null;
    if (org) return build(model, normalizeSlug(cand), org);
  }
  // 两个候选都匹配不上 → 搜索页（displayName 用原名，搜索页里搜得到）
  return build(model, normalizeSlug(model), null);
};
