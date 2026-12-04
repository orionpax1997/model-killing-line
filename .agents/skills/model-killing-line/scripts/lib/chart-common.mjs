// chart-common.mjs — 各张斩杀线图共用的绘图原语
//
// 背景：五个 render-*.mjs 最初各写各的，结果同一套逻辑抄了 5 遍（logo 徽章、
// Pareto 前沿、碰撞感知 callout 布局、log 轴阶梯、zone 矩形、legend）。
// 这份模块把「算法」抽出来，**样式/口径差异全部走参数**，各 render 脚本只保留
// 自己那张榜的特殊逻辑（字段名、zone 阈值、配色、层级）。
//
// 这里只放**纯函数 / 无 DOM 依赖**的绘图原语，不含任何具体榜单的知识。

import { logoFileOf, logoUriOf } from './logos.mjs';
import { FONT_SANS } from './fonts.mjs';

// ---- 颜色（五个 render 脚本共用的一套语义色）----
export const COLORS = {
  LOGO_RING: '#487265',   // logo 徽章外圈
  DEAL_RING: '#c98415',   // Contributor「数据换折扣」档
  PEAK_RING: '#8a8a8a',   // peak 时段孪生
  FAST_RING: '#1971c2',   // efficient（⚡）蓝圈
  ZONE_FILL: '#8caa5e',   // 高性价比区
  ZONE_TEXT: '#5b7a3a',
};

// ---- 文本转义 ----
export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---- 数字格式化 ----
export const fmtReq = (v) =>
  v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1000 ? Math.round(v / 1000) + 'k' : String(Math.round(v));

export const fmtUsdTick = (t) =>
  `$${t < 1 ? t.toFixed(2).replace(/0$/, '') : Number.isInteger(t) ? t : t.toFixed(1)}`;

// ---- logo 徽章 ----
// 无 logo 文件时的回退字母：各榜原来各写一张表（muse/wonder 归 ∞、mimo 归 Mi…），
// 现在合并成一张超集表；实测五个榜的前沿模型都有 logo 文件，回退字母实际不出现。
export const fallbackLetter = (m) => {
  const s = String(m).toLowerCase();
  if (s.startsWith('gpt')) return 'G';
  if (s.startsWith('gemini')) return 'M';
  if (s.startsWith('claude')) return 'C';
  if (s.startsWith('muse') || s.startsWith('wonder')) return '∞';
  if (s.startsWith('grok')) return 'X';
  if (s.startsWith('qwen')) return 'W';
  if (s.startsWith('glm')) return 'Z';
  if (s.startsWith('kimi')) return 'K';
  if (s.startsWith('deepseek')) return 'D';
  if (s.startsWith('mimo')) return 'Mi';
  if (s.startsWith('mistral')) return 'Ms';
  if (s.startsWith('minimax')) return 'M';
  if (s.startsWith('tencent')) return 'T';
  if (s.startsWith('step')) return 'S';
  if (/^hy\d/.test(s)) return 'T';
  if (s.startsWith('longcat')) return 'L';
  return '●';
};

// logo 内联 data URI。
//   baseOf：剥掉后缀（如 " (peak)"、" (Max, Default Fallback)"）再找 logo；
//   alt：备选模型名（订阅榜用 AA 匹配到的模型名兜底）。
export const logoInfoOf = (m, { baseOf = (x) => x, alt = null } = {}) => {
  const f = logoFileOf(baseOf(m)) ?? (alt ? logoFileOf(alt(m)) : null);
  return f ? { file: f, uri: logoUriOf(f) } : null;
};

// ---- log 轴阶梯 ----
const pickLE = (ladder, v, fallback = ladder[0]) => {
  const c = ladder.filter((t) => t <= v);
  return c.length ? c[c.length - 1] : fallback;
};
const pickGE = (ladder, v, fallback = ladder[ladder.length - 1]) => {
  const c = ladder.filter((t) => t >= v);
  return c.length ? c[0] : fallback;
};

