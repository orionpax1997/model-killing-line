// feeds/go.mjs — OpenCode Go（智力 × 官方估算次/月）
//
// X = **官方估算的每月可跑请求数**（log 轴，向右＝更能跑），Y = 智力指数（AA 单源）。
// X 方向与代价轴三张**相反**（价值轴，越多越好），高性价比区与 Pareto 阶梯都在**右上角**。
//
// 三个口径硬约束（改之前先读 fetch 侧头注释）：
//   · 只画 OpenCode Go（$10/月）一档：Go Plus / Go Teams 是同一批模型的三套额度，混进来会让
//     同名模型出现在三个 X 位置，而图上没有价格轴，读者看不出那是 3× 额度 / 4× 月费。
//   · Y 只用 AA Intelligence Index：CommandCode 的 Intelligence 列和 AA 已经不是同一把尺子
//     （国产开放权重模型系统性高 10~16 分），两根尺子混在一根 Y 轴上，点的高低就有一半来自
//     尺子差异。AA 没给智力分的模型（~15 个）智力列留「—」，不上图（不再挂「⬜ 未实测」徽标：
//     这里的「没分」和 OR Top 20 里「整榜都没收录」是两回事，同一个词会看错）。
//   · X 是**官方估算**（按典型 Go 用法的 token 画像算的），不是官方保证值；轴标题里写明。
//
// 与 plans 图的两处差别（都是被数据逼出来的）：
//   1. X 轴用 1/2/5 阶梯自适应（同 vc / tb）：当前数据 735~216,500，阶梯域取 500~500k；
//      若沿用 plans 的"10 的整数次幂"（100~1M），左右各空掉 1/5 画布。
//   2. Y 轴**不设 60 分母**：有分的点落在 27~50，照 plans 的 max(60, …) 会把上面 1/6 留白。
//
// peak 孪生（DeepSeek V4.1 Flash / V4 Pro）：官方价格表给了 off-peak 与 peak 两套真价，
// 倍率精确（2×），所以图上并排两个点。peak 点用虚线环 + 一条细引线连回同一模型的 off-peak 点，
// 表示"同一款模型的另一个时段"，而不是另一款模型。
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
import { tipCard, TIP_FRONT, TIP_CONTRIB, TIP_PEAK } from '../lib/tip.mjs';
import { dsLink } from '../lib/openrouter.mjs';
import { buildAaIndex, resolveAa } from '../lib/canon.mjs';
import { today } from '../lib/dates.mjs';

const baseModel = (m) => m.replace(/\s*\((?:off-)?peak\)$/i, '');
const isPeak = (r) => /\(peak\)$/i.test(r.model);

