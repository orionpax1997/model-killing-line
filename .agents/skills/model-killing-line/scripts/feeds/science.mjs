// feeds/science.mjs — 科研任务执行（Vals AI Science Index × Cost per Test）
//
// X = Cost / Test USD（log 轴，跑完一整套科研任务聚合后的成本），
// Y = Science Index（%，三科等权平均），前沿 = 按 cost 升序 record-high，左上角高性价比区。
//
// ==== 这张榜是什么（页面 Methodology 段，抓取时从同一页解析得到）====
// 不是单一基准，而是三个**等权**（AVG，不是加权）的科研基准：
//   BioMysteryBench        生物/湿实验类谜题（需要查文献、推实验设计）
//   MysteryMechanism       反应机理推断（有机化学路线 / 机理解释）
//   Terminal-Bench-Science 终端里的科研计算任务（跑脚本、处理数据）
//   Science_Index = AVG(BioMysteryBench, MysteryMechanism, TerminalBenchScience)
// 与金融榜那种「按 GDP 占比加权」不同：这里是**等权**，所以量纲上它就是「三科平均分」，
// 一个模型三科都有分才进榜（所以榜比任何单个分量榜都短）。
//
// ==== 口径（与 vc / tb / finance 同一套视觉与算法）====
// 一行一个模型（同模型多 harness 折叠成最高分那次；这张表本来就没有 Harness 列）；
// 效率维 = Duration / Test（跑完聚合任务要多久，越短越好）；cost 缺失（'-'）的行不画、只进表。
//
// ==== 不设显示门槛（与 tb 一样）====
// 全榜只有 28 行、最低 23.58%、最高 68.44%——没有「0 分噪声行」需要滤掉，
// 设门槛反而会把「确实测过但分数低」的行藏起来（写解读时那些行是「这任务真的很难」的证据）。
// 与 vc / finance 的 50 分门槛不同，**别照抄**：那两张榜的行数是这张的两三倍。
//
// ==== 版面注意 ====
// 分数段 23.58~68.44（跨 45 个点，比金融榜宽一倍），但成本只跨 $0.11~$18.40。
// Y 轴按数据自适应：下限 20（floor5），上限 = 数据最大 + 2 且**不取整**（yMaxMode:'exact'）——
// ceil5(70.44) = 75 会让上端白空 9%，这张榜的点本来就集中在 25~60，再抬一档更空。
//
// ==== 与其它榜的关系 ====
// Terminal-Bench-Science 是 Terminal-Bench 的**科研子集**，与 tb 榜（Terminal-Bench 4.0 全量）
// 不是同一份题；两边都有分的模型可以定性比（"在终端任务上强，科研子集上也强"），
// 但**不要拿两边的百分比说一致**——题量、加权、判定都不同。
import { readFileSync, writeFileSync } from 'node:fs';
import { vcLink, normalizeSlug } from '../lib/openrouter.mjs';
import { canonKeys } from '../lib/canon.mjs';
import { renderCostChart, VALS_STYLE } from '../lib/cost-chart.mjs';
import { getText } from '../lib/net-fetch.mjs';
import { leaderboardTable, parseLeaderboardRows, parseUpdated, foldByModel } from '../lib/vals.mjs';
import { frontierByCost, efficientSet, labeledLine } from '../lib/chart-common.mjs';
import { inCostZone, zoneLabel } from '../lib/zones.mjs';
import { tipCard, TIP_FAST } from '../lib/tip.mjs';

// ⚡ 分数下限：本榜没有显示门槛（全量上表），但 0/20 分的行不能当「高效」——
// ⚡ 的本意是「被压制但跑得更快、依然交出可用的结果」。
// 取 30%：榜上一半行（14/28）在 30 分以上，既保住中段那批便宜点，
// 又把 20 多分的行（GPT-5.6 Luna 25.30、Inkling 2 Mini 23.58）划掉。
// ⚠️ 本轮 ⚡ 名单是空的（正常结果，不是 bug）：唯一比前沿点更快的非前沿行是
//    Gemini 3.1 Pro Preview (02/26) 18m03s / 27.38%，低于这个下限；
//    再往上的点（GPT-6.2 Sol 19m00s / 57.76%）本身就在前沿上，只有 🔪 没有 ⚡。
const MIN_FAST = 30;

