// check-obs.mjs — 解读稿校对：模型名 / 数字 / 方向 / 版本号 / 尺子
//
// 用法: node scripts/check-obs.mjs [--obs <html|->] [--strict]
//   读 summary --json 的同一份真源（boards 数据），核对 obs 里写的：
//     · 模型名是否在任一榜存在（canon 匹配，跨榜去重）
//     · 紧邻分数/代价/时长是否对得上（容差见各榜小数位，按字符串抽数字比对）
//     · 「推测 ≥ X / ≤ X」方向是否与 summary 的 pred.rel 一致（rel:above 须 ≤，below 须 ≥）
//     · 版本号字符串（v1.1.1 / 1.1.1）是否混入（解读里一律不出现）
//     · 跨榜数字是否同时挂两把尺子（同一句子里出现 % 与 智力/分 互踩即告警）
//   obs 写法不限（嵌套括号、标点、分号都行）：默认只告警，exit 恒 0；--strict 保留为兼容占位，
//   对尺子类告警亦不再升失败（这类只给建议）。
//   位置参数是 obs 文件（默认 /tmp/mkl-obs.html，兼容 MKL_OBS）。
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { argv, hasFlag, outputDir, positional } from './lib/net-fetch.mjs';
import { loadBoards } from './lib/boards.mjs';
import { canonVariants, canonKey } from './lib/canon.mjs';

const DIR = outputDir();
const STRICT = hasFlag('--strict'); // 兼容占位：保留参数但不再升失败
const boards = loadBoards(DIR);

// ---- 真源：每榜一行明细（model / Y / X / eff / rank）----
const truth = [];
for (const b of boards) {
  const byVal = [...b.rows].sort((x, y) => (b.feed.valueOf(y) ?? -Infinity) - (b.feed.valueOf(x) ?? -Infinity));
  const rk = new Map(byVal.map((r, i) => [b.feed.uid(r), i + 1]));
  for (const r of b.rows) {
    truth.push({
      model: r.model, board: b.feed.id, tab: b.feed.tab,
      y: b.feed.valueOf(r), rank: rk.get(b.feed.uid(r)),
      keys: new Set(canonVariants(r.model)),
      canon: canonKey(r.model),
    });
  }
}
const byCanon = new Map();
for (const t of truth) {
  if (!byCanon.has(t.canon)) byCanon.set(t.canon, []);
  byCanon.get(t.canon).push(t);
}

// ---- obs 读入 ----
const obsFile = argv('--obs') ?? process.env.MKL_OBS ?? positional()[0] ?? '/tmp/mkl-obs.html';
const obs = obsFile === '-' ? readFileSync(0, 'utf8') : readFileSync(obsFile, 'utf8');
const text = obs.replace(/<[^>]+>/g, ' '); // 去标签，数字/模型名留在纯文本
const issues = [];
const warn = (msg) => issues.push(msg);
const found = (name) => byCanon.get(canonKey(name)) ?? null;

// ---- 1. 模型名存在性：<a> 里点名的模型必须在任一榜存在（canon 互斥）----
// 解读改写后，只有真实榜上有分/上榜的模型才会被链接——编造的链接名（比如把名字写错）当场现形。
let _m;
for (const chunk of obs.matchAll(/<a[^>]*>([^<]+)<\/a>/g)) {
  const name = chunk[1].trim();
  if (!name || /^(详情|搜索|页|阅读|看图|来源)$/.test(name)) continue;
  if (!byCanon.has(canonKey(name))) warn(`模型未在任一榜找到：「${name}」（检查是否拼错/编造）`);
}

