// feeds/tb.mjs — 复杂任务完成（Vals AI Terminal-Bench 4.0 Score × Cost per Test）
//
// 数据源 = Vals AI Terminal-Bench 4.0（与 Vibe Code Bench 同站同构），所以口径跟 vc 完全一致：
//   X = Cost / Test USD（log 轴），Y = Score（%），前沿按 cost 升序，左上角高性价比区；
//   效率维 = Duration / Test（秒，越短越高效），cost 缺失的行不画、只进表格。
// 一行一个模型（fetch 已把多 harness run 折叠掉），harness / agent / effort 都不进展示面。
//
// 与 vc 的差异只有三处：Y 轴上沿（最高分 ~65%，不设 100 的下限否则上半张图全空）、
// clip id 前缀、阈值。骨架与视觉口径全部走 VALS_STYLE。
import { readFileSync, writeFileSync } from 'node:fs';
import { getText } from '../lib/net-fetch.mjs';
import { tbLink, normalizeSlug } from '../lib/openrouter.mjs';
import { canonKeys } from '../lib/canon.mjs';
import { renderCostChart, VALS_STYLE } from '../lib/cost-chart.mjs';
import { leaderboardTable, parseLeaderboardRows, parseUpdated, foldByModel } from '../lib/vals.mjs';
import { frontierByCost, efficientSet, labeledLine } from '../lib/chart-common.mjs';
import { inCostZone, zoneLabel } from '../lib/zones.mjs';
import { tipCard, TIP_FAST } from '../lib/tip.mjs';
import { today } from '../lib/dates.mjs';

// ⚡ 分数下限：TB 没有显示门槛，但 0 分的行不能当「高效」——
// ⚡ 本意是「被压制但跑得更快、依然交出可用的结果」；0 分跑得再快也没有用。
// 下限取 10%：与高性价比区门槛 30% 之间留一档，仍能保住 Claude Fable 5.2 (65.15%)、
// GPT-6.2 Astra (63.13%) 这两个高效点，同时把 2.52% / 0.51% / 0% 的三个行划掉。
const MIN_TB_SCORE = 10;