export default {
  id: 'science',
  tab: '科研任务执行',
  // 页面 DOM id 后缀：<div id="board-X"> / chart-X / tbody-X
  domId: 'science',
  heading: '科研任务执行排名（Vals Science Index）',
  // ⚠️ 这张榜的 Y 是**三科等权平均**，不是单一通过率——口径行必须说清，
  // 否则会被拿去和「终端 65%」「网站应用构建 83%」比，那是三把不同的尺子。
  note: '纵轴是 Vals 科研指数，取 BioMysteryBench、MysteryMechanism 和 Terminal-Bench-Science 的平均分。三项都有成绩才会进入榜单。',
  chartTitle: '科研任务执行斩杀线',
  // unbench 行文案里的榜名（表格里说「尚未上 <boardName>」）
  boardName: 'Vals Science Index',
  sources: ['https://www.vals.ai/benchmarks/science_index'],
  files: { data: 'science-data.json', chart: 'science-chart.svg', meta: 'science-meta.json' },
  optional: true,
  rowsOf: (raw) => raw,
  // 无显示门槛：全量上表上图（见文件头「不设显示门槛」）
  uid: (r) => r.model,
  valueOf: (r) => r.score,
  // 缺字段声明（summary 用）：有分但没成本的行只在表格里（入不了 log 成本轴）。
  missingFields: [
    { label: 'Cost/Test', test: (r) => !(r.cost > 0), why: '有分但入不了 log 成本轴，只在表格里' },
    { label: 'Duration/Test', test: (r) => r.duration_sec == null, why: '不参与 Duration 排名，也不进 ⚡ 集合' },
  ],
  effOf: (r) => (r.duration_sec == null ? -Infinity : -r.duration_sec),
  // 高性价比区：Index > 50% 且 cost < $5。
  //   取值理由（这张榜的分数分布很陡，两条线都要比 vc / finance 抬一档）：
  //   · 50% = 「明显高于中位」那一档：28 个入图行中位数 40.3%，过 50 的只有 9 行；
  //     45% 会落进中位附近（+4.7 分，看不出"值得挑"）。
  //   · $5 = 「不买 $8 俱乐部的账」：前 9 名里 6 行在 $8 以上（Claude Fable 5.2 $8.79、
  //     Gemini 4 Neon $8.26、Claude Sonnet 5.5 $8.50、Gemini 4 Argon $18.40…），
  //     区划在 $5 就是"高分但没买到天价"的那一小撮。
  //   ✅ 区内本轮 3 行：GPT-6.2 Astra 68.44% @ $4.76、GPT-6.1 Sol 59.63% @ $1.36、
  //   GPT-6.2 Sol 57.76% @ $1.12——三台全是 GPT-6 系，这本身就是本榜最值得说的一条。
  //   ⚠️ 别照抄 vc / finance 的 $2：这张榜的便宜段整体下移半个数量级，$2 只剩 2 行。
  zone: { cost: 5, value: 50, unit: '%', labels: ['Index', 'Cost'] },

  // ==== 后处理（join.mjs）：这张榜"覆盖了谁" ====
  // lagRank 5：排在 vc 1 / aa 2 / tb 3 / finance 4 之后——科研榜是 niche 参照，
  // 多榜同时缺一个模型时先补前面那几张，别让这张榜把缺口卡片全占了。
  lagRank: 5,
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
    // 与 finance_index 同一个形状：路径固定、没有版本号，日期只写在 Updates 段。
    const URL = 'https://www.vals.ai/benchmarks/science_index';
    const html = await getText(URL, { 'user-agent': 'Mozilla/5.0 (compatible; model-killing-line/1.0)' });

    // 表格解析 / Updated 文案与 vc / tb / finance 共用 lib/vals.mjs（这张表没有 Harness 列，按列数自适应）
    const { data, folded } = foldByModel(parseLeaderboardRows(leaderboardTable(html)));
    const updated = parseUpdated(html);

    // Methodology 段（id="methodology" 到 id="updates"）只用来取「由哪几个分量合成」。
    // ⚠️ 全页面扫 `benchmark-highlight` 会把 Related benchmarks 里的 Vals Index 也扫进来
    //    （Vals Index 是所有榜的父榜，不是分量）。
    const methodHtml = (() => {
      const a = html.indexOf('id="methodology"');
      const b = html.indexOf('id="updates"', a + 1);
      return a < 0 ? '' : html.slice(a, b > a ? b : a + 20000);
    })();
    // 三个分量基准：只作为「这张指数由什么合成」写进 meta / 页面脚注，
    // 不抓它们的分数——等权平均是 Vals 的事，本 skill 不重算。
    const components = [...new Set([...methodHtml.matchAll(/href="\/benchmarks\/([a-z0-9_.-]+)"[^>]*class="benchmark-highlight"/g)]
      .map((m) => m[1]))].map((slug) => ({ slug, url: `https://www.vals.ai/benchmarks/${slug}` }));
    // 指标段正文 → 纯文本（公式与权重都包在 <span>/<code> 里，直接在原始 HTML 上匹配只会拿到颜色 span）
    const text = methodHtml
      .replace(/<[^>]*>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&gt;/g, '>').replace(/&lt;/g, '<')
      .replace(/\s+/g, ' ');
    // 公式原文："Science_Index = AVG (BioMysteryBench, MysteryMechanism, TerminalBenchScience)"
    // 取不到就留 null（页面照常渲染，只是解读里不能引用公式）
    const formula = text.match(/Science_Index\s*=\s*([A-Za-z]+\s*\([^)]{0,160}\))/)?.[1]?.replace(/\s+/g, ' ').trim() ?? null;

    writeFileSync(OUT, JSON.stringify(data, null, 1) + '\n');
    writeFileSync(META_OUT, JSON.stringify({
      bench: 'Vals Science Index',
      version: null,
      url: URL,
      updated,
      rows: data.length,
      components,
      formula,
      weighted: false,   // 与金融榜相反：这里是等权 AVG，不是 GDP 加权
      generated: new Date().toISOString().slice(0, 10),
    }, null, 1) + '\n');
    const noCost = data.filter((r) => r.cost == null).length;
    log(`source: ${URL}  updated: ${updated}  rows: ${data.length} (cost 缺失 ${noCost} 行，只进表格不进图)`);
    log(`分量基准: ${components.map((c) => c.slug).join(', ') || '(未解析到)'}  公式: ${formula ?? '(未解析到)'}`);
    if (folded.length) log('多 harness 折叠（保留最高分 run）:', folded.map((r) => `${r.model}[${r.runs.join('+')}→${r.harness}]`).join(', '));
    log('top3:', data.slice(0, 3).map((r) => `${r.model}@$${r.cost}/${r.score}%`).join(', '));
    log('底3:', data.slice(-3).map((r) => `${r.model}@$${r.cost}/${r.score}%`).join(', '));
  },

  // ==== 画图 ====
  render({ IN, OUT }) {
    const allRows = JSON.parse(readFileSync(IN, 'utf8'));
    return renderCostChart({
      allRows,
      OUT,
      uid: this.uid,
      valueOf: this.valueOf,
      fastValueMin: MIN_FAST,
      effOf: this.effOf,
      yLabel: 'Vals Science Index (%)',
      xLabel: 'Cost / Test（USD，log 轴）',
      title: this.chartTitle,
      zone: {
        cost: this.zone.cost, value: this.zone.value,
        subLabel: `${this.zone.labels[0]} &gt; ${this.zone.value}% &amp; ${this.zone.labels[1]} &lt; $${this.zone.cost}`,
      },
      ...VALS_STYLE,
      // Y 域：数据 23.58~68.44。下限 floor5 = 20；上限**不取整到 5**（yMaxMode:'exact'）：
      // 68.44 + 2 = 70.44 就是顶点。ceil5 会给到 75，上端白空 9%，白送半档。
      // yMaxFloor 65 只是兜底：数据哪天整体变矮，图也不至于被压成一条线。
      yMaxMode: 'exact',
      yMaxFloor: 65,
      yMinCap: 20,
      yTickFrom: 20,
      yTickStep: 10,
      clipPrefix: 'science-frontier-clip',
      linkOf: (r) => vcLink(r.model, r.org).url,
    });
  },

  // ==== 页面：集合 / 表格 / tooltip / 链接 ====
  compute(rows) {
    const plotted = rows.filter((r) => r.cost != null && r.cost > 0);
    const frontier = frontierByCost(plotted, this.valueOf);
    const frontIds = new Set(frontier.map(this.uid));
    return {
      plotted,
      frontier,
      survivors: frontIds,
      fast: efficientSet(plotted, { uid: this.uid, valueOf: this.valueOf, effOf: this.effOf, frontIds, valueMin: MIN_FAST }),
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
    fastTip: `⚡ 次级高效：非前沿点，但 Duration per Test 更短且分数达标（>${MIN_FAST}%）。前沿点已标 🔪，不重复标 ⚡，所以本榜最快的模型可能没有 ⚡ 徽标`,
    anchorMissing: 'append',
    anchorNote: '锚点不在榜中',
    prevWord: '上一代',
    // 「五榜暂缺」= 页面上五张代价轴榜（综合 / 网站应用构建 / 复杂任务 / 专业金融 / 科研执行）
    // 都没有它。这张榜是三科全跑才上榜，比别的榜更容易缺模型，
    // 所以尾部文案要说明是"这几张都没测"。
    freeTail: '五榜暂缺',
  },

  tip: (m, logo) => tipCard(m, logo, m.fast ? [TIP_FAST] : [], [
    `Science Index: <b>${m.score}%</b>（三科等权）`,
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
