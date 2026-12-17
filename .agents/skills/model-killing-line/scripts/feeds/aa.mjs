// feeds/aa.mjs — 综合模型能力（Artificial Analysis Intelligence Index × Cost per Task）
//
// 这张榜的全部口径都在本文件：数据源 / 画布 / 轴域 / 阈值 / 配色 / legend / 表格列。
// 改这张榜的行为只改这里，engine（lib/*）不该出现 aa 的字样。
//
// X = Cost per Task USD（log 轴），Y = Artificial Analysis Intelligence Index，
// 前沿 = 按 cost 升序 record-high index，左上角高性价比区（Index > 35 且 cost < $2）。
//
// 与兄弟榜的区别：
//   · 无 effort 字段（表格显示 creator），背景小圆点按 creator 上色；
//   · 前沿大圆固定 R=18（这张榜的点没挤到需要自适应半径的程度）；
//   · Y 域基础 20~55，数据超界时向 5 的整数倍扩（+2 给 R18 大圆留头空——
//     Claude Opus 5.5 max 的 Index=58 曾 >55 被画到边框外，见 issue）。
//
// 数据 vs 显示（两张清单不是一回事，别混）：
//   · 数据文件 = **全量**：AA 给了 Intelligence Index 的行一条不落（含 Index ≤ 20 的低分档）。
//     订阅两榜要拿 AA 的低分行当智力源（MiniMax-M3 19 分、Gemini 3.5 Flash-Lite 12 分……），
//     交叉判断（join.mjs）也要全量——所以数据文件里不能丢行。
//   · 显示门槛（feed.display）：Index ≤ 20 的行**不上图也不上表**（图 Y 轴下界就在 20，
//     20 分以下对「斩杀线」没意义）。门槛只管显示，不管数据。
//   · 入图 = 显示门槛内还要成本为正（X 是 log 轴，$0.00 免费档和 '--' 未公布都画不了），
//     所以图上点数 < 表内行数是正常的（例如 Muse Wonder Full (Max) 50 分但成本未公布）。
//   · 早期版本在抓取阶段就把成本缺失的行直接丢掉，导致「AA 明明测了、
//     页面上却查不到」（Muse Wonder Full Max 就是这么丢的），现在改成「数据留着、显示层过滤」。
const META_FILE = 'aa-meta.json';
const MIN_INDEX = 20;
import { readFileSync, writeFileSync } from 'node:fs';
import { aaLink, normalizeSlug, AA_CANON_ALIAS } from '../lib/openrouter.mjs';
import { canonKeys } from '../lib/canon.mjs';
import { COLORS, esc, fallbackLetter } from '../lib/chart-common.mjs';
import { renderCostChart } from '../lib/cost-chart.mjs';
import { getText } from '../lib/net-fetch.mjs';
import { frontierByCost, efficientSet, labeledLine } from '../lib/chart-common.mjs';
import { inCostZone, zoneLabel } from '../lib/zones.mjs';
import { tipCard, TIP_FAST } from '../lib/tip.mjs';
import { today } from '../lib/dates.mjs';

// 非前沿点按 creator 上色：已知厂商用手挑的颜色，未知厂商按名字散列（同一 creator 恒定同色）
const CREATOR_COLORS = {
  'OpenAI': '#4c78a8', 'Anthropic': '#e45756', 'Google': '#54a24f', 'Meta': '#9467bd',
  'SpaceXAI': '#555555', 'Alibaba': '#f58518', 'Z AI': '#1c7ff8', 'Kimi': '#72b7b2',
  'DeepSeek': '#eeca3b', 'MiniMax': '#ff9da6', 'Xiaomi': '#ff6f59', 'Tencent': '#59a14f',
  'Thinking Machines': '#9d7660', 'Multiverse Computing': '#b07aa1', 'NVIDIA': '#76b900',
};
const creatorColor = (c) => {
  if (CREATOR_COLORS[c]) return CREATOR_COLORS[c];
  let h = 0;
  for (const ch of c) h = (h * 31 + ch.codePointAt(0)) % 360;
  return `hsl(${h},45%,45%)`;
};

