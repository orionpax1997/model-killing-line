// join.mjs — 数据后处理：把「OpenRouter Top Weekly 用量」与「各榜覆盖了谁」做交叉
//
// 这不是一个源，所以不在 feeds/ 里：feeds/ 描述单个源的口径，这里描述**源之间**的关系。
// 输入是候选池（feeds/openrouter.mjs → or-data.json）+ 所有声明了 coverage 的榜
// （aa / vc / tb），输出 top-missing.json，给 build.mjs 往表里插「OR 上有、榜上还没有」的行。
//
// 用 pool: true 标记的那份数据当候选池；本文件不认识任何具体榜单的名字、链接规则、
// 归一化方式——「有没有这个模型」由各 feed 的 coverage.index() 回答，「上一代」猜测由
// lib/succession.mjs 做，「这条模型在 AA 上什么水平」由 AA 的 signal 回答。
//
// 三类结论（喂给表格的两种占位行）：
//
//   successors[] — 榜上还没有，但能猜到它的「上一代」在哪张榜上 → 黄色行，挂在锚点正上方。
//     来源二：
//       a) 池模型：OR Top 里在用，但某张榜没它 → 找那张榜上的上一代当锚点；
//       b) 信号：AA 的 🔪 前沿 / ⚡ 高效说"值得试"，某张榜没它 → 插一条，锚点同样按上一代猜。
//       （b 不要求模型在 OR Top 里出现：OR 只反映用量，不反映能力。）
//   free[]      — 池模型、榜上没有、猜不到上一代、但免费 → 青色行，置顶（免费本身就是信息）。
//   skipped[]   — 以上都不是（不渲染，只在日志里报，便于人工看是不是漏了 strip 规则）。
//     注意：skipped 是「**已经上了别的榜**，但缺的那张榜上找不到可用锚点」——
//     不是「哪张榜都没上」。所以每条都带上 `stillOn`（已上哪几张）+ `missingOn`（缺哪几张），
//     否则日志里的 "no pred, not free" 容易被读成后者。
//
// 多榜同时缺同一个模型时只补 lagRank 最小的那张（vc 1 → aa 2 → tb 3）：
// 同一个 OR 模型在三张表里各插一遍，读者得到的是三倍噪音。
//
// 用法: node scripts/join.mjs [--top N] [--out <path>] [--optional]
//   --optional：没有 or-data.json 时安静跳过（all.mjs 用），而不是报错。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { argv, outputDir, outputPath, runCmd } from './lib/net-fetch.mjs';
import { normalizeSlug } from './lib/openrouter.mjs';
import { canonKey, canonVariants } from './lib/canon.mjs';
import { ancestorCandidates } from './lib/succession.mjs';
import { FEEDS, CHART_FEEDS, byId } from './feeds/index.mjs';

const DIR = outputDir();
const TOP = argv('--top') == null ? 20 : +argv('--top');
const OUT = outputPath(DIR, 'top-missing.json');
const OPTIONAL = process.argv.includes('--optional');

// ---- 候选池 ----
const poolFeed = FEEDS.find((f) => f.pool);
if (!poolFeed) throw new Error('没有 pool: true 的 feed — join 需要一份候选池（见 feeds/openrouter.mjs）');
const POOL_PATH = path.join(DIR, poolFeed.files.data);
if (!existsSync(POOL_PATH)) {
  if (OPTIONAL) {
    console.log(`join: ${poolFeed.files.data} 未找到，跳过（${runCmd('fetch.mjs', poolFeed.id)} 可启用）`);
    process.exit(0);
  }
  throw new Error(`missing ${POOL_PATH} — 先跑 ${runCmd('fetch.mjs', poolFeed.id)}`);
}
const poolRows = JSON.parse(readFileSync(POOL_PATH, 'utf8'));

// ---- 参与交叉的榜：有 coverage、有数据文件；顺序 = lagRank（谁最该补谁在前）----
const boards = CHART_FEEDS
  .filter((f) => f.coverage)
  .sort((a, b) => (a.lagRank ?? 99) - (b.lagRank ?? 99))
  .map((feed) => {
    const p = path.join(DIR, feed.files.data);
    if (!existsSync(p)) {
      if (!feed.optional) throw new Error(`missing ${p} — 先跑 ${runCmd('fetch.mjs', feed.id)}`);
      console.log(`join: ${feed.files.data} 未找到，交叉时跳过「${feed.tab}」`);
      return null;
    }
    const rows = feed.rowsOf(JSON.parse(readFileSync(p, 'utf8')));
    // 覆盖索引用**全量行**（榜单测过就算有，哪怕分数低到不显示）；
    // 信号（highlight）用**显示行**（前沿/高效只该报值得试的模型，低分行不该被当成信号）。
    const shown = feed.display ? rows.filter(feed.display) : rows;
    return { id: feed.id, feed, rows, shown, index: feed.coverage.index(rows) };
  })
  .filter(Boolean);
if (!boards.length) throw new Error('没有任何榜参与交叉 — join 无从判断"谁缺什么"');

/**
 * 一个模型在各榜上的候选键：**slug 空间 + canon 空间**两套都试。
 *   slug 空间 —— OR 的 slug（`hy4-flash`）、AA 的 normalizeSlug（`tencent-hy4`）；
 *   canon 空间 —— lib/canon.mjs 的规范名（去 effort 括号 / 品牌前缀 / 改名别名）。
 * 两套都登记在 coverage.index 里，所以查一个名字等于查两遍，命中任一即算"这张榜有它"。
 */