// ---- Pareto 前沿 ----
// 代价轴（cost 升序、分数越高越好）：record-high 扫描。代价轴那几张榜（aa/vc/tb/finance）用这个方向。
export const frontierByCost = (rows, valueOf) => {
  const out = [];
  let best = -Infinity;
  for (const r of [...rows].sort((a, b) => a.cost - b.cost)) {
    if (valueOf(r) > best) { best = valueOf(r); out.push({ ...r }); }
  }
  return out;
};

// 价值轴（requests 降序、智力越高越好）：右上包络。minStep 过滤「+0.1 分」这种噪声步。
export const frontierByRequests = (rows, valueOf, { minStep = 0 } = {}) => {
  const out = [];
  let best = -Infinity;
  for (const r of [...rows].sort((a, b) => b.requests_month - a.requests_month)) {
    if (valueOf(r) >= best + minStep) { best = valueOf(r); out.push(r); }
  }
  return out;
};

// ---- efficient（⚡）集 ----
// 三维差集（cost↓ 分数↑ 效率↑）里剔除掉 2D 前沿上的点，再在剩下的点里按 cost 升序
// 取 2D 次级前沿；被另一个蓝色在「分数+成本」上全包围的降级为真被斩，不标蓝。
//
// ⚠️ valueMin（⚡ 分数下限）：「高效」的本意是「被压制但跑得更快、依然交出可用的结果」。
// 但三维支配只认「分数越高越好」，一个 0 分的点和一个 50 分的点在支配关系上是平等的——
// 本轮 TB 的 ⚡ 里有 Gemini 3.1 Pro Preview 2.52%、Inkling 0.51%、Inkling Small 0%，
// ⚡ 就变成「跑得快但什么都不对」。这条下限纯粹是「交出可用结果的门槛」，
// 不改支配判定本身：**在 cand 过滤里把低于 valueMin 的行直接拿掉**（连支配关系也不参与）。
// 默认范围：VC 本轮中位数 68.64/最低 50.46，AA 索引 23–65，TB 0–65.15（中位 25）。
// valueMin 由各 feed 声明（display 门槛的同口径值），默认 null = 不过滤（保持旧行为）。
export const efficientSet = (rows, { uid, valueOf, effOf, frontIds, valueMin = null }) => {
  const dominated = (o, r) =>
    o !== r && o.cost <= r.cost && valueOf(o) >= valueOf(r) && effOf(o) >= effOf(r) &&
    (o.cost < r.cost || valueOf(o) > valueOf(r) || effOf(o) > effOf(r));
  const cand = rows.filter((r) => {
    if (valueMin != null && (valueOf(r) == null || valueOf(r) < valueMin)) return false;
    return !frontIds.has(uid(r)) && !rows.some((o) => dominated(o, r));
  });
  const out = new Set();
  let best = -Infinity;
  for (const r of [...cand].sort((a, b) => a.cost - b.cost)) {
    if (valueOf(r) > best) { best = valueOf(r); out.add(uid(r)); }
  }
  return out;
};

// ---- 前沿大圆半径自适应 ----
// R = 最近邻距离/2 - 2，夹在 [min, max]：不重叠，但也不比小圆点还小。
// items: [{key, x, y}]（像素坐标）
export const adaptiveRadii = (items, { max = 18, min = 8 }) => {
  const radii = new Map();
  for (const it of items) {
    const minD = Math.min(...items.filter((o) => o.key !== it.key)
      .map((o) => Math.hypot(o.x - it.x, o.y - it.y)));
    const r = Number.isFinite(minD) ? minD / 2 - 2 : max;
    radii.set(it.key, Math.max(min, Math.min(max, Math.round(r))));
  }
  return radii;
};

