// 游戏算法策略（自办 MODEL WAR 赛季榜：策略代码生成成本 × 锚定战力指数）
//
// 数据源 = 本站的赛季榜页面 https://bench.qingtianai.club/（自包含单文件，
// 由 model-war 仓库 benchmark/build.py 生成）。页面里没有独立的数据接口：
// 全部榜单数据以一段内嵌 JSON 存在 `<script>` 的 `const d = {...}` 里
//（build.py 用 `/*__S1_DATA__*/` 占位符把 JSON 注入模板），所以这里的抓取 =
// 下整页 HTML → 切出 `const d =` 到 `const root` 之间的 JSON → 取 models[]。
// ⚠️ 这是本源最脆的一处：上游模板若改了变量名 / 注入方式，fetch 会直接抛错并报错
//    点名去看 build.py 的占位符——别在这里写第二种猜测式解析。
// 整页 ~1.7MB（内嵌回放图片的 base64），我们只取 models[] 那一小块，其余（对局帧、
// 头像、配图）不进数据文件。
//
// 口径（与 bench 站自己的「帕累托前沿」面板同口径）：
//   X = 单份策略代码的生成成本（USD，log 轴）。模型在赛前写策略时的调用花销，
//       一次性、按微美元转美元（站上 cost 字段是 microUSD）；不随对局场次摊薄，
//       别和别的榜的 Cost/Test（每道题的成本）混读。
//   Y = 战力指数：全赛季四人局（每局 1–4 名）按分层 Plackett–Luce 拟合、
//       中心化后 ×1000 取整，部分策略冻结为基准锚、跨季同一把尺；95% 区间来自
//       按局重抽样。⚠️ 这是本榜自有的尺——它和 AA 智力、和各张通过率榜完全不可比，
//       只能在本榜内比大小（summary 的 scaleOf 取 tab 名就是为了提醒这一点）。
//   本榜**没有效率维、不打 ⚡**（feed 不声明 effOf，按订阅榜同约定：摘要/引擎都认）：
//   生成时长与生成步数是生成过程元数据，不进展示面（与 harness / effort 同类），
//   页面没有可见依据的效率维不该拿来标任何模型。
//   一行一个参赛模型（策略赛前封存、开打后不再调用模型）。
//
// 不设显示门槛（与 tb / science 一样）：全榜只有十几行、最低的也是「确实打完整季、
// 就是弱」的真实结果，滤掉反而看不出底部的形状（表里全量在）。
//   ⚠️ 前沿线起点全榜统一要求落在高性价比区内（renderCostChart 默认按 zone.value
//      过滤前沿候选），本榜即战力 >1000——最便宜的
//      弱策略（Tencent Hy4 Flash 108）按纯 Pareto 定义也是前沿点，但拿它当 🔪 线头没有
//      选型意义；它只当背景圆点、仍在表里。
//
// ==== 与本站其余榜的关系 ====
// 参赛名单与 AA / Vals 各榜大面积重叠（同一批模型），所以跨榜参照（"这模型在
// 哪张榜上还缺"）走 coverage 照常成立；但**分数不可跨尺比较**：战力指数的锚是
// 游戏内名次拟合，和智力分 / 通过率没有任何换算关系，解读里只能定性说强弱档。
// 赛季榜按季更：新一季的 fetch 结果会整表换掉旧季（行数突变告警见 doctor），
// meta 的 updated 是上游 report 的 run 日期、不是抓取日。
import { readFileSync, writeFileSync } from 'node:fs';
import { getText } from '../lib/net-fetch.mjs';
import { dsLink, normalizeSlug } from '../lib/openrouter.mjs';
import { canonKeys } from '../lib/canon.mjs';
import { renderCostChart, VALS_STYLE } from '../lib/cost-chart.mjs';
import { frontierByCost, labeledLine } from '../lib/chart-common.mjs';
import { inCostZone, zoneLabel } from '../lib/zones.mjs';
import { tipCard } from '../lib/tip.mjs';
import { today } from '../lib/dates.mjs';

