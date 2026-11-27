// canon.mjs — 模型身份归一化（跨榜比较的唯一一份实现）
//
// 背景：各源给同一个模型起的名字不一样：
//
//   AA            'DeepSeek V4.1 Flash 1017 (Max)'   带评测构建号 + effort 括号
//   Vals 各榜      'DeepSeek V4.1 Flash 1017'          同样带构建号，无 effort
//   CommandCode   'DeepSeek V4.1 Flash (latest)'      "(latest)" = 该系列**最新构建**
//   OpenCode Go   'DeepSeek V4.1 Flash'                不带构建号
//   品牌前缀       AA 'Tencent Hy4'  vs  别处 'Hy4'
//
// 以前每个 feed 各写一份 canonKey + 一张别名表（plans 的 SLUG_OVERRIDE、go 的 AA_OVERRIDE、
// aa 的 AA_CANON_ALIAS…），同一条规则要改三处，漏一处就出现「榜上有这个模型，AA 那边却找不到分」
// ——最典型的是 CommandCode 的 'DeepSeek V4.1 Flash (latest)' 明明就是 AA 实测过的 1017 构建，
// 却因为两边名字差一个构建号被判成「⬜ 未实测」。这里把它收成一份。
//
// 三种身份（从严到宽）：
//   canonKey()   精确身份：去括号 + 只留字母数字 + 小写（**带**构建号）
//   familyKey()  家族：再去掉尾部构建号（1017 / 0813 / 0902 / 0731）
//   解析顺序     精确 → 品牌前缀剥离 → 显式别名 →（仅当名字带 "(latest)"）同族最新构建
//
// ⚠️ 家族**不等于**同一个模型：'DeepSeek V4.1 Flash' 与 'DeepSeek V4.1 Flash 1017' 在 OR 上
//   是两个不同的构建（stable slug → 0910 快照，1017 → 1017 快照）。所以家族键只在名字
//   明确写着 "(latest)" 时才用来回退——那正是厂商在说"我指的是最新那个"。

/** 去括号后缀：'(Max)' / '(latest)' / '(peak)' / '(off-peak)' / '(exp)' / '(02/26)' … */
const stripParen = (s) => String(s).replace(/\s*\([^)]*\)/g, ' ');

/** 规范键：去括号 + 只留字母数字 + 小写。带构建号。 */
export const canonKey = (name) => stripParen(name).replace(/[^a-z0-9]+/gi, '').toLowerCase();

// 厂商名（AA 的榜名带品牌，别处的榜名常常只写型号）：'Tencent Hy4' vs 'Hy4'。
// 只在**开头**剥，且只剥这些确知的厂商——剥多了会把两个不同模型撞成一个。
const VENDORS = [
  'tencent', 'deepseek', 'qwen', 'alibaba', 'moonshot', 'kimi', 'zhipu', 'zai',
  'minimax', 'xiaomi', 'meta', 'nvidia', 'mistral', 'anthropic', 'openai', 'google',
  'xai', 'spacexai', 'stepfun', 'meituan', 'inclusionai', 'ibm', 'upstage', 'cohere',
  'reflection', 'bytedance', 'seed', 'baidu', 'sapiens',
];

/** 去掉开头的厂商前缀：'Tencent Hy4' → 'Hy4'；'Hy4' → 'Hy4'（无前缀不动） */
export const stripVendor = (name) => {
  const s = String(name).trim();
  const low = s.toLowerCase();
  for (const v of VENDORS) {
    if (low.startsWith(v + ' ')) return s.slice(v.length + 1).trim();
    if (low.startsWith(v + '-')) return s.slice(v.length + 1).trim();
  }
  return s;
};

/**
 * 尾部构建号（MMDD）：'… 1017' → 1017、'… 0813' → 813、'… 0902' → 902、'… 0731' → 731。
 * 只认 4 位数且落在 0101–1231（月份日）；版本号（V4.1 / 5.3 / 2.6）不带这个形态，不会误判。
 */
export const buildOf = (name) => {
  const m = stripParen(name).match(/(\d{4})\s*$/);
  if (!m) return null;
  const n = +m[1];
  return n >= 101 && n <= 1231 ? n : null;
};