// ---- callout 碰撞感知布局（每张图都在用同一套算法）----
// 候选位逐个试：盒子不得压住其他前沿大圆 / 已放盒子 / 预留标题区；
// relaxBg=true 时允许盖住背景小圆点（拥挤区先严格、后放宽两轮）。
// 返回每个 label 的几何，画 SVG 由调用方决定（各家字体/外链不同）。
export const placeCallouts = ({
  items,                 // [{key, text, cx, cy, radius}]
  bgDots = [],           // [{x, y, pad, key}]
  reserved = [],         // [{x, y, w, h}] 预留区（如高性价比区标题文字）
  candidates = [
    { dx: 0, dy: -43 }, { dx: 0, dy: 43 },
    { dx: 0, dy: -75 }, { dx: 0, dy: 75 },
    { dx: -80, dy: -43 }, { dx: 80, dy: -43 },
    { dx: -80, dy: 43 }, { dx: 80, dy: 43 },
  ],
  box = { charW: 6.2, minW: 80, extra: 16, h: 22 },
  dotPad = 13,           // 背景小圆点 pad
  boxGap = 8,
  frontierPad = 24,      // 前沿大圆 pad（数字或 fn(item)）
  relaxBg = false,
  svgW, svgH,
  minY = 42, maxY = svgH - 26,
  startAbove = true,
}) => {
  const fDots = items.map((it) => ({
    x: it.cx, y: it.cy, key: it.key,
    pad: typeof frontierPad === 'function' ? frontierPad(it) : frontierPad,
  }));
  const hitsAny = (list, bx, by, bw, bh) =>
    list.some((d) => d.x > bx - d.pad && d.x < bx + bw + d.pad && d.y > by - d.pad && d.y < by + bh + d.pad);
  const placed = [...reserved];
  const hitsBox = (bx, by, bw, bh) =>
    placed.some((b) => bx < b.x + b.w + boxGap && bx + bw + boxGap > b.x && by < b.y + b.h + boxGap && by + bh + boxGap > b.y);
  let above = startAbove;
  const labels = [];
  for (const it of items) {
    const boxW = Math.max(box.minW, it.text.length * box.charW + box.extra);
    const boxH = box.h;
    const ordered = [...candidates].sort((a, b) =>
      (above ? (a.dy < 0 ? 0 : 1) - (b.dy < 0 ? 0 : 1) : (a.dy > 0 ? 0 : 1) - (b.dy > 0 ? 0 : 1))
      || (Math.abs(a.dx) + Math.abs(a.dy) - (Math.abs(b.dx) + Math.abs(b.dy))));
    let pos = null;
    for (const relax of relaxBg ? [false, true] : [false]) {
      for (const c of ordered) {
        let bx = it.cx + c.dx - boxW / 2;
        if (bx < 4) bx = 4;
        if (bx + boxW > svgW - 4) bx = svgW - 4 - boxW;
        const by = it.cy + c.dy - boxH / 2;
        if (by < minY || by + boxH > maxY) continue;
        if (hitsAny(fDots.filter((d) => d.key !== it.key), bx, by, boxW, boxH)) continue;
        if (!relax && hitsAny(bgDots, bx, by, boxW, boxH)) continue;
        if (hitsBox(bx, by, boxW, boxH)) continue;
        pos = { bx, by };
        break;
      }
      if (pos) break;
    }
    above = !above;
    if (!pos) continue;
    placed.push({ x: pos.bx, y: pos.by, w: boxW, h: boxH });
    const isAbove = pos.by + boxH / 2 < it.cy;
    labels.push({
      ...it,
      boxX: pos.bx, boxY: pos.by, boxW, boxH,
      above: isAbove,
      targetX: Math.min(Math.max(it.cx, pos.bx), pos.bx + boxW),
      targetY: isAbove ? pos.by + boxH : pos.by,
    });
  }
  return { labels, boxes: placed };
};

