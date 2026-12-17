// feeds/finance.mjs — 专业金融分析（Vals AI Finance Index × Cost per Test）
//
// X = Cost / Test USD（log 轴，跑完一整套金融任务聚合后的成本），
// Y = Finance Index（%，GDP 加权指数），前沿 = 按 cost 升序 record-high，左上角高性价比区。
//
// ==== 这张榜是什么（页面 Methodology 段，抓取时从同一页解析得到）====
// 不是单一基准，而是三个金融基准按 BEA 的 GDP 占比加权：
//   Securities & Investments (NAICS 523, 权重 1.6) = avg(Finance Agent v2.1, EMB v1.1)
//       前者 = 上市公司 filing 上的分析师研究；后者 = 在 Excel 里建/改财务模型（LBO/DCF/M&A/comps/operating model）
//   Tax (NAICS 5412, 权重 0.5) = Corporate tax research，答案必须带引用的法条
//   Finance_Index = (1.6 × Securities + 0.5 × Tax) / 2.1
// 一个模型**三个分量都有分**才进这张榜（所以榜比任何单个分量榜都短），
// 这也是本图比 vc / tb 少一截的原因——少的是「单科很强但没跑全三科」的模型。
//
// ==== 口径（与 vc / tb 同一套视觉与算法）====
// 一行一个模型（同模型多 harness 折叠成最高分那次；这张表本来就没有 Harness 列）；
// 效率维 = Duration / Test（跑完聚合任务要多久，越短越好）；cost 缺失（'-'）的行不画、只进表。
// 显示门槛：Accuracy > MIN_SCORE(50)——与 vc 同一条思路，只是这张榜的分数段整体低一截
//   （46 行里最高 68.31%、最低 36.27%，50 分以下 8 行）。门槛只管显示，数据文件仍全量。
//
// ==== 版面注意 ====
// 分数段 50~68 很窄（每点 ~0.3 分），而成本跨 $0.04~$10.88（2.5 个数量级，
// 只有 Claude Fable 5.2 / Gemini 4 Neon / GPT-6.1 Sol 等少数高分点落在 >$3 那侧）。
// 所以 Y 轴不铺到 0，按数据自适应（VALS_STYLE 的 yMaxFloor=90 对这张榜太高，改 72）。
//
// ==== 与 Vibe Code Bench 的三个已知共享模型（别当独立证据）====
// 三个分量榜之一 EMB v1.1 是「在 Excel 里建模型」，与 Vibe Code Bench 的「按需求建 app」共享
// 同一批模型与同一种打分思路，但**不是同一份题**。解读里跨这两张榜做定性比较可以，
// 不要拿两边的百分比说「一致 / 互相印证」。
import { readFileSync, writeFileSync } from 'node:fs';
import { vcLink, normalizeSlug } from '../lib/openrouter.mjs';
import { canonKeys } from '../lib/canon.mjs';
import { renderCostChart, VALS_STYLE } from '../lib/cost-chart.mjs';
import { getText } from '../lib/net-fetch.mjs';
import { leaderboardTable, parseLeaderboardRows, parseUpdated, foldByModel } from '../lib/vals.mjs';
import { frontierByCost, efficientSet, labeledLine } from '../lib/chart-common.mjs';
import { inCostZone, zoneLabel } from '../lib/zones.mjs';
import { tipCard, TIP_FAST } from '../lib/tip.mjs';
import { today } from '../lib/dates.mjs';

// 显示门槛（与 vc 的 MIN_SCORE 同义）：50 分及以下不上图也不上表。
const MIN_SCORE = 50;
// ⚡ 下限与前沿线同口径 = 高性价比区 Y 阈值（见 zone，60%），不再用显示门槛。