export default {
  id: 'tb',
  tab: '复杂任务完成',
  // 页面 DOM id 后缀：<div id=\"board-X\"> / chart-X / tbody-X（历史命名，保持不变）
  domId: 'tb',
  heading: '复杂任务完成排名（Vals AI Terminal-Bench 4.0）',
  note: '纵轴是 Terminal-Bench 的任务通过率，衡量模型在终端里完成复杂任务的表现。',
  chartTitle: '复杂任务完成斩杀线',
  // unbench 行文案里的榜名（表格里说「尚未上 <boardName>」）
  boardName: 'Vals Terminal-Bench 4.0',
  sources: ['https://www.vals.ai/benchmarks/terminal-bench-4'],
  files: { data: 'tb-data.json', chart: 'tb-chart.svg', meta: 'tb-meta.json' },
  optional: true,
  rowsOf: (raw) => raw,
  uid: (r) => r.model,
  valueOf: (r) => r.score,
  // 缺字段声明（summary 用）：之前只打「cost 缺失 1 行」，不点名，写排名时没法排除。
  missingFields: [
    { label: 'Cost/Test', test: (r) => !(r.cost > 0), why: '有分但入不了 log 成本轴，只在表格里' },
    { label: 'Duration/Test', test: (r) => r.duration_sec == null, why: '不参与 Duration 排名，也不进 ⚡ 集合' },
  ],
  effOf: (r) => (r.duration_sec == null ? -Infinity : -r.duration_sec),
  // 高性价比区：Score > 30 且 cost < $2（与 vc 同一套口径）
  zone: { cost: 2, value: 30, labels: ['Score', 'Cost'] },
  fastMin: MIN_TB_SCORE,   // ⚡ 分数下限（efficientSet 的 valueMin）

  // ==== 后处理（join.mjs）：这张榜"覆盖了谁" ====
  // lagRank 决定「多榜同时缺一个模型时先补哪张」：数值小的优先。
  //   vc 1（编码榜是读者最关心的榜，先报它滞后）→ aa 2 → tb 3。
  lagRank: 3,
  coverage: {
    // 规范键 → 行。这张榜的模型名是品牌全名（`Claude Sonnet 5.5`），归一化后与 AA canon 同键；
    // OR 的 slug 有时带 org 后缀差异（`mistral-large-4` → `mistral-large-4-0`），
    // 由 lib/openrouter.mjs 的 SLUG_OVERRIDE 兜住，所以两个键都放进来。
    index(rows) {
      const m = new Map();
      for (const r of rows) {
        // slug 空间（OR 的 slug 在这一空间比对）+ canon 空间（跨榜按名字比对）。
        // 两套空间都用 lib/canon.mjs 那份归一化，别再各写一份。
        for (const k of [normalizeSlug(r.model), tbLink(r.model, r.org).slug, ...canonKeys(r.model)]) if (!m.has(k)) m.set(k, r);
      }
      return m;
    },
    // 锚点回填用的键 = 表格里的身份键（uid），这样「上一代」能直接对上表格行。
    labelOf: (r) => r.model,
  },

  // ==== 抓取 ====
  async fetch({ DIR, OUT, META_OUT, log }) {
    const URL = 'https://www.vals.ai/benchmarks/terminal-bench-4';

    // 走带代理感知的 GET（net-fetch.mjs）：直连不通的环境会自动读 http(s)_proxy 环境变量。
    // 别用内置 fetch——它不读代理环境变量，直连会超时。
    const html = await getText(URL, { 'user-agent': 'Mozilla/5.0 (compatible; model-killing-line/1.0)' });

    // 表格解析 / harness 折叠 / Updated 文案都与 Vibe Code Bench 榜共用同一份实现（vals.mjs）
    const { data, folded } = foldByModel(parseLeaderboardRows(leaderboardTable(html)));
    const updated = parseUpdated(html);
    const noCost = data.filter((r) => r.cost == null).length;

    writeFileSync(OUT, JSON.stringify(data, null, 1) + '\n');
    // meta sidecar：行数 / updated 落在数据层（榜单版本号只留在数据层，页面上不显示）
    writeFileSync(META_OUT, JSON.stringify({
      bench: 'Terminal-Bench',
      url: URL,
      updated,
      rows: data.length,
      generated: today(),
    }, null, 1) + '\n');
    log(`source: ${URL}  updated: ${updated}  rows: ${data.length} (cost 缺失 ${noCost} 行，只进表格不进图)  → ${OUT}`);
    if (folded.length) log('多 harness 折叠（保留最高分 run）:', folded.map((r) => `${r.model}[${r.runs.join('+')}→${r.harness}]`).join(', '));
    log('top3:', data.slice(0, 3).map((r) => `${r.model}@$${r.cost}/${r.score}%`).join(', '));
  },

  // ==== 画图 ====
  render({ IN, OUT }) {
    const allRows = JSON.parse(readFileSync(IN, 'utf8'));
    return renderCostChart({
      allRows,
      OUT,
      uid: this.uid,
      valueOf: this.valueOf,
      // ⚡ 分数下限：TB 没有显示门槛，但 0% 的行不能当「高效」——
      // ⚡ 的本意是「被压制但跑得更快、依然交出可用的结果」；0 分跑得再快也没有用。
      // 下限取 10%：与区门槛 30% 之间留一档，仍能保住 Claude Fable 5.2 (65.15%)、
      // GPT-6.2 Astra (63.13%) 这两个高效点，同时把 2.52% / 0.51% / 0% 的三个行划掉。
      fastValueMin: MIN_TB_SCORE,
      effOf: this.effOf,
      yLabel: 'Terminal-Bench 4.0 Score (%)',
      xLabel: 'Cost / Test（USD，log 轴）',
      title: this.chartTitle,
      zone: {
        cost: this.zone.cost, value: this.zone.value,
        subLabel: `${this.zone.labels[0]} &gt; ${this.zone.value}% &amp; ${this.zone.labels[1]} &lt; $${this.zone.cost}`,
      },
      ...VALS_STYLE,
      yMaxFloor: 70,
      clipPrefix: 'tb-frontier-clip',
      linkOf: (r) => tbLink(r.model, r.org).url,
    });
  },

  // ---- 抓取（Vals SSR 表格，解析/折叠与 vc 共用 lib/vals.mjs）----

  // ==== 页面：集合 / 表格 / tooltip / 链接 ====
  // survivors = 2D 前沿（🔪），fast = 3D 差集后的次级 2D 前沿（⚡）。
  // 阈值判定用 lib/zones 的同一个函数，所以"图上的区"和"表里报的名单"必然一致。

  compute(rows) {
    const plotted = rows.filter((r) => r.cost != null && r.cost > 0);
    const frontier = frontierByCost(plotted, this.valueOf);
    const frontIds = new Set(frontier.map(this.uid));
    return {
      plotted,
      frontier,
      survivors: frontIds,
      fast: efficientSet(plotted, { uid: this.uid, valueOf: this.valueOf, effOf: this.effOf, frontIds, valueMin: MIN_TB_SCORE }),
      zone: plotted.filter((r) => inCostZone(this.zone, this.valueOf(r), r.cost)),
    };
  },

  // ---- 表格 / tooltip（build 用）----
  table: {
    kind: 'bench',
    head: '<th>#</th><th>Model</th><th class="num">Score</th><th class="num">Cost/Test</th><th class="num">Tokens/Test</th><th class="num">Duration</th>',
    numCols: 6,
    sort: (a, b) => b.score - a.score,
    cols: (r) => `<td class="num">${r.score}%</td>`
      + `<td class="num">${r.cost == null ? '—' : '$' + r.cost.toFixed(2)}</td>`
      + `<td class="num">${r.tokens_disp || '—'}</td>`
      + `<td class="num">${r.duration_disp || '—'}</td>`,
    fastTip: '⚡ 次级高效：非前沿点，但 Duration per Test 更短且分数达标（≥10%）。前沿点已标 🔪，不重复标 ⚡，所以本榜最快的模型可能没有 ⚡ 徽标',
    anchorMissing: 'append',
    anchorNote: '锚点不在榜中',
    prevWord: '上一代',
    freeTail: '五榜暂缺',
  },

  // Vals 两榜同构：三行硬数据（Score / Cost per Test / Tokens + Duration），只有榜单名不同
  tip: (m, logo) => tipCard(m, logo, m.fast ? [TIP_FAST] : [], [
    `Terminal-Bench 4.0 Score: <b>${m.score}%</b>`,
    `Cost / Test: <b>${usd(m.cost)}</b>`,
    `Tokens: <b>${m.tokens || '—'}</b> · Duration: <b>${m.dur || '—'}</b>`,
  ]),

  // 表格/图例里的模型名可点 → OpenRouter 详情页（归一化 + org 映射在 lib/openrouter.mjs）。
  // 一张表内同一模型可能有多行（peak 孪生等），按 uid 建索引。
  linksOf(rows) {
    return Object.fromEntries(rows.map((r) => [this.uid(r), tbLink(r.model, r.org).url]));
  },

  // summary.mjs（写解读用的摘要）用的行描述：X=每次测试成本、Y=分数、效率维=单测时长。
  summaryOf(r) {
    return {
      x: r.cost == null ? '—' : `$${r.cost.toFixed(2)}`,
      y: `${r.score}%`,
      eff: r.duration_disp ?? null,
      note: r.tokens_disp ? `${r.tokens_disp} tokens` : null,
    };
  },

  // ==== 控制台日志 ====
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