export default {
  id: 'go',
  tab: 'OpenCode Go',
  // 页面 DOM id 后缀：<div id=\"board-X\"> / chart-X / tbody-X（历史命名，保持不变）
  domId: 'go',
  heading: 'OpenCode Go 智力 × 调用次数',
  note: '<b>Y</b> = AA 智力指数 · <b>X</b> = OpenCode Go 官方每月估算请求数（越多越好）· 🔪 = Pareto 阶梯 · ✅ = 高性价比区（智力 ≥ 27 且 ≥ 100K 次/月）· peak / off-peak 是同一模型的官方不同时段变体（分别计价），不是两个模型 · 智力列留「—」= AA 没给这个模型智力分（模型照样在榜、次数照样有；和 OR Top 20 里「整榜都没收录」的模型不是一回事）',
  chartTitle: 'OpenCode Go 斩杀线',
  // unbench 行文案里的榜名（表格里说「尚未上 <boardName>」）
  boardName: 'OpenCode Go',
  sources: ['https://opencode.ai/console/go'],
  files: { data: 'go-data.json', chart: 'go-chart.svg' },
  optional: true,
  rowsOf: (d) => d.rows ?? [],
  uid: (r) => r.model,
  valueOf: (r) => r.index,
  // 高性价比区：智力 ≥ 27 且 ≥ 100K 次/月。
  // 阈值按本榜实际分布定（14 个有分点，27~50 分 / 735~216,500 次）：100K 以上只有 3 个点
  // （DeepSeek 的 off-peak+peak 孪生、MiMo-V2.6-Flash），而 27 分就是这一簇里最低的那个——
  // 再往下就没有"又能跑又够用"的组合了，再往上开会把 MiMo 挡在区外、只剩 DeepSeek 一家。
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

    const SRC = 'https://opencode.ai/console/go';
    const MODELS_API = 'https://opencode.ai/inference/go/v1/models';
    const PLAN_NAME = 'Go';
    const PLAN_PRICE = 10;

    const html = await getText(SRC);
    if (!html || html.length < 20000) throw new Error(`suspiciously small response (${html?.length ?? 0} bytes) for ${SRC}`);

    // ---- 套餐自检：Console 页 JSON-LD 里 Go = $10.00/月、Go Plus = $40.00/月 ----
    const ldGo = html.match(/"name":"OpenCode Go","url":"[^"]*","price":"(\d+(?:\.\d+)?)"/);
    if (!ldGo || Number(ldGo[1]) !== PLAN_PRICE) {
      throw new Error(`Console 页 JSON-LD 里 Go 价格抓到 ${ldGo?.[1] ?? 'null'}，预期 $${PLAN_PRICE} — 页面结构可能变了`);
    }
    const planNames = ['Go', 'Go Plus'];
    const planPrices = [PLAN_PRICE, 40];
    for (const m of html.matchAll(/"name":"OpenCode Go Plus","url":"[^"]*","price":"(\d+(?:\.\d+)?)"/g)) planPrices[1] = Number(m[1]);

    // ---- Console 页表格：按 <tr data-model="..."> 切块，每块抽 4 个 current-value ----
    // 块内顺序固定：请求数 Go / 请求数 Go Plus / 月额度 Go / 月额度 Go Plus
    // （bar-track 的 data-plan 后面没有 current-value span，不会被下面的正则误抓）。
    const cnt = (s) => {
      const t = String(s ?? '').replace(/[, ]/g, '');
      if (t === '∞' || /^unlimited$/i.test(t)) return 'UNLIMITED';
      const v = parseFloat(t);
      return Number.isNaN(v) ? null : v;
    };
    const consoleById = new Map();
    for (const chunk of html.split(/<tr[^>]*data-model="/).slice(1)) {
      const id = chunk.match(/^([^"]+)"/)?.[1];
      if (!id) continue;
      const name = chunk.match(/model-name[^>]*>([^<]+)<\/span>/)?.[1]?.trim();
      const vals = [...chunk.matchAll(/data-plan="(go|go-plus)"[^>]*>\s*<span[^>]*data-layer="current-value">([^<]+)<\/span>/g)];
      if (vals.length < 4) continue;
      const [reqGo, reqPlus, limGo, limPlus] = vals.slice(0, 4).map((v) => v[2]);
      consoleById.set(id, { name, req_5h_go: cnt(reqGo), req_5h_plus: cnt(reqPlus), limit_go: cnt(limGo), limit_plus: cnt(limPlus) });
    }
    if (consoleById.size < 25) throw new Error(`Console 页只解析出 ${consoleById.size} 个模型 — 预期 ~32，页面结构可能变了`);

    // ---- 官方 models API：单价 / 月额度 / peak 倍率 / 隐私 ----
    const apiJson = JSON.parse(await getText(MODELS_API));
    const apiModels = apiJson.data ?? [];
    if (apiModels.length < 25) throw new Error(`models API 只回 ${apiModels.length} 个模型 — 预期 ~32，接口可能变了`);
    const apiById = new Map(apiModels.map((m) => [m.id, m]));

    // 两源的角色分工（2026-11 实测）：**Console 页 = Go 套餐真正在跑的模型清单 + 官方 5h 请求数**
    // （主口径来源），models API = 单价 / 月额度 / peak 倍率（附加信息）。
    // API 里多出来的模型（embedding / decision 类）不在 Go 套餐表里 → 不进本榜；
    // Console 里有但 API 暂时没有的模型（如 GLM-5.2）仍按 Console 的请求数入表，单价留空。
    const onlyConsole = [...consoleById.keys()].filter((k) => !apiById.has(k));
    const onlyApi = [...apiById.keys()].filter((k) => !consoleById.has(k));
    if (onlyConsole.length) log(`Console 有 / API 无（按 Console 口径入表，单价留空）: ${onlyConsole.join(', ')}`);
    if (onlyApi.length) log(`API 有 / Console 无（不在 Go 套餐表，跳过）: ${onlyApi.join(', ')}`);

    // 自检：Go 必须比 Go Plus 便宜（请求数与月额度都小），否则抓错了 data-plan 档位
    let selfCheckBad = 0;
    for (const [id, c] of consoleById) {
      if (typeof c.req_5h_go === 'number' && typeof c.req_5h_plus === 'number' && !(c.req_5h_go < c.req_5h_plus)) selfCheckBad++;
      if (typeof c.limit_go === 'number' && typeof c.limit_plus === 'number' && !(c.limit_go < c.limit_plus)) selfCheckBad++;
    }
    if (selfCheckBad) throw new Error(`Go < Go Plus 自检失败：${selfCheckBad} 处数值不满足 Go 更便宜 — 可能抓错了档位`);

    // ---- 智力：AA 规范名优先（单源） ----
    // 归一化规则全在 lib/canon.mjs（与 CommandCode 榜共用同一份）：
    // 去括号 effort → 品牌前缀剥离（'Hy4' = AA 的 'Tencent Hy4'）→ 改名别名
    // → 名字写着 "(latest)" 时取同族最新构建。
    const aaRows = JSON.parse(readFileSync(AA_PATH, 'utf8'));
    const aaIndex = buildAaIndex(aaRows);

    // 厂家（tooltip / logo 用；AA 命中过就用 AA 的 Creator 列）
    const CREATOR_OF = (m) => CREATOR_PREFIX.find(([re]) => re.test(m))?.[1] ?? '—';
    const CREATOR_PREFIX = [
      [/^claude/i, 'Anthropic'], [/^gpt|^openai/i, 'OpenAI'], [/^gemini/i, 'Google'],
      [/^grok/i, 'xAI'], [/^deepseek/i, 'DeepSeek'], [/^qwen/i, 'Alibaba'],
      [/^glm|zhipu|zai/i, 'Zhipu'], [/^kimi|moonshot/i, 'Moonshot'], [/^mimo/i, 'Xiaomi'],
      [/^minimax/i, 'MiniMax'], [/^muse/i, 'Meta'], [/^step/i, 'StepFun'],
      [/^longcat/i, 'Meituan'], [/^tencent|^hy\d/i, 'Tencent'], [/^nemotron/i, 'NVIDIA'],
    ];

    // peak 时段窗口：从 API multipliers.when 拼成 "01–04 & 06–10 UTC, Mon–Fri"
    const peakWindowOf = (mult) => {
      const when = mult?.when ?? {};
      const days = (when.utc_days?.in ?? []).map((d) => d[0].toUpperCase() + d.slice(1, 3));
      const ranges = [];
      for (const slot of when.any ?? []) {
        for (const cond of slot.all ?? []) {
          const h = cond.utc_hours;
          if (h?.gte && h?.lt) ranges.push(`${h.gte.slice(0, 2)}–${h.lt.slice(0, 2)}`);
        }
      }
      return ranges.length ? `${ranges.join(' & ')} UTC, ${days.join('-')}` : null;
    };

    const idxStats = { aa: 0, pending: 0 };
    const hits = [];
    const missed = [];
    let peakCount = 0;
    // 新页只给 5h：月 = 5×5h、周 = 2.5×5h（旧官方估算表的恒等式，逐模型精确成立）
    const MONTH_PER_5H = 5;
    const WEEK_PER_5H = 2.5;

    for (const [id, c] of consoleById) {
      const m = apiById.get(id); // API 只是附加信息（单价/月额度/peak），缺了不影响入表
      const base = c.name ?? m?.name; // 展示名用 Console 页的（与 API name 仅 DeepSeek 1017 后缀等细微差）
      const t = m?.cost?.text ?? {};
      const price_in = t.input?.price ?? null;
      const price_out = t.output?.price ?? null;
      const price_cache = t.input?.cache?.read ?? null;
      const monthly_limit = m?.go?.monthly_usage?.go ?? null;
      const limited_regions = m?.go?.limited_regions ?? false;

      // 免费档：Console 写 ∞。requests_* 留 null 表示"不限量"，
      // 绝不能写成 Infinity —— log 轴画不了无限，也拿不到可比的位置。
      const free = c.req_5h_go === 'UNLIMITED';
      const req_5h = free ? null : c.req_5h_go;
      const req_month = req_5h == null ? null : Math.round(req_5h * MONTH_PER_5H);
      const req_week = req_5h == null ? null : Math.round(req_5h * WEEK_PER_5H);

      const aa = resolveAa(base, aaIndex);
      const index = aa?.index ?? null;
      const indexSource = index != null ? 'aa' : 'pending';
      if (index == null) { missed.push(base); idxStats.pending++; } else idxStats.aa++;

      const row = {
        model: base,
        free,
        index,
        index_pending: index == null,
        index_source: indexSource,
        aa_index: aa?.index ?? null,
        aa_model: aa?.model ?? null,
        creator: aa?.creator ?? CREATOR_OF(base),
        // 官方 API 的 per-1M 单价（off-peak 基价；peak 时按 factor 缩放）
        price_in,
        price_out,
        price_cache,
        monthly_limit,
        notes: limited_regions ? 'Limited regions' : null,
        ctx_note: null,
        tokens_per_request: null, // 新页已下线 token 画像段落，不再有官方画像
        cost_per_request: null,
        // ---- 绘图主口径：官方 5h 估算 × 换算（月 = 5×5h、周 = 2.5×5h） ----
        requests_month: req_month,
        requests_5h: req_5h,
        requests_week: req_week,
        requests_source: free ? 'free' : 'official-5h-derived',
        requests_per_usd: req_month != null ? req_month / PLAN_PRICE : null,
        est_requests_month: null,
        est_vs_official: null,
        // "数据换折扣"档：API go.training = true（隐私表也确认训练）。不计入 Pareto 阶梯。
        contributor: m?.go?.training === true && !free,
        training: m?.go?.training == null ? null : (m.go.training ? 'Yes' : 'No'),
        retention: m?.go?.zdr == null ? null : (m.go.zdr ? 'ZDR' : 'Not ZDR'),
        tier: 'off-peak',
        family: null,
        gen: null,
        peak_ratio: null,
        peak_window: null,
      };
      hits.push(row);

      // peak 孪生：API multipliers.factor > 1（当前仅 DeepSeek V4.1 Flash / V4 Pro，factor = 2），
      // 倍率精确。peak 的请求数按同一倍率缩放（固定月额度能跑的次数 = 额度 ÷ 单价）。
      // ⚠️ 只有**每日时段**型（utc_hours 窗口）才拆孪生：`when.date.gte` 型（如 Gemini 4 Argon
      // "2026-12-01 起全天 2×"）是促销到期标注，不是另一个时段，只记 notes 不拆行。
      const mult = m?.cost?.multipliers?.find((x) => (x.factor ?? 1) > 1 && x.when?.any);
      if (mult && !free && price_in > 0) {
        const ratio = mult.factor;
        const win = peakWindowOf(mult);
        row.peak_ratio = ratio;
        row.peak_window = win;
        row.model = `${base} (off-peak)`;
        hits.push({
          ...row,
          model: `${base} (peak)`,
          price_in: price_in * ratio,
          price_out: price_out * ratio,
          price_cache: price_cache * ratio,
          requests_month: req_month == null ? null : req_month / ratio,
          requests_5h: req_5h == null ? null : req_5h / ratio,
          requests_week: req_week == null ? null : req_week / ratio,
          requests_per_usd: row.requests_per_usd == null ? null : row.requests_per_usd / ratio,
          tier: 'peak',
          peak_ratio: ratio,
          peak_window: win,
          tier_note: `官方 API multipliers.factor=${ratio}：peak ${win}，其余时段（含周末）为 off-peak`,
        });
        peakCount++;
      }
      // 日期生效型倍率（Gemini 4 Argon：2026-12-01 起 2×）：只记 notes，次数保持当前官方 5h 口径
      const dateMult = m?.cost?.multipliers?.find((x) => (x.factor ?? 1) > 1 && x.when?.date?.gte);
      if (dateMult && !free) {
        const since = dateMult.when.date.gte;
        row.notes = row.notes ? `${row.notes} · ${since} 起 ${dateMult.factor}×` : `${since} 起 ${dateMult.factor}×`;
      }
    }

    // ---- 族内多代清洗（弱支配过滤 + 同请求数去重）----
    // 规则与注释在 lib/families.mjs（与 plans 共用同一份实现，别在这里再写一遍）。
    const { superseded, sameReqDropped, final: finalRows } = cleanFamilies(hits, {
      dominationLabel: '族内弱支配过滤',
      sameReqNote: '同族同额度，只留最新一代',
    });

    const data = {
      source: SRC,
      models_api: MODELS_API,
      plan: 'OpenCode Go',
      plan_price: PLAN_PRICE,
      plan_table: { names: planNames, prices: planPrices },
      requests_source: 'official-5h-derived',
      requests_note: `Console 页只给 Est. requests / 5 hr（官方估算）；月 = ${MONTH_PER_5H}×5h、周 = ${WEEK_PER_5H}×5h（旧官方估算表的恒等式，逐模型成立）`,
      tokens_source: 'n/a (新页已下线 token 画像段落)',
      tokens_per_request: {},
      generated: today(),
      catalog_size: apiModels.length,
      peak_twins: peakCount,
      rows: finalRows,
      superseded,
      same_req_dropped: sameReqDropped,
      missed,
    };
    writeFileSync(OUT, JSON.stringify(data, null, 1) + '\n');

    const scored = finalRows.filter((r) => r.index != null);
    const reqs = finalRows.filter((r) => r.requests_month != null);
    log(`source: ${SRC} + ${MODELS_API}`);
    log(`套餐表: ${planNames.join(' / ')} = ${planPrices.map((p) => '$' + p).join(' / ')}（只取 ${PLAN_NAME} $${PLAN_PRICE}/月，JSON-LD 自检通过）`);
    log(`Console 页: ${consoleById.size} 个模型（Est. requests / 5 hr + Monthly limit，Go 档）· Go < Go Plus 自检通过`);
    log(`models API: ${apiModels.length} 个模型（单价/月额度/peak 倍率）· 以 Console 清单为准，API 命中 ${consoleById.size - onlyConsole.length} 个`);
    log(`智力（AA 单源）: 有分 ${idxStats.aa} 个 / 未实测 ${idxStats.pending} 个`);
    log(`peak 孪生: ${peakCount} 个（API multipliers.factor 拆 off-peak / peak）`);
    log(`最终行数: ${finalRows.length}（有智力 ${scored.length}，有请求数 ${reqs.length}，免费 ${finalRows.filter((r) => r.free).length}）`);
    if (scored.length) log(`智力区间: ${Math.min(...scored.map((r) => r.index))}–${Math.max(...scored.map((r) => r.index))}`);
    if (reqs.length) log(`月请求区间（5h×5 换算）: ${Math.round(Math.min(...reqs.map((r) => r.requests_month))).toLocaleString()}–${Math.round(Math.max(...reqs.map((r) => r.requests_month))).toLocaleString()}`);
    log(`未命中任何智力源: ${missed.length}`, missed.join(', ') || '(none)');
    log(`→ ${OUT}`);
  },

  // ==== 画图 ====
  render({ IN, OUT }) {
    const data = JSON.parse(readFileSync(IN, 'utf8'));
    const rows = data.rows ?? [];
    if (!rows.length) throw new Error(`${IN} has no rows — 先跑 node scripts/fetch.mjs go`);

    // logo 查表：先按剥离 peak 后缀的名字找，再退回 AA 匹配到的模型名 —— 共用实现
    const logoInfoOf = (m) =>
      commonLogoInfoOf(m, { baseOf: baseModel, alt: (x) => rows.find((r) => r.model === x)?.aa_model ?? '' });

    const { reqMin: ZONE_REQ, valueMin: ZONE_INDEX } = this.zone;
    const inZone = (r) => r.index >= ZONE_INDEX && r.requests_month >= ZONE_REQ;

    return renderCallChart({
      name: this.id,
      data,
      rowsOf: this.rowsOf,
      OUT,
      uid: this.uid,
      valueOf: this.valueOf,
      // 绘图只收「有智力分 **且** 有官方估算请求数」的行：
      //   index == null → 没有 Y 值（智力列留「—」，只进表格）；
      //   requests_month == null → 免费档（官方写 Unlimited），log 轴画不了"无限"。
      // 两个条件缺一不可：只判 index 的话，免费模型一旦被评分就会以 requests_month=null 进 X()，
      // 坐标域算出 NaN，整张图崩掉。
      scoredOf: (r) => r.index != null && r.requests_month != null,
      inZone,
      minStep: MIN_STEP,
      zoneValue: ZONE_INDEX, zoneReq: ZONE_REQ,
      axisExtra: `智力 ≥ ${ZONE_INDEX} 且 ≥ ${fmtReq(ZONE_REQ)} 次/月`,
      logoInfoOf, logoOf: fallbackLetter,
      ringOf: (r) => (r.contributor ? COLORS.DEAL_RING : isPeak(r) ? COLORS.PEAK_RING : COLORS.LOGO_RING),
      ringWidthOf: (r) => (r.contributor || isPeak(r) ? 1.6 : 1.2),
      ringDashOf: (r) => (isPeak(r) ? '3,2' : null),
      // peak 孪生引线：从 off-peak 点连到 peak 点
      twinOff: (r, scoredRows) => {
        if (!isPeak(r)) return null;
        const b = r.model.replace(/\s*\(peak\)$/i, '');
        return scoredRows.find((o) => o.model === `${b} (off-peak)`) ?? null;
      },
      yLabel: '智力指数',
      xLabel: `OpenCode Go（$${data.plan_price ?? 10}/月）每月可跑请求数（官方估算）`,
      title: this.chartTitle,
      xAxis: { loFactor: 1 },
      // 下界沿用 min(20, …) 的惯例（留出"不聪明"的参照带），上界按数据上沿 + 抬头空间扩到 5 的倍数。
      yMaxFloor: 20,
      ...CALL_STYLE,
      clipPrefix: 'go-frontier-clip',
      dataAttrs: (r, c) => {
        const info = logoInfoOf(r.model);
        return `data-model="${esc(r.model)}" data-index="${r.index}" data-isrc="${r.index_source}" data-req="${Math.round(r.requests_month)}"`
          + ` data-req5h="${r.requests_5h == null ? '' : Math.round(r.requests_5h)}" data-reqweek="${r.requests_week == null ? '' : Math.round(r.requests_week)}"`
          + ` data-limit="${r.monthly_limit ?? ''}" data-contributor="${r.contributor ? 1 : 0}" data-tier="${r.tier ?? 'off-peak'}"`
          + ` data-peakratio="${r.peak_ratio ?? ''}" data-peakwin="${esc(r.peak_window ?? '')}" data-perusd="${Math.round(r.requests_per_usd ?? 0)}"`
          + ` data-in="${r.price_in ?? ''}" data-out="${r.price_out ?? ''}" data-cache="${r.price_cache ?? ''}"`
          + ` data-aa="${r.aa_index ?? ''}" data-aavariant="${esc(r.aa_model ?? '')}" data-creator="${esc(r.creator)}"`
          + (c.zone ? ' data-zone="1"' : '')
          + (c.front ? ' data-front="1"' : '') + (r.contributor ? ' data-deal="1"' : '')
          + (info ? ` data-logo="${info.file}"` : '');
      },
      legend: [
        { type: 'line', label: 'Pareto 阶梯', color: '#888', dash: '5,4', width: 108 },
        { type: 'rect', label: '高性价比区', color: '#8caa5e', width: 118 },
        // 图例项只在数据里真出现该层时才画
        { type: 'circle', label: 'peak 时段孪生', color: COLORS.PEAK_RING, dash: '3,2', width: 110, when: (rows_) => rows_.some(isPeak) },
        { type: 'circle', label: '数据换折扣 · 不计入阶梯', color: COLORS.DEAL_RING, dash: '3,2', width: 160, when: (rows_) => rows_.some((r) => r.contributor) },
      ],
    });
  },

  // ---- 抓取（OpenCode Console 页 + inference models API）----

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
    kind: 'call',
    head: '<th>#</th><th>Model</th><th class="num" title="Artificial Analysis Intelligence Index（AA 单源，与 CommandCode 榜同一把尺子；AA 没给智力分的模型这一列留「—」，只进表格不上图）">智力</th><th class="num" title="OpenCode Go 官方发布的每月估算请求数（按典型用法的 token 画像估算，原样引用）">次/月</th>',
    linkOf: (r) => r.model,
    // OpenCode Go 不给未实测的 Contributor 标 🔪：这张表的智力来自 AA，Muse Spark Contributor
    // 连 AA 都没评分，此时挂 🔪 就是拿未证实的性价比做推荐。
    dealBadgeAlways: false,
  },

  // 与 CommandCode tab 同规格：head + 2 行硬数据；多一个 peak 时段徽标。
  tip: (m, logo) => {
    const isFront = m.front === '1';
    const isContributor = m.contributor === '1';
    const tags = [];
    if (isFront || isContributor) tags.push(TIP_FRONT);
    if (isContributor) tags.push(TIP_CONTRIB);
    if (m.tier === 'peak') tags.push(TIP_PEAK);
    const peakWin = m.tier === 'peak' ? ' · peak ' + m.peakwin : '';
    return tipCard(m, logo, tags, [
      `智力: <b>${m.index}</b> · 官方估算 <b>${num(m.req)}</b> 次/月`,
      `<b>${num(m.reqweek)}</b> 次/周 · <b>${num(m.req5h)}</b> 次/5h${peakWin}`,
    ]);
  },


  // 表格/图例里的模型名可点 → OpenRouter 详情页（归一化 + org 映射在 lib/openrouter.mjs）。
  // 一张表内同一模型可能有多行（peak 孪生等），按 uid 建索引。
  linksOf(rows) {
    return Object.fromEntries(rows.map((r) => [this.uid(r), dsLink(String(r.model).replace(/\s*\((?:off-)?peak\)$/i, '')).url]));
  },

  // summary.mjs（写解读用的摘要）用的行描述：X=官方月请求数、Y=智力（AA 单源）、
  // 智力来源标出来——两张订阅榜的智力口径不同，同一个模型的分值可能不一样。
  summaryOf(r) {
    return {
      x: r.requests_month == null ? '—' : `${fmtReq(r.requests_month)} 次/月`,
      y: r.index == null ? '—' : `${r.index} 智力`,
      eff: null,                       // 订阅榜没有自带的时间口径 → 不给 ⚡
      note: r.index_source === 'aa' ? '智力来源 AA' : null,   // pending = 还没有智力分
    };
  },

  // ==== 控制台日志 ====
  log({ rows: all, scored, frontier, placedLabels, axes }, { IN }) {
    const data = JSON.parse(readFileSync(IN, 'utf8'));
    const { reqMin: ZONE_REQ, valueMin: ZONE_INDEX } = this.zone;
    const inZone = (r) => r.index >= ZONE_INDEX && r.requests_month >= ZONE_REQ;
    return [
      `plan: ${data.plan} $${data.plan_price}/mo  rows: ${all.length}  (catalog ${data.catalog_size} → 有智力 ${scored.length})`,
      `x domain: ${fmtReq(axes.x.min)}–${fmtReq(axes.x.max)} 次/月   y domain: ${axes.y.min}–${axes.y.max}`,
      `高性价比区 (${zoneLabel(this.zone)}, 右上): ${scored.filter(inZone).length} 个模型`,
      `pareto (主图层, Contributor 除外): ${frontier.map((f) => `${f.model}/智力${f.index}/${fmtReq(f.requests_month)}次`).join(', ')}`,
      labeledLine(placedLabels.map((l) => l.text), frontier.map((f) => f.model)),
      `没有 AA 智力分（只进表格）: ${all.filter((r) => r.index == null).map((r) => r.model).join(', ') || '(none)'}`,
      `免费档: ${all.filter((r) => r.free).map((r) => r.model).join(', ') || '(none)'}`,
    ];
  },
};
