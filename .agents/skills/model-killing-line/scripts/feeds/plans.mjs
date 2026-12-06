// feeds/plans.mjs — CommandCode Max 10×（智力 × 官方次/月）
//
// X = **官方发布的每月可跑请求数**（log 轴），Y = 智力指数。
// Y 轴**单源 = AA**（Artificial Analysis Intelligence Index）。
//   早先混源（CommandCode 自家 Intelligence 优先、AA 兜底），实测两者不是同一把尺子：
//   两边都有分的 15 个模型里 14 个是 CC 更高，|Δ| 中位数 11.4、最大 16.3（MiMo V2.6 Pro
//   CC 46.3 / AA 30）——CC 的分系统性偏高约 11 分。混源等于在同一个 Y 轴上叠了两把差 11 分
//   的尺子，"同一族里 CC 分的模型全在上面" 是口径造成的假象，不是能力差。
//   且 CC 自己那份 Intelligence 列更新不可靠（改版/断更/未实测都有），因此**只用 AA**：
//   与 OpenCode Go 榜（本来就是 AA 单源）口径完全一致，两张订阅榜的 Y 轴可直接比。
//   代价：AA 没实测的模型在本榜没有 Y 值，只进表格、不上图——CommandCode 官方的请求数列
//   照旧在表里，决策信息不丢。CommandCode 自家那份 Intelligence 分**整条链路都不用**
//   （不解析、不入数据文件、不上页面、不进解读）：它跟 AA 不是同一把尺子，更新也不可靠。
// 性价比 = 请求数 ÷ 官方月费（Max 10× $100/月），即"一块钱能买多少次请求"。
//
// 数据口径（改过一次，教训在 fetch 侧注释）：X 早先是用统一 token 口径反推的
// （1000 in / 50K cache / 200 out），理由是要跨站对齐每 token 假设——但图最后收敛到单站单
// plan，没有第二站要对齐，反推本身反倒引入 3–11% 系统偏差。现在直接取官方三列。
//
// 注意本图 X 轴方向比代价轴三张**相反**：那边 X 是"越低越好"的代价轴，这边是"越多越好"的
// 价值轴，所以高性价比区与 Pareto 阶梯都在**右上角**。
//   · 高性价比区：AA 智力 ≥ 27 且 ≥ 100K 次/月（阈值与 OpenCode Go 榜一致——两张订阅榜
//     现在用同一把尺子（AA），门槛也必须一样；旧值 35 是 CC 口径下的门槛）。
//   · Pareto 阶梯：按 requests 降序扫 index 的 record-high，步长见 MIN_STEP。
// 滚动窗口：Max 10× 月度额度 $150，但 5 小时限额 $45、每周 $90，所以"次/月"不是随时跑得满的
// （逐模型的 5h/周次数在 tooltip 里）。
//
// Contributor = **数据换折扣**档（官方价格表实测低 1~2 个数量级，不是"5 折"）。不计入 Pareto：
// 它智力 48.1 且 682K 次/月，扫描时会吃掉除 Claude Opus 5.5 外的所有阶梯点，5 步直接压成 2 步。
// 单独画成虚线圈。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import {
  esc, fmtReq, fallbackLetter, logoInfoOf as commonLogoInfoOf, COLORS,
} from '../lib/chart-common.mjs';
import { renderCallChart, CALL_STYLE } from '../lib/cost-chart.mjs';
import { MIN_STEP, inCallZone, zoneLabel } from '../lib/zones.mjs';
import { frontierByRequests, labeledLine } from '../lib/chart-common.mjs';
import path from 'node:path';
import { getText } from '../lib/net-fetch.mjs';
import { cleanFamilies } from '../lib/families.mjs';
import { tipCard, TIP_FRONT, TIP_CONTRIB } from '../lib/tip.mjs';
import { dsLink } from '../lib/openrouter.mjs';
import { canonKey, buildAaIndex, resolveAa } from '../lib/canon.mjs';
import { today } from '../lib/dates.mjs';

// peak/off-peak 孪生名带「 (peak)」/「 (off-peak)」后缀，查 logo 前要剥掉，
// 否则带后缀的那个点会退化成无图标的实心小圆点（同一款模型却在图上长得不一样）。
const baseModel = (m) => m.replace(/\s*\((?:off-)?peak\)$/i, '');

