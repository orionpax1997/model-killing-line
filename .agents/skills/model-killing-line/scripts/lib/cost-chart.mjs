// cost-chart.mjs — 「代价轴」类斩杀线的整图渲染（AA / Vibe Code / Terminal-Bench / Finance / Science / 游戏策略六张榜）
//
// 这些榜的 X 都是"越低越好"的代价轴（Cost per Task / Cost per Test，log 轴），Y 是能力分。
// 它们原来各写一份 ~230 行的脚本，逐行相同（画布 → 高性价比区 → 网格/轴/刻度 → 前沿连线
// → 背景小圆点 → 前沿大圆 → 碰撞感知 callout → legend → 标题），只有字段名、阈值、
// 徽章尺寸、画布高度不同。这里把**整张图的骨架**收成一份，差异全部走参数；
// 各 feeds/<id>.mjs 的 render() 只留自己的口径注释 + 一坨配置。
//
// 本模块依赖 chart-common.mjs 的绘图原语，不 import 任何具体榜单的数据结构。

import { writeFileSync } from 'node:fs';
import {
  COLORS, esc, logoInfoOf as commonLogoInfoOf, fallbackLetter as fallbackLetterOf,
  frontierByCost, frontierByRequests, efficientSet, adaptiveRadii, placeCallouts, fmtReq,
  svgOpen, svgClose, axesSvg, axisTitlesSvg, chartTitleSvg, frontierLineSvg,
  bgDotSvg, frontierMarkSvg, clipDefsSvg, calloutSvg, labelOnePerFamily,
  zoneRectSvg, legendSvg, floor5, ceil5, logAxis, linearAxis, fmtUsdTick,
} from './chart-common.mjs';

/**
 * 画一张「代价轴」斩杀线。
 *
 * @param allRows      原始行（本函数内部按 rowFilter 过滤出可绘制的点）
 * @param rowFilter    行过滤（默认 cost > 0）；被过滤掉的行只进表格
 * @param frontierFilter 前沿候选过滤：只有通过的行才参与前沿扫描（决定连线/大圆）；
 *                    通不过的行照常画成背景小圆点、只是不算 🔪。
 *                    默认 = 分数 > 本榜高性价比区 Y 阈值（zone.value）：前沿线起点
 *                    至少落在高性价比区里，最便宜的弱结果不配当线头。
 *                    典型用法：分数太低的行不该当「前沿」标（最便宜的弱结果也算前沿没意义）。
 * @param uid          身份键（默认 r.model）
 * @param valueOf      Y 值（能力分）
 * @param effOf        效率维（pareto3 第三维，**越大越好**；时间类请取负号）
 * @param dataAttrs    (r, isFast, logoInfo) → data-* 属性串（tooltip 用）
 * @param dotOf        (r) → bgDotSvg 参数（背景小圆点外观；默认按 vc/tb 口径）
 * @param fastValueMin ⚡ 分数下限：低于此分数的行不进 ⚡ 集合。
 *                    默认 = 本榜高性价比区 Y 阈值（zone.value），与前沿线起点同口径：
 *                    ⚡ 只标分数过区线的非前沿点（区线下的点再快也不够「可用」）。
 *                    不传 effOf 的榜视为没有效率维：不算 ⚡ 集合、图例不留蓝圈条目。
 * @param linkOf       (r) → 气泡文字的超链（null 则不可点）
 * @param legend       legendSvg entries
 */