/** 家族键：去掉尾部构建号后的规范键（'…1017' → '…'） */
export const familyKey = (name) => {
  let s = stripParen(name);
  const b = buildOf(s);
  if (b != null) s = s.replace(/\d{4}\s*$/, '');
  return s.replace(/[^a-z0-9]+/gi, '').toLowerCase();
};

/** 名字里带 "(latest)" 标记（CommandCode / OpenCode 的写法：指的是该系列最新构建） */
export const isLatestName = (name) => /\(\s*latest\s*\)/i.test(String(name));

/**
 * 显式别名：两家命名真的不一样（改名 / 换代），规范化救不回来的才写在这里。
 * 键 = 源名的规范键，值 = 目标名的规范键。每条都要写清为什么。
 */
export const NAME_ALIAS = Object.freeze({
  // AA 把 Qwen3.8 Flash 改叫 'Qwen3.8-Flash-Next'；别处仍写旧名。
  'qwen38flash': 'qwen38flashnext',
  // CommandCode 的 Omni 档 = 同一个 Flash-Next（表中标了「疑似」，见 plans 的 SLUG_SUSPECT）。
  'qwen38omniflash': 'qwen38flashnext',
  // OpenCode Go 的 'DeepSeek V4.1 Flash' 就是 AA 实测的 1017 构建（Go 名单不带构建号）。
  'deepseekv41flash': 'deepseekv41flash1017',
  // OpenCode Go 的 'DeepSeek V4 Pro' = AA 的 'DeepSeek V4 Pro 0813'。
  'deepseekv4pro': 'deepseekv4pro0813',
  // Vals 两榜（Vibe Code / Terminal-Bench）把 Meta 的 Muse Wonder 写成 `Wonder` / `Wonder Full`，
  // AA 那边带品牌前缀（`Muse Wonder (Max)` / `Muse Wonder Full (Max)`）。
  // 不登记这两条 → 这两款在 AA 榜上明明有 44 / 50 分，却被判成「⬜ 未实测 · 无分可引」，
  // 解读只好写“没有智力分”（本轮实测的错误）。lib/logos.mjs 里早有一份同样的知识（只用来选 logo），
  // 现在归到 canon，logo 那边按前缀匹配自然也能命中。
  'wonder': 'musewonder',
  'wonderfull': 'musewonderfull',
});

/**
 * 一个名字**自己**的键（有序）：规范键 + 剥品牌前缀后的规范键。
 * 建索引用这个——只用名字本身的键，别把别名目标也登进去，
 * 否则 'DeepSeek V4.1 Flash'（无构建号）会把 '… 1017' 的键抢走。
 */
export const canonKeys = (name) => {
  const out = [];
  const add = (k) => { if (k && !out.includes(k)) out.push(k); };
  add(canonKey(name));
  add(canonKey(stripVendor(name)));
  return out;
};

/**
 * 一个名字在别榜**可能叫法**的候选键（有序，从严到宽）：自己的键 + 改名别名的目标。
 * 查表时用这个（先精确后别名）。
 */
export const canonVariants = (name) => {
  const out = [...canonKeys(name)];
  const add = (k) => { if (k && !out.includes(k)) out.push(k); };
  const alias = NAME_ALIAS[canonKey(name)] ?? NAME_ALIAS[canonKey(stripVendor(name))];
  if (alias) { add(alias); add(canonKey(stripVendor(alias))); }
  return out;
};

/** 一个名字的家族键候选（有序）：'DeepSeek V4.1 Flash (latest)' → ['deepseekv41flash', 'v41flash'] */
export const familyVariants = (name) => {
  const out = [];
  const add = (k) => { if (k && !out.includes(k)) out.push(k); };
  add(familyKey(name));
  add(familyKey(stripVendor(name)));
  return out;
};

/**
 * 档次词元：'DeepSeek V4.1 Flash' → ['flash']、'Qwen 3.8 Omni Flash' → ['omni','flash']、
 * 'Claude Opus 5.5' → []。= 去掉族名与版本号之后剩下的字母词。
 * 用来卡「同族但不同档」（Flash / Pro / Lite / Neon…）——同族不代表同档。
 */