export default {
  id: 'finance',
  tab: '专业金融分析',
  // 页面 DOM id 后缀：<div id="board-X"> / chart-X / tbody-X
  domId: 'finance',
  heading: '专业金融分析排名（Vals Finance Index）',
  // ⚠️ 这张榜的 Y 是**加权指数**（三个基准按 GDP 占比合成），不是单一通过率——口径行必须说清，
  // 否则会被拿去和「网站应用构建 83%」「终端 65%」比，那是三把不同的尺子。
  note: '纵轴是 Vals 金融指数。先取两项证券投资测验的平均分，再把它和税务测验按 1.6 比 0.5 加权。三项都有成绩才会进入榜单。',
  chartTitle: '专业金融分析斩杀线',
  // unbench 行文案里的榜名（表格里说「尚未上 <boardName>」）
  boardName: 'Vals Finance Index',
  sources: ['https://www.vals.ai/benchmarks/finance_index'],
  files: { data: 'finance-data.json', chart: 'finance-chart.svg', meta: 'finance-meta.json' },
  optional: true,
  rowsOf: (raw) => raw,
  // **显示门槛**（只管显示，不管数据）：Accuracy > 50 才上表/上图，数据文件里仍然留着。
  display: (r) => r.score > MIN_SCORE,
  uid: (r) => r.model,
  valueOf: (r) => r.score,
  // 缺字段声明（summary 用）：有分但没成本的行只在表格里（入不了 log 成本轴）。
  missingFields: [
    { label: 'Cost/Test', test: (r) => !(r.cost > 0), why: '有分但入不了 log 成本轴，只在表格里' },
    { label: 'Duration/Test', test: (r) => r.duration_sec == null, why: '不参与 Duration 排名，也不进 ⚡ 集合' },
  ],
  effOf: (r) => (r.duration_sec == null ? -Infinity : -r.duration_sec),
  // 高性价比区：指数 > 60% 且 cost < $2。
  //   取值理由：这张榜 40 个显示行的中位数是 57.7%、最高 68.31%——60% 是「明显高于中位」那一档
  //   （恰好落在前沿的第二个拐点：Inkling 2 Small 61.47% @ $0.28 与 Qwen 4 Max 61.99% @ $1.26 之间），
  //   $2 与 vc / tb 的区同量纲（同一批 agentic 任务、同样的成本形态）。
  //   ⚠️ 55% 会让区里塞 17/40 行（区的面积占画布一半，失去"区=值得挑的那一小撮"的含义）。
  zone: { cost: 2, value: 60, unit: '%', labels: ['Index', 'Cost'] },

  // ==== 后处理（join.mjs）：这张榜"覆盖了谁" ====
  // lagRank 4：前三张（vc 1 / aa 2 / tb 3）是读者最关心的，金融榜排在它们之后——
  // 多榜同时缺一个模型时先补编码 / 综合能力那几张，别让金融榜把缺口卡片全占了。
  lagRank: 4,
  coverage: {
    index(rows) {
      const m = new Map();
      for (const r of rows) {
        // slug 空间（OR 的 slug 在这一空间比对）+ canon 空间（跨榜按名字比对）。
        for (const k of [normalizeSlug(r.model), vcLink(r.model, r.org).slug, ...canonKeys(r.model)]) if (!m.has(k)) m.set(k, r);
      }
      return m;
    },
    labelOf: (r) => r.model,
  },

  // ==== 抓取 ====
  async fetch({ OUT, META_OUT, log }) {
    // 榜单没有版本号（v1 是 2026-10-21 首发，路径就是 finance_index），
    // 所以不像 vc 那样沿版本选择器往后跳；页面只在 Updates 段写日期。
    const URL = 'https://www.vals.ai/benchmarks/finance_index';
    const html = await getText(URL, { 'user-agent': 'Mozilla/5.0 (compatible; model-killing-line/1.0)' });

    // 表格解析 / Updated 文案与 vc / tb 共用 lib/vals.mjs（这张表没有 Harness 列，按列数自适应）
    const { data, folded } = foldByModel(parseLeaderboardRows(leaderboardTable(html)));
    const updated = parseUpdated(html);

    // Methodology 段（id="methodology" 到 id="updates"）只用来取「由哪几个分量合成」。
    // ⚠️ 全页面扫 `benchmark-highlight` 会把 Related benchmarks 里的 Vals Index 也扫进来
    //    （Vals Index 是所有榜的父榜，不是分量，第一版就误列成 4 个分量）。
    const methodHtml = (() => {
      const a = html.indexOf('id="methodology"');
      const b = html.indexOf('id="updates"', a + 1);
      return a < 0 ? '' : html.slice(a, b > a ? b : a + 20000);
    })();
    // 三个分量基准：只作为「这张指数由什么合成」写进 meta / 页面脚注，
    // 不抓它们的分数——分量分的合并口径（GDP 权重）是 Vals 的事，本 skill 不重算。
    const components = [...new Set([...methodHtml.matchAll(/href="\/benchmarks\/([a-z0-9_.-]+)"[^>]*class="benchmark-highlight"/g)]
      .map((m) => m[1]))].map((slug) => ({ slug, url: `https://www.vals.ai/benchmarks/${slug}` }));
    // 指标段正文 → 纯文本（公式与权重都包在 <span>/<code> 里，直接在原始 HTML 上匹配只会拿到颜色 span）
    const text = methodHtml
      .replace(/<[^>]*>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&gt;/g, '>').replace(/&lt;/g, '<')
      .replace(/\s+/g, ' ');
    // 权重从 Methodology 的公式里取（"Finance_Index = ( 1.6 * Securities + 0.5 * Tax) / 2.1"），取不到就留 null
    const weightText = text.match(/Finance_Index\s*=\s*\(([^)]{0,140})\)/)?.[1]?.trim() ?? null;
    // 子行业权重（NAICS 523 = 1.6 / 5412 = 0.5）→ 写解读要引用时不必回翻页面
    const weights = [...text.matchAll(/([\d.]+)\s*\*\s*(Securities|Tax)/g)]
      .map((m) => ({ sub: m[2], weight: +m[1] }));

    const data2 = data;   // 数据文件 = 全量（门槛外的行也留着：交叉判断要全量）
    const dropped = data2.filter((r) => r.score <= MIN_SCORE);
    const noCost = data2.filter((r) => r.cost == null).length;

    writeFileSync(OUT, JSON.stringify(data2, null, 1) + '\n');
    writeFileSync(META_OUT, JSON.stringify({
      bench: 'Vals Finance Index',
      version: null,
      url: URL,
      updated,
      rows: data2.length,
      components,
      formula: weightText,
      weights,
      below_threshold: dropped.map((r) => r.model),   // 数据留着，但不上表、不上图
      generated: today(),
    }, null, 1) + '\n');
    log(`source: ${URL}  updated: ${updated}  rows: ${data2.length} (门槛外 Index ≤ ${MIN_SCORE} ${dropped.length} 行，不显示；cost 缺失 ${noCost} 行，只进表格不进图)`);
    log(`分量基准: ${components.map((c) => c.slug).join(', ') || '(未解析到)'}  公式: ${weightText ?? '(未解析到)'}`);
    if (folded.length) log('多 harness 折叠（保留最高分 run）:', folded.map((r) => `${r.model}[${r.runs.join('+')}→${r.harness}]`).join(', '));
    log('top3:', data2.slice(0, 3).map((r) => `${r.model}@$${r.cost}/${r.score}%`).join(', '));
    log('底3:', data2.slice(-3).map((r) => `${r.model}@$${r.cost}/${r.score}%`).join(', '));
  },

  // ==== 画图 ====
  render({ IN, OUT }) {
    const allRows = JSON.parse(readFileSync(IN, 'utf8'));
    return renderCostChart({
      allRows: allRows.filter(this.display),
      OUT,
      uid: this.uid,
      valueOf: this.valueOf,
      // ⚡ 下限走 renderCostChart 默认（= zone.value 60，与前沿线同口径）。
      effOf: this.effOf,
      yLabel: 'Vals Finance Index (%)',
      xLabel: 'Cost / Test（USD，log 轴）',
      title: this.chartTitle,
      zone: {
        cost: this.zone.cost, value: this.zone.value,
        subLabel: `${this.zone.labels[0]} &gt; ${this.zone.value}% &amp; ${this.zone.labels[1]} &lt; $${this.zone.cost}`,
      },
      ...VALS_STYLE,
      // Y 域：数据 51~68.31。下限取 50 = 显示门槛（50 分及以下本就不上表）。
      // 上限**不取整到 5**（yMaxMode:'exact'）：68.31 + 2 = 70.31 就是顶点。
      // 取整会把顶推到 75，画布上端白空 ~27%——这张榜的分数只跨 18 个点，
      // 一整档空格就是肉眼可见的"图上边空了一块"（vc 敢给 90 是因为它真有 83 分的点）。
      // yMaxFloor 68 只是兜底：数据哪天整体变矮，图也不至于被压成一条线。
      yMaxMode: 'exact',
      yMaxFloor: 68,
      yMinCap: 50,
      yTickFrom: 50,
      yTickStep: 5,
      clipPrefix: 'finance-frontier-clip',
      linkOf: (r) => vcLink(r.model, r.org).url,
    });
  },

  // ==== 页面：集合 / 表格 / tooltip / 链接 ====
  compute(rows) {
    const plotted = rows.filter((r) => r.cost != null && r.cost > 0);
    // 前沿候选先过高性价比区 Y 阈值（与 renderCostChart 默认 frontierFilter 同值）：线头至少在区内。
    const frontier = frontierByCost(plotted.filter((r) => this.valueOf(r) > this.zone.value), this.valueOf);
    const frontIds = new Set(frontier.map(this.uid));
    return {
      plotted,
      frontier,
      survivors: frontIds,
      // ⚡ 下限 = 高性价比区 Y 阈值（与 render 默认同值，别改回显示门槛 MIN_SCORE）
      fast: efficientSet(plotted, { uid: this.uid, valueOf: this.valueOf, effOf: this.effOf, frontIds, valueMin: this.zone.value }),
      zone: plotted.filter((r) => inCostZone(this.zone, this.valueOf(r), r.cost)),
    };
  },

  table: {
    kind: 'bench',
    head: '<th>#</th><th>Model</th><th class="num">Index</th><th class="num">Cost/Test</th><th class="num">Tokens/Test</th><th class="num">Duration</th>',
    numCols: 6,
    sort: (a, b) => b.score - a.score,
    cols: (r) => `<td class="num">${r.score}%</td>`
      + `<td class="num">${r.cost == null ? '—' : '$' + r.cost.toFixed(2)}</td>`
      + `<td class="num">${r.tokens_disp || '—'}</td>`
      + `<td class="num">${r.duration_disp || '—'}</td>`,
    fastTip: '⚡ 次级高效：非前沿点，但 Duration per Test 更短且分数达到高性价比区门槛（>60%）。前沿点已标 🔪，不重复标 ⚡，所以本榜最快的模型可能没有 ⚡ 徽标',
    anchorMissing: 'append',
    anchorNote: '锚点不在榜中',
    prevWord: '上一代',
    // 「六榜暂缺」= 页面上六张代价轴榜（综合 / 网站应用构建 / 复杂任务 / 专业金融 / 科研执行 / 游戏算法策略）都没有它。
    // 这张榜是三科全跑才上榜，比别的榜更容易缺模型，所以尾部文案要说明是"这几张都没测"。
    freeTail: '六榜暂缺',
  },

  tip: (m, logo) => tipCard(m, logo, m.fast ? [TIP_FAST] : [], [
    `Finance Index: <b>${m.score}%</b>（三科加权）`,
    `Cost / Test: <b>${usd(m.cost)}</b>`,
    `Tokens: <b>${m.tokens || '—'}</b> · Duration: <b>${m.dur || '—'}</b>`,
  ]),

  linksOf(rows) {
    return Object.fromEntries(rows.map((r) => [this.uid(r), vcLink(r.model, r.org).url]));
  },

  // summary.mjs（写解读用）的行描述：X=每次测试成本、Y=指数、效率维=单测时长。
  summaryOf(r) {
    return {
      x: r.cost == null ? '—' : `$${r.cost.toFixed(2)}`,
      y: `${r.score}%`,
      eff: r.duration_disp ?? null,
      note: r.tokens_disp ? `${r.tokens_disp} tokens` : null,
    };
  },

  log({ rows, allRows, frontier, fastIds, dropped, zone, axes, placedLabels }) {
    const placed = placedLabels.map((l) => l.text);
    return [
      `plotted: ${rows.length}/${allRows.length}（cost 缺失 ${dropped} 行只进表格）`,
      `高性价比区 (${zoneLabel(this.zone)})`,
      `efficient zone rect: x= ${axes.padL} → ${zone.zoneX.toFixed(1)} , y= ${axes.padT} → ${zone.zoneY.toFixed(1)}`,
      `frontier points: ${frontier.map((f) => `${f.model}@$${f.cost}/${f.score}%/${f.duration_disp}`).join(', ')}`,
      labeledLine(placed, frontier.map((f) => f.model)),
      `efficient: ${rows.filter((r) => fastIds.has(r.model)).map((r) => `${r.model}/${r.duration_disp}`).join(', ') || '(none)'}`,
    ];
  },
};
