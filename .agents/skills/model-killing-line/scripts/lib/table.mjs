// lib/table.mjs — 构建期渲染表格行（Node 侧，不依赖 DOM）
//
// 以前这些行是在页面 <script> 里用 document.createElement 拼的：各榜各一份循环、
// 各一份徽标判定、各一份 unbench 插入。结果「图上有圈、表里没标」这类分歧排查起来要跨三个
// 文件。现在统一在这里生成 HTML 字符串，页面脚本只负责交互（点击整行、tooltip）。
//
// 两种表：
//   renderBenchRows — 基准榜（aa / vc / tb）：一行一个模型，🔪 前沿 / ⚡ 高效 + 数字列，
//                     外加「OR Top 里还没上榜」的占位行（unbench-succ 挂在锚点上方、
//                     unbench-free 置顶）。
//   renderCallRows  — 订阅榜（plans / go）：按族分块、免费档置顶、未实测排在同族之后。
//
// 徽标判定的唯一真源在这里：图上（feeds/*.mjs 的 data-front / data-deal）与本文件读的是
// 同一批 frontier/fast 集合（都由 chart-common 的前沿函数算出）。
import { fmtReq } from './chart-common.mjs';
import { normalizeSlug } from './openrouter.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// 搜索页与详情页在样式上完全一样，鼠标移上去看不出区别（读者以为点进的是模型页，实际是搜索结果）。
// 给搜索回退加 title + 🔍 标记：a 的 title 属性 hover 可见，不需要额外 CSS。
const isSearchUrl = (url) => typeof url === 'string' && url.startsWith('https://openrouter.ai/models?q=');
const orA = (name, url) => (isSearchUrl(url)
  ? `<a href="${esc(url)}" target="_blank" rel="noopener" title="OpenRouter 上没有直达详情页，这是搜索结果页">${esc(name)} 🔍</a>`
  : `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name)}</a>`);