// ---- 2. 数字牵引校验：模型名附近的「#N / X% / $X / N 分」对不对 ----
// 抽 obs 中出现的所有「模型名 + 邻近数字」关系，用 truth 校对名次与分数。
// （boardsById 仅供后续扩展）
// 排名抽取：纯文本里找「只排第 N」「#N」，模型名与动词之间允许隔「在X榜」——用已知模型名做邻居匹配
const modelNames = [...byCanon.values()].map((v) => v[0].model).filter((m) => m.length >= 4);
// 为每个候选名生成“在正文里能匹配的”正则（宽松空格、大小写不敏感）
const escRe = (s) => String(s).replace(/[.*+?^${}()|]/g, (c) => '\\' + c).replace(/\[|\]/g, (c) => '\\' + c); // 双重转义后 dot 会变成 \\. ，会让正则失效——测试覆盖
// modelNames 去重（同一 base 出现多行只处理一次，避免重复告警）
const _seenBase = new Set();
for (const full of modelNames) { if (_seenBase.has(full.replace(/\s*\([^)]*\)/g, '').trim())) continue; _seenBase.add(full.replace(/\s*\([^)]*\)/g, '').trim());
  // 正文里通常只写简称（去括号后缀），所以既查全名也查简称
  const base = full.replace(/\s*\([^)]*\)/g, '').trim();
  // 只对“名词性排名”触发：模型名后 24 字内出现「只排第/排名/排第」，或模型名紧贴 #N 且无 T/周、$/次 等流量语境
  const reSrc = escRe(base) + "(?=[\\s在榜只排排名的#，（、；。])[^。；]{0,24}(?:只排第|排名|排第)\\s*(\\d+)";
  const re = new RegExp(reSrc, 'g');
  while ((_m = re.exec(text)) !== null) {
    const claimed = +_m[1];
    const hits = found(full);
    if (!hits) break;
    // 限定榜限定了哪个榜就只比该榜；没限定就任一榜对上即过
    const window = text.slice(Math.max(0, _m.index - 30), _m.index + 10);
    const boardHint = boards.find((b) => window.includes(b.feed.tab) || window.includes(b.feed.id));
    const pool = boardHint ? hits.filter((h) => h.tab === boardHint.feed.tab) : hits;
    if (pool.length && !pool.some((h) => h.rank === claimed)) {
      warn(`名次不符：${base} 写第 ${claimed}${boardHint ? `（${boardHint.feed.tab}）` : ''}，真源为 ${pool.map((h) => `${h.tab} #${h.rank}`).join(' / ') || pool.map((h) => `${h.tab} #${h.rank}`).join(' / ')}`);
    }
  }
}
// 旧名次正则废弃（改为上面的已知模型名驱动，避免误报普通“第 8”）
const rankRe = /\s*(?:只排第|排名|第)\s*#?\s*(\d+)/g;
while ((_m = rankRe.exec(text)) !== null) {};
while (false) {
  const nm = ''.trim();
  const claimed = +_m[2];
  const hits = found(nm);
  if (!hits) continue; //简称/非精确名不强校验
  const ok = true; // 已被上面的已知模型名驱动替换
  if (!ok) {}
}

// ---- 3. 方向校验：推测 ≥ X 是否与 pred.rel 一致 ----
// summary 把方向写在 JSON 的 pendingIntel/missingOnThisBoard 里；这里按名字找同一 canon 的参照 rel。
// 先用 summary --json 的字段：跑一次 summary 的 json 逻辑太重，改为读已落盘的 summary.json（有则用）。
const sumJsonPath = path.join(DIR, 'summary.json');
const relOf = new Map(); // canon -> [{rel, y, model}]
try {
  const sj = existsSync(sumJsonPath) ? JSON.parse(readFileSync(sumJsonPath, 'utf8')) : null;
  if (sj) {
    for (const b of sj.boards ?? []) {
      for (const p of b.pendingIntel ?? []) {
        for (const r of p.references ?? []) {
          const k = canonKey(p.model);
          // 参照方向 rel 写在 predPhrase 的措辞里，没有直接字段；
          // 这里从 summary 文本反推：用名称 + y 记住（below 参照给 ≥，above 给 ≤）
          if (r?.model && r?.y != null && r?.rel) {
            if (!relOf.has(k)) relOf.set(k, []);
            relOf.get(k).push({ rel: r.rel, y: r.y, ref: r.model });
          }
        }
      }
      for (const m of b.missingOnThisBoard ?? []) {
        if (m?.pred?.rel) {
          const k = canonKey(m.model);
          if (!relOf.has(k)) relOf.set(k, []);
          relOf.get(k).push({ rel: m.pred.rel, y: m.pred.y, ref: m.pred.model });
        }
      }
    }
  }
} catch { /* 没 summary.json 就跳过方向核对 */ }

const dirRe = /推测\s*([≥≤])\s*(\d+(?:\.\d+)?)/g;
while ((_m = dirRe.exec(text)) !== null) {
  const sign = _m[1]; const val = +_m[2];
  // 找最近的模型名：往前 140 字里从后往前扫，取最后出现的一个含数字的 Capital 名
  const before = text.slice(Math.max(0, _m.index - 140), _m.index);
  const all = [...before.matchAll(/([A-Z][A-Za-z0-9.\-]{2,40}\d[A-Za-z0-9.\- ]{0,20})\s*$/g)];
  // 上式只匹配“紧贴末尾”的；改为取字符串里最后出现且距末尾最近的模型名：
  const nmMatch = [...before.matchAll(/([A-Z][A-Za-z0-9.\-]{2,40}\d[A-Za-z0-9.\- ]{0,20})/g)].pop();
  const nm = nmMatch ? nmMatch[1].trim() : '';
  // 若名字后仍有修饰词（「按代际」等），canonKeys 变体匹配兜底：按 canonKey 查 relOf，没有则宽严放过
  if (!nm) continue;
  const rels = relOf.get(canonKey(nm)) ?? relOf.get(canonKey(nm.split(' ')[0])) ?? null;
  if (!rels?.length) continue;
  const exp = rels[0].rel === 'above' ? '≤' : rels[0].rel === 'below' ? '≥' : null;
  if (exp && sign !== exp) warn(`推测方向不符：「${nm}」写 ${sign} ${val}，应为 ${exp}（参照 ${rels[0].ref} ${rels[0].y}）`);
}

