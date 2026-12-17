// feeds/vc.mjs — 网站应用构建（Vals AI Vibe Code Bench Score × Cost per Test）
//
// X = Cost / Test USD（log 轴，Vals 页面口径：跑完一个完整 app 任务的成本），
// Y = Vibe Code Bench Score（%），前沿 = 按 cost 升序 record-high score，左上角高性价比区。
//
// 一行一个模型：fetch 已把同模型的多 harness run 折叠成最高分那次，所以身份键就是 model
// （harness 不进任何展示面——绝大多数行都是同一个 harness，没有信息量）。
// 效率维用榜单自带的 Duration / Test（跑完一个任务要多久，越短越好）；cost 缺失（页面 '-'）
// 的行不画（没有 X 坐标），只在表格里出现。
//
// 显示门槛：Score > 50（MIN_SCORE）。50 分及以下**不上图也不上表**——图上 Y 轴下界就取这个值，
// 低分行既没有斩杀线意义、又会占着图的底部。与 AA 榜同一条口径（各自用自己的门槛值）。
//   例：Mercury 3 42.28%（被门槛滤掉）、Beam 1.0 51.46%（AA 没给成本，只进表不进图）。
// ⚠️ 门槛**只管显示**：数据文件里这些行仍然留着（交叉判断要全量，别把「测过但分数低」
//   报成「这张榜没测过」）。过滤在 boards.mjs（表）和 render（图）里做。
const MIN_SCORE = 50;
const META_FILE = 'vc-meta.json';
//
// 与 tb 同源同构：整图骨架由 lib/cost-chart.mjs 的 renderCostChart 渲染，
// 视觉口径（x 阶梯 / 徽章半径 / 气泡尺寸 / 候选位 / legend / data-*）在 VALS_STYLE 里，两榜共用。
import { readFileSync, writeFileSync } from 'node:fs';
import { vcLink, normalizeSlug } from '../lib/openrouter.mjs';
import { canonKeys } from '../lib/canon.mjs';
import { renderCostChart, VALS_STYLE } from '../lib/cost-chart.mjs';
import { getText } from '../lib/net-fetch.mjs';
import { leaderboardTable, parseLeaderboardRows, parseUpdated, foldByModel } from '../lib/vals.mjs';
import { frontierByCost, efficientSet, labeledLine } from '../lib/chart-common.mjs';
import { inCostZone, zoneLabel } from '../lib/zones.mjs';
import { tipCard, TIP_FAST } from '../lib/tip.mjs';