const keysOf = (name, slug) => [...new Set([slug, ...canonVariants(name)].filter(Boolean))];

const covers = (b, name, slug) => keysOf(name, slug).some((k) => b.index.has(k));
/** 在某张榜（或按 lagRank 顺序在全部榜上）找候选键对应的行 */
const findOn = (b, name, slug) => {
  for (const k of keysOf(name, slug)) {
    const row = b.index.get(k);
    if (row) return row;
  }
  return null;
};

/**
 * 猜锚点：候选键 → 榜上真实存在的上一代。
 * only 限制只在某张榜上找（避免"三个榜都没这个模型"时锚点落到不相干的榜上）。
 */
const findPredecessor = (key, only) => {
  for (const cand of ancestorCandidates(key)) {
    if (cand === key) continue;
    for (const b of boards) {
      if (only && b.id !== only) continue;
      const row = findOn(b, cand, cand);
      if (row) return { board: b.id, key: b.feed.coverage.labelOf(row) };
    }
  }
  return null;
};

// 同一「榜 + canon」只留一条（同一模型的多个 effort / 别名变体不该插好几行）。
const claimed = new Map(boards.map((b) => [b.id, new Set()]));
const claim = (boardId, canon) => {
  const set = claimed.get(boardId);
  if (!set || set.has(canon)) return false;
  set.add(canon);
  return true;
};

const successors = [];
const free = [];
const skipped = [];

// ---- ① 池模型：在用但还没上某张榜 ----
const seenSlug = new Set();
for (const r of poolRows.slice(0, TOP)) {
  if (seenSlug.has(r.slug)) continue;      // 同一 slug 的多个营销别名只算一个模型
  seenSlug.add(r.slug);
  const missing = boards.filter((b) => !covers(b, r.short_name, r.slug));
  if (!missing.length) continue;           // 榜上都有 → 无需提示
  // 只补"最该补"的那张；全榜都缺时锚点可在任意榜上找（那张榜自己也没有这个模型）。
  const target = missing[0];
  const pred = missing.length === boards.length ? findPredecessor(r.slug) : findPredecessor(r.slug, target.id);
  const entry = poolFeed.entryOf(r);
  if (pred) {
    if (!claim(pred.board, normalizeSlug(r.short_name))) continue;
    successors.push({ ...entry, predecessor: pred });
  } else if (r.is_free) {
    free.push(entry);
  } else {
    // 记下「已上哪几张 / 还缺哪几张」：这条模型往往只缺一张榜（典型是 science 收录最窄），
    // 日志里只写 "no pred" 会让人以为它哪张榜都没上。
    skipped.push({
      ...entry,
      stillOn: boards.filter((b) => !missing.includes(b)).map((b) => b.id),
      missingOn: missing.map((b) => b.id),
    });
  }
}

// ---- ② 信号：某榜说"这模型值得试"，别的榜还没测 ----
for (const b of boards) {
  for (const sig of boards) {
    if (sig.feed === b.feed || !sig.feed.signal) continue;
    for (const a of sig.feed.highlight(sig.shown)) {
      if (covers(b, a.model, a.canon)) continue;
      if (!claim(b.id, a.canon)) continue;
      const orMatch = poolRows.find((r) => canonKey(r.short_name) === canonKey(a.model));
      // 信号源自己知道"这条在榜单上什么水平"，池里有的字段（排名 / 用量 / 价格）由池补。
      const entry = {
        ...(orMatch ? poolFeed.entryOf(orMatch) : { rank: null, or_key: a.canon, fresh_days: null }),
        ...sig.feed.signal.entry(a, sig.shown),
        predecessor: { board: b.id, key: findPredecessor(a.canon, b.id)?.key ?? a.canon, via: 'aa-highlight-no-or' },
      };
      successors.push(entry);
    }
  }
}

writeFileSync(OUT, JSON.stringify({ successors, free, skipped, top: TOP, or_count: poolRows.length }, null, 1) + '\n');

const boardName = (id) => boards.find((b) => b.id === id)?.feed.boardName ?? id;
console.log(`or top${TOP}: ${poolRows.slice(0, TOP).length} | successors: ${successors.length} | free: ${free.length} | skipped: ${skipped.length}  → ${OUT}`);
for (const s of successors) {
  const tag = s.predecessor.via ? 'AA highlight' : `${boardName(s.predecessor.board)} 缺`;
  console.log(`  🆕 ${s.short_name} → ${s.predecessor.board}:${s.predecessor.key}  (${tag})`);
}
for (const f of free) console.log(`  🆓 ${f.short_name} (${f.fresh_days == null ? '上架未知' : f.fresh_days + ' 天前'})`);
for (const s of skipped) {
  const where = (s.stillOn ?? []).join('/');
  const lack = (s.missingOn ?? []).join('/');
  console.log(`  ⚠️  不画 unbench 行: ${s.short_name}${where ? `（已上 ${where}` : ''}${lack ? `，缺 ${lack}` : ''}${where ? '）' : ''}——所缺的榜上没有可当锚点的上一代`);
}