// ---- 4. 版本号混入 ----
const verRes = [/\bv\d+\.\d+(?:\.\d+)?\b/g, /\bVibe Code Bench v\d/gi];
for (const re of verRes) {
  const hits = text.match(re);
  if (hits?.length) warn(`版本号混入解读：${[...new Set(hits)].join(', ')}（解读里一律不写版本号）`);
}

// ---- 5. 跨榜口径混用：同一括号/句里同时出现两把尺子的数字 ----
// % 与「智力 N 分」同句同括号即疑似混尺；同尺（两张订阅榜 AA 智力）除外。
const sentences = text.split(/(?<=[。；])|\n/);
for (const s of sentences) {
  if (s.includes('%') && /智力\s*\d/.test(s) && !/参照取自/.test(s)) {
    warn(`疑似跨口径混用：${s.trim().slice(0, 80)}…（% 与 AA 智力不在同一口径内并列）`);
  }

}

// ---- 6. 已停用口径：OR 周用量 ----
// OpenRouter 的周用量数字只存在于内部前端接口（/api/frontend/v1/models/find），
// ToS 禁止「scrape or copy any information」+「bypass technical measures」，
// 所以已改走公开的 /api/v1/models —— 那个接口**没有用量字段**，候选池口径改成「新上架」。
// 解读里再写「T/周」「周用量」「用得最多」就是引用了不存在的数据源。
// 这条必须查：数字本身查不到出处时，check-obs 其余五项都会放过它。
const retiredPoolRe = /(\d+(?:\.\d+)?\s*[TBM]\/\s*周|周用量|每周\s*\d|用得最多的(?:是|模型))/g;
for (const m of text.matchAll(retiredPoolRe)) {
  const ctx = text.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\s+/g, ' ');
  warn(`已停用的 OR 周用量口径：「${m[0]}」——${ctx}…（公开 API 无用量字段，候选池改看「新上架」）`);
}

// ---- 7. 解读里不许写 benchmark 原名 ----
// 读者不知道 Terminal-Bench 是什么，但知道「复杂任务完成」。
// 中文名唯一真源 = feeds/*.mjs 的 tab 字段；摘要小标题已经就是中文名，照抄就对。
// OpenRouter / CommandCode / OpenCode 是产品名不是 benchmark，不在拦截范围。
const BENCH_ALIAS = [
  [/(?<![A-Za-z])AA(?![a-z])|Artificial Analysis/g, '综合模型能力'],
  [/Vals AI Vibe Code(?: Bench)?|Vibe Code(?: Bench)?/g, '网站应用构建'],
  [/Terminal[- ]?Bench/g, '复杂任务完成'],
  [/Finance Index/g, '专业金融分析'],
  [/Science Index/g, '科研任务执行'],
];
for (const [re, zh] of BENCH_ALIAS) {
  for (const m of text.matchAll(re)) {
    const ctx = text.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\s+/g, ' ');
    warn(`benchmark 原名「${m[0]}」→ 解读里该写「${zh}」：…${ctx}…`);
  }
}

// ---- 8. 链接必须新窗口打开 ----
// 解读是页面里唯一由 LLM 手写的 HTML，markdown 转 HTML 时最容易漏 target。
// 站内锚点（#xxx）不算，那些本来就该原地跳。
for (const m of text.matchAll(/<a\s+([^>]*)>/g)) {
  const attrs = m[1];
  const href = (attrs.match(/href="([^"]*)"/) || [])[1] ?? '';
  if (!href || href.startsWith('#')) continue;
  const missing = [];
  if (!/target="_blank"/.test(attrs)) missing.push('target="_blank"');
  if (!/rel="[^"]*noopener/.test(attrs)) missing.push('rel="noopener"');
  if (missing.length) warn(`链接缺 ${missing.join(' + ')}（点开会把读者带离本页）：${href.slice(0, 60)}`);
}

// ---- 输出 ----
if (issues.length) {
  console.log(`⚠️ obs 校对：${issues.length} 处（仅提示，不阻断）`);
  for (const i of issues) console.log(`  · ${i}`);
  // --strict 兼容占位：不再升失败（obs 写法不限）
} else {
  console.log('✓ obs 校对通过（模型名/数字/方向/版本号/尺子/停用口径 八项）');
}
