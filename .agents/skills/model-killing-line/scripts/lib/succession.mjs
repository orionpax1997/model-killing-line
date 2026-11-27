// lib/succession.mjs — 「上一代」猜名启发式（纯函数，不认识任何榜单）
//
// 用途：一个新模型没上某张榜时，猜它的上一代叫什么，好把「待更新」行挂到上一代旁边，
// 读者一眼能看出"这是那条线的后续"。这是猜测，不是事实——命中与否只影响插入位置。
//
// 只做字符串操作，输入是 OR 的 slug（`muse-spark-1.3-contributor`）或归一化后的
// canon（`deepseek-v4-flash-0731`），输出是「候选上一代」列表，按可信度从高到低：
//
//   1. 原样（调用方自己跳过，留着方便阅读）
//   2. 剥嵌入的 .N 小版本        claude-fable-5.1 → claude-fable-5
//   3. 剥末尾日期 / 纯数字尾巴    deepseek-v4-flash-0731 → deepseek-v4-flash
//   4. 递归剥常见后缀（最多 2 层）muse-spark-1.3-contributor → muse-spark-1.3
//   5. 末位代数 -1               hy4 → hy3（对上面每个候选都试一遍）
//
// 已知的不完美：`ling-3.0-flash` 与 `ling-3.0-flash-fin` 是不同模型，但 strip 只认后缀
// 列表，所以后者会被当成前者的变体。命中与否由调用方拿候选去榜上查，查不到就当没有。

const TRAILING_TOKENS = [
  'contributor', 'preview', 'free', 'exp', 'vision', 'lite', 'next', 'plus',
  'flash', 'fast', 'pro', 'max', 'medium', 'high', 'low', 'xhigh',
  'instruct', 'chat', 'it',
];

/** slug → 候选上一代键列表（含原样；顺序 = 可信度降序） */
export const ancestorCandidates = (slug) => {
  const out = new Set([slug]);
  // 1. 剥嵌入的 .N（v4.1 → v4）
  out.add(slug.replace(/\.\d+/g, ''));
  // 2. 剥末尾的日期尾巴 / 纯数字 / N.N
  out.add(slug.replace(/-\d{4,}$/, ''));
  out.add(slug.replace(/-\d+$/, ''));
  out.add(slug.replace(/-\d+\.\d+$/, ''));
  // 3. 逐个剥常见后缀（递归最多 2 层：-contributor -preview 这种叠着写）
  let cur = slug;
  for (let depth = 0; depth < 2; depth++) {
    let matched = false;
    for (const tok of TRAILING_TOKENS) {
      if (cur.endsWith('-' + tok)) {
        cur = cur.slice(0, -(tok.length + 1));
        out.add(cur);
        matched = true;
        break;
      }
    }
    if (!matched) break;
  }
  // 4. 末位代数 -1（hy4 → hy3；也作用于上面每个剥过的候选）
  for (const c of [...out]) {
    const m = c.match(/^(.*?)(\d+)$/);
    if (m) {
      const num = parseInt(m[2], 10);
      if (num > 0) out.add(m[1] + (num - 1));
    }
  }
  return [...out];
};