// 高性价比区 Y 阈值（本榜唯一真源就是 zone.value，不再单设 ⚡ 常量——本榜不打 ⚡）。
const ZONE_INDEX = 1000;

// 展示名：站上的 slug（如 `gpt-6.3-astra`）→ 与本站其余 tab 一致的品牌写法。
// 规则抄自 bench 站模板的 pretty()，但两处按本页习惯改：GPT 连字符保留
//（`GPT-6.3 Astra`，与 AA tab 的写法一致）、Hy4 带腾讯前缀（与 AA tab 一致）。
// 改名不影响跨榜身份：canonKeys 去品牌前缀后两边同键。
const PRETTY_SPECIAL = {
  'muse-ember-1.1-free': 'Muse Ember 1.1',
  'hy4': 'Tencent Hy4',
  'hy4-flash': 'Tencent Hy4 Flash',
  // slug 里版本号的小数点写成了连字符（`fable-5-2` = 5.2），通用规则会拼成「5 2」
  'claude-fable-5-2': 'Claude Fable 5.2',
  'claude-opus-5-5': 'Claude Opus 5.5',
  'claude-haiku-5-5': 'Claude Haiku 5.5',
};
const FAMILY_NAME = {
  gpt: 'GPT', claude: 'Claude', deepseek: 'DeepSeek', gemini: 'Gemini', glm: 'GLM',
  hy4: 'HY4', kimi: 'Kimi', mimo: 'MiMo', minimax: 'MiniMax', muse: 'Muse', qwen4: 'Qwen4',
};
const prettyOf = (slug, family) => {
  if (PRETTY_SPECIAL[slug]) return PRETTY_SPECIAL[slug];
  const brand = FAMILY_NAME[family] ?? family;
  const rest = slug.slice(family.length).split('-').filter(Boolean)
    .map((s) => s[0].toUpperCase() + s.slice(1)).join(' ');
  // GPT 的版本号与品牌连写（GPT-6.3 Astra），其余品牌用空格（Gemini 4 Neon）
  return family === 'gpt' ? `${brand}-${rest}` : (rest ? `${brand} ${rest}` : brand);
};