export const renderCostChart = (cfg) => {
  const {
    allRows,
    uid = (r) => r.model,
    valueOf,
    effOf,
    rowFilter = (r) => r.cost != null && r.cost > 0,
    zone,
    title,
    xLabel,
    yLabel,
    legend,
    dataAttrs,
    linkOf = () => null,
    svgW = 920,
    svgH = 582,
    padL = 70, padR = 30, padT = 72, padB = 60,
    xLadder,
    xAxis = {},
    yMinCap = 0,
    yMaxFloor,
    // y 轴顶端怎么定（默认按 5 取整）：
    //   'ceil5' = ceil5(数据最大 + yTopPad)，再和 yMaxFloor 取大（AA / vc / tb 的现行口径）；
    //   'exact' = 数据最大 + yTopPad，**不取整**——只在“分数段窄、取整会白送一整档”的榜上用。
    // 取整的代价：finance 最高 68.31 → ceil5(70.31)=75，顶上白空 27% 的画布高度；
    // vc / tb 的分数跨得开，且气泡要往上放，所以那两张继续用 ceil5（90 / 70）。
    yMaxMode = 'ceil5',
    yTopPad = 2,
    yTickFrom = 0, yTickStep = 10,
    dot = { r: 7, inner: 4.6, hitR: 10, fillR: 3, fastFillR: 4.5 },
    markR = 15,
    // clipPath id 必须以榜名打头：所有图的 SVG 会被内联进同一个 index.html，id 撞了会互相覆盖。
    clipPrefix = 'frontier-clip',
    box = { charW: 5.6, minW: 72, extra: 14, h: 18, fontSize: 10, textDy: 3.5, rx: 9 },
    callout = {},
    gridWidth = null,
    currencyAxis = true,   // x 轴刻度是否按美元格式化（只有代价轴那三张是）
  } = cfg;
  const logoInfoOf = cfg.logoInfoOf ?? ((m) => commonLogoInfoOf(m));

  // ⚡ 下限默认与前沿线同门槛（zone.value）：各 feed 的 compute() 必须同值，
  // 否则图上蓝圈与表里 ⚡ 徽标会对不上。无 effOf = 本榜没有效率维，不算 ⚡ 集合。
  const fastValueMin = cfg.fastValueMin ?? zone.value;

  const rows = allRows.filter(rowFilter);
  const dropped = allRows.length - rows.length;

  // ---- Pareto 前沿（2D：cost 升序 value 创新高，决定连线/大圆）----
  // frontierFilter 只收窄前沿候选集，不影响背景点（低分行照常画成普通dot，只是上不了线）。
  // 默认门槛 = 高性价比区 Y 阈值（zone.value）：线头至少在区内，全榜统一口径；
  // 各 feed 的 compute() 必须同值过滤，否则图上没上线、表里却有 🔪。
  const frontier = frontierByCost(
    rows.filter(cfg.frontierFilter ?? ((r) => valueOf(r) > zone.value)), valueOf);
  const frontIds = new Set(frontier.map(uid));
  // fast 集（⚡ 蓝圈）：3D 差集 + 次级 2D 前沿（⚡ 分数下限见 fastValueMin）；
  // 无 effOf 的榜没有效率维，集合恒空（不打 ⚡，与订阅榜同约定）。
  const fastIds = effOf ? efficientSet(rows, { uid, valueOf, effOf, frontIds, valueMin: fastValueMin }) : new Set();

  const LOGO_RING = COLORS.LOGO_RING;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  // ---- 轴 ----
  const xs = logAxis({
    ladder: xLadder, values: rows.map((r) => +r.cost),
    padL, plotW, ...xAxis,
  });
  const ys = linearAxis({
    min: Math.min(yMinCap, floor5(Math.min(...rows.map(valueOf)))),
    max: Math.max(yMaxFloor ?? 0, yMaxMode === 'exact'
      ? Math.max(...rows.map(valueOf)) + yTopPad
      : ceil5(Math.max(...rows.map(valueOf)) + yTopPad)),
    padT, plotH, step: yTickStep, tickFrom: yTickFrom,
  });
  const X = xs.X, Y = ys.Y;
  const axes = { padL, padR, padT, padB, plotW, plotH, svgW, svgH, x: xs, y: ys };

  const zoneX = X(zone.cost), zoneY = Y(zone.value);
  const zoneInfo = { zoneX, zoneY };

  // ---- 骨架 ----
  let s = svgOpen(svgW, svgH);

  s += zoneRectSvg({ padL, padT, plotW, plotH, zoneX, zoneY, side: 'left' });
  if (zone.subLabel) s += `<text x="${padL + 8}" y="${padT + 32}" font-size="10" fill="#5b7a3a">${zone.subLabel}</text>`;

  s += axesSvg({
    padL, padT, plotW, plotH, x: xs, y: ys,
    fmtX: cfg.fmtX ?? (currencyAxis ? fmtUsdTick : String),
    fmtY: cfg.fmtY ?? String,
    gridWidth,
    // 订阅两榜的 y 刻度标签沿用旧写法 `${Y(t) + 4}`（字符串拼接，少 4px），
    // 代价轴各榜已顺手修成真的加 4 —— 差别只在 4px，记录在这里免得下次又对不上。
    yTickRawY: cfg.yTickRawY ?? false,
  });
  s += axisTitlesSvg({ svgH, padL, padT, plotW, plotH, xLabel, yLabel });

  s += frontierLineSvg(frontier.map((f) => [X(f.cost), Y(valueOf(f))]));

  // ---- 背景小圆点（非前沿）----
  const dotParams = cfg.dotOf ?? ((r, isFast) => ({
    ring: isFast ? COLORS.FAST_RING : LOGO_RING,
    ringWidth: isFast ? 2 : 1.2,
    r: dot.r, inner: dot.inner, hitR: dot.hitR,
    fillR: isFast ? dot.fastFillR : dot.fillR,
    fill: isFast ? COLORS.FAST_RING : dot.fill ?? '#888',
    fillOpacity: isFast ? 0.9 : dot.fillOpacity ?? 0.5,
    fillStroke: isFast ? COLORS.FAST_RING : null,
    fillStrokeWidth: 1.5,
  }));
  for (const r of rows) {
    if (frontIds.has(uid(r))) continue;
    const isFast = fastIds.has(uid(r));
    const info = logoInfoOf(r.model);
    s += bgDotSvg({
      cx: X(r.cost), cy: Y(valueOf(r)), info, title: esc(r.model),
      attrs: dataAttrs(r, isFast, info),
      ...dotParams(r, isFast, info),
    });
  }

  // ---- 前沿标签：同基名只标一个（锚在组内最后一个点）----
  const labeledFlags = labelOnePerFamily(frontier, (f) => f.model, cfg.baseOf);

  // ---- 前沿大圆（label 盒子后画，保证气泡在最上层）----
  const radii = cfg.adaptiveRadius
    ? adaptiveRadii(frontier.map((f) => ({ key: uid(f), x: X(f.cost), y: Y(valueOf(f)) })), cfg.adaptiveRadius)
    : new Map(frontier.map((f) => [uid(f), markR]));
  s += (cfg.clipDefs ?? defaultClipDefs)({ radii, prefix: clipPrefix });
  for (const f of frontier) {
    const R = radii.get(uid(f));
    const info = logoInfoOf(f.model);
    s += frontierMarkSvg({
      cx: X(f.cost), cy: Y(valueOf(f)), R, info,
      attrs: dataAttrs(f, false, info),
      ring: cfg.frontierRing ?? LOGO_RING,
      ...(cfg.frontierOf ?? defaultFrontierOf)({ uid: uid(f), R, row: f, info, clipPrefix }),
    });
  }

  // ---- callout 碰撞感知布局 ----
  // ⚠️ 顺序即优先级：placeCallouts 先到先得，先放的占好位置，后放的挤不上就只能放弃。
  // 以前直接按 frontier 数组原序（前沿本来就是 cost 升序，所以最贵、能力最高的点排最后），
  // 结果是「图上唯一没标注的前沿点」几乎总是那个最高分——恰好是读者最想找的名字
  // （本轮 AA 的 Claude Fable 5.2 65 分、CommandCode 的 Gemini 4 Carbon/Neon 60/62 分）。
  // 现在按「能力档重要性」降序排：最高分优先放，便宜的左端反而可能被挤掉——
  // 那种情况下读者还能从表格读到它，而缺失最高分点是致命的。
  const priorityOf = (f) => valueOf(f) ?? -Infinity;
  const orderedFrontier = frontier
    .filter((_, i) => labeledFlags[i])
    .map((f, i) => ({ f, i }))
    .sort((a, b) => priorityOf(b.f) - priorityOf(a.f));
  const { labels: placedLabels } = placeCallouts({
    items: orderedFrontier
      .map(({ f }) => ({ key: uid(f), text: f.model, cx: X(f.cost), cy: Y(valueOf(f)), radius: radii.get(uid(f)), row: f })),
    bgDots: rows.filter((r) => !frontIds.has(uid(r)))
      .map((r) => ({ x: X(r.cost), y: Y(valueOf(r)), pad: callout.dotPad, key: uid(r) })),
    reserved: callout.reserved?.({ padL, padT, plotW, plotH }) ?? [],
    candidates: callout.candidates,
    box: { charW: box.charW, minW: box.minW, extra: box.extra, h: box.h },
    dotPad: callout.dotPad,
    boxGap: callout.boxGap ?? 8,
    frontierPad: callout.frontierPad ?? ((it) => it.radius + 6),
    relaxBg: callout.relaxBg ?? false,
    svgW, svgH,
  });
  for (const l of placedLabels) {
    s += calloutSvg({
      l, cx: l.cx, cy: l.cy, r: radii.get(l.key),
      href: linkOf(l.row), rx: box.rx, fontSize: box.fontSize, textDy: box.textDy, textRound: box.textRound,
    });
  }

  // 无效率维的榜图例里也不留蓝圈条目（VALS_STYLE 的 legend 恒带这一项，按 label 滤掉）
  s += legendSvg(effOf ? legend : legend.filter((e) => e.label !== 'efficient model'), { padL, y: 38 });
  s += chartTitleSvg(title, { padL });
  s += svgClose();

  writeFileSync(cfg.OUT, s);
  return { svg: s, rows, allRows, frontier, frontIds, fastIds, dropped, zone: zoneInfo, axes, placedLabels, radii };
};