/**
 * 一个名字里的**档次/规格**词元（用于「新旧代」判定时隔离不同档）：
 *   'Qwen 3.7 Plus'            → ['plus']
 *   'Gemini 3.5 Flash Lite'    → ['flash','lite']
 *   'Qwen3.8 27B (Xhigh)'      → ['27b','xhigh']   ← 参数量也算一档
 *   'DeepSeek V4 Pro'          → ['pro']
 * 参数规模（27B / 236B / A21B 里的数字 B）算作档位：否则 'Qwen 3.8 27B'（小模型）
 * 会被当成 'Qwen 3.7 Plus'（大模型）的新一代，把后者当旧代删掉。
 */
export const tiersOf = (model) => {
  const slug = String(model)
    .toLowerCase()
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const m = slug.match(/^(.*?)(\d+(?:\.\d+)*)/);
  const stem = (m ? m[1] : slug).replace(/[^a-z0-9]/g, '');
  return slug.split('-').filter((t) => t && (!/\d/.test(t) || /\d+b$/.test(t)) && !stem.includes(t));
};

/**
 * 两个名字的档次是否可比：一方词元集合包含另一方。
 * Gemini 3.5 Flash Lite [flash,lite] vs Gemini 4 Neon [neon] → 互不包含 → 不算同档。
 * 宁可判成「不同档」，也不要用一个档的模型去支配另一个档的模型
 * （DeepSeek V4 Pro 不能被 DeepSeek V4.1 Flash 当成「被取代的旧代」删掉）。
 *
 * ⚠️ 空集**不等于**「和谁同档」。以前的写法是 `A.every(...) || B.every(...)`，
 * `[].every()` 恒真，于是「没有档次词元的基名」与任何档都算可比：
 * `Hy4 Flash`（['flash']）被当成 `Tencent Hy4`（[]）的下一代，摘要据此写「按代际推测 ≥ 35」——
 * 可同族数据里 Hy4 Flash 到处都比 Hy4 差（TB 15.15% vs 39.39%、VC 61.58 vs 68.88）。
 * 基名 ≠ 它的廉价档。现在：两边都空 → 可比（同一款模型的不同版本）；只有一边空 → 不可比。
 */
export const tierCompatible = (a, b) => {
  const A = tiersOf(a), B = tiersOf(b);
  if (!A.length && !B.length) return true;
  if (!A.length || !B.length) return false;
  return A.every((t) => B.includes(t)) || B.every((t) => A.includes(t));
};

/**
 * AA 索引：规范键 → AA 那一行（同键多 effort 取 index 最高的）；家族键 → 候选行列表。
 * @param {Array<{model:string,index:number,creator?:string}>} aaRows
 */
export const buildAaIndex = (aaRows) => {
  const exact = new Map();
  const families = new Map();
  for (const r of aaRows) {
    if (r?.index == null) continue;
    const entry = {
      index: r.index,
      model: r.model,
      creator: r.creator,
      variant: String(r.model).replace(/\s*\([^)]*\)\s*$/, ''),
      build: buildOf(r.model),
    };
    // 同名多 effort（'Claude Haiku 5.5' / 'Claude Haiku 5.5 (Max)'）取分最高的那条
    for (const k of canonKeys(r.model)) {
      const cur = exact.get(k);
      if (!cur || entry.index > cur.index) exact.set(k, entry);
    }
    for (const fk of familyVariants(r.model)) {
      if (!families.has(fk)) families.set(fk, []);
      const list = families.get(fk);
      if (!list.some((e) => e.model === entry.model)) list.push(entry);
    }
  }
  return { exact, families };
};

/**
 * 名字 → AA 那一行（拿不到就 null）。
 * 顺序：精确候选 →（名字写着 "(latest)" 时）同族里**构建号最新**的那条。
 * 家族回退只对 "(latest)" 生效：它就是厂商在说"我指的是最新那个"。
 */
export const resolveAa = (name, idx) => {
  for (const k of canonVariants(name)) {
    const e = idx.exact.get(k);
    if (e) return e;
  }
  if (isLatestName(name)) {
    for (const fk of familyVariants(name)) {
      const list = idx.families.get(fk) ?? [];
      const withBuild = list.filter((e) => e.build != null);
      if (withBuild.length) return withBuild.reduce((a, b) => (b.build > a.build ? b : a));
    }
  }
  return null;
};
