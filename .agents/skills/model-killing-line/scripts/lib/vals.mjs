// vals.mjs — Vals AI 榜单的 SSR 表格共用解析器（vc / tb / finance 三张榜）
//
// 三张榜是同一个站、同一套 <table>，只差一个可选列：
//   vc / tb          Rank | Model(<a href="/models/<org>_<slug>">) | Harness | Score | Cost / Test | Tokens / Test | Duration / Test   (7 格)
//   finance_index    Rank | Model(<a href="/models/<org>_<slug>">) | Accuracy | Cost / Test | Tokens / Test | Duration / Test      (6 格，**没有 Harness 列**)
// 列数决定布局（>=7 才有 Harness），别按榜名分支——同一张榜 Vals 随时会加减列。
// 原来两份脚本把这 60 行解析逻辑抄了两遍（连注释都一样），改一处必忘另一处。
// 这里只留**解析**，站点的差异（URL、版本探测、输出文件名）留在各自的 feed 里。

const stripTags = (s) =>
  s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#x27;/g, "'").trim();

/** '$13.20' → 13.20；'-' / '' → null */
const parseCost = (s) => {
  const m = stripTags(s).replace(/[$,]/g, '').match(/^([\d.]+)$/);
  return m ? +m[1] : null;
};

/** '28.27m' / '857.70k' / '1.16m' → 数字；'-' → null（页面单位：m=百万 token，k=千） */
const parseTokens = (s) => {
  const m = stripTags(s).match(/^([\d.]+)([km])?$/i);
  if (!m) return null;
  const mult = m[2]?.toLowerCase() === 'm' ? 1e6 : m[2]?.toLowerCase() === 'k' ? 1e3 : 1;
  return +(+(m[1]) * mult).toFixed(0);
};

/** '1h04m' / '49m21s' / '2h42m' → 秒；'-' → null */
const parseDuration = (s) => {
  const t = stripTags(s);
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || t === '') return null;
  const [h, mi, sec] = [+(m[1] ?? 0), +(m[2] ?? 0), +(m[3] ?? 0)];
  return h * 3600 + mi * 60 + sec;
};

/** 从整页 HTML 里切出 leaderboard 的 <table> 块 */
export const leaderboardTable = (html) => {
  const start = html.indexOf('<table aria-labelledby="benchmark-leaderboard-title">');
  if (start === -1) throw new Error('leaderboard <table> not found — page markup likely changed, re-inspect');
  return html.slice(start, html.indexOf('</table>', start) + '</table>'.length);
};

/** 逐 <tr> 解析成行（列序见文件头；>=7 格才当有 Harness 列） */
export const parseLeaderboardRows = (table) => {
  const rows = [];
  for (const rm of table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const tr = rm[1];
    if (!tr.includes('<td>')) continue; // 跳过表头行（全是 <th scope="col">）
    const cells = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => c[1]);
    if (cells.length < 6) continue;
    const hasHarness = cells.length >= 7;
    // 数字列整体右移一格（有 Harness 时）：所有取值都从这里走，免得改一处漏一处
    const at = (i) => cells[hasHarness ? i + 1 : i];
    const href = tr.match(/href="\/models\/([^"]+)"/)?.[1] ?? null;
    rows.push({
      rank: +stripTags(cells[0]),
      model: stripTags(cells[1]),
      harness: hasHarness ? stripTags(cells[2]) : null,
      score: +(stripTags(at(2)).replace('%', '')),
      cost: parseCost(at(3)),
      tokens: parseTokens(at(4)),
      tokens_disp: stripTags(at(4)),
      duration_sec: parseDuration(at(5)),
      duration_disp: stripTags(at(5)),
      org: href ? href.split('_')[0].toLowerCase() : null,
      slug: href ? href.split('_').slice(1).join('_') : null,
      url: href ? `https://www.vals.ai/models/${href}` : null,
    });
  }
  if (rows.length === 0) {
    throw new Error('no leaderboard rows parsed — page markup likely changed, re-inspect the <table> block');
  }
  return rows;
};

/** 页面顶部的 "Updated 10/29/2026" / "Updated 11/5/2026" 文案（月/日可能是一位） */
export const parseUpdated = (html) => html.match(/Updated\s+(\d{1,2}\/\d{1,2}\/\d{4})/)?.[1] ?? null;

/**
 * 一行一个模型：Vals 会把同一模型挂在不同 harness 下重复上榜，
 * 折叠成「该模型最好的一次 run」（score 最高，同分取更便宜）。
 * harness 不进任何展示面 —— 口径变了要重新想清楚再动。
 * 没有 Harness 列的表（finance_index）harness=null，所有行 runs=[null]，折叠是空操作。
 * 返回 { data（按 score 降序）, folded（跑过多个 harness 的模型） }
 */
export const foldByModel = (rows) => {
  const byModel = new Map();
  for (const r of rows) {
    const prev = byModel.get(r.model);
    if (!prev) {
      byModel.set(r.model, { ...r, runs: [r.harness] });
      continue;
    }
    prev.runs.push(r.harness);
    const better = r.score > prev.score || (r.score === prev.score && (r.cost ?? Infinity) < (prev.cost ?? Infinity));
    if (better) byModel.set(r.model, { ...r, runs: prev.runs });
  }
  const folded = [...byModel.values()].filter((r) => r.runs.length > 1);
  const data = [...byModel.values()].sort((a, b) => b.score - a.score);
  return { data, folded };
};
