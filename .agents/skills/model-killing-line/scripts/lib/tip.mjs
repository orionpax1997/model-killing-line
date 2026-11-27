// lib/tip.mjs — 图表 tooltip 的卡片骨架（页面侧与 Node 侧同一套签名）
//
// tooltip 内容是"某一行的 dataset → 一张卡片"，属于各源自己的口径（哪几行硬数据），
// 但卡片结构（logo + 名字 + 徽标 + N 行）各图完全一样：tipCard(m, logo, tags, rows)。
//   m    = SVG 元素上的 data-* 集合（页面里是 dataset，**所有值都是字符串**）
//   logo = 内联 data URI 或 null
//
// ⚠️ PAGE_TIP_HELPERS 导出的是**页面源码字符串**：build 内联进 <script>，
// 各 feeds/<id>.mjs 的 `tip()` 也就只能调用这些全局名（不能 import 别的东西）。
// 这样"tooltip 里的徽标"与"图上的 data-*"仍写在同一个 feed 文件里。
const US = (v) => '$' + (+v).toFixed(2);
const NUM = (v) => (+v).toLocaleString();
const BADGE = (text, bg) => `<span class="tip-effort" style="background:${bg}">${text}</span>`;

export const tipCard = (m, logo, tags, rows) =>
  `<div class="tip-head">${logo ? `<img class="tip-logo" src="${logo}" alt="">` : ''}`
  + `<span><span class="tip-name">${m.model}</span>${tags.join('')}</span></div>\n    `
  + rows.filter(Boolean).map((r) => `<div class="tip-row">${r}</div>`).join('\n    ');

const tipBadge = BADGE;
export const TIP_FAST = BADGE('⚡高效', '#1971c2');
export const TIP_FRONT = BADGE('🔪 高性价比', '#2f9e44');
export const TIP_CONTRIB = BADGE('贡献数据', '#c98415');
export const TIP_PEAK = BADGE('peak 时段', '#8a8a8a');

// ---- 内联到页面的那一份（与上面逐字对应，只是不能再 import）----
export const PAGE_TIP_HELPERS = [
  `const usd = ${US.toString()};`,
  `const num = ${NUM.toString()};`,
  `const tipBadge = ${BADGE.toString()};`,
  `const TIP_FAST = tipBadge('⚡高效', '#1971c2');`,
  `const TIP_FRONT = tipBadge('🔪 高性价比', '#2f9e44');`,
  `const TIP_CONTRIB = tipBadge('贡献数据', '#c98415');`,
  `const TIP_PEAK = tipBadge('peak 时段', '#8a8a8a');`,
  `const tipCard = ${tipCard.toString()};`,
].join('\n');