const urlCanon = (url) => normalizeSlug(url.replace(/^https:\/\/openrouter\.ai\/[^/]+\//, ''));

// 「源本身没测过」的唯一徽标（全页面只有这一个）。
// 早先写「🆕 待更新」，读起来像"下个版本会补"，但这些模型是源没进评测范围（AA 没实测、
// CommandCode 没给分），不是数据没刷新——解读里对应写「按代际推测 ≥ 前代 X」，两边用词必须一致。
const PENDING_TAG = '<span class="tag tag-warn">⬜ 未实测</span>';

// 「上架多久」的人话写法。公开 API 没有周用量，所以这里不再有 T/B/M token 格式化。
const fmtFresh = (d) => d == null ? '上架时间未知' : d <= 1 ? '刚上架' : d < 30 ? `${d} 天前上架` : `${Math.round(d / 30)} 个月前上架`;
// 单价文案：AA 独立信号（OR 上根本没这个模型）没有价格字段，不能无脑 toFixed。
const priceText = (s) => s.input_price == null ? '价格未公布' : '$' + s.input_price.toFixed(2) + '/M';
// is_free 已经由调用方传入；slug 里若自带 `:free` 就不再追加（早期数据文件里有带后缀的 slug）。
const tmUrl = (m) => `https://openrouter.ai/${m.provider.toLowerCase()}/${m.slug}${m.is_free && !m.slug.endsWith(':free') ? ':free' : ''}`;

// unbench 行的副行说明（第 2 列下方小字）：两种来源的措辞不同——
//   OR 上有、榜上还没有：OR 排名 + 周用量 + 单价或 ctx；
//   AA 独立信号（OR 上根本没有，via=aa-highlight-no-or）：AA 的 Index / 单价 / 时间。
const tmSubLine = (m) => {
  if (m.predecessor?.via === 'aa-highlight-no-or') {
    const bits = [];
    if (m.aa_index != null) bits.push('Intelligence Index ' + m.aa_index);
    if (m.input_price != null && m.input_price === m.output_price) bits.push('$' + m.input_price.toFixed(2) + '/M');
    else {
      if (m.input_price != null) bits.push('$' + m.input_price.toFixed(2) + '/M 输入');
      if (m.output_price != null) bits.push('$' + m.output_price.toFixed(2) + '/M 输出');
    }
    if (m.aa_time != null) bits.push(m.aa_time + ' min/任务');
    return bits.join(' · ');
  }
  const wk = fmtFresh(m.fresh_days);
  const ctx = m.context_length ? m.context_length.toLocaleString() + ' ctx' : 'AA 独家';
  const price = m.is_free
    ? '免费 · ' + ctx
    : (m.input_price != null && m.output_price != null
      ? '$' + m.input_price.toFixed(2) + '/M 输入 · $' + m.output_price.toFixed(2) + '/M 输出 · ' + ctx
      : 'AA highlight · ' + ctx);
  return (m.rank != null ? 'OR 新上架第 ' + m.rank + ' · ' : 'AA highlight · ') + wk + ' · ' + price;
};

// unbench 行：第 1 列 '—'、第 2 列模型名 + 徽标 + 副行说明，其余列全 '—'
const tmCells = (m, numCols) =>
  `<td>—</td><td class="model">${orA(m.short_name, tmUrl(m))} ${m.is_free
    ? '<span class="tag tag-free">🆓 免费</span>'
    : PENDING_TAG}<span class="model-sub">${m.subLine ?? ''}</span></td>`
  + Array(numCols - 2).fill('<td class="num">—</td>').join('');

/**
 * 基准榜表格行。
 * @param rows       全量行（内部按 cfg.sort 排序）
 * @param survivors  前沿集合（身份键同 keyOf）
 * @param fast       高效集合
 * @param cols       (r) → 第 2 列之后的数字列 HTML
 * @param unbench    { successors, free, board, boardName, anchorMissing, anchorNote, prevWord, freeTail, numCols, subLine }
 * @returns 单元格 HTML 数组（顺序 = 展示顺序）
 */
export const renderBenchRows = (cfg) => {
  const rows = [...cfg.rows].sort(cfg.sort);
  const out = [];
  const byKey = new Map(), byCanon = new Map();
  rows.forEach((r, i) => {
    const k = cfg.keyOf(r);
    const url = cfg.linkOf(r);
    const alive = cfg.survivors.has(k);
    const fast = !alive && cfg.fast.has(k);
    out.push({
      cls: alive ? 'alive' : (fast ? 'fast' : ''),
      frontier: alive,
      title: fast ? cfg.fastTip : '',
      url,
      html: `<td>${i + 1}</td>`
        + `<td class="model">${alive ? '🔪 ' : (fast ? '⚡ ' : '')}${orA(r.model, url)}${alive ? ' <span class="tag">高性价比</span>' : (fast ? ' <span class="tag tag-fast">高效</span>' : '')}</td>`
        + cfg.cols(r),
    });
    // 存**行对象引用**而不是下标：unbench 行插入后下标会整体漂移，引用不会。
    const row = out[out.length - 1];
    if (!byKey.has(k)) byKey.set(k, row);
    const c = urlCanon(url);
    if (!byCanon.has(c)) byCanon.set(c, row);
  });

  const un = cfg.unbench;
  if (!un) return out;
  // 1) 上一代型：插到对应锚点正上方；锚点不在表里时按 anchorMissing 决定插表底还是丢弃
  for (const s of (un.successors ?? []).filter((x) => x.predecessor.board === cfg.board)) {
    const anchor = byKey.get(s.predecessor.key) ?? byCanon.get(s.predecessor.key);
    const aaHl = s.predecessor.via === 'aa-highlight-no-or';
    const row = {
      cls: 'unbench-succ',
      url: tmUrl(s),
      html: tmCells({ ...s, subLine: (un.subLine ?? tmSubLine)(s) }, un.numCols),
    };
    if (anchor == null) {
      if (un.anchorMissing === 'skip') continue;
      row.title = aaHl
        ? `AA 高效模型「${s.short_name}」（Intelligence Index ${s.aa_index} · ${priceText(s)} · ${s.aa_time ?? '—'} min/任务），${un.boardName} 暂缺（${un.anchorNote}）`
        : `OR 新上架（第 ${s.rank} 位·${fmtFresh(s.fresh_days)}），AA 已 highlight 但 ${un.boardName} 暂缺（推测锚点 ${s.predecessor.key} 不在榜中）`;
      out.push(row);
      continue;
    }
    row.title = aaHl
      ? `AA 高效模型「${s.short_name}」（Intelligence Index ${s.aa_index} · ${priceText(s)} · ${s.aa_time ?? '—'} min/任务），${un.boardName} 暂缺；上一代疑似「${s.predecessor.key}」`
      : `OR 新上架（第 ${s.rank} 位·${fmtFresh(s.fresh_days)}），尚未上 ${un.boardName}；推测为${un.prevWord}「${s.predecessor.key}」的后续`;
    out.splice(out.indexOf(anchor), 0, row);
  }
  // 2) 纯免费型：按 OR 排名顺序（高位先）插到最顶部
  for (const f of [...(un.free ?? [])].reverse()) {
    out.unshift({
      cls: 'unbench-free',
      url: tmUrl(f),
      title: `OR 新上架第 ${f.rank} 位免费模型（${fmtFresh(f.fresh_days)}），${un.freeTail}`,
      html: tmCells({ ...f, subLine: (un.subLine ?? tmSubLine)(f) }, un.numCols),
    });
  }
  return out;
};

/**
 * 订阅榜表格行：按族分块（块间最强族在前、块内新一代在上），免费档置顶。
 * @param rows      全量行
 * @param survivors 主坯层集合（Contributor 不计入）
 * @param dealBadgeAlways 未实测的 Contributor 是否也给 🔪
 */
export const renderCallRows = ({ rows, survivors, link, dealBadgeAlways = false, extraCol = null }) => {
  const vnum = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true });
  const FREE = rows.filter((r) => r.free);
  const fams = new Map();
  for (const r of rows) {
    if (r.free) continue;
    if (!fams.has(r.family)) fams.set(r.family, []);
    fams.get(r.family).push(r);
  }
  const blocks = [...fams.values()].map((arr) => ({
    arr,
    key: arr.some((r) => r.index != null) ? Math.max(...arr.map((r) => r.index ?? -Infinity)) : -1e9 + (arr[0].requests_month ?? 0) / 1e9,
  }));
  blocks.sort((a, b) => b.key - a.key);
  // FREE 必须包成 {arr} —— blocks 里每项都是 {arr, key}，下面统一 b.arr.sort()。
  // 直接把裸数组塞进数组字面量会在渲染第一行时抛 undefined.sort，整表 0 行且控制台无提示。
  const ordered = [{ arr: FREE }, ...blocks].flatMap((b) =>
    b.arr.sort((x, y) =>
      (x.index == null ? 1 : 0) - (y.index == null ? 1 : 0) ||      // 有智力的先
      vnum(y.gen, x.gen) ||                                        // 新一代在上
      ((x.tier ?? 'off-peak') === (y.tier ?? 'off-peak') ? 0 :      // 同代：off-peak 在 peak 前
        (x.tier === 'peak' ? 1 : -1)) ||
      (x.index ?? 0) - (y.index ?? 0) ||                            // 同代：智力降序
      (y.requests_month ?? 0) - (x.requests_month ?? 0)));

  return ordered.map((r, i) => {
    const alive = survivors.has(r.model);
    const url = link[r.model] ?? link[r.model.replace(/\s*\((?:off-)?peak\)$/i, '')];
    // 「🔪 高性价比」＝ 在 Pareto 阶梯上（front），与代价轴那几张 tab 的 alive 完全同构。
    // 右上高性价比区（zone）故意不给徽标：它和阶梯高度重叠，单独标会把「落在区里但被支配」
    // 和「真在阶梯上」混为一谈，而这图恰恰要你看清这个差别。
    // 这两张表**没有 Tokens/s**，"能力被压制但更快"的 ⚡ 判据在这里没有意义，所以没有 ⚡。
    // Contributor 例外：🔪（它两轴都是全场最好，只因为不计入主阶梯才拿不到 front）+ 贡献数据。
    // ⚠️ 未实测的 Contributor 给不给 🔪 由 dealBadgeAlways 决定：CommandCode 给（两轴都是官方
    // 实测最好值）；OpenCode Go 不给——那张表的智力来自 AA，Muse Spark Contributor 连 AA 都没评分，
    // 此时挂 🔪 就是拿未证实的性价比做推荐。
    const pending = r.index == null;
    const deal = r.contributor && (dealBadgeAlways === true || !pending);
    const good = alive || deal;
    const bits = [];
    // 订阅两榜**不打「⬜ 未实测」徽标**：
    //   这里的「没分」只表示「AA 没给这个模型智力分」（模型照样在榜、次数照样有），
    //   和 OR Top 20 里那种「整榜都没收录」的模型是两回事——同一个词两套含义最容易看错。
    //   智力列留「—」就够了，读者看得到「没分」，不用再贴一个会误导的标签。
    // 免费档同理：只标「🆓 免费」，不叠加别的徽标（「未评分」和「不要钱」是两件事）。
    if (r.free) bits.push(' <span class="tag tag-free">🆓 免费</span>');
    else if (alive) bits.push(' <span class="tag">🔪 高性价比</span>');
    if (deal) bits.push(' <span class="tag">🔪 高性价比</span><span class="tag">贡献数据</span>');
    // 未实测的 Contributor：只标"这价是拿数据换的"这个**可核对**的事实（灰徽标），
    // 不标 🔪 —— 没有智力分时"高性价比"是没被证实的结论。
    if (r.contributor && pending) bits.push(' <span class="tag tag-warn2">数据换折扣</span>');
    return {
      cls: r.free ? 'free' : (good ? 'alive' : ''),
      frontier: alive,
      title: r.contributor ? '数据换折扣档（用提示词/补全换折扣价）· 不计入 Pareto 阶梯' : '',
      url,
      html: `<td>${i + 1}</td><td class="model">${good ? '🔪 ' : ''}${orA(r.model, url)}${bits.join('')}</td>`
        + `<td class="num">${pending ? '—' : r.index}</td>`
        + `<td class="num">${r.free ? '不限量' : fmtReq(r.requests_month)}</td>`
        + (extraCol ? `<td class="num dim">${extraCol(r)}</td>` : ''),
    };
  });
};