// x 轴泊松：基础域 0.01~10，数据超界 / 大片空白时按 log 阶梯自适应
//   左边界 = 比数据最小成本更低一档的刻度（数据最小 $0.07 而轴从 $0.01 起时左侧 1/4 画布是空的）
//   右边界 = 覆盖数据最大成本的下一档刻度（基础 10 封顶会把这批 $10~13 的模型画到右边框外）
const BASE_X_MIN = 0.01, BASE_X_MAX = 10;
const X_LADDER = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 20, 50, 100];
const minOf = ({ lo, ladder }) => lo > BASE_X_MIN
  ? Math.max(BASE_X_MIN, ladder.filter((t) => t <= lo * 0.85).pop() ?? BASE_X_MIN)
  : ladder.filter((t) => t <= lo).pop() ?? BASE_X_MIN / 10;

const FRONTIER_R = 18;

/** 入图门槛：显示门槛内还要成本为正（X 是 log 轴，$0.00 / '--' 都画不了）。 */
const plottable = (r) => r.cost != null && r.cost > 0 && r.index > MIN_INDEX;

const costText = (c) => (c == null ? '—' : c === 0 ? '$0.00' : '$' + c.toFixed(2));

export default {
  id: 'aa',
  tab: '综合模型能力',
  // 页面 DOM id 后缀：<div id=\"board-X\"> / chart-X / tbody-X（历史命名，保持不变）
  domId: 'gen',
  heading: '综合模型能力排名（Artificial Analysis）',
  // tab 口径说明（B6：不同 tab 的 Y 轴不是一回事，页面上先写清楚）
  note: '纵轴是 Artificial Analysis 的综合能力指数，由多项评测汇总而成。',
  chartTitle: '综合模型能力斩杀线',
  // unbench 行文案里的榜名（表格里说「尚未上 <boardName>」）
  boardName: 'AA',
  sources: ['https://artificialanalysis.ai/leaderboards/models'],
  // 数据文件是纯数组；uid/Y/效率维的定义放在 rows 旁边，build 也读这一份
  files: { data: 'aa-data.json', chart: 'aa-chart.svg', meta: 'aa-meta.json' },
  optional: false,
  // primary = 解读的「📌 太长不看」只能拿这张榜定档。
  // AA 每日更新且 Index/Cost/Time 三件套齐全；Vals 两榜是数周一次的快照，
  // 用它定档会出现「效率优先 = Inkling Small（0% 通过率）」这种只在单一维度成立的点。
  primary: true,
  rowsOf: (raw) => raw,
  // **显示门槛**（只管显示，不管数据）：Index ≤ 20 的行不上表也不上图，
  // 但它们仍在数据文件里——订阅两榜要拿这些低分行当智力源（MiniMax-M3 19 分等），
  // 交叉判断（join.mjs）也要全量。boards.mjs / render 都按这个谓词过滤。
  display: (r) => r.index > MIN_INDEX,
  uid: (r) => r.model,
  valueOf: (r) => r.index,
  // 缺字段声明（summary 用）：只给计数时写解读只能猜哪几行没参与排名。
  // 引擎不认识具体列名，由各 feed 自己说「哪个字段、缺了意味着什么」。
  missingFields: [
    { label: 'Time/Task', test: (r) => r.time_per_task == null, why: '不参与 Time per Task 排名，也不进 ⚡ 集合' },
    { label: '成本', test: (r) => !(r.cost > 0), why: '有分但入不了 log 成本轴（未公布/免费），只在表格里' },
  ],
  // 效率维 = AA 榜自带的 Time per Task（分钟，越短越快；2026-11 起 AA 的 Speed 列默认展示它，
  //   tok/s 只作为可切换列、SSR 拿不到），故取负号；缺失按 -Inf。
  effOf: (r) => (r.time_per_task == null ? -Infinity : -r.time_per_task),
  // 高性价比区：Index > 35 且 cost < $2（阈值就在下面这个 zone 对象里，画图/表格/缺口判定共用）
  //   门槛与 vc / tb / finance 统一在 $2（作者口径：全站图表的高性价比区都在 $2 内）。
  //   ✅ 区内本轮 6 行：Muse Ember $0.14/36、Claude Haiku 5.5 $0.41/37、GPT-6.1 Terra $0.96/51、
  //   GPT-6.2 Sol $1.01/57、Step 5 $1.48/40、Amazon Ergo $1.67/38。
  zone: { cost: 2, value: 35, labels: ['Index', 'Cost'] },

  // ==== 后处理（join.mjs）：这张榜"覆盖了谁" + 它给别榜的信号 ====
  // lagRank：多榜同时缺一个模型时先补哪张（vc 1 → aa 2 → tb 3）。
  lagRank: 2,
  coverage: {
    // 规范键 → 行。**两种键空间都登记**：
    //   slug 空间（normalizeSlug）——OR 的 slug（`hy4-flash`）在这一空间比对；
    //   canon 空间（lib/canon.mjs，去括号 + 去品牌前缀 + 改名别名）——跨榜按名字比对。
    // 两套空间用同一份归一化实现（lib/canon.mjs），别再各写一份 canonKey。
    index(rows) {
      const m = new Map();
      const byCanon = new Map();
      for (const r of rows) {
        const k = normalizeSlug(r.model);
        if (!m.has(k)) m.set(k, r);
        const cur = byCanon.get(k);
        if (!cur || r.index > cur.index) byCanon.set(k, r);   // 同 canon 多 effort 取最显眼那条
        for (const ck of canonKeys(r.model)) if (!m.has(ck)) m.set(ck, r);
      }
      for (const [canon, aliases] of Object.entries(AA_CANON_ALIAS)) {
        const row = byCanon.get(canon);
        if (!row) continue;
        for (const a of aliases) if (!m.has(a)) m.set(a, row);
      }
      return m;
    },
    labelOf: (r) => r.model,
  },
  // AA 的 highlight（🔪 前沿 + ⚡ 高效）是**独立于用量的能力信号**：它说"这模型值得试"，
  // 别的榜缺它就该插一条「未实测」行——即使 OR Top 里根本没有它。join.mjs 拿这个信号去问
  // 其它榜"你缺不缺"，所以这里只负责枚举，不知道该往哪张表插。
  /** 行 → [{ model, canon, front, fast }]（同一 canon 的多个 effort 变体只留一条） */
  highlight(rows) {
    const s = this.compute(rows);
    const front = new Set(s.frontier.map((f) => f.model));
    const fast = new Set([...s.fast].filter((m) => !front.has(m)));   // 前沿点已含 ⚡ 的不重复报
    // 同一 canon 只留一个显示名：sort 后取第一个（effort 名最小的，xhigh < max，所以 xhigh 优先）。
    const seen = new Set();
    const out = [];
    for (const model of [...front, ...fast].sort()) {
      const canon = normalizeSlug(model);
      if (seen.has(canon)) continue;
      seen.add(canon);
      out.push({ model, canon, front: front.has(model), fast: fast.has(model) });
    }
    return out;
  },
  // signal 存在 = 这个源会向别的榜发信号（join.mjs 遍历 signal 源逐个问别榜缺不缺）。
  signal: {
    /** highlight 条目 → top-missing 条目里属于 AA 的那部分字段（AA 独家：OR 上没有这个模型） */
    entry(a, rows) {
      const row = rows.find((r) => normalizeSlug(r.model) === a.canon && (a.fast ? r.model === a.model : true));
      const link = aaLink(row?.base ?? a.model, row?.creator);
      const provider = (link.url.match(/^https:\/\/openrouter\.ai\/([^/]+)\//) || [])[1] || 'unknown';
      return {
        name: a.model,
        short_name: a.model,
        provider,
        slug: link.slug,
        is_free: false,
        aa_index: row?.index ?? null,
        aa_time: row?.time_per_task ?? null,
      };
    },
  },

  // ==== 抓取 ====
  async fetch({ DIR, OUT, META_OUT, log }) {
    const URL = 'https://artificialanalysis.ai/leaderboards/models';

    // 走带代理感知的 GET（net-fetch.mjs）：直连不通的环境会自动读 http(s)_proxy 环境变量。
    const html = await getText(URL);

    const tbody = html.slice(html.indexOf('<tbody'), html.indexOf('</tbody>'));
    if (!tbody) throw new Error('no <tbody> found — page markup likely changed');

    const strip = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    const trs = [...tbody.matchAll(/<tr.*?>(.*?)<\/tr>/gs)].map((m) => m[1]);
    if (trs.length === 0) throw new Error('no <tr> rows parsed — page markup likely changed');

    const rows = [];
    const below = [];          // 门槛滤掉的行：不上图也不上表，但榜单**确实测过它**
    for (const tr of trs) {
      const tds = [...tr.matchAll(/<td.*?>(.*?)<\/td>/gs)].map((m) => m[1]);
      // 期望 7 列：Model | Index | Cost/Task | Time/Task(min) | First Answer Token(s) | Context | Further
      if (tds.length !== 7) {
        throw new Error(`unexpected column count ${tds.length} (expected 7) — AA 表格又改版了，` +
          `先看本文件头的列约定再改解析（HTML 已存到 /tmp/aa-debug.html）`);
      }
      const first = tds[0];
      // Creator：模型名 cell 里的 lab logo <img alt="Anthropic" src="/img/logos/anthropic.svg">
      const creator = (first.match(/<img[^>]*alt="([^"]*)"/) ?? [])[1] ?? '';
      // effort 变体：灰色 span（font-normal text-neutral-500）
      const variantRaw = (first.match(/<span[^>]*class="[^"]*text-neutral-500[^"]*"[^>]*>([\s\S]*?)<\/span>/) ?? [])[1] ?? '';
      const variant = strip(variantRaw);
      // 主名：去掉变体 span 与 chevron svg 之后的纯文本
      const base = strip(first.replace(/<span[\s\S]*?<\/span>/g, ' ').replace(/<svg[\s\S]*?<\/svg>/g, ' '));
      if (!base) continue;

      const cells = tds.map(strip);
      const indexRaw = cells[1];
      const costRaw = cells[2];
      const index = parseFloat(indexRaw.replace(/[^0-9.]/g, ''));
      if (Number.isNaN(index)) continue;                 // Index '--' 的行 AA 没测，不入榜
      if (index <= MIN_INDEX) below.push(base);           // 数据留着，显示层再滤
      // 成本三态：null = AA 未公布（'--'）· 0 = 免费档 · >0 = 能画 log 轴
      const costTrim = costRaw.trim();
      let cost = null;
      if (costTrim.startsWith('$')) {
        const v = parseFloat(costTrim.replace(/[$,]/g, ''));
        if (!Number.isNaN(v)) cost = v;
      }

      const timeRaw = cells[3];                           // Time per Task (min)
      const timePerTask = timeRaw && timeRaw !== '--' ? parseFloat(timeRaw.replace(/[^0-9.]/g, '')) : null;
      const latencyRaw = cells[4];                       // First Answer Token (s)
      const latency = latencyRaw && latencyRaw !== '--' ? parseFloat(latencyRaw.replace(/[^0-9.]/g, '')) : null;
      const context = cells[5] || '';

      rows.push({
        model: variant ? `${base} (${variant})` : base,
        base,
        variant,
        creator,
        context,
        index,
        estimated: indexRaw.includes('*'),
        cost,
        time_per_task: Number.isNaN(timePerTask) ? null : timePerTask,
        latency: Number.isNaN(latency) ? null : latency,
      });
    }

    if (rows.length === 0) {
      throw new Error('no rows after filter — table markup likely changed, re-inspect <tbody> cells');
    }

    rows.sort((a, b) => b.index - a.index);

    writeFileSync(OUT, JSON.stringify(rows, null, 1) + '\n');
    // meta sidecar：行数 / 版本 / updated 这类"数据层信息"落在文件里，
    // 这样 summary.mjs / build.mjs 不必重抓页面就知道这张榜刷没刷新（榜单版本号只在数据层）。
    writeFileSync(META_OUT, JSON.stringify({
      bench: 'Artificial Analysis Intelligence Index',
      url: URL,
      rows: rows.length,
      plotted: rows.filter(plottable).length,
      raw_rows: trs.length,
      below_threshold: below,     // Index ≤ 20 的行：数据留着，但不上表、不上图
      version: null,               // AA 无版本号（每日刷新）
      updated: null,               // 页面不给日期
      note: '每日更新，无版本号',
      generated: today(),
    }, null, 1) + '\n');
    log(`source: ${URL}  trs: ${trs.length}  有 Index: ${rows.length}  门槛内(>${MIN_INDEX}): ${rows.length - below.length}  入图(成本>0): ${rows.filter(plottable).length}  → ${OUT}`);
    log(`门槛外（Index ≤ ${MIN_INDEX}，数据留着但不上表/不上图）: ${below.length} 行`);
    log('top3:', rows.slice(0, 3).map((r) => `${r.model}/${r.index}/$${r.cost}`).join(', '));
    log('Time/Task 缺失:', rows.filter((r) => r.time_per_task == null).length, '行');
  },

  // ==== 画图 ====
  render({ IN, OUT }) {
    const rows = JSON.parse(readFileSync(IN, 'utf8'));
    return renderCostChart({
      // 显示门槛：Index ≤ 20 的行不上图（数据文件里仍然留着）
      allRows: rows.filter(this.display),
      OUT,
      uid: this.uid,
      valueOf: this.valueOf,
      effOf: this.effOf,
      yLabel: 'Intelligence Index',
      xLabel: 'Cost per Task (USD, log 轴)',
      title: this.chartTitle,
      // ⚡ 下限走 renderCostChart 默认（= zone.value 35，与前沿线同口径），不再用显示门槛 20。
      zone: {
        cost: this.zone.cost, value: this.zone.value,
        subLabel: `${this.zone.labels[0]} &gt; ${this.zone.value} &amp; ${this.zone.labels[1]} &lt; $${this.zone.cost}`,
      },
      // 画布（较矮：这张榜的点不如 Vals 两榜密，不需要 72px 抬头）
      svgH: 560, padT: 50, padB: 60,
      yMinCap: 20, yMaxFloor: 55, yTickFrom: 25, yTickStep: 5,
      xLadder: X_LADDER, xAxis: { minOf, top: BASE_X_MAX, scaleForm: 'ratio' },
      gridWidth: 1,
      // 前沿大圆固定 R=18，clipPath 只有一个（id 不带半径后缀）
      markR: FRONTIER_R,
      clipPrefix: 'aa-frontier-clip',
      clipDefs: ({ prefix }) => `<defs><clipPath id="${prefix}"><circle r="${FRONTIER_R - 3}"/></clipPath></defs>`,
      frontierOf: ({ row }) => ({
        clipId: 'aa-frontier-clip', clipR: FRONTIER_R - 3,
        label: fallbackLetter(row.model),
        fontSize: (label) => (label.length > 1 ? 13 : 18),
        textDy: () => 5,
      }),
      // 非前沿点：有 logo 用 R=9 徽章；没 logo 按 creator 上色（⚡ 那批更大 + 蓝描边）
      dot: { r: 9, inner: 6, hitR: 12, fillR: 3.5, fastFillR: 5 },
      dotOf: (r, isFast) => ({
        ring: isFast ? COLORS.FAST_RING : COLORS.LOGO_RING,
        ringWidth: isFast ? 2 : 1.2,
        r: 9, inner: 6, hitR: 12,
        fillR: isFast ? 5 : 3.5,
        fill: creatorColor(r.creator),
        fillOpacity: 0.65,
        fillStroke: isFast ? COLORS.FAST_RING : 'none',
        fillStrokeWidth: isFast ? 1.5 : 0,
      }),
      box: { charW: 6.2, minW: 80, extra: 16, h: 22, fontSize: 11, textDy: 4, rx: 11 },
      callout: {
        dotPad: 13,
        candidates: [
          { dx: 0, dy: -43 }, { dx: 0, dy: 43 },     // 正上 / 正下
          { dx: 0, dy: -75 }, { dx: 0, dy: 75 },     // 远上 / 远下
          { dx: -80, dy: -43 }, { dx: 80, dy: -43 }, // 上左 / 上右
          { dx: -80, dy: 43 }, { dx: 80, dy: 43 },   // 下左 / 下右
        ],
        frontierPad: 24,
        relaxBg: false,
      },
      dataAttrs: (r, isFast, info) =>
        `data-model="${esc(r.model)}" data-creator="${esc(r.creator)}" data-index="${r.index}" data-cost="${r.cost}" data-time="${r.time_per_task ?? ''}" data-latency="${r.latency ?? ''}"${isFast ? ' data-fast="1"' : ''}${info ? ` data-logo="${info.file}"` : ''}`,
      // label 文字可点 → OpenRouter 详情页（归一化 + org 映射，见 lib/openrouter.mjs）
      linkOf: (r) => aaLink(r.base ?? r.model, r.creator).url,
      legend: [
        { type: 'line', label: 'Pareto frontier', color: '#888', dash: '5,4', width: 132 },
        { type: 'rect', label: 'value zone', color: '#8caa5e', width: 122 },
        { type: 'dot', label: 'efficient model', color: '#1971c2', width: 130 },
      ],
    });
  },

  // ---- 抓取（AA 榜 SSR 表格解析；列约定见文件头注释）----

  // ==== 页面：集合 / 表格 / tooltip / 链接 ====
  // survivors = 2D 前沿（🔪），fast = 3D 差集后的次级 2D 前沿（⚡）。
  // 阈值判定用 lib/zones 的同一个函数，所以"图上的区"和"表里报的名单"必然一致。

  compute(rows) {
    const plotted = rows.filter(plottable);
    // 前沿候选先过高性价比区 Y 阈值（与 renderCostChart 默认 frontierFilter 同值）：
    // 线头至少在区内，低分行只当普通背景点。
    const frontier = frontierByCost(plotted.filter((r) => this.valueOf(r) > this.zone.value), this.valueOf);
    const frontIds = new Set(frontier.map(this.uid));
    return {
      plotted,
      frontier,
      survivors: frontIds,
      // ⚡ 下限 = 高性价比区 Y 阈值（与 render 默认同值，别改回显示门槛 MIN_INDEX）
      fast: efficientSet(plotted, { uid: this.uid, valueOf: this.valueOf, effOf: this.effOf, frontIds, valueMin: this.zone.value }),
      zone: plotted.filter((r) => inCostZone(this.zone, this.valueOf(r), r.cost)),
    };
  },

  // ---- 表格 / tooltip（build 用）----
  table: {
    kind: 'bench',
    head: '<th>#</th><th>Model</th><th>Creator</th><th class="num">Index</th><th class="num">Cost/Task</th><th class="num">Time/Task</th><th class="num">1st tok(s)</th>',
    numCols: 7,
    sort: (a, b) => b.index - a.index,
    cols: (r) => `<td>${esc(r.creator)}</td>`
      + `<td class="num">${r.index}${r.estimated ? '*' : ''}</td>`
      + `<td class="num">${costText(r.cost)}</td>`
      + `<td class="num">${r.time_per_task == null ? '—' : r.time_per_task + ' min'}</td>`
      + `<td class="num">${r.latency == null ? '—' : r.latency + ' s'}</td>`,
    fastTip: '⚡ 次级高效：非前沿点，但 Time / Task 更短且 Index 达到高性价比区门槛（>35）。前沿点已标 🔪，不重复标 ⚡，所以本榜最快的模型可能没有 ⚡ 徽标',
    // AA 表是终点站：找不到锚点就不插（否则整张表底部堆一排无关模型）
    anchorMissing: 'skip',
    // AA 表的推断话术里不说"上一代"（AA highlight 可能就是同代兄弟）
    prevWord: '',
    freeTail: '六榜暂缺',
  },

  // 卡片口径：head + 2 行硬数据，一句解释都不要
  tip: (m, logo) => tipCard(m, logo, m.fast ? [TIP_FAST] : [], [
    `${m.creator} · Index: <b>${m.index}</b> · Cost: <b>${m.cost == null || m.cost === '' ? '未公布' : usd(m.cost)}</b>`,
    `Time / Task: <b>${m.time || '—'} min</b> · 首 token: <b>${m.latency || '—'}s</b>`,
  ]),


  // 表格/图例里的模型名可点 → OpenRouter 详情页（归一化 + org 映射在 lib/openrouter.mjs）。
  // 一张表内同一模型可能有多行（peak 孪生等），按 uid 建索引。
  linksOf(rows) {
    return Object.fromEntries(rows.map((r) => [this.uid(r), aaLink(r.base ?? r.model, r.creator).url]));
  },

  // summary.mjs（写解读用的摘要）用的行描述：X=代价、Y=指数、效率维=Time/Task。
  // 各源自己说清自己的列含义，摘要工具因此不需要知道任何榜单的名字。
  summaryOf(r) {
    return {
      x: r.cost == null ? '成本未公布' : costText(r.cost),
      y: `${r.index} 分`,
      eff: r.time_per_task == null ? null : `${r.time_per_task} min/任务`,
      note: r.latency == null ? null : `首 token ${r.latency}s`,
    };
  },

  // ==== 控制台日志 ====
  log({ frontier, fastIds, zone, axes, placedLabels }) {
    // 只报**真正放下**的标签；放不下的单独点名（圆点仍在，hover 看名字）。
    // 以前报的是 labeledFlags（"准备标"），会出现日志说有、图上找不到。
    const placed = placedLabels.map((l) => l.text);
    return [
      `高性价比区 (${zoneLabel(this.zone)})`,
      `efficient zone rect: x= ${axes.padL} → ${zone.zoneX.toFixed(1)} , y= ${axes.padT} → ${zone.zoneY.toFixed(1)}`,
      `frontier points: ${frontier.map((f) => `${f.model}/$${f.cost}/${f.index}`).join(', ')}`,
      labeledLine(placed, frontier.map((f) => f.model)),
      `efficient: ${[...fastIds].join(', ') || '(none)'}`,
    ];  },
};