export default {
  id: 'game',
  tab: '游戏算法策略',
  // 页面 DOM id 后缀：<div id="board-X"> / chart-X / tbody-X
  domId: 'game',
  heading: '游戏算法策略排名（MODEL WAR）',
  // note 要在读图说明里讲清两件事：Y 是什么尺（锚定拟合指数）、X 只算生成期。
  // ⚠️ 别写场次/锚数量这类数字——赛季更替后会过期；场次在 meta/summary 里有活值。
  note: '纵轴是战力指数：每个模型赛前写一份策略代码、封存后在四人混战里按名次拟合，部分策略冻结为基准锚、跨季同一把尺。横轴只算写出这份策略的模型调用成本（生成期一次性花销），不随对局次数摊薄；每场的对局回放与同桌记录在来源站的赛季页。',
  chartTitle: '游戏算法策略斩杀线',
  // unbench 行文案里的榜名（表格里说「尚未上 <boardName>」）
  boardName: '游戏算法策略',
  sources: ['https://bench.qingtianai.club/'],
  files: { data: 'game-data.json', chart: 'game-chart.svg', meta: 'game-meta.json' },
  optional: true,
  rowsOf: (raw) => raw,
  // 无显示门槛：全量上表上图（见文件头）
  uid: (r) => r.model,
  valueOf: (r) => r.index,
  // 缺字段声明（summary 用）：有分但没成本的行只在表格里（入不了 log 成本轴）。
  missingFields: [
    { label: '单份策略成本', test: (r) => !(r.cost > 0), why: '有分但入不了 log 成本轴，只在表格里' },
  ],
  // 无 effOf：本榜没有效率维（生成时长不进展示面），不打 ⚡（约定与订阅榜同）。
  // 高性价比区：战力指数 > 1000 且单份策略成本 < $0.2。
  //   取值理由（这张榜是唯一不跟全站 $2 同尺的代价轴榜，故单列）：
  //   · 成本轴：生成一份策略的真实花销只到 $0.01~$5，大头好点都在 $1 以内；$2 的门槛
  //     在这张图上会画出占满 85% 宽度的区，圈不住「便宜」这个意思。$0.2 是两毛钱档：
  //     区内只剩 Muse Ember 1.1（1197 @ $0.023）与 DeepSeek V4.1 Flash 1214
  //     （1466 @ $0.185）两个——「两毛钱内、四位数战力」正好就是这张榜想推的口径。
  //   · 1000 = 四位数战力门槛（全榜中位约 1466，过线的是「明显高于中下游」那一档）。
  //   · 区是矩形、不是前沿：落区看的是便宜+达标，不保证在阶梯上（反之亦然）。
  zone: { cost: 0.2, value: ZONE_INDEX, labels: ['战力指数', 'Cost'] },

  // ==== 后处理（join.mjs）：这张榜"覆盖了谁" ====
  // lagRank 6：排在 science 5 之后——赛季榜是读者查的参照榜、不是缺口来源
  // 的优先受害者：多榜同缺时先补前面几张，别让赛季名单（十几人）把缺口卡片占了。
  lagRank: 6,
  coverage: {
    // 与订阅榜同路子：模型名是空格品牌写法，走 dsLink 的前缀表认 org。
    // slug 空间（OR 的 slug 在这一空间比对）+ canon 空间（跨榜按名字比对），
    // 两套都用 lib 的现成实现，不在这里写第二份归一化。
    index(rows) {
      const m = new Map();
      for (const r of rows) {
        for (const k of [normalizeSlug(r.model), dsLink(r.model).slug, ...canonKeys(r.model)]) if (!m.has(k)) m.set(k, r);
      }
      return m;
    },
    // 锚点回填用的键 = 表格里的身份键（uid），这样「上一代」能直接对上表格行。
    labelOf: (r) => r.model,
  },

  // ==== 抓取 ====
  async fetch({ OUT, META_OUT, log }) {
    const URL = 'https://bench.qingtianai.club/';
    const html = await getText(URL);

    // 内嵌数据：模板 `<script>` 里 `const d = /*__S1_DATA__*/;`，build.py 把占位符
    // 换成整段 JSON，之后紧跟下一行 `const root = ...`。按这两个锚点切是最稳的姿势
    // （JSON 里带 base64 图片时正则非贪婪匹配也要扫几百 KB，这两个 indexOf 直接定位）。
    const a = html.indexOf('const d = ');
    const b = a < 0 ? -1 : html.indexOf('\nconst root', a);
    if (a < 0 || b < 0) {
      throw new Error(`在 ${URL} 里找不到内嵌榜单数据（const d = …）——上游模板（model-war benchmark/build.py 的 /*__S1_DATA__*/ 注入点）可能改了，先看那边的最新版再回来改这里的锚点`);
    }
    let payload;
    try {
      payload = JSON.parse(html.slice(a + 'const d = '.length, b).replace(/;$/, ''));
    } catch (e) {
      throw new Error(`内嵌榜单数据不是合法 JSON：${e.message}——注入点改版时先看 model-war benchmark/build.py`);
    }
    if (!Array.isArray(payload.models) || !payload.models.length) {
      throw new Error(`内嵌数据里没有 models 数组（上游结构改版？先看 model-war benchmark/build.py 拼 data 的那段）`);
    }

    const data = payload.models.map((m) => ({
      model: prettyOf(m.slug, m.family),
      slug: m.slug,
      rank: m.rank,
      index: m.index,
      ci: m.ci ?? null,
      // microUSD → USD；站上没有成本的行（渠道缺价）cost 为 null → 只进表格不进图
      cost: m.cost == null ? null : Math.round(m.cost) / 1e6,
      chicken: m.games ? +(100 * (m.finish?.[0] ?? 0) / m.games).toFixed(1) : null,
      wins: m.finish?.[0] ?? null,
      games: m.games ?? null,
      finish: m.finish ?? null,
      // 生成步数/时长不进数据文件（纯生成过程元数据，本榜又不打 ⚡，留着也没人用）。
      anchor: !!m.anchor,
    }));
    const noCost = data.filter((r) => r.cost == null).length;

    writeFileSync(OUT, JSON.stringify(data, null, 1) + '\n');
    // meta sidecar：赛季场次 / 锚数量 / 地图只留在数据层给 summary 与 doctor 用
    writeFileSync(META_OUT, JSON.stringify({
      bench: 'MODEL WAR',
      version: null,
      url: URL,
      updated: payload.date ?? null,
      rows: data.length,
      matches: payload.matches ?? null,
      anchors: payload.anchors ?? null,
      maps: payload.maps ? Object.keys(payload.maps) : [],
      generated: today(),
    }, null, 1) + '\n');
    log(`source: ${URL}  updated: ${payload.date}  rows: ${data.length} (${payload.matches} 场四人局，cost 缺失 ${noCost} 行，只进表格不进图)  → ${OUT}`);
    log('top3:', data.slice(0, 3).map((r) => `${r.model}@$${r.cost}/${r.index}`).join(', '));
  },

  // ==== 画图 ====
  render({ IN, OUT }) {
    const allRows = JSON.parse(readFileSync(IN, 'utf8'));
    return renderCostChart({
      allRows,
      OUT,
      uid: this.uid,
      valueOf: this.valueOf,
      // 本榜无效率维、不传 effOf：引擎不算 ⚡、图例不留蓝圈条目。
      // 前沿线起点在高性价比区内（战力 >1000）：走 renderCostChart 默认 frontierFilter
      //（按 zone.value 过滤），compute() 里同值，两边前沿名单必然一致。
      yLabel: '战力指数',
      xLabel: '单份策略成本（USD，log 轴）',
      title: this.chartTitle,
      zone: {
        cost: this.zone.cost, value: this.zone.value,
        subLabel: `${this.zone.labels[0]} &gt; ${this.zone.value} &amp; ${this.zone.labels[1]} &lt; $${this.zone.cost}`,
      },
      ...VALS_STYLE,
      // X 阶梯：本站帕累托面板的刻度就是 $0.01 起每档两倍——成本最低的点在 $0.014，
      // 用 VALS 的阶梯（$0.02 起）会把最便宜的两个点压到左角切平。
      xLadder: [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10],
      // Y 域：指数 108~2982 按 500 一档（本站面板同刻度）；下限 0、上限 3000 兜底，
      // yMaxMode 走 exact：max(3000, 2982+2) = 3000，刚好整档封顶。
      yMaxMode: 'exact',
      yMaxFloor: 3000,
      yMinCap: 0,
      yTickFrom: 0,
      yTickStep: 500,
      clipPrefix: 'game-frontier-clip',
      // tooltip 的 data-* 是本榜自己的四项硬数据（VALS_STYLE 的 dataAttrs 是那两张榜的格式）
      dataAttrs: (r, isFast, info) =>
        `data-model="${r.model}" data-score="${r.index}" data-cost="${r.cost}" data-ci="${r.ci ? r.ci.join('–') : ''}" data-chicken="${r.chicken ?? '—'}" data-wins="${r.wins ?? '—'}" data-games="${r.games ?? '—'}"${isFast ? ' data-fast="1"' : ''}${info ? ` data-logo="${info.file}"` : ''}`,
      linkOf: (r) => dsLink(r.model).url,
    });
  },

  // ==== 页面：集合 / 表格 / tooltip / 链接 ====
  // survivors = 2D 前沿（🔪）；本榜无效率维，fast 恒空、不打 ⚡。
  // 阈值判定用 lib/zones 的同一个函数，所以"图上的区"和"表里报的名单"必然一致。
  compute(rows) {
    const plotted = rows.filter((r) => r.cost != null && r.cost > 0);
    // 前沿候选先过高性价比区 Y 阈值（战力 >1000，与 renderCostChart 默认 frontierFilter 同值，
    // 否则图上没上线、表里却有 🔪）：低分行只当普通背景点。
    const frontier = frontierByCost(plotted.filter((r) => this.valueOf(r) > this.zone.value), this.valueOf);
    const frontIds = new Set(frontier.map(this.uid));
    return {
      plotted,
      frontier,
      survivors: frontIds,
      // 本榜无效率维（不声明 effOf），⚡ 集合恒空——摘要据此走「不适用」分支。
      fast: new Set(),
      zone: plotted.filter((r) => inCostZone(this.zone, this.valueOf(r), r.cost)),
    };
  },

  table: {
    kind: 'bench',
    head: '<th>#</th><th>Model</th><th class="num">战力指数</th><th class="num">吃鸡率</th><th class="num">单份策略成本</th>',
    numCols: 5,
    sort: (a, b) => b.index - a.index,
    cols: (r) => `<td class="num">${r.index}</td>`
      + `<td class="num">${r.chicken == null ? '—' : r.chicken + '%'}</td>`
      + `<td class="num">${r.cost == null ? '—' : '$' + r.cost.toFixed(3)}</td>`,
    anchorMissing: 'append',
    anchorNote: '锚点不在榜中',
    prevWord: '上一代',
    freeTail: '六榜暂缺',
  },

  // tooltip 三行硬数据（都是 dataset 里的字符串）：指数+区间 / 单份成本 / 吃鸡率。
  // 成本格式不用页面 helpers 的 usd()（toFixed(2) 会把 $0.014 压成 $0.01）——用三位小数，
  // 与站上赛季页 dollar() 的口径一致。
  tip: (m, logo) => tipCard(m, logo, [], [
    `战力指数: <b>${m.score}</b>${m.ci ? `（95% 区间 ${m.ci}）` : ''}`,
    `单份策略成本: <b>$${(+m.cost).toFixed(3)}</b>`,
    `吃鸡率: <b>${m.chicken}%</b>（${m.wins}/${m.games} 场第一，含并列第一）`,
  ]),

  // 表格/图例里的模型名可点 → 与其余 tab 同口径的 OpenRouter 链接（dsLink 前缀表；
  // 对局回放与同桌记录在来源站，本页只给榜单面，不嵌回放）。
  linksOf(rows) {
    return Object.fromEntries(rows.map((r) => [this.uid(r), dsLink(r.model).url]));
  },

  // summary.mjs（写解读用的摘要）用的行描述：X=单份策略成本、Y=战力指数。
  // 不带效率维：生成时长不在页面展示，摘要给了它，解读就可能引用一个读者在页面上找不到的数。
  summaryOf(r) {
    return {
      x: r.cost == null ? '—' : `$${r.cost.toFixed(3)}`,
      y: `战力指数 ${r.index}`,
      note: r.chicken != null ? `吃鸡率 ${r.chicken}%` : null,
    };
  },

  // ==== 控制台日志 ====
  log({ rows, allRows, frontier, fastIds, dropped, zone, axes, placedLabels }) {
    const placed = placedLabels.map((l) => l.text);
    return [
      `plotted: ${rows.length}/${allRows.length}（cost 缺失 ${dropped} 行只进表格）`,
      `高性价比区 (${zoneLabel(this.zone)})`,
      `efficient zone rect: x= ${axes.padL} → ${zone.zoneX.toFixed(1)} , y= ${axes.padT} → ${zone.zoneY.toFixed(1)}`,
      `frontier points: ${frontier.map((f) => `${f.model}@$${f.cost}/${f.index}`).join(', ')}`,
      labeledLine(placed, frontier.map((f) => f.model)),
      // 本榜无效率维，不打 ⚡，日志里也不列 efficient 行（与订阅榜同）。
    ];
  },
};