// 默认 defs：自适应半径的每个 R 都要一个 clipPath（id = prefix-(R-3)）
const defaultClipDefs = ({ radii, prefix }) =>
  clipDefsSvg(prefix, [...new Set([...radii.values()].map((r) => r - 3))]);

// 默认前沿徽章外观（vc / tb 口径：自适应 R、hit-area 至少 14）
const defaultFrontierOf = ({ R, row, clipPrefix }) => ({
  clipId: `${clipPrefix}-${R - 3}`, clipR: R - 3,
  hitR: 14,
  label: fallbackLetterOf(row.model),
  fontSize: (label) => Math.max(9, R * (label.length > 1 ? 0.72 : 1)),
  textDy: (R) => R * 0.28,
});

// ============================================================================
// 「价值轴」类斩杀线（CommandCode / OpenCode Go 两张订阅榜）
//
// 这两张榜的 X 是"越多越好"的每月可跑请求数（log 轴），Y 是智力，
// 所以前沿 / 高性价比区都在**右上角**，前沿按 requests 降序取右上包络。
// 骨架与代价轴那张几乎一样（轴、网格、背景点、大圆、callout、legend），
// 差异：X 轴方向、贡献者层（虚线圈 + 标注）、peak 孪生引线、固定 R=15 不推开。
// ============================================================================
export const renderCallChart = (cfg) => {
  const {
    data,
    OUT,
    rowsOf,               // 从数据文件里取全量行（含未实测 / 免费档，只进表格）
    uid,                  // 身份键
    inZone,               // (r) => boolean
    isMain = (r) => !r.contributor,
    minStep = 0.5,
    title, xLabel, yLabel, zoneLabel,
    legend: legendBase,
    dataAttrs,
    svgW = 920, svgH = 560,
    padL = 70, padR = 30, padT = 50, padB = 60,
    xLadder,
    yMinCap = 20, yMaxFloor = 20, yTickStep = 5,
    markR = 15, clipPrefix,
    dot = { r: 9, inner: 6, hitR: 12, fillR: 4 },
    box = { charW: 6.2, minW: 80, extra: 16, h: 22, fontSize: 11, textDy: 4, rx: 11 },
    callout = {},
    axisExtra = '',       // 区标题第二行等
  } = cfg;

  const logoInfoOf = cfg.logoInfoOf;
  const logoOf = cfg.logoOf;
  const ringOf = cfg.ringOf ?? (() => COLORS.LOGO_RING);
  const LOGO_RING = COLORS.LOGO_RING;

  const allRows = rowsOf(data);
  const scored = allRows.filter(cfg.scoredOf);
  if (!scored.length) throw new Error(`${cfg.name}: 没有可绘制的行`);

  // 前沿只在**可绘制的行**里扫（scored 已保证 index / requests 都不是 null）
  const frontier = frontierByRequests(scored.filter(isMain), cfg.valueOf, { minStep });
  const frontIds = new Set(frontier.map(uid));

  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const xs = logAxis({ ladder: xLadder, values: scored.map((r) => r.requests_month), padL, plotW, ...cfg.xAxis });
  const ys = linearAxis({
    min: Math.min(yMinCap, floor5(Math.min(...scored.map(cfg.valueOf)))),
    max: Math.max(ceil5(Math.max(...scored.map(cfg.valueOf)) + 2), yMinCap + yMaxFloor),
    padT, plotH, step: yTickStep, tickFrom: Math.min(yMinCap, floor5(Math.min(...scored.map(cfg.valueOf)))) + yTickStep,
  });
  const X = xs.X, Y = ys.Y;
  const axes = { padL, padR, padT, padB, plotW, plotH, svgW, svgH, x: xs, y: ys };

  const zoneX = X(cfg.zoneReq), zoneY = Y(cfg.zoneValue);
  // dataAttrs 的第二个参数：该行在不在 Pareto 阶梯上 / 在不在区里
  const ctx = (r) => ({ front: frontIds.has(uid(r)), zone: inZone(r) });

  let s = svgOpen(svgW, svgH);
  s += zoneRectSvg({ padL, padT, plotW, plotH, zoneX, zoneY, side: 'right' });
  s += `<text x="${(padL + plotW - 8).toFixed(1)}" y="${padT + 32}" font-size="10" fill="#5b7a3a" text-anchor="end">${axisExtra}</text>`;
  s += axesSvg({ padL, padT, plotW, plotH, x: xs, y: ys, fmtX: fmtReq, fmtY: String, gridWidth: null });
  s += axisTitlesSvg({ svgH, padL, padT, plotW, plotH, xLabel, yLabel });

  // Pareto 阶梯：请求数升序连线 = 从左下到右上的上升阶梯
  const asc = [...frontier].sort((a, b) => a.requests_month - b.requests_month);
  s += frontierLineSvg(asc.map((f) => [X(f.requests_month), Y(cfg.valueOf(f))]));

  // peak 孪生：先画一条从 off-peak 到 peak 的细引线，让"这两个点是同一款模型"一眼可见
  for (const r of scored) {
    const off = cfg.twinOff?.(r, scored);
    if (!off) continue;
    s += `<line x1="${X(off.requests_month).toFixed(1)}" y1="${Y(cfg.valueOf(off)).toFixed(1)}" x2="${X(r.requests_month).toFixed(1)}" y2="${Y(cfg.valueOf(r)).toFixed(1)}" stroke="${COLORS.PEAK_RING}" stroke-width="1" stroke-dasharray="2,2" opacity="0.8"/>`;
  }

  // 非前沿点
  for (const r of scored) {
    if (frontIds.has(uid(r))) continue;
    const info = logoInfoOf(r.model);
    s += bgDotSvg({
      cx: X(r.requests_month), cy: Y(cfg.valueOf(r)), info,
      attrs: dataAttrs(r, ctx(r)),
      r: dot.r, inner: dot.inner, hitR: dot.hitR,
      ring: ringOf(r), ringWidth: cfg.ringWidthOf?.(r) ?? 1.2, ringDash: cfg.ringDashOf?.(r) ?? null,
      fillR: dot.fillR, fill: ringOf(r), fillOpacity: 0.7,
    });
  }

  // 前沿大圆：固定画在**真实坐标**上，不做 de-clutter
  const markPos = new Map();
  for (const f of frontier) markPos.set(uid(f), { cx: X(f.requests_month), cy: Y(cfg.valueOf(f)) });
  s += `<defs><clipPath id="${clipPrefix}"><circle r="${markR - 2}"/></clipPath></defs>`;
  for (const f of frontier) {
    const { cx, cy } = markPos.get(uid(f));
    const info = logoInfoOf(f.model);
    s += frontierMarkSvg({
      cx, cy, R: markR, info, attrs: dataAttrs(f, ctx(f)),
      ring: ringOf(f), clipId: clipPrefix, clipR: markR - 2,
      label: logoOf(f.model),
      fontSize: (label) => (label.length > 1 ? 13 : 18),
      textDy: () => 5,
    });
  }

  // Contributor（数据换折扣档）：单独虚线大圈 + 标注，不计入阶梯
  for (const r of scored.filter((x) => x.contributor)) {
    const cx = X(r.requests_month), cy = Y(cfg.valueOf(r));
    s += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="26" fill="none" stroke="${COLORS.DEAL_RING}" stroke-width="1.5" stroke-dasharray="4,3" ${dataAttrs(r, ctx(r))}/>`;
    s += `<text x="${cx.toFixed(1)}" y="${(cy - 32).toFixed(1)}" text-anchor="middle" font-size="10" fill="${COLORS.DEAL_RING}" font-weight="600">数据换折扣</text>`;
    s += `<text x="${cx.toFixed(1)}" y="${(cy - 21).toFixed(1)}" text-anchor="middle" font-size="9" fill="${COLORS.DEAL_RING}">不计入阶梯</text>`;
  }

  // callout（两张订阅榜原实现不避让背景小圆点、气泡不带超链）
  // ⚠️ 与代价轴那张同理：顺序 = 优先级。最高智力点先放，否则图上一缺就是最高分那一颗
  // （本轮 CommandCode 缺的 Gemini 4 Carbon / Neon 就在右上角）。
  const { labels: placedLabels } = placeCallouts({
    items: [...frontier]
      .sort((a, b) => (cfg.valueOf(b) ?? -Infinity) - (cfg.valueOf(a) ?? -Infinity))
      .map((f) => {
        const p = markPos.get(uid(f));
        return { key: uid(f), text: f.model, cx: p.cx, cy: p.cy, radius: markR + 4, row: f };
      }),
    bgDots: scored.filter((r) => !frontIds.has(uid(r)) && !r.contributor)
      .map((r) => ({ x: X(r.requests_month), y: Y(cfg.valueOf(r)), pad: callout.dotPad, key: uid(r) })),
    candidates: callout.candidates,
    box: { charW: box.charW, minW: box.minW, extra: box.extra, h: box.h },
    dotPad: callout.dotPad,
    boxGap: callout.boxGap ?? 8,
    frontierPad: callout.frontierPad ?? 24,
    relaxBg: callout.relaxBg ?? false,
    svgW, svgH,
  });
  for (const l of placedLabels) {
    s += calloutSvg({ l, cx: l.cx, cy: l.cy, r: markR + 4, rx: box.rx, fontSize: box.fontSize, textDy: box.textDy, textRound: box.textRound, frontPad: cfg.calloutFrontPad ?? null, dotGap: cfg.calloutDotGap ?? 0 });
  }

  // legend（图例项由各榜按数据里实际存在的层决定）
  s += legendSvg(legendBase.filter((e) => !e.when || e.when(scored, allRows)), { padL, y: 38 });
  s += chartTitleSvg(title, { padL });
  s += svgClose();

  writeFileSync(OUT, s);
  return { svg: s, rows: allRows, scored, frontier, frontIds, placedLabels, X, Y, markPos, zone: { zoneX, zoneY }, axes };
};

// ============================================================================
// 两个「系列」的视觉口径（同系列的两张榜逐项相同，差异只在数据与文案）
// ============================================================================

/**
 * Vals AI 两榜（Vibe Code Bench / Terminal-Bench）的视觉口径。
 * 这几张榜点密（40~70 个）、成本轴被压缩，所以徽章和气泡都比 AA 那张小一号，
 * 且允许气泡在实在放不下时压背景小圆点（relaxBg）。
 */
export const VALS_STYLE = {
  svgH: 582, padT: 72,
  xLadder: [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100],
  xAxis: { scaleForm: 'ratio' },
  gridWidth: 1,
  yTickFrom: 0, yTickStep: 10,
  adaptiveRadius: { max: 18, min: 8 },
  // 背景小圆点缩到 R=7：$-1 左边那一簇低成本模型挤在一起，R=9 会糊成一团
  dot: { r: 7, inner: 4.6, hitR: 10, fillR: 3, fastFillR: 4.5 },
  // 气泡 10px 字 / 18px 高：22px 高的气泡在 $5~$10 那段根本挤不下
  box: { charW: 5.6, minW: 72, extra: 14, h: 18, fontSize: 10, textDy: 3.5, rx: 9 },
  callout: {
    dotPad: 8,
    candidates: [
      { dx: 0, dy: -43 }, { dx: 0, dy: 43 },
      { dx: 0, dy: -75 }, { dx: 0, dy: 75 },
      { dx: -90, dy: -43 }, { dx: 90, dy: -43 },
      { dx: -90, dy: 43 }, { dx: 90, dy: 43 },
      { dx: -140, dy: -43 }, { dx: 140, dy: -43 },   // 同高度邻居太密时的远侧位
      { dx: -140, dy: 43 }, { dx: 140, dy: 43 },
    ],
    // 高性价比区的标题文字也是「已占用区域」，否则最便宜那几个前沿点的气泡会压上去
    reserved: ({ padL, padT }) => [{ x: padL + 4, y: padT + 8, w: 118, h: 32 }],
    // 两轮：先严格（不压背景小圆点），不行再放宽（永不得压前沿大圆/已放盒子/标题）
    relaxBg: true,
  },
  legend: [
    { type: 'line', label: 'Pareto frontier', color: '#888', dash: '5,4', width: 132 },
    { type: 'rect', label: 'value zone', color: '#8caa5e', width: 122 },
    { type: 'dot', label: 'efficient model', color: '#1971c2', width: 130 },
  ],
  // data-* 供 build.mjs 绑定 tooltip
  dataAttrs: (r, isFast, info) =>
    `data-model="${r.model}" data-score="${r.score}" data-cost="${r.cost}" data-tokens="${r.tokens_disp ?? '—'}" data-dur="${r.duration_disp ?? '—'}"${isFast ? ' data-fast="1"' : ''}${info ? ` data-logo="${info.file}"` : ''}`,
};

/**
 * 订阅两榜（CommandCode / OpenCode Go）的视觉口径：X 是"越多越好"的价值轴，
 * 点少（16~62 个）、彼此不挤，所以固定 R=15、气泡 22px 高，气泡只避前沿大圆不避背景点。
 */
export const CALL_STYLE = {
  xLadder: [1, 2, 5, 10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 1e4, 2e4, 5e4, 1e5, 2e5, 5e5, 1e6, 2e6, 5e6, 1e7],
  yMinCap: 20, yTickStep: 5,
  markR: 15,
  box: { charW: 6.2, minW: 80, extra: 16, h: 22, fontSize: 11, textDy: 4, rx: 11, textRound: 1 },
  // 引线从大圆边缘（R=15）画到气泡：cy ± 19 = R + 4（原实现写死 19）
  calloutFrontPad: 19,
  callout: {
    dotPad: 13,
    candidates: [
      { dx: 0, dy: -43 }, { dx: 0, dy: 43 }, { dx: 0, dy: -75 }, { dx: 0, dy: 75 },
      { dx: -80, dy: -43 }, { dx: 80, dy: -43 }, { dx: -80, dy: 43 }, { dx: 80, dy: 43 },
    ],
    frontierPad: 24,
    relaxBg: false,
  },
};