export default {
  id: 'vc',
  tab: '网站应用构建',
  // 页面 DOM id 后缀：<div id=\"board-X\"> / chart-X / tbody-X（历史命名，保持不变）
  domId: 'code',
  heading: '网站应用构建排名（Vibe Code Bench）',
  note: '纵轴是 Vibe Code Bench 的任务通过率，衡量模型构建网站和应用的表现。',
  chartTitle: '网站应用构建斩杀线',
  // unbench 行文案里的榜名（表格里说「尚未上 <boardName>」）
  boardName: 'Vibe Code Bench',
  sources: ['https://www.vals.ai/benchmarks/vibe-code-v1-1-1'],
  files: { data: 'vc-data.json', chart: 'vc-chart.svg', meta: 'vc-meta.json' },
  optional: false,
  rowsOf: (raw) => raw,
  // **显示门槛**（只管显示，不管数据）：Score > 50 才上表/上图（MIN_SCORE），数据文件里仍然留着。
  display: (r) => r.score > MIN_SCORE,
  uid: (r) => r.model,
  valueOf: (r) => r.score,
  // 缺字段声明（summary 用）：之前只打「cost 缺失 1 行」，不点名，写排名时没法排除。
  missingFields: [
    { label: 'Cost/Test', test: (r) => !(r.cost > 0), why: '有分但入不了 log 成本轴，只在表格里' },
    { label: 'Duration/Test', test: (r) => r.duration_sec == null, why: '不参与 Duration 排名，也不进 ⚡ 集合' },
  ],
  effOf: (r) => (r.duration_sec == null ? -Infinity : -r.duration_sec),
  // 高性价比区：Score > 60 且 cost < $2
  //   ⚠️ 2026-11-21 起换到 Vibe Code Bench 新一版 grader（每个子步骤都必须过、修掉歧义测试）
  //   → 全体分数比旧版低 10~15 点，阈值随之重标：旧版 80%/≤$5 → 现在的 >60%/<$2。
  zone: { cost: 2, value: 60, labels: ['Score', 'Cost'] },

  // ==== 后处理（join.mjs）：这张榜"覆盖了谁" ====
  // lagRank 决定「多榜同时缺一个模型时先补哪张」：数值小的优先。
  //   vc 1（编码榜是读者最关心的榜，先报它滞后）→ aa 2 → tb 3。
  lagRank: 1,
  coverage: {
    // 规范键 → 行。这张榜的模型名是品牌全名（`Claude Sonnet 5.5`），归一化后与 AA canon 同键；
    // OR 的 slug 有时带 org 后缀差异（`mistral-large-4` → `mistral-large-4-0`），
    // 由 lib/openrouter.mjs 的 SLUG_OVERRIDE 兜住，所以两个键都放进来。
    index(rows) {
      const m = new Map();
      for (const r of rows) {
        // slug 空间（OR 的 slug 在这一空间比对）+ canon 空间（跨榜按名字比对）。
        // 两套空间都用 lib/canon.mjs 那份归一化，别再各写一份。
        for (const k of [normalizeSlug(r.model), vcLink(r.model, r.org).slug, ...canonKeys(r.model)]) if (!m.has(k)) m.set(k, r);
      }
      return m;
    },
    // 锚点回填用的键 = 表格里的身份键（uid），这样「上一代」能直接对上表格行。
    labelOf: (r) => r.model,
  },

  // ==== 抓取 ====
  async fetch({ DIR, OUT, META_OUT, log }) {
    const CUR_URL = 'https://www.vals.ai/benchmarks/vibe-code-v1-1-1';

    /** '1.1.1' → [1,1,1]（用于比较版本大小） */
    const verArr = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0);
    /** a > b ? 1 : a < b ? -1 : 0 */
    const verCmp = (a, b) => {
      const A = verArr(a), B = verArr(b);
      for (let i = 0; i < Math.max(A.length, B.length); i++) {
        const d = (A[i] ?? 0) - (B[i] ?? 0);
        if (d) return d > 0 ? 1 : -1;
      }
      return 0;
    };
    /** 页面 <title> 里的版本号："Vibe Code Bench v1.1.1 Leaderboard ..." → '1.1.1' */
    const versionFromTitle = (html) => html.match(/Vibe Code Bench v([\d.]+)/)?.[1] ?? null;

    /** 版本选择器里的候选：{url, version}（版本号取链接文字，兜底取 URL 后缀） */
    function versionCandidates(html, baseUrl) {
      const out = [];
      for (const m of html.matchAll(/<a[^>]*href="(\/benchmarks\/vibe-code[^"]*)"[^>]*>([\s\S]{0,200}?)<\/a>/g)) {
        const href = m[1];
        const text = m[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        const slugVer = (href.match(/-v([\d-]+)$/)?.[1] ?? '').replace(/-/g, '.');
        const version = text.match(/Vibe Code Bench v([\d.]+)/)?.[1] ?? (slugVer || null);
        if (!version) continue;
        out.push({ url: new URL(href, baseUrl).href, version });
      }
      return out;
    }

    // ---- 选版本：取 CUR_URL，再沿版本选择器往更新的版本跳 ----
    let PAGE_URL = CUR_URL;
    let html = await getText(PAGE_URL);
    let version = versionFromTitle(html);
    if (!version) throw new Error(`cannot parse benchmark version from <title> of ${PAGE_URL}`);
    for (let hop = 0; hop < 3; hop++) {
      const newer = versionCandidates(html, PAGE_URL).filter((c) => verCmp(c.version, version) > 0);
      if (!newer.length) break;
      const best = newer.sort((a, b) => verCmp(b.version, a.version))[0];
      const nextHtml = await getText(best.url);
      const nextVer = versionFromTitle(nextHtml) ?? best.version;
      log(`发现更新版本 ${best.version} → ${best.url}`);
      PAGE_URL = best.url; html = nextHtml; version = nextVer;
    }

    // 表格解析 / harness 折叠 / Updated 文案都与 Terminal-Bench 榜共用同一份实现（vals.mjs）
    const { data: raw, folded } = foldByModel(parseLeaderboardRows(leaderboardTable(html)));
    const updated = parseUpdated(html);
    // 数据文件 = 全量（门槛外的行也留着：交叉判断要全量）；显示门槛在 boards.mjs / render 里做
    const data = raw;
    const dropped = raw.filter((r) => r.score <= MIN_SCORE);
    const noCost = data.filter((r) => r.cost == null).length;

    writeFileSync(OUT, JSON.stringify(data, null, 1) + '\n');
    writeFileSync(META_OUT, JSON.stringify({
      bench: 'Vibe Code Bench', version, url: PAGE_URL, updated,
      rows: data.length,
      below_threshold: dropped.map((r) => r.model),   // 数据留着，但不上表、不上图
    }, null, 1) + '\n');
    log(`source: ${PAGE_URL}  version: v${version}  updated: ${updated}  rows: ${data.length} (门槛外 Score ≤ ${MIN_SCORE} ${dropped.length} 行，不显示；cost 缺失 ${noCost} 行，只进表格不进图)  → ${OUT}`);
    if (folded.length) log('多 harness 折叠（保留最高分 run）:', folded.map((r) => `${r.model}[${r.runs.join('+')}→${r.harness}]`).join(', '));
    log('top3:', data.slice(0, 3).map((r) => `${r.model}@$${r.cost}/${r.score}%`).join(', '));
  },

  // ==== 画图 ====
  render({ IN, OUT }) {
    const allRows = JSON.parse(readFileSync(IN, 'utf8'));
    return renderCostChart({
      // 显示门槛：Score > 50 才上图（数据文件里仍然留着）
      allRows: allRows.filter(this.display),
      OUT,
      uid: this.uid,
      valueOf: this.valueOf,
      // ⚡ 下限走 renderCostChart 默认（= zone.value 60，与前沿线同口径），不再用显示门槛 50。
      effOf: this.effOf,
      yLabel: 'Vibe Code Bench Score (%)',
      xLabel: 'Cost / Test（USD，log 轴）',
      title: this.chartTitle,
      zone: {
        cost: this.zone.cost, value: this.zone.value,
        subLabel: `${this.zone.labels[0]} &gt; ${this.zone.value}% &amp; ${this.zone.labels[1]} &lt; $${this.zone.cost}`,
      },
      ...VALS_STYLE,
      // 画布：plotH 固定 450，但顶部留 72px 而不是 50px——这张榜 80~92% 那一段点太密，
      // 前沿气泡只能往点上方放，50px 的抬头空间不够（Gemini 4 Argon 就因为这个挂不上名字）。
      yMaxFloor: 90,
      // Y 轴固定 50~90（用户定的口径）：这张榜的分数都挤在 51~84 这段，
      // 从 0 起画会把所有点压在顶部、区分不出差；下限取 50 = 入表门槛（50 分及以下不上表），
      // 上限 90 盖住最高那档（83.52）并留出气泡空间。
      yMinCap: 50,
      yTickFrom: 50,
      clipPrefix: 'vc-frontier-clip',
      // label 文字可点 → OpenRouter 详情页（org 取自 vals 详情页路径，见 lib/openrouter.mjs）
      linkOf: (r) => vcLink(r.model, r.org).url,
    });
  },

  // ---- 抓取（Vals SSR 表格 + 版本探测；列约定见文件头注释）----

  // ==== 页面：集合 / 表格 / tooltip / 链接 ====
  // survivors = 2D 前沿（🔪），fast = 3D 差集后的次级 2D 前沿（⚡）。
  // 阈值判定用 lib/zones 的同一个函数，所以"图上的区"和"表里报的名单"必然一致。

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
    fastTip: '⚡ 次级高效：非前沿点，但 Duration per Test 更短且分数达到高性价比区门槛（>60%）。前沿点已标 🔪，不重复标 ⚡，所以本榜最快的模型可能没有 ⚡ 徽标',
    anchorMissing: 'append',
    anchorNote: '锚点不在榜中',
    prevWord: '上一代',
    freeTail: '六榜暂缺',
  },

  // Vals 两榜同构：三行硬数据（Score / Cost per Test / Tokens + Duration），只有榜单名不同
  tip: (m, logo) => tipCard(m, logo, m.fast ? [TIP_FAST] : [], [
    `Vibe Code Score: <b>${m.score}%</b>`,
    `Cost / Test: <b>${usd(m.cost)}</b>`,
    `Tokens: <b>${m.tokens || '—'}</b> · Duration: <b>${m.dur || '—'}</b>`,
  ]),

  // 表格/图例里的模型名可点 → OpenRouter 详情页（归一化 + org 映射在 lib/openrouter.mjs）。
  // 一张表内同一模型可能有多行（peak 孪生等），按 uid 建索引。
  linksOf(rows) {
    return Object.fromEntries(rows.map((r) => [this.uid(r), vcLink(r.model, r.org).url]));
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
  log({ rows, allRows, frontier, fastIds, dropped, zone, axes, placedLabels }, { DIR }) {
    const placed = placedLabels.map((l) => l.text);
    // 榜单版本号只留在数据层（vc-meta.json）与控制台，页面上一律不显示
    const version = (() => { try { return JSON.parse(readFileSync(`${DIR}/vc-meta.json`, 'utf8')).version; } catch { return '(unknown)'; } })();
    return [
      `version (数据层，页面不显示): ${version}`,
      `plotted: ${rows.length}/${allRows.length}（cost 缺失 ${dropped} 行只进表格）`,
      `高性价比区 (${zoneLabel(this.zone)})`,
      `efficient zone rect: x= ${axes.padL} → ${zone.zoneX.toFixed(1)} , y= ${axes.padT} → ${zone.zoneY.toFixed(1)}`,
      `frontier points: ${frontier.map((f) => `${f.model}@$${f.cost}/${f.score}%/${f.duration_disp}`).join(', ')}`,
      labeledLine(placed, frontier.map((f) => f.model)),
      `efficient: ${rows.filter((r) => fastIds.has(r.model)).map((r) => `${r.model}/${r.duration_disp}`).join(', ') || '(none)'}`,
    ];
  },
};