// ---- 高性价比区矩形 + 说明文字 ----
export const zoneRectSvg = ({ padL, padT, plotW, plotH, zoneX, zoneY, side = 'left' }) => {
  const left = side === 'left';
  // 左侧区（cost 轴）沿用原始浮点写法，右侧区（requests 轴）沿用 toFixed(1)：
  // 两者视觉一致，差别只在字符串长度，这里保持各家原有写法不变。
  const fmt = left ? (v) => v : (v) => v.toFixed(1);
  const x = left ? padL : fmt(zoneX);
  const w = left ? fmt(zoneX - padL) : fmt(padL + plotW - zoneX);
  const h = fmt(zoneY - padT);
  const tx = left ? padL + 8 : fmt(padL + plotW - 8);
  const anchor = left ? '' : ' text-anchor="end"';
  return (
    `<rect x="${x}" y="${padT}" width="${w}" height="${h}" fill="${COLORS.ZONE_FILL}" fill-opacity="0.10" stroke="${COLORS.ZONE_FILL}" stroke-opacity="0.35" stroke-dasharray="3,3"/>` +
    `<text x="${tx}" y="${padT + 18}" font-size="11" fill="${COLORS.ZONE_TEXT}" font-weight="600"${anchor}>高性价比区</text>`
  );
};

// ---- legend ----
// entries: [{type:'line'|'rect'|'circle', label, color, dash, width}]
export const legendSvg = (entries, { padL, y = 38 }) => {
  let s = '';
  let lx = padL;
  for (const e of entries) {
    if (e.type === 'line') {
      s += `<line x1="${lx}" y1="${y}" x2="${lx + 22}" y2="${y}" stroke="${e.color}"${e.dash ? ` stroke-dasharray="${e.dash}"` : ''}/>`;
      s += `<text x="${lx + 26}" y="${y + 4}" font-size="10" fill="#555">${e.label}</text>`;
    } else if (e.type === 'rect') {
      s += `<rect x="${lx}" y="${y - 6}" width="22" height="12" fill="${e.color}" fill-opacity="0.2" stroke="${e.color}" stroke-opacity="0.4" stroke-dasharray="2,2"/>`;
      s += `<text x="${lx + 26}" y="${y + 4}" font-size="10" fill="#555">${e.label}</text>`;
    } else if (e.type === 'dot') {
      s += `<circle cx="${lx + 11}" cy="${y}" r="6" fill="#fff" stroke="${e.color}" stroke-width="2"/>`;
      s += `<text x="${lx + 26}" y="${y + 4}" font-size="10" fill="#555">${e.label}</text>`;
    } else {
      s += `<circle cx="${lx + 8}" cy="${y}" r="7" fill="none" stroke="${e.color}" stroke-width="1.5"${e.dash ? ` stroke-dasharray="${e.dash}"` : ''}/>`;
      s += `<text x="${lx + 20}" y="${y + 4}" font-size="10" fill="#555">${e.label}</text>`;
    }
    lx += e.width;
  }
  return `<g class="chart-legend">${s}</g>`;
};

// ============================================================================
// 以下为「各张图逐行相同」的 SVG 渲染块，参数化后各 feed 的 render() 只传差异。
// ============================================================================