export default {
  id: 'plans',
  tab: 'CommandCode',
  // 页面 DOM id 后缀：<div id=\"board-X\"> / chart-X / tbody-X（历史命名，保持不变）
  domId: 'plans',
  heading: 'CommandCode 调用次数 × AA 智力',
  note: '<b>Y</b> = AA 智力指数（与 OpenCode Go 榜同一把尺子）· <b>X</b> = CommandCode 官方每月可跑请求数（越多越好）· 🔪 = Pareto 阶梯 · ✅ = 高性价比区（智力 ≥ 27 且 ≥ 100K 次/月）· 智力列留「—」= AA 没给这个模型智力分（模型照样在榜、次数照样有，只是不参与绘图；和 OR Top 20 里「整榜都没收录」的模型不是一回事）',
  chartTitle: 'CommandCode 斩杀线',
  // unbench 行文案里的榜名（表格里说「尚未上 <boardName>」）
  boardName: 'CommandCode Max 10×',
  sources: ['https://commandcode.ai/docs/plans/max'],
  files: { data: 'plans-data.json', chart: 'plans-chart.svg' },
  optional: true,
  rowsOf: (d) => d.rows ?? [],
  uid: (r) => r.model,
  valueOf: (r) => r.index,
  // 高性价比区（右上）：AA 智力 ≥ 27 且 ≥ 100K 次/月（与 go 榜同尺同门槛）
  zone: { reqMin: 100000, valueMin: 27 },

  // ---- 页面用：表格 / 统计的三套集合（与图上阶梯同一份实现）----
  // 主图层不含 Contributor（折扣档会把阶梯压成一两步，见渲染侧注释）；
  // 图上仍画它（虚线圈），表格里给「🔪 高性价比 + 贡献数据」两个徽标。

  // ==== 抓取 ====
  async fetch({ DIR, OUT, log }) {
    const AA_PATH = path.join(DIR, 'aa-data.json');
    if (!existsSync(AA_PATH)) {
      throw new Error(`missing ${AA_PATH} — 先跑 node scripts/fetch.mjs aa`);
    }

    const SRC = 'https://commandcode.ai/docs/plans/max';
    const LIMITS_SRC = 'https://commandcode.ai/docs/resources/pricing-limits';
    // Pro 页不是我们要的 plan，但它有一张**全模型**表，带 CommandCode 自家的 Intelligence 列
    const PRO_SRC = 'https://commandcode.ai/docs/plans/pro';

    // 仅用于 est_requests_month 的对照估算（不参与绘图，见头注释）
    const TOKENS = Object.freeze({ input: 1000, cache: 50000, output: 200 });
    const PLAN_NAME = 'Max 10×';

    const html = await getText(SRC);
    if (!html || html.length < 10000) throw new Error(`suspiciously small response (${html?.length ?? 0} bytes) for ${SRC}`);
    const limitsHtml = (await getText(LIMITS_SRC)) ?? '';
    if (limitsHtml.length < 10000) console.warn('pricing-limits 页抓取失败，滚动窗口限额额将缺失');
    const proHtml = (await getText(PRO_SRC)) ?? '';
    if (proHtml.length < 10000) console.warn('Pro 页抓取失败，CommandCode 自家 Intelligence 不可用，将全部退回 AA');

    const strip = (s) => s
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ').trim();

    /** 抓一张 <table>：thead 文本含 needle 时返回行数组（每行 = 字符串数组） */
    const tableWhere = (needle, src = html) => {
      for (const m of src.matchAll(/<table[^>]*>(.*?)<\/table>/gs)) {
        const inner = m[1];
        if (!inner.includes(needle)) continue;
        const rows = [];
        for (const tr of inner.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)) {
          const cells = [...tr[1].matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/gs)].map((c) => strip(c[1]));
          if (cells.length) rows.push(cells);
        }
        return rows;
      }
      return null;
    };

    const money = (s) => {
      const t = s.replace(/[$,]/g, '').trim();
      if (t === '' || t === '-' || t === '—') return null;
      const v = parseFloat(t);
      return Number.isNaN(v) ? null : v;
    };
    const count = (s) => {
      const t = s.replace(/[, ]/g, '');
      if (/^unlimited$/i.test(t)) return Infinity;
      // 官方给免费档写的是 "Free"（请求表 Requests 三列 + 价格表 credits 列都是），
      // 不是数字也不是 "unlimited"。原来只认 unlimited，于是这些行 count() 返回 null、
      // 再被下面的 credit_10x == null 一起丢掉——CommandCode 上 4 个真·免费模型整批消失。
      // 用哨兵字符串 'FREE' 标记，后面单独走分支；绝不能混成 0 或 Infinity。
      if (/^free$/i.test(t)) return 'FREE';
      const v = parseFloat(t);
      return Number.isNaN(v) ? null : v;
    };
    /** 计数文本 → 数值，支持 "487,000" / "~230K requests" / "1.2M" 这类带修饰的写法 */
    const countLoose = (s) => {
      const t = String(s ?? '').replace(/[,~ ]/g, '');
      const m = t.match(/^([\d.]+)\s*([KMB]?)/i);
      if (!m) return null;
      const mult = { K: 1e3, M: 1e6, B: 1e9, '': 1 }[(m[2] || '').toUpperCase()];
      if (mult == null) return null;
      return parseFloat(m[1]) * mult;
    };

    // ---- a) 价目表 ----
    const priceRows = tableWhere('Max 10× credits');
    if (!priceRows) throw new Error('price table not found — 页面结构可能变了（找含 "Max 10× credits" 的 <table>）');
    const head = priceRows[0];
    const priceBody = priceRows.slice(1);
    const catalog = [];
    for (const c of priceBody) {
      const [model, inS, outS, cacheS, cwS, cr10S, cr20S] = c;
      if (!model) continue;
      catalog.push({
        model,
        price_in: money(inS),
        price_out: money(outS),
        price_cache: money(cacheS),
        price_cache_write: money(cwS),
        credit_10x: money(cr10S),
        credit_20x: money(cr20S),
      });
    }
    if (catalog.length < 50) throw new Error(`price table only ${catalog.length} rows — 预期 ~84，页面结构可能变了`);

    // ---- b) 官方请求数估算表（**主数据源**）----
    const reqTable = tableWhere('Requests / 5 hours');
    const officialReq = new Map();
    if (reqTable) {
      for (const c of reqTable.slice(1)) {
        const [model, h5, w, m] = c;
        if (!model) continue;
        officialReq.set(model, { req_5h: count(h5), req_week: count(w), req_month: count(m) });
      }
    }
    if (officialReq.size < 50) throw new Error(`official request table only ${officialReq.size} rows — 预期 ~84，页面结构可能变了`);

    // ---- c) pricing-limits 页：plan 混合均值请求数（仅诊断，UI 不用）+ 滚动窗口限额 ----
    const PLAN_ROW = (tbl) => tbl?.slice(1).find((r) => (r[0] ?? '').trim() === PLAN_NAME) ?? null;
    const planRow = PLAN_ROW(tableWhere('Included LLM Usage', limitsHtml));
    const winRow = PLAN_ROW(tableWhere('5-hour limit', limitsHtml));
    const planPrice = planRow ? money(planRow[1]) : null;              // $100
    const planCredits = planRow ? money(planRow[2]) : null;            // $150
    const planMixRequests = planRow ? countLoose(planRow[3]) : null;   // "~230K requests" 这类要走 countLoose
    const win5h = winRow ? money(winRow[3]) : null;                    // $45
    const winWeek = winRow ? money(winRow[4]) : null;                  // $90
    // 混合均值的原始文本（"~230K requests"）。只留 plan_mix_label/plan_mix_requests 做内部
    // 诊断，UI 侧一律不引用——参考竖线已删。
    const planMixLabel = planRow ? (planRow[3] ?? '').trim() : null;

    // ---- AA 智力指数：按规范名归一，同名多 effort 变体取 index 最高 ----
    // 归一化规则（去括号 / 品牌前缀 / "(latest)"→同族最新构建 / 改名别名）全在 lib/canon.mjs，
    // 五个源共用同一份；以前这张表在 plans / go 各写一份，漏一条就出现「榜上有、AA 找不到分」。
    const aaRows = JSON.parse(readFileSync(AA_PATH, 'utf8'));
    const aaIndex = buildAaIndex(aaRows);

    // ---- d) CommandCode Pro 页全模型表（上下文窗口 / peak 时段价 / catalog）----
    // 该表的 Model 列是"脏"的：混着促销折扣后缀和计价备注，直接 canon 会匹配不上，必须先洗。
    //   "MiMo V2.5 -98%"                                          → MiMo V2.5
    //   "Grok 4.7-40%Ends September 27, 2026"                    → Grok 4.7
    //   "DeepSeek V4.1 FlashOff-peak shown (17h/day) · peak ..."  → DeepSeek V4.1 Flash
    //   "JevDecision model · headless (cmd -p) ..."               → Jev
    //   "Pixel CanaryFree"                                        → Pixel Canary
    //
    // ⚠️ 这张表里原本还有一列 Intelligence（CommandCode 自家的智力分）——**不再解析、不再使用**。
    //   原因：实测它与 AA 不是同一把尺子（两榜都有分的 15 个模型里 14 个 CC 更高，|Δ| 中位数
    //   11.4、最大 16.3），而且它自己那份数据更新不可靠。本图的 Y 轴统一用 AA 智力，
    //   页面 / 表格 / 解读里都不出现 CommandCode 官方分。
    const cleanCcName = (s) => String(s)
      .replace(/Ends\s+\w+.*$/i, '')
      .replace(/Off-peak.*$/i, '')
      .replace(/Decision model.*$/i, '')
      .replace(/-\d{1,3}%.*$/, '')
      .replace(/Free$/i, '')
      .trim();
    const ccIntelTable = tableWhere('Intelligence', proHtml);
    const ccModels = new Set();       // canon → Pro 页出现过的模型（用于判断表格解析是否成功）
    const ccContext = new Map(); // canon → 上下文窗口（原样字符串 "1M" / "262K" / "1.1M"）
    if (ccIntelTable) {
      for (const [model, context] of ccIntelTable.slice(1)) {
        if (!model) continue;
        const k = canonKey(cleanCcName(model));
        ccModels.add(k);
        // Context 列原样保留字符串：官方有 "1M" 和 "1.1M" 两种量级，转成数字再格式化会
        // 把 1M 显示成 "1000K"，反而不如官方写法直观。只把裸数字/异常值剔掉。
        const ctx = (context ?? '').trim();
        if (ctx && /^[\d.]+\s*[KMB]?$/i.test(ctx)) ccContext.set(k, ctx);
      }
    }
    // ---- Pro 页 RSC flight payload：完整的 "All plans 83" 清单 ----
    // 页面 SSR 出来的 <table> 只有 76 行（默认筛选 Pro plan），Opus / Fable / Astra / Fugu
    // 要等前端点了 "All plans" 才出现在 DOM 里——但它们的 intelligenceIndex 和
    // contextWindow **早就在 RSC payload 里**，只是没渲染。用 <table> 解析的代价：
    //   · Claude Opus 5.5 的 57.6 被漏掉 → 错误地退回 AA 兜底的 58（口径整个换了来源）
    //   · Claude Opus 5 / Fable 5 / Fugu Ultra 拿不到 AA 智力分（智力列留「—」）
    //   · 6 个模型的 Context 整列是空的
    // 所以 RSC 为主、<table> 为回退，且 RSC 在后覆盖。
    const PRO_RSC = (() => {
      const txt = proHtml.replace(/\\"/g, '"');
      const out = [];
      let i = 0;
      while ((i = txt.indexOf('{"slug":', i)) >= 0) {
        // 平衡括号找对象结尾：对象里有嵌套的 tiers/deal/caps，且字符串里可能有 } 或 {
        let depth = 0, inStr = false, esc = false, j = i, closed = false;
        for (; j < txt.length; j++) {
          const c = txt[j];
          if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
          if (c === '"') inStr = true;
          else if (c === '{') depth++;
          else if (c === '}') { depth--; if (!depth) { j++; closed = true; break; } }
        }
        if (closed) {
          // "$undefined" 是 React Server Components 序列化 undefined 的标记，当 null 处理
          try { const o = JSON.parse(txt.slice(i, j).replace(/"\$undefined"/g, 'null')); if (o?.name) out.push(o); } catch { /* payload 里混有非模型对象，忽略 */ }
        }
        i = j;
      }
      return out;
    })();

    // contextWindow 是数字（1050000），官方表格显示 1.1M。跟着官方口径格式化：
    // 整百万不带小数，非整百万保留 1 位。不这么做会出现 "1000000" 或 "1050K" 这种反直觉写法。
    const fmtContext = (n) => {
      if (n == null || !Number.isFinite(n)) return null;
      // 先 +toFixed(1) 折回数字再拼 "M"：1048576 → "1.0" → 1 → "1M"，官方就是这么写的。
      // 直接拼字符串会同时出现 1M 和 1.0M 两种写法。
      if (n >= 1e6) return String(+(n / 1e6).toFixed(1)) + 'M';
      if (n >= 1e3) return Math.round(n / 1e3) + 'K';
      return String(n);
    };
    for (const o of PRO_RSC) {
      const k = canonKey(cleanCcName(o.name));
      ccModels.add(k);
      const c = fmtContext(o.contextWindow);
      if (c) ccContext.set(k, c);
    }

    const ccSeen = ccModels.size;

    // ---- peak 时段价（Pro 页 Intelligence 表的 Model 列里内嵌）----
    // Max 页价格表**只给 off-peak 价**，但 Pro 页的 Model 列形如：
    //   "DeepSeek V4.1 FlashOff-peak shown (17h/day) · peak $0.30 / $1.20 01–04 & 06–10 UTC, Mon–Fri"
    // 也就是 peak 只有 input/output 两个价，cache 没给。peak 时段 = 01–04 & 06–10 UTC、周一~五
    // （7h × 5d = 35h/周），其余时间是 off-peak。
    // 官方请求数是**按 off-peak 价**给的，所以画一个 peak 点必须自己推：价格整体乘以同一个倍率 r，
    // 固定 credits 能跑的请求数就精确地变成 1/r。这里用 r = peak_in / off_peak_in，
    // 不走"credits/自算成本"那条路——那条会引入 token 口径误差（实测自算比官方低 1%~11%），
    // 而倍率缩放是精确的。
    // window 用 $ 锚定抓 peak 价之后的全部尾巴。原来写成 `([^|]*?)(?:Mon|Tue|…)` 想省掉分隔符，
    // 结果把 "Mon" 自己吞了，tooltip 里只剩 "01–04 & 06–10 UTC," 少了星期几。
    const PEAK_RE = /peak\s*\$([\d.]+)\s*\/\s*\$([\d.]+)([\s\S]*)$/i;
    const PEAK_WINDOW_DEFAULT = '01–04 & 06–10 UTC, Mon–Fri';
    const ccPeak = new Map(); // canon → { ratio, window }
    if (ccIntelTable) {
      for (const [model] of ccIntelTable.slice(1)) {
        if (!model || !/off-peak/i.test(model)) continue;
        const m = PEAK_RE.exec(model);
        if (!m) continue;
        ccPeak.set(canonKey(cleanCcName(model)), {
          peak_in: parseFloat(m[1]),
          peak_out: parseFloat(m[2]),
          window: (m[3] || '').trim() || PEAK_WINDOW_DEFAULT,
        });
      }
    }
    // CC 的 Intelligence 表没有 Creator 列，纯 CC 命中的模型得自己认厂牌（只用于 tooltip）
    const CREATOR_PREFIX = [
      [/^claude/i, 'Anthropic'], [/^gpt|^openai/i, 'OpenAI'], [/^gemini/i, 'Google'],
      [/^grok/i, 'xAI'], [/^deepseek/i, 'DeepSeek'], [/^qwen/i, 'Alibaba'],
      [/^glm|zhipu|zai/i, 'Zhipu'], [/^kimi|moonshot/i, 'Moonshot'], [/^mimo/i, 'Xiaomi'],
      [/^minimax/i, 'MiniMax'], [/^muse/i, 'Meta'], [/^step/i, 'StepFun'],
      [/^longcat/i, 'Meituan'], [/^tencent|hy\d/i, 'Tencent'], [/^nemotron/i, 'NVIDIA'],
      [/^seed|bytedance/i, 'ByteDance'], [/^ernie|baidu/i, 'Baidu'], [/^minimax/i, 'MiniMax'],
      [/^jpmorgan|space bunny|pixel canary|laguna|^ling|fugu|quasar|apodex|inkling|jev/i, '—'],
    ];
    const CREATOR_OF = (m) => CREATOR_PREFIX.find(([re]) => re.test(m))?.[1] ?? '—';
    if (ccSeen < 40) throw new Error(`CC Pro 页只认出 ${ccSeen} 个模型 — 预期 ~75，Pro 页结构可能变了`);

    // CommandCode 名 → AA 行：统一走 lib/canon.mjs 的解析（精确 → 品牌前缀 → 改名别名 →
    // "(latest)" → 同族最新构建）。以前这里是本 feed 私有的 override 表，两家命名对不上时
    // 只能一个个手写；漏一条就出现「榜上有这个模型，AA 那边却找不到分」。
    // 例：CC 的 'DeepSeek V4.1 Flash (latest)' = AA 实测过的 'DeepSeek V4.1 Flash 1017 (Max)'。
    // 映射存疑、需要人看一眼的（tooltip/表格会标 ⚠）
    const SLUG_SUSPECT = new Set([
      'DeepSeek V4 Flash (latest)',   // AA 只实测了 Vision 变体，纯文本 Flash 借用该分数
      'Qwen 3.8 Flash',               // 疑似对应 AA 的 Qwen3.8-Flash-Next（换代/改名）
      'Qwen 3.8 Omni Flash',          // 同上
      'Muse Spark 1.3 Contributor',   // 同权重不同折扣档
      'DeepSeek V4 Flash Vision (exp)',
    ]);

    // ---- 交集 + 统一口径重算 ----
    const hits = [];
    const missed = [];
    // 智力口径（2026-11 起）：**只用 AA**（Artificial Analysis Intelligence Index）。
    //   早先混源（CC 自家优先、AA 兜底），实测 CC 与 AA 不是同一把尺子：两榜都有分的 15 个
    //   模型里 14 个 CC 更高，|Δ| 中位数 11.4、最大 16.3 —— CC 的分系统性偏高约 11 分。
    //   混源会在同一个 Y 轴上叠两把差 11 分的尺子（"同族里 CC 分的模型全在上面"是假象），
    //   而 CC 那份 Intelligence 列的更新本身也不可靠。所以口径收敛到 AA 单源，
    //   与 OpenCode Go 榜一致；CommandCode 自家那份官方分整条链路不用（不解析、不显示）。
    // index 拿不到的**不丢弃**，进 rows 并标 index_pending：官方价格表里的模型就是图的主角，
    // 智力只是它的一个属性。丢掉它们等于让 CommandCode 上新但还没被评分/没进 AA 的模型从榜单
    // 消失——对"该跑哪个模型"这个决策，次数列（官方数据）比智力列更有用。渲染时跳过这些点
    // （Y 轴没值画不上去），表格里智力列留「—」（不再挂「⬜ 未实测」徽标：这里的「没分」
    // 和 OR Top 20 里「整榜都没收录」不是一回事）。
    const idxStats = { aa: 0, pending: 0 };
    for (const c of catalog) {
      const aa = resolveAa(c.model, aaIndex);
      const index = aa?.index ?? null;          // 只用 AA（口径见上）
      if (index == null) { missed.push(c.model); idxStats.pending++; } else idxStats.aa++;
      const off = officialReq.get(c.model);
      // 免费档：价格三项全 0 且官方请求列写 Free。requests_month 留 null 表示"不限量"，
      // 绝不能写成 Infinity —— log 轴画不了无限，而且它也拿不到可比的价格轴位置。
      const isFree = off?.req_month === 'FREE'
        && c.price_in === 0 && c.price_out === 0 && c.price_cache === 0;
      if (isFree) {
        hits.push({
          model: c.model,
          free: true,
          index,
          index_pending: index == null,
          index_source: index == null ? 'pending' : 'aa',
          aa_index: aa?.index ?? null,
          aa_model: aa?.model ?? null,
          aa_variant: aa?.variant ?? c.model,
          creator: aa?.creator ?? CREATOR_OF(c.model),
          context: ccContext.get(canonKey(cleanCcName(c.model))) ?? null,
          price_in: 0, price_out: 0, price_cache: 0,
          credit_10x: 'Free', credit_20x: c.credit_20x,
          requests_month: null, requests_5h: null, requests_week: null,
          requests_source: 'free',
          cost_per_request: 0,
          est_requests_month: null, est_vs_official: null,
          suspect_slug: false,
          contributor: false,
        });
        idxStats.free = (idxStats.free ?? 0) + 1;
        continue;
      }
      if (c.credit_10x == null || c.price_in == null || c.price_cache == null || c.price_out == null) {
        missed.push(`${c.model} (缺价格/额度)`);
        continue;
      }
      const cost = (TOKENS.input * c.price_in + TOKENS.cache * c.price_cache + TOKENS.output * c.price_out) / 1e6;
      const est = c.credit_10x / cost; // 仅对照，不参与绘图
      if (!off?.req_month) missingOfficial.push(c.model);
      hits.push({
        model: c.model,
        index,                                        // 拿不到就是 null（index_pending）
        index_pending: index == null,
        index_source: index == null ? 'pending' : 'aa',  // Y 轴只有 AA 一个来源
        aa_index: aa?.index ?? null,
        aa_model: aa?.model ?? null,
        aa_variant: aa?.variant ?? c.model,
        creator: aa?.creator ?? CREATOR_OF(c.model),
        context: ccContext.get(canonKey(cleanCcName(c.model))) ?? null,
        price_in: c.price_in,
        price_out: c.price_out,
        price_cache: c.price_cache,
        credit_10x: c.credit_10x,
        credit_20x: c.credit_20x,
        premium_pool: c.credit_10x === 100, // Max 10× 的 premium 子池上限 $100（standard $150）
        cost_per_request: cost,
        // ---- 绘图主口径：官方发布的请求数 ----
        requests_month: off?.req_month ?? est,          // 官方月列；官方缺失才退回自算
        requests_5h: off?.req_5h ?? null,
        requests_week: off?.req_week ?? null,
        requests_source: off?.req_month ? 'official' : 'estimated',
        requests_per_usd: (off?.req_month ?? est) / (planPrice ?? 100), // 每 $1 月费换多少次请求
        // ---- 仅对照：自己按统一 token 口径算的版本 ----
        est_requests_month: est,
        est_vs_official: off?.req_month ? est / off.req_month : null,
        // 映射存疑是"CC 名 → AA 名"这层映射的问题：现在一律走 AA 分，映射一旦可疑就要标出来
        suspect_slug: SLUG_SUSPECT.has(c.model),
        contributor: /contributor/i.test(c.model),
      });
    }

    // ---- 去重：同一 AA 变体保留 requests 最大的，其余记进 merged ----
    const missingOfficial = [];
    const groups = new Map();
    for (const h of hits) {
      const k = h.aa_variant;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(h);
    }
    const rows = [];
    const merged = [];
    for (const [, arr] of groups) {
      arr.sort((a, b) => b.requests_month - a.requests_month);
      const keep = arr[0];
      if (arr.length > 1) merged.push(...arr.slice(1).map((x) => ({ model: x.model, into: keep.model, aa_variant: keep.aa_variant })));
      rows.push(keep);
    }

    // ---- peak 时段孪生行：把有 peak 价的模型拆成 off-peak / peak 两个条目 ----
    // 官方请求数是按 off-peak 价给的；peak 时段（Pro 页：01–04 & 06–10 UTC、周一~五，35h/周）
    // 价格整体乘 r，固定 credits 能跑的请求数就变成 1/r。这里用 r = peak_in / off_peak_in 做**倍率缩放**，
    // 不走"credits ÷ 自算成本"——那条会带进 token 口径误差（实测自算比官方低 1%~11%），倍率缩放是精确的。
    // 官方没给 peak 的 cache 价，按 input 的同一倍率缩放（实测 4 个 DeepSeek 的 in/out 都是精确 2×）。
    // 注意 requests_5h / requests_week 也一并缩放：这是"整月都当 peak 打"的**保守**值，
    // 真实值介于 off-peak 和它之间（peak 只占 35h/周）。
    const peakTwins = [];
    for (const r of rows.slice()) {
      const pk = ccPeak.get(r.aa_variant ? canonKey(cleanCcName(r.aa_variant)) : canonKey(r.model));
      const pkAlt = ccPeak.get(canonKey(cleanCcName(r.model)));
      const info = pk ?? pkAlt;
      if (!info || !r.price_in) continue;
      const ratio = info.peak_in / r.price_in;
      if (!(ratio > 1.001) || !Number.isFinite(ratio)) continue;   // 只处理真的更贵的
      r.tier = 'off-peak';
      // 两个孪生都带时段后缀，否则表格里并排两行同名、只有次数差一倍，看不出是两条不同的口径。
      // 半角括号是用户给定的写法，peak 行跟着一起统一。
      // baseName 必须先存：r.model 马上要改成 (off-peak) 版本，peak 孪生要从**原始名**派生，
      // 否则会拼出 "DeepSeek V4.1 Flash (off-peak) (peak)" 这种双后缀。
      const baseName = r.model;
      r.model = `${baseName} (off-peak)`;
      peakTwins.push({
        ...r,
        model: `${baseName} (peak)`,
        tier: 'peak',
        price_in: r.price_in * ratio,
        price_out: r.price_out * ratio,
        price_cache: r.price_cache * ratio,
        requests_month: r.requests_month / ratio,
        requests_5h: r.requests_5h == null ? null : r.requests_5h / ratio,
        requests_week: r.requests_week == null ? null : r.requests_week / ratio,
        requests_per_usd: r.requests_per_usd / ratio,
        cost_per_request: r.cost_per_request * ratio,
        peak_ratio: ratio,
        peak_window: info.window || PEAK_WINDOW_DEFAULT,
      });
      r.peak_ratio = ratio;
      r.peak_window = info.window || PEAK_WINDOW_DEFAULT;
      r.has_peak = true;
    }
    rows.push(...peakTwins);
    if (peakTwins.length) {
      log(`peak 时段孪生: ${peakTwins.length} 个（官方只给 off-peak 价，按倍率 ${[...new Set(peakTwins.map((x) => x.peak_ratio))].join('/')} 拆出 peak 点）`);
      for (const x of peakTwins) log(`  ${x.model}  ${Math.round(x.requests_month).toLocaleString()} 次/月（off-peak 的 1/${x.peak_ratio}）· peak ${x.peak_window}`);
    }
    rows.sort((a, b) => a.requests_month - b.requests_month);

    // ---- 族内多代清洗（弱支配过滤 + 同请求数去重）----
    // 规则与注释在 lib/families.mjs（与 go 共用同一份实现，别在这里再写一遍）。
    // dominateUnscored: 旧代（AA 没测过）也参与代际判定——被“同族、版本号更高、已被 AA
    // 实测、官方次数不更少”的新代表代时移除。“被新一代取代”是代际事实，不该因为旧代
    // 没被 AA 测过就留在表里。
    const { superseded, sameReqDropped, final: finalRows } = cleanFamilies(rows, {
      dominationLabel: '代际过滤',
      sameReqNote: '同族同价，只留最新一代',
      dominateUnscored: true,
    });

    const data = {
      source: SRC,
      plan: 'CommandCode Max 10×',
      price_month: 100,
      credit_standard: 150,
      credit_premium: 100,
      // 绘图主口径：官方请求数（self-estimate 仅留作对照）
      requests_source: 'official',
      est_tokens_per_request: TOKENS,
      plan_name: PLAN_NAME,
      plan_price: planPrice,
      plan_credits: planCredits,
      plan_mix_requests: planMixRequests,
      plan_mix_label: planMixLabel,
      rolling_window: { five_hour: win5h, weekly: winWeek },
      generated: today(),
      catalog_size: catalog.length,
      aa_intersection_raw: hits.length,
      rows: finalRows,
      merged,
      superseded,
      same_req_dropped: sameReqDropped,
      missed,
    };
    writeFileSync(OUT, JSON.stringify(data, null, 1) + '\n');

    log(`source: ${SRC}`);
    log(`price table rows: ${catalog.length} (thead: ${head.filter(Boolean).join(' | ')})`);
    log(`official request table: ${officialReq.size} rows (主口径)`);
    log(`plan ${PLAN_NAME}: $${planPrice}/mo, credits $${planCredits}, 混合均值 ${planMixLabel ?? '—'}, 滚动窗口 5h $${win5h ?? '—'} / 周 $${winWeek ?? '—'}`);
    if (missingOfficial.length) log(`⚠ AA 交集里 ${missingOfficial.length} 个模型官方无请求数（退回自算）: ${missingOfficial.join(', ')}`);
    log(`CC Pro 页: ${ccSeen} 个模型（上下文/peak 价/目录都从这儿来，官方智力分不用） · AA 规范模型: ${aaIndex.exact.size}`);
    log(`智力来源: AA ${idxStats.aa} 个（唯一口径）/ 未实测 ${idxStats.pending} 个（AA 没测过，只进表格不上图）`);
    log(`交集(去重前): ${hits.length} → AA 变体去重后: ${rows.length} → 代际过滤后: ${finalRows.length}`);
    log(`merged into representative: ${merged.length}`, merged.map((m) => `${m.model}→${m.into}`).join(', ') || '(none)');
    log(`未命中 AA: ${missed.length}`, missed.join(', ') || '(none)');
    const scored = finalRows.filter((r) => r.index != null);
    log(`智力区间: ${Math.min(...scored.map((r) => r.index))}–${Math.max(...scored.map((r) => r.index))}`);
    log(`月请求区间（官方）: ${Math.round(Math.min(...finalRows.map((r) => r.requests_month))).toLocaleString()}–${Math.round(Math.max(...rows.map((r) => r.requests_month))).toLocaleString()}`);
    const ratios = finalRows.map((r) => r.est_vs_official).filter((x) => x != null);
    if (ratios.length) log(`自算 vs 官方偏差: ${(Math.min(...ratios) * 100).toFixed(0)}%–${(Math.max(...ratios) * 100).toFixed(0)}%（仅供参考，绘图用官方值）`);
    log(`→ ${OUT}`);
  },

  // ==== 画图 ====
  render({ IN, OUT }) {
    const data = JSON.parse(readFileSync(IN, 'utf8'));
    if (!data.rows?.length) throw new Error(`${IN} has no rows — 先跑 node scripts/fetch.mjs plans`);

    const logoInfoOf = (m) =>
      commonLogoInfoOf(m, { baseOf: baseModel, alt: (x) => data.rows.find((r) => r.model === x)?.aa_model ?? '' });

    const { reqMin: ZONE_REQ, valueMin: ZONE_INDEX } = this.zone;
    const inZone = (r) => r.index >= ZONE_INDEX && r.requests_month >= ZONE_REQ;

    return renderCallChart({
      name: this.id,
      data,
      rowsOf: this.rowsOf,
      OUT,
      uid: this.uid,
      valueOf: this.valueOf,
      scoredOf: (r) => r.index != null && r.requests_month != null,
      inZone,
      minStep: MIN_STEP,
      zoneValue: ZONE_INDEX, zoneReq: ZONE_REQ,
      axisExtra: `智力 ≥ ${ZONE_INDEX} 且 ≥ ${fmtReq(ZONE_REQ)} 次/月`,
      logoInfoOf, logoOf: fallbackLetter,
      ringOf: (r) => (r.contributor ? COLORS.DEAL_RING : COLORS.LOGO_RING),
      ringWidthOf: (r) => (r.contributor ? 1.6 : 1.2),
      yLabel: 'AA 智力指数',
      xLabel: 'CommandCode Max 10× 每月可跑请求数',
      title: this.chartTitle,
      // x: log 基础域 1k ~ 1M，数据超界时扩展到 10 的整数倍
      // 10 的整数次幂口径（不是 1/2/5 阶梯）：下界 = 10^floor(log10(min))，上界 = 10^ceil(log10(max))
      xAxis: { loFactor: 1, minOf: ({ lo }) => 10 ** Math.floor(Math.log10(lo)), top: (hi) => 10 ** Math.ceil(Math.log10(hi)) },
      // y: 基础域 20 ~ 70，超界扩展到 5 的整数倍（智力维度固定到 70，给最高点留头空）
      yMaxFloor: 50,
      ...CALL_STYLE,
      clipPrefix: 'plans-frontier-clip',
      dataAttrs: (r, c) => {
        const info = logoInfoOf(r.model);
        return `data-model="${esc(r.model)}" data-index="${r.index}" data-isrc="${r.index_source}" data-req="${Math.round(r.requests_month)}"`
          + ` data-credits="${r.credit_10x}" data-req5h="${r.requests_5h ?? ''}" data-reqweek="${r.requests_week ?? ''}"`
          + ` data-contributor="${r.contributor ? 1 : 0}" data-tier="${r.tier ?? 'off-peak'}" data-peakratio="${r.peak_ratio ?? ''}" data-peakwin="${esc(r.peak_window ?? '')}" data-perusd="${Math.round(r.requests_per_usd)}" data-est="${Math.round(r.est_requests_month)}" data-estratio="${r.est_vs_official ? r.est_vs_official.toFixed(3) : ''}"`
          + ` data-in="${r.price_in}" data-out="${r.price_out}" data-cache="${r.price_cache}"`
          + ` data-aa="${r.aa_index ?? ''}" data-aavariant="${esc(r.aa_model ?? '')}" data-creator="${esc(r.creator)}"`
          + ` data-official="${r.official_requests_month ?? ''}" data-suspect="${r.suspect_slug ? 1 : 0}"`
          + (c.zone ? ' data-zone="1"' : '')
          + (c.front ? ' data-front="1"' : '') + (r.contributor ? ' data-deal="1"' : '')
          + (info ? ` data-logo="${info.file}"` : '');
      },
      legend: [
        { type: 'line', label: 'Pareto 阶梯', color: '#888', dash: '5,4', width: 108 },
        { type: 'rect', label: '高性价比区', color: '#8caa5e', width: 118 },
        { type: 'circle', label: '数据换折扣 · 不计入阶梯', color: COLORS.DEAL_RING, dash: '3,2', width: 160 },
      ],
    });
  },

  // ---- 抓取（CommandCode 官方文档三页：Max 价目 / 限额 / Pro 的全模型 Intelligence 表）----

  // ==== 页面：集合 / 表格 / tooltip / 链接 ====
  compute(rows) {
    const scored = rows.filter((r) => r.index != null && r.requests_month != null);
    const main = scored.filter((r) => !r.contributor);
    const survivors = new Set(frontierByRequests(main, this.valueOf, { minStep: MIN_STEP }).map(this.uid));
    const zone = rows.filter((r) => inCallZone(this.zone, this.valueOf(r), r.requests_month));
    const worst = rows
      .filter((r) => !survivors.has(r.model) && !r.contributor)
      .reduce((a, b) => (a && a.index <= b.index && a.requests_month <= b.requests_month ? a : b), null);
    return { scored, survivors, zone, worst };
  },
  // ---- 表格 / tooltip（build 用）----
  table: {
    // kind=call：按族分块、免费档置顶、未实测排在同族之后
    kind: 'call',
    head: '<th>#</th><th>Model</th><th class="num" title="Artificial Analysis Intelligence Index（AA 单源，与 OpenCode Go 榜同一把尺子；AA 没给智力分的模型这一列留「—」，只进表格不上图）">智力</th><th class="num" title="CommandCode 官方发布的每月可跑请求数（原样引用，未二次推算）">次/月</th>',
    linkOf: (r) => r.model,
    // CommandCode 表给未实测的 Contributor 也标 🔪（它两轴都是官方实测最好值，只是 AA 自己没给分）
    dealBadgeAlways: true,
  },

  // 卡片口径：head + 2 行硬数据。不写口径解释、不写月费/单价（可从次数反推）、不写自算对照。
  // ⚠️ 徽标判定必须显式 === '1'：SVG 的 data-* 进 dataset 全是**字符串**，
  // data-contributor="0" 读出来是 "0"，而 JS 里 "0" 是 truthy；data-front 更是只在阶梯点上
  // 出现，其余点 dataset.front 是 undefined，undefined || "0" 照样为真。那样写的结果是
  // **每个点**都挂上 🔪 和「贡献数据」。表格侧读的是构建期的真布尔，所以只有 tooltip 会错。
  tip: (m, logo) => {
    const isFront = m.front === '1';
    const isContributor = m.contributor === '1';
    const tags = [];
    if (isFront || isContributor) tags.push(TIP_FRONT);
    if (isContributor) tags.push(TIP_CONTRIB);
    const peakWin = m.tier === 'peak' ? ' · peak ' + m.peakwin : '';
    return tipCard(m, logo, tags, [
      `AA 智力: <b>${m.index}</b> · 官方 <b>${num(m.req)}</b> 次/月`,
      `<b>${num(m.reqweek)}</b> 次/周 · <b>${num(m.req5h)}</b> 次/5h${peakWin}`,
    ]);
  },


  // 表格/图例里的模型名可点 → OpenRouter 详情页（归一化 + org 映射在 lib/openrouter.mjs）。
  // 一张表内同一模型可能有多行（peak 孪生等），按 uid 建索引。
  linksOf(rows) {
    return Object.fromEntries(rows.map((r) => [this.uid(r), dsLink(r.model).url]));
  },

  // summary.mjs（写解读用的摘要）用的行描述：X=官方月请求数、Y=AA 智力、智力来源标出来。
  summaryOf(r) {
    return {
      x: r.requests_month == null ? '—' : `${fmtReq(r.requests_month)} 次/月`,
      y: r.index == null ? '—' : `${r.index} 智力`,
      eff: null,                       // 订阅榜没有自带的时间口径 → 不给 ⚡
      note: r.index_source === 'aa' ? '智力来源 AA'
        : '没有 AA 智力分（只进表格）',
    };
  },

  // ==== 控制台日志 ====
  log({ rows, scored, frontier, axes, placedLabels }, { IN }) {
    const data = JSON.parse(readFileSync(IN, 'utf8'));
    const { reqMin: ZONE_REQ, valueMin: ZONE_INDEX } = this.zone;
    const inZone = (r) => r.index >= ZONE_INDEX && r.requests_month >= ZONE_REQ;
    return [
      `plan: ${data.plan}  rows: ${rows.length}  (catalog ${data.catalog_size} → AA 交集 ${data.rows.length})`,
      `x domain: ${axes.x.min}–${axes.x.max} 次/月   y domain: ${axes.y.min}–${axes.y.max}`,
      `高性价比区 (${zoneLabel(this.zone)}, 右上): ${scored.filter(inZone).length} 个模型`,
      `pareto (主图层, Contributor 除外): ${frontier.map((f) => `${f.model}/智力${f.index}/${fmtReq(f.requests_month)}次`).join(', ')}`,
      labeledLine((placedLabels ?? []).map((l) => l.text), frontier.map((f) => f.model)),
      `deal layer: ${scored.filter((r) => r.contributor).map((r) => `${r.model}/idx${r.index}/${fmtReq(r.requests_month)}次`).join(', ') || '(none)'}`,
      `premium pool: ${scored.filter((r) => r.premium_pool).map((r) => r.model).join(', ') || '(none)'}`,
      `suspect slug: ${scored.filter((r) => r.suspect_slug).map((r) => r.model).join(', ') || '(none)'}`,
    ];
  },
};