// ---- 画布骨架 ----
// font-family 取 fonts.mjs 的同一份栈（SVG 单独导出/嵌到别处时也能自己找字；
// 嵌进页面时 page.css 的 `.chart-scroll > svg { font-family: inherit }` 会让它跟正文一致，
// 两份同源，不会出现「图里一个字体、图外另一个」。）
// ⚠️ 字体名里的双引号必须换成单引号：这里是 HTML 的 style="..." 属性，
//    原样输出会把属性从 '"SF Pro Text"' 处截断，整张图的内联样式烂掉。
export const svgOpen = (w, h) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" id="chart" style="font-family:${FONT_SANS.replace(/"/g, "'")};background:#ffffff">`;
export const svgClose = () => `</svg>`;

// ---- 模型名去括号变体（"GPT-5.6 Luna (max)" → "GPT-5.6 Luna"）----
/**
 * 「图上放下了几个标签 / 谁没放下」的一行日志（各源统一格式，可直接切分解析）：
 *   labeled: 6/7  [放下] A, B, C  [未放下] D
 * 模型名里不含逗号，段内用 ", " 分隔、段用 [放下] / [未放下] 标记 → agent 能机械解析。
 * 早先各源四种写法（逗号 / 空格 / 只给数量），带空格的模型名在空格版里直接歧义。
 */
export const labeledLine = (placedTexts, frontierNames) => {
  const p = [...placedTexts];
  const rest = frontierNames.filter((n) => !p.includes(n));
  // 没放下的点只提示“这是排版结果”：以前这句让解读往正文写「图上未标注」，
  // 结果是给读者塞了一条与选型无关的信息。
  return `labeled: ${p.length}/${frontierNames.length}`
    + (p.length ? `  [放下] ${p.join(', ')}` : '')
    + (rest.length ? `  [未放下] ${rest.join(', ')}（气泡位不够，图上只有圆点、无文字；**只是排版结果，别写进解读**——点名它用名字+数字即可）` : '');
};

export const baseName = (m) => m.replace(/\s*\(.*?\)\s*/g, '').trim();

// ---- 域取整 ----
export const floor5 = (v) => Math.floor(v / 5) * 5;
export const ceil5 = (v) => Math.ceil(v / 5) * 5;

// ---- log 轴（x）----
// 左边界 = 比 min×loFactor 更低一档的阶梯刻度（不留大片空白），
// 右边界 = 覆盖 max 的下一档刻度；`min`/`top` 是各自的基础域**兜底下界**，
// `minOf` 用于边界逻辑不同的榜（AA 要把基础域之外的空白也收掉）。
// scaleForm：'ratio' = log10(v/xMin)/log10(xMax/xMin)（代价轴各榜原写法）
//            'diff'  = (log10(v)-log10(xMin))/(log10(xMax)-log10(xMin))（订阅两榜原写法）
// 数学等价，浮点末位不同；保持原样只为让重构前后 SVG 逐字节可比。
export const logAxis = ({ ladder, values, padL, plotW, loFactor = 0.85, min, top, minOf, scaleForm = 'diff' }) => {
  const lo = Math.min(...values), hi = Math.max(...values);
  const xMin = minOf
    ? minOf({ lo, ladder })
    : typeof min === 'function' ? min({ lo, ladder }) : pickLE(ladder, lo * loFactor, min ?? ladder[0]);
  // top 可以是常数，也可以是 (hi) → 上界（如「扩到 10 的整数倍」）
  const xMax = Math.max(typeof top === 'function' ? top(hi) : top ?? 0, pickGE(ladder, hi, ladder[ladder.length - 1]));
  const X = scaleForm === 'ratio'
    ? (v) => padL + Math.log10(Math.max(v, xMin) / xMin) / Math.log10(xMax / xMin) * plotW
    : (v) => padL + (Math.log10(Math.max(v, xMin)) - Math.log10(xMin)) / (Math.log10(xMax) - Math.log10(xMin)) * plotW;
  const ticks = ladder.filter((t) => t >= xMin - 1e-9 && t <= xMax + 1e-9);
  return { min: xMin, max: xMax, ticks, X };
};

// ---- 线性轴（y）----
// ticks 的起点/终点可单独给（有的榜从 25 起、有的从 0 起、有的跳过下端留白）。
export const linearAxis = ({ min, max, padT, plotH, step = 5, tickFrom = min, tickTo = max }) => {
  const Y = (v) => padT + (1 - (v - min) / (max - min)) * plotH;
  const ticks = [];
  for (let t = tickFrom; t <= tickTo + 1e-9; t += step) ticks.push(t);
  return { min, max, ticks, Y };
};

// ---- 网格 + 坐标轴 + 刻度标签（各图同一套外观）----
// gridWidth：网格线宽（AA/vc/tb 是 1，订阅两榜省略），null 则整段不带 stroke-width。
// ⚠️ 顺手修掉的 bug：四张图原来写的是 `${Y(t).toFixed(1) + 4}` —— toFixed 得到**字符串**再
// 拼 "4"，所以 y 刻度标签实际画在 455.04 而不是 459.04（整体高 4px，且数字后面平白多一位）。
// go 那张写的是 `${(Y(t) + 4).toFixed(1)}`（真加），这里统一成真加 4。
export const axesSvg = ({ padL, padT, plotW, plotH, x, y, fmtX = String, fmtY = String, gridWidth = null }) => {
  const gw = gridWidth ? ` stroke-width="${gridWidth}"` : '';
  let s = '';
  for (const t of x.ticks) s += `<line x1="${x.X(t).toFixed(1)}" y1="${padT}" x2="${x.X(t).toFixed(1)}" y2="${padT + plotH}" stroke="#ececec"${gw}/>`;
  for (const t of y.ticks) s += `<line x1="${padL}" y1="${y.Y(t).toFixed(1)}" x2="${padL + plotW}" y2="${y.Y(t).toFixed(1)}" stroke="#ececec"${gw}/>`;
  s += `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#444"/>`;
  s += `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#444"/>`;
  for (const t of x.ticks) {
    s += `<line x1="${x.X(t).toFixed(1)}" y1="${padT + plotH}" x2="${x.X(t).toFixed(1)}" y2="${padT + plotH + 5}" stroke="#444"/>`;
    s += `<text x="${x.X(t).toFixed(1)}" y="${padT + plotH + 20}" text-anchor="middle" font-size="11" fill="#555">${fmtX(t)}</text>`;
  }
  for (const t of y.ticks) {
    s += `<line x1="${padL - 5}" y1="${y.Y(t).toFixed(1)}" x2="${padL}" y2="${y.Y(t).toFixed(1)}" stroke="#444"/>`;
    s += `<text x="${padL - 10}" y="${(y.Y(t) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#555">${fmtY(t)}</text>`;
  }
  return s;
};

export const axisTitlesSvg = ({ svgH, padL, padT, plotW, plotH, xLabel, yLabel }) =>
  `<text x="${padL + plotW / 2}" y="${svgH - 14}" text-anchor="middle" font-size="12" fill="#333">${xLabel}</text>` +
  `<text transform="translate(20,${padT + plotH / 2}) rotate(-90)" text-anchor="middle" font-size="12" fill="#333">${yLabel}</text>`;

export const chartTitleSvg = (text, { padL }) =>
  `<text x="${padL}" y="22" font-size="14" font-weight="700" fill="#222">${text}</text>`;

// ---- Pareto 连线（虚线阶梯）----
// points 由调用方按自己的轴方向排好序（代价轴升序 / 价值轴升序都落在左下→右上）。
export const frontierLineSvg = (points) =>
  points.length > 1
    ? `<path d="M${points.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' L')}" fill="none" stroke="#888" stroke-width="1.5" stroke-dasharray="5,4"/>`
    : '';

// ---- 非前沿小圆点（logo 徽章 / 实心点 + 透明 hit-area）----
// 尺寸、配色、描边全部由调用方给：一张榜的密集程度决定徽章半径。
export const bgDotSvg = ({
  cx, cy, info, attrs, title,
  r = 9, inner = 6, hitR = 12,
  ring, ringWidth = 1.2, ringDash = null,
  // 无 logo 时的实心点外观（半径可与 logo 徽章不同）
  fillR = null, fill = '#888', fillOpacity = 0.5, fillStroke = null, fillStrokeWidth = 1.5,
}) => {
  const x = cx.toFixed(1), y = cy.toFixed(1);
  const dashAttr = ringDash ? ` stroke-dasharray="${ringDash}"` : '';
  let s = '';
  if (info) {
    s += `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="${ring}" stroke-width="${ringWidth}"${dashAttr} ${attrs}/>`;
    s += title
      ? `<image href="${info.uri}" x="${(cx - inner).toFixed(1)}" y="${(cy - inner).toFixed(1)}" width="${inner * 2}" height="${inner * 2}" preserveAspectRatio="xMidYMid slice" ${attrs}><title>${title}</title></image>`
      : `<image href="${info.uri}" x="${(cx - inner).toFixed(1)}" y="${(cy - inner).toFixed(1)}" width="${inner * 2}" height="${inner * 2}" preserveAspectRatio="xMidYMid slice" ${attrs}/>`;
  } else {
    const strokeAttr = fillStroke != null ? ` stroke="${fillStroke}" stroke-width="${fillStrokeWidth}"` : '';
    s += `<circle cx="${x}" cy="${y}" r="${fillR ?? r}" fill="${fill}" fill-opacity="${fillOpacity}"${strokeAttr} ${attrs}/>`;
  }
  if (hitR) s += `<circle cx="${x}" cy="${y}" r="${hitR}" fill="transparent" ${attrs} class="dot-hit"/>`;
  return s;
};

// ---- 前沿大圆（logo 徽章 + 外圈 + 透明 hit-area）----
// clipPath 半径 = R（或 R-3），由调用方用 clipDefsSvg 生成对应的 defs。
export const clipDefsSvg = (prefix, radii) =>
  `<defs>${radii.map((r) => `<clipPath id="${prefix}-${r}"><circle r="${r}"/></clipPath>`).join('')}</defs>`;

export const frontierMarkSvg = ({
  cx, cy, R, info, attrs, clipId, clipR, ring,
  label = '●', fontSize, textDy, hitR = null,
}) => {
  const x = cx.toFixed(1), y = cy.toFixed(1);
  let s = `<g class="frontier-mark" ${attrs} style="cursor:pointer">`;
  if (info) {
    s += `<circle cx="${x}" cy="${y}" r="${R}" fill="#fff" stroke="${ring}" stroke-width="3"/>`;
    s += `<g clip-path="url(#${clipId})" transform="translate(${x},${y})"><image href="${info.uri}" x="${-clipR}" y="${-clipR}" width="${clipR * 2}" height="${clipR * 2}" preserveAspectRatio="xMidYMid slice"/></g>`;
  } else {
    s += `<circle cx="${x}" cy="${y}" r="${R}" fill="${ring}" stroke="white" stroke-width="3"/>`;
    s += `<text x="${x}" y="${(cy + (typeof textDy === 'function' ? textDy(R) : textDy)).toFixed(1)}" text-anchor="middle" font-size="${typeof fontSize === 'function' ? fontSize(label, R) : fontSize}" font-weight="700" fill="white">${label}</text>`;
  }
  s += `<circle cx="${x}" cy="${y}" r="${R + 5}" fill="none" stroke="${ring}" stroke-width="1.5" opacity="0.45"/>`;
  if (hitR) s += `<circle cx="${x}" cy="${y}" r="${Math.max(hitR, R)}" fill="transparent"/>`;
  return s + `</g>`;
};

// ---- callout（引线 + 白色气泡，可选超链）----
//   frontPad：引线起点距圆心的半径增量（原实现有的写 cy-R-1，有的写死 cy-19）
//   textRound：气泡文字坐标保留几位小数（null = 原样；订阅两榜写过 .toFixed(1)）
//   rect 一律原样浮点（五个原实现都如此）
export const calloutSvg = ({ l, cx, cy, r, dotGap = 1, href = null, rx = 11, fontSize = 11, textDy = 4, textRound = null, frontPad = null }) => {
  const base = frontPad ?? r;
  const dotY = l.above ? cy - base - dotGap : cy + base + dotGap;
  const tx = l.boxX + l.boxW / 2;
  const ty = l.boxY + l.boxH / 2 + textDy;
  let s = `<line x1="${cx.toFixed(1)}" y1="${dotY.toFixed(1)}" x2="${l.targetX.toFixed(1)}" y2="${l.targetY.toFixed(1)}" stroke="#888" stroke-width="0.8"/>`;
  const box = `<rect x="${l.boxX}" y="${l.boxY}" width="${l.boxW}" height="${l.boxH}" rx="${rx}" fill="white" stroke="#d0d0d0"/>`
    + `<text x="${textRound == null ? tx : tx.toFixed(textRound)}" y="${textRound == null ? ty : ty.toFixed(textRound)}" text-anchor="middle" font-size="${fontSize}" fill="#333">${esc(l.text)}</text>`;
  s += href ? `<a href="${href}" target="_blank" rel="noopener">${box}</a>` : box;
  return s;
};

// ---- 前沿标签：同基名只标一个（锚在组内最后一个点）----
export const labelOnePerFamily = (frontier, nameOf, baseOf = baseName) =>
  frontier.map((f, i) => i === frontier.length - 1 || baseOf(nameOf(frontier[i + 1])) !== baseOf(nameOf(f)));
