// summary.mjs — 本轮摘要（写解读时对着它写，不用去翻日志）
//
// 用法: node scripts/summary.mjs [--json] [--out <file>] [--no-or] [<board> ...]
//
//   默认：人读文本，每张榜一段——阈值（人话）+ 🔪 前沿 + ⚡ 高效 + 高性价比区，
//   名单都带关键数值（代价 / 分数 / 时长 / 次数 / 智力来源）和 OpenRouter 链接；
//   订阅两榜另给「上一代参考」与「无 AA 智力分的同族参照」；
//   末尾给 OpenRouter 周流量榜与缺口（top-missing）。
//   位置参数可指定只输出某几张榜（`summary.mjs aa` / `summary.mjs vc tb`）：
//   全量摘要本轮实测 30KB+，单写一榜解读时没必要通读所有榜 + OR Top 30 行。
//   指定了位置参数时 OR Top / 缺口两段**默认不打**（那是跨榜的段，与单榜解读无关）；
//   真要就显式 --or。
//   --report：只装载页面展示的评测榜，供本期解读使用。
//   --json：同一份内容的机器可读版（写解读时按名字取数，不用再拼字符串）。
//   --compact：只出 🔪/⚡/区/三档/未实测/OR 段，压掉「其余行」全量罗列与 🧬 参照长表
//     （默认全量约 51KB，compact 约 1/3）。写解读用 compact，核对名次用 --rank 或 --json。
//   --rank <name>…：在所有榜里查这些模型名的名次+分/代价/时长（跨榜合并不重，canon 去重）。
//   --out <file>：文本版落盘一份（默认打到终端）。
//
// 集合（前沿 / 高效 / 区）全部来自各 feed 的 compute()——和图上、表格里是同一份，
// 所以摘要里的名单与页面上画的必然一致。字段含义问各 feed 的 summaryOf()，
// 本文件不含任何榜单知识。
//
// 三个曾经全靠人肉推导、最容易写错的结论，现在机器算：
//   · 「📌 三档候选」：解读契约要求成本 / 效率 / 能力三档全部取自 AA 榜。以前摘要只给 AA 的
//     全部行，⚡ 高效又常为 0，三档得从三十行里手挑还得自己核「既在前沿又在区里」。
//     现在先算判据（✅区内/⚠️掉出区、每美元得分、Time/Task 名次），再给每档 2–3 个候选点。
//     ⚠️ 只给判据不直接下结论：早先「成本优先」= 前沿绝对最低价，本轮就是 MiMo-V2.6-Flash
//     （$0.13/27 分、60.9 分钟全榜最慢、掉出区），作为推荐是错的。选谁是口味题，
//     给出候选 + 脚本默认即可，解读选、理由落在判据上。
//   · 「🧬 同族已实测参照」：契约要求未实测的模型写「按代际推测 ≥ 前代 X」，上一代自己也没分时
//     要拿同族已被实测的最近一代当参照。以前摘要的上一代列表只有「被清洗掉的旧代」，
//     智力一列常是 —，真正要的分不在那儿，得回 aa-data.json 手找。现在直接给参照模型 + 分。
//   · 「⬜ 未实测」清单：代价轴各榜的徽标 = 该榜没收录。以前得一榜一榜回手工挑，
//     现在直接拿各榜 coverage 索引（**全量行**，与 join.mjs 同口径：测过就算有，
//     与显示门槛无关）算出本榜缺的模型并点名来源榜 + 同族参照。
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { argv, hasFlag, outputDir, positional } from './lib/net-fetch.mjs';
import { REPORT_FEEDS } from './feeds/index.mjs';
import { loadBoards } from './lib/boards.mjs';
import { zoneLabel } from './lib/zones.mjs';
import { fmtReq } from './lib/chart-common.mjs';
import { ancestorCandidates } from './lib/succession.mjs';
import { canonKey, canonKeys, tierCompatible, canonVariants, tiersOf } from './lib/canon.mjs';

const DIR = outputDir();
const boards = loadBoards(DIR, hasFlag('--report') ? REPORT_FEEDS : undefined);
// 位置参数：只输出指定的榜（按 feed id 或 tab 名匹配）；不指定则全部。
// 全量摘要本轮实测 30KB+——写单榜解读时没必要通读所有榜。
// --rank <name>… 的名字会混进 positional；先抽走 --rank 及其名字，再算 PICKED
// （否则 "Claude Fable 5.2" 会被当成榜 id 去匹配，报「没有匹配的榜」）
const _argv = process.argv;
const RANK_ASK = (() => {
  const ri = _argv.indexOf('--rank');
  if (ri < 0) return [];
  const out = [];
  for (let j = ri + 1; j < _argv.length && !_argv[j].startsWith('-'); j++) out.push(_argv[j]);
  return out;
})();
const _CLEAN = process.argv.filter((_, i) => {
  const ri = _argv.indexOf('--rank');
  if (ri < 0) return true;
  return i === ri || i < ri + 1 || i > ri + RANK_ASK.length;
});
const _oldArgv = process.argv; process.argv = _CLEAN;
const PICKED = positional();
process.argv = _oldArgv;
const pickBoard = (b) => !PICKED.length
  || PICKED.some((p) => p === b.feed.id || p === b.feed.tab || p === b.feed.domId);
const shownBoards = boards.filter(pickBoard);
if (PICKED.length && !shownBoards.length) {
  console.error(`没有匹配的榜：${PICKED.join(' ')} — 可用: ${boards.map((b) => b.feed.id).join(' ')}`);
  process.exit(1);
}
// OR Top Weekly / 缺口段是**跨榜**的：指定了榜就默认不打（否则单写一榜解读时
// 会平白多读 30 行流量表），要就显式 --or。--no-or 可显式关掉（全量模式下也用）。
const SHOW_OR = hasFlag('--no-or') ? false : (hasFlag('--or') || !PICKED.length);
const COMPACT = hasFlag('--compact');

/** meta sidecar（行数 / 版本 / updated）——有就读，没有就从数据文件里能拿到的字段拿 */
const metaOf = (feed, raw) => {
  const p = feed.files.meta ? path.join(DIR, feed.files.meta) : null;
  if (p && existsSync(p)) {
    try { return JSON.parse(readFileSync(p, 'utf8')); } catch { /* 读不动就当没有 */ }
  }
  return { version: raw?.version ?? null, updated: raw?.updated ?? null, raw_rows: raw?.catalog_size ?? null };
};

const pad = (s, n) => String(s).padEnd(n);

/** 行 → 一行文本（口径问 feed 的 summaryOf）。rankOf 可选，传了就在榜名后带 #名次。
 *  compact 时不逐行重复 URL（同一模型在前沿/效率/区里出现 3 次，URL 写 3 次是纯浪费）。 */
const rowLine = (feed, links, r, rankOf) => {
  const d = feed.summaryOf ? feed.summaryOf(r) : {};
  const bits = [d.x, d.y, d.eff, d.note].filter(Boolean);
  const rankTxt = rankOf?.get(feed.uid(r)) != null ? ` #${rankOf.get(feed.uid(r))}` : '';
  const url = COMPACT ? '' : ` ${links[feed.uid(r)] ?? ''}`;
  return `  ${r.model + rankTxt} · ${bits.join(' · ')}${url}`;
};

const out = [];
const push = (s = '') => out.push(s);

// ---- 同族参照（写「按代际推测 ≥ 前代 X」用）----
// 未实测的模型要拿「同族已被实测的最近一代」当参照，契约里写死了这件事，
// 但数据侧没人算：feed 的 superseded 只记「被清洗掉的旧代」，智力常是 —。
// 这里用 lib/succession.mjs 的祖先候选去已实测行里查（纯字符串启发式，不含榜单知识）。
//
// ⚠ 三个踩过的坑：
//   1. ancestorCandidates 吃的是**带连字符的 slug**（它按 '-' 剥后缀、按结尾数字减一代）。
//      先把它 canon 成无符号字符串再传进去，所有 '-' 都没了 → 一条候选都对不上，
//      预览里 33 个未实测模型全报「无同族参照」。所以先转 slug 再传。
//   2. 参照必须是**同一种尺子**：拿「复杂任务榜的 6.06% 通过率」去支撑「按代际推测 ≥ 35 智力」
//      是错的口径混用（就是 SKILL.md 反复强调的那件事）。所以优先在本榜（同一把尺）里找，
//      本榜找不到再去 AA（AA 是智力指数，与订阅两榜同尺），其余榜一律不拿来当“智力”参照。
/** 每张榜自己的 links 表（uid → url）。
 *  跨榜取参照模型时必须用**它自己那张榜**的表——拿当前榜的表去查另一个榜的模型，
 *  同名不同表的 URL 可能不一样（比如 AA 的 "Tencent Hy4" 与 Vals 的 "Hy4"）。 */
const linksByFeed = new Map(boards.map((b) => [b.feed.id, b.links ?? {}]));

/** 任意一行 → 链接：榜内表优先，表里没有就让 feed 自己算（linksOf 与页面上是同一份实现）。 */
const linkOfRow = (f, r, fallback) => {
  const fromTable = linksByFeed.get(f.id)?.[f.uid(r)];
  if (fromTable) return fromTable;
  try { return f.linksOf?.([r])?.[f.uid(r)] ?? fallback ?? null; } catch { return fallback ?? null; }
};

const slugify = (s) => String(s).toLowerCase()
  .replace(/\s*\([^)]*\)/g, '')      // 剥 (Max) / (off-peak) 这类变体后缀
  .replace(/[^a-z0-9.]+/g, '-')       // 空格/下划线 → '-'，其余符号干掉
  .replace(/^-+|-+$/g, '')
  .replace(/-+/g, '-');

/** 每张榜建一张 canon → 行（只收有 Y 值 = 已被实测的行），用于同族参照。
 *  键用 lib/canon.mjs 的 canonKeys（自己的规范键 + 剥品牌前缀），别把别名目标也登进去；
 *  这样 'Tencent Hy4'、'Hy4'、'DeepSeek V4.1 Flash (latest)' 能互相找到。 */
const refIndexes = boards.map((b) => {
  const m = new Map();
  for (const r of b.rows) {
    if (b.feed.valueOf(r) == null) continue;
    for (const k of canonKeys(r.model)) {
      const cur = m.get(k);
      if (!cur || b.feed.valueOf(r) > b.feed.valueOf(cur)) m.set(k, r);
    }
  }
  return { feed: b.feed, m };
});

/** 这把尺子的名字（写进参照行，提醒解读别跨口径比较） */
const scaleOf = (feed) => (feed.zone?.reqMin != null ? 'AA 智力' : feed.tab);

/**
 * 'Kimi K3.1 Pro' → { stem: 'kimik', ver: '3.1' }；没有版本号的 ver=null
 *
 * 族键 = **首个数字之前的部分**（去掉非字母数字）。不要用「数字之前 + 数字之后的后缀」拼接：
 * 'kimi-k3' 会得到 'kimi-k'、'kimi-k3.1-pro' 会得到 'kimi-k-pro'，两代永远对不上
 * （这正是第一版参照全空的原因之一）。取前缀 'kimik' 后 3 与 3.1 就同族了。
 * 族键粗一点无所谓：第二轮只是兜底，候选还要按版本号距离挑最近的。
 */
const stemOf = (model) => {
  const slug = slugify(model);
  const m = slug.match(/^(.*?)(\d+(?:\.\d+)*)/);
  if (!m) return { stem: slug.replace(/[^a-z0-9]/g, ''), ver: null };
  return { stem: m[1].replace(/[^a-z0-9]/g, ''), ver: m[2] };
};

/**
 * 档次词元 / 档次可比性：与 lib/canon.mjs 共用同一份（families.mjs 的代际过滤也用它，
 * 避免「一个档的模型支配另一个档的模型」）。
 */
const vcmp = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

/**
 * 参照模型的**方向**：解读里要写「推测 ≥ X」还是「推测 ≤ X」。
 *
 * 以前一律写 `≥`，于是「GPT-6.1 Sol 的参照是 GPT-6.2 Sol（后代）57 分」
 * 被写成「按代际推测 ≥ 57」——6.1 不可能 ≥ 6.2，方向反了。
 * rel:'above' = 参照模型比目标新/强 → 目标推测 ≤ X；rel:'below' = 更旧/更弱 → 推测 ≥ X。
 * rel:'na'   = 档次不同（两个名字的档次词元集合不等），分**不能**当上下界用。
 */
const dirOf = (model, refModel, via) => {
  // 档次词元不同集 → 不同档（`Gemini 3.5 Flash` vs `Gemini 3.5 Flash Lite`、
  // `Kimi K2.6` vs `Kimi K3.1 Pro`）：同代但降配/增配，分数方向无法从一个推出另一个。
  // tierCompatible 只保证“可以拿来比”，**不**保证同档；代际推测要的是同档。
  const tierKey = (m) => tiersOf(m).slice().sort().join('|');
  if (tierKey(model) !== tierKey(refModel)) return { via: '同族不同档', rel: 'na' };
  const self = stemOf(model).ver;
  const other = stemOf(refModel).ver;
  // 有版本号就按版本号比（比 via 的措辞可靠：via 是启发式猜的，版本号是名字里写着的）；
  // 没版本号时退回 via 的语义——能走到这里的「上一代」都是 ancestorCandidates 剥版本号得来的。
  let rel;
  if (self != null && other != null && vcmp(self, other) !== 0) {
    rel = vcmp(other, self) > 0 ? 'above' : 'below';
  } else if (self != null && other != null) {
    // 版本号相同、只是构建号不同（`Ling 3.1 Flash` vs `Ling 3.1 Flash 1019`）：
    // 同一代的两次评测快照，新构建不一定更高（也可能只是在跑回归）。不编方向。
    return { via: '同代不同构建', rel: 'na' };
  } else {
    rel = /代$|后代/.test(via) && !/前代/.test(via) ? 'above' : 'below';
  }
  return { via, rel };
};

/**
 * 一个未实测的模型 → 参考模型列表 [{ model, y, board, url, scale, via }]（最多 2 个）
 * 两轮查找，顺序即可信度：
 *   1. 真·上一代（lib/succession.mjs 的 ancestorCandidates）——最准，能命中 hy4 → hy3。
 *   2. 同族主干 + 版本距离最近——兜住「上一代自己也没实测」：
 *      Kimi K3 的上一代 K2 不在 AA，但同族已实测的 Kimi K3.1 Pro（后一代）在。
 * 只在同屏子里找：先本榜（同一把尺）→ 再 AA（智力，与订阅两榜同尺）；
 * 其余代价轴榜（通过率）不拿来当"智力参照"——那是口径混用。
 */
const referencesFor = (feed, model, links) => {
  const selfSlug = slugify(model);
  const selfKey = selfSlug.replace(/[^a-z0-9]/g, '');
  const order = [feed, ...refIndexes.map((x) => x.feed).filter((f) => f.id !== feed.id && scaleOf(f) === 'AA 智力')];
  const seen = new Set();
  const found = [];
  const linkOf = (f, r) => linkOfRow(f, r, links?.[f.uid(r)]);

  // 轮 1：真·上一代
  const ancKeys = ancestorCandidates(selfSlug).map((k) => k.replace(/[^a-z0-9]/g, '')).filter((k) => k && k !== selfKey);
  for (const f of order) {
    const idx = refIndexes.find((x) => x.feed.id === f.id);
    if (!idx) continue;
    for (const k of ancKeys) {
      const r = idx.m.get(k);
      if (!r || seen.has(f.id + r.model)) continue;
      // 轮 1 也得过档次检查：ancestorCandidates 会把后缀当“上一代”剥，
      // `hy4-flash` → `hy4`（基名）就是典型。基名不是它的上一代，而是它的**高档版本**，
      // 不过滤就会写出「Hy4 Flash 按代际推测 ≥ 35」（同族实测里它到处都更低）。
      if (!tierCompatible(model, r.model)) continue;
      seen.add(f.id + r.model);
      found.push({ model: r.model, y: f.valueOf(r), board: f.tab, scale: scaleOf(f), url: linkOf(f, r), ...dirOf(model, r.model, '上一代') });
      break;
    }
    if (found.length >= 2) return found;
  }

  // 轮 2：同族主干 + 版本距离最近（上一代没分时用；同距离时"前代"直觉优先）
  const self = stemOf(model);
  if (!self.ver) return found;
  for (const f of order) {
    const idx = refIndexes.find((x) => x.feed.id === f.id);
    if (!idx) continue;
    const cands = [];
    for (const [, r] of idx.m) {
      const s = stemOf(r.model);
      if (s.ver == null || s.stem !== self.stem) continue;
      if (slugify(r.model) === selfSlug) continue;
      if (seen.has(f.id + r.model)) continue;
      if (!tierCompatible(model, r.model)) continue;   // 同族但跨档次（flash vs pro / lite vs neon）不放
      cands.push({ r, s });
    }
    if (!cands.length) continue;
    cands.sort((a, b) => {
      const ao = vcmp(a.s.ver, self.ver) < 0 ? 0 : 1;      // 0 = 前代（优先）
      const bo = vcmp(b.s.ver, self.ver) < 0 ? 0 : 1;
      if (ao !== bo) return ao - bo;
      if (ao === 0) return vcmp(b.s.ver, a.s.ver);          // 前代里取最近的
      return vcmp(a.s.ver, b.s.ver);                        // 后一代里取最近的
    });
    const best = cands[0];
    seen.add(f.id + best.r.model);
    found.push({
      model: best.r.model, y: f.valueOf(best.r), board: f.tab, scale: scaleOf(f), url: linkOf(f, best.r),
      ...dirOf(model, best.r.model, vcmp(best.s.ver, self.ver) < 0 ? '同族前代' : '同族后代'),
    });
    if (found.length >= 2) break;
  }
  if (found.length) return dedupRefs(found);

  // 轮 3：同族但**不同档**（基名 vs 它的 Flash / Pro / Lite…）。
  // 这不是“代际推测”，是另一回事：同名同代的**不同档次**，分不能套用。
  // 但不能因此就说“无分可引”——同族的总比没影的强，实测里 `Hy4 Flash` 就是这样：
  // 它的高档 `Tencent Hy4` 在 AA 有 35 分，而 Flash 自己在 TB/VC 两榜都比 Hy4 低一大截。
  // 所以这里标 rel:'na'，摘要会写成“高档已实测 X 分，**不可套用到本档**”。
  for (const f of order) {
    const idx = refIndexes.find((x) => x.feed.id === f.id);
    if (!idx) continue;
    const cands = [];
    for (const [, r] of idx.m) {
      const s = stemOf(r.model);
      if (s.ver == null || s.stem !== self.stem) continue;
      if (slugify(r.model) === selfSlug) continue;
      if (seen.has(f.id + r.model)) continue;
      cands.push({ r, s });
    }
    if (!cands.length) continue;
    // 取同一代（版本号相同）的那个最相关；版本号对不上就仍按距离排序
    cands.sort((a, b) => {
      const ae = vcmp(a.s.ver, self.ver) === 0 ? 0 : 1;
      const be = vcmp(b.s.ver, self.ver) === 0 ? 0 : 1;
      if (ae !== be) return ae - be;
      return vcmp(a.s.ver, b.s.ver);
    });
    const best = cands[0];
    seen.add(f.id + best.r.model);
    found.push({
      model: best.r.model, y: f.valueOf(best.r), board: f.tab, scale: scaleOf(f), url: linkOf(f, best.r),
      via: '同族不同档', rel: 'na',
    });
    break;
  }
  return dedupRefs(found);
};

/** 跨榜去重：同一个模型在 CommandCode / OpenCode Go 都会出现（同名同分），只留一条。
 *  两张订阅榜的分本来就同源（AA 智力），留一条不会丢信息。 */
const dedupRefs = (found) => {
  const uniq = [];
  for (const x of found) {
    const k = canonKey(x.model);
    if (uniq.some((u) => canonKey(u.model) === k)) continue;
    uniq.push(x);
  }
  return uniq.slice(0, 2);
};
// 两个来源榜报同一个名字时去重（同一模型出现两次，解读容易误数）——纯函数，放本榜未收录段之前。
// ⚠️ 必须用 lib/canon.mjs 的 canonKey，不能用 toLowerCase()：`Muse Ember (Max)`（AA）与
// `Muse Ember`（Vals）是同一个模型，canonKey 都是 `museember`；按小写去重会报成两条，
// 解读就会写成「缺 11 个」（实际 10 个）。跨榜归一化只认 canon.mjs——显写下来防回退。
const dedupMissing = (arr) => {
  const seen = new Set();
  return arr.filter((m) => {
    const k = canonKey(m.model);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/** 参照方向 → 可直接引用的措辞。'na' = 同族但不同档/不同构建，分**不能**当代际上下界用。
 *  ⚠️ 参照分的**尺子**与来源榜（`scale`）一起给：`Gemini 4 Hydrogen` 那一行左边是金融指数的
 *  66.14，右边的 62.63 是 AA 智力——不说清哪把尺子就是口径混用。 */
const predPhrase = (p, selfTab) => {
  // 参照分的**尺子**必须说清楚：`Gemini 4 Hydrogen（金融 66.14）` 后面的 62.63 是
  // 科研指数（参照取自 science 榜），不是金融指数。以前 scale 一律取目标榜，
  // 于是一行里摆了两把尺子却都标成同一把。
  // 参照就来自本榜时不必重复（左边已经写了「在 xxx 榜 yyy」），只标来源榜。
  const fromOther = !!p.board && p.board !== selfTab;
  const scaleTxt = fromOther && p.scale ? `${p.scale} ` : '';
  const tail = fromOther ? `（参照取自 ${p.board} 榜${p.scale ? ` · ${p.scale}` : ''}）` : '';
  return p.rel === 'na'
    ? `同族 ${p.model} 已实测 ${scaleTxt}${p.y} 分（${p.via}，**仅作参照、不可套用**）${tail}`
    : `按代际推测 ${p.rel === 'above' ? '≤' : '≥'} ${p.y}（参照 ${p.model} ${scaleTxt}${p.y}，${p.via}）${tail}`;
};

// ---- 本轮三档默认值（跨榜段，文本版打在三档候选那一段下面） ----
// 把每档默认 + 候选 + 撞车提示记在这里，json 与文本共用（谁缺谁多都先经过这里）。
let picksInfo = null;

// ---- 逐榜未收录索引：写「⬜ 未实测」段落时的可引用清单 ----
// 「⬜ 未实测」徽标 = 该榜没收录这个模型（缺测）。以前摘要只能从 OR 池的 successors 段
// 看到，还得自己去 or-data.json 里拼清单。这里直接对：各榜的展示名单（前沿/高效/区）∩
// 其它榜的 coverage 索引（**全量行**，与 join.mjs 同口径：测过就算有），把本榜缺的模型
// 逐个列出来——解读里「按代际推测 ≥ 前代 X」能直接引用，不用回手工挑。
// 注意：走**全量行**的 coverage（feed.rowsOf(raw)，不经过 display 门槛）——只查展示行的话，
// 会把「测过但分数低到不显示」的行误报成「该榜缺这个模型」。
const coverBoards = boards
  .filter((b) => b.feed.coverage)
  .map((b) => ({ feed: b.feed, index: b.feed.coverage.index(b.feed.rowsOf(b.raw)) }));
const hasIn = (b, name) => canonVariants(name).some((k) => b.index.has(k));

// ---- 逐榜 ----
// --rank 时跳过逐榜大段：名次查询只打命中行，否则 50KB 会淹没答案
const _dumpBoards = RANK_ASK.length ? [] : shownBoards;
const json = { generated: new Date().toISOString().slice(0, 10), boards: [] };
push(`模型斩杀线 · 本轮摘要（写解读用）`);
push(`目录: ${DIR}   生成: ${json.generated}`);

for (const b of _dumpBoards) {
  const { feed, rows, sets, links, raw } = b;
  const meta = metaOf(feed, raw);
  const isCall = feed.zone.reqMin != null;          // 价值轴榜（次数越多越好）
  const frontRows = (Array.isArray(sets.frontier) ? sets.frontier : rows.filter((r) => sets.survivors.has(feed.uid(r))))
    .sort(isCall ? (x, y) => (y.requests_month ?? 0) - (x.requests_month ?? 0) : (x, y) => (x.cost ?? 0) - (y.cost ?? 0));

  // 图上没放下文字气泡的前沿点（气泡位不够）：解读点名它们，读者在图上找不到那个名字。
  // 名单来自 render.mjs 落的 <id>-labels.json（由 placeCallouts 的真实结果写成，不是重算）；
  // 没画过图就没有这个文件，此时不提示（不猜）。
  const labelInfo = (() => {
    const p = path.join(DIR, `${feed.id}-labels.json`);
    if (!existsSync(p)) return null;
    try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
  })();
  const fastRows = sets.fast instanceof Set ? rows.filter((r) => sets.fast.has(feed.uid(r))) : [];
  const zoneRows = sets.zone ?? [];

  push();
  push(`──── ${feed.tab} ────`);
  push(`源: ${(feed.sources ?? []).join(' · ')}`);
  // 版本号只给核对用（判断榜单有没有换代），**解读里一律不写**（SKILL.md 硬约束）。
  // 以前这行把版本号平铺在数据行里，写解读时得自己记得删；现在标上「勿引」。
  const verTxt = meta.version ? ` · 版本 ${meta.version}（仅核对用，勿写入解读）` : '';
  push(`数据: ${rows.length} 行${meta.raw_rows ? `（原始 ${meta.raw_rows}）` : ''}${verTxt} · 更新 ${meta.updated ?? '—'}${meta.note ? ` · ${meta.note}` : ''}`);
  // 显示门槛外（数据留着但不上表/不上图）的名单+分数：以前只存在 <id>-meta.json 里，
  // 写「门槛外 6 行」得自己去 meta 里数——现在直接点名（名字带 Y 值）。
  if (Array.isArray(meta.below_threshold) && meta.below_threshold.length) {
    const hidden = meta.below_threshold.map((n) => {
      const r = (raw && feed.rowsOf ? feed.rowsOf(raw) : []).find((x) => canonKeys(x.model).some((k) => canonKeys(n).includes(k)));
      const y = r ? feed.valueOf(r) : null;
      return y != null ? `${n} ${y}` : n;
    });
    push(`门槛外（不上表也不上图，数据留着）: 共 ${hidden.length} 个 — ${hidden.join('、')}`);
  }
  push(`阈值（高性价比区）: ${zoneLabel(feed.zone)}`);
  // rank 按显示行 Y 降序（与「其余行」同一口径），前沿/高效/区行都带 #名次：
  // 解读写「Fable 在金融榜只排第 8」直接引，不必回数据文件算。
  const _byVal = [...rows].sort((x, y) => (feed.valueOf(y) ?? -Infinity) - (feed.valueOf(x) ?? -Infinity));
  const _rankOf = new Map(_byVal.map((r, i) => [feed.uid(r), i + 1]));
  push(`🔪 前沿 (${frontRows.length}):`);
  for (const r of frontRows) push(rowLine(feed, links, r, _rankOf));
  if (labelInfo) {
    const placed = new Set(labelInfo.placed ?? []);
    const unlabeled = (labelInfo.frontier ?? []).filter((n) => !placed.has(n));
    if (unlabeled.length) {
      push(`   ⚠️ 图上未标注（气泡位不够，只有圆点没文字；解读提及就注明“图上未标注”或换一个已标注的点）: ${unlabeled.join(', ')}`);
    }
  }
  push(`⚡ 高效 (${fastRows.length}):` + (fastRows.length ? '' : ' (none)'));
  // ⚡ 只从**非前沿**里选（前沿点已标 🔪，不重复标）。所以"本榜最快的模型"可能不在 ⚡ 名单里，
  // 甚至 ⚡ 为空也不代表没有快模型——解读别把 ⚡ 读成"跑得快"，也别把空名单当 bug。
  //
  // 订阅两榜根本没声明 effOf（没有效率维）：那里打 (none) 会被读成"恰好没有"，
  // 而实际是"本榜没这个维"——两者语义不同，直接说清楚。
  if (!feed.effOf) {
    push('   （不适用：本榜没有效率维，"每月能跑多少次"说明不了快慢，不给 ⚡——上面的 (none) 不是"恰好没有"）');
  } else if (!fastRows.length && sets.plotted?.length) {
    const timedRows = sets.plotted.filter((r) => feed.effOf(r) > -Infinity);
    if (timedRows.length) {
      const fastest = [...timedRows].sort((a, b2) => feed.effOf(b2) - feed.effOf(a))[0];
      const onFront = frontRows.some((x) => feed.uid(x) === feed.uid(fastest));
      push(`   （本轮 ⚡ 名单为空：没有"非前沿且更快"的点。最快的是 ${fastest.model}${onFront ? '，它本身就在 🔪 前沿上（前沿点不重复标 ⚡）' : ''}）`);
    }
  }
  for (const r of fastRows) push(rowLine(feed, links, r, _rankOf));
  push(`✅ 区内 (${zoneRows.length}):`);
  for (const r of zoneRows) push(rowLine(feed, links, r, _rankOf));

  // ---- 📌 三档候选：只给 feed.primary 的榜打（= AA）----
  // 解读契约要求成本 / 效率 / 能力三档全部取自 AA。不能对所有代价轴榜都打：
  // Vals 两榜会出现「效率优先 = Beam 1.0（无成本数据）」「= Inkling Small（0% 通过率）」——
  // 单维最短，但换成三档推荐就是误导。定档依据只认 feed 自己声明的 primary。
  //
  // ⚠️ 这一段**只给判据，不下结论**。旧版直接给一行「成本优先 → X」，X = 前沿上
  // 绝对最便宜的那个——本轮就是 MiMo-V2.6-Flash：$0.13 确实最便宜，但它 Index 27
  // 低于本榜高性价比区门槛（35）、Time/Task 60.9 分钟是全榜最慢，作为"成本优先"的
  // 推荐是错的（只贵 1 美分的 Muse Ember：36 分、3.8 分钟、还在区内）。
  // 「选谁」是口味题（有人要最便宜、有人要够用），脚本只负责把**可判定的量**算准：
  // 区内/掉出区、每美元得分、时间名次、图上标没标。解读选，但理由必须落在这些判据上。
  if (feed.primary) {
    const tagsOf = (r) => {
      const u = feed.uid(r);
      const t = [];
      if (frontRows.some((x) => feed.uid(x) === u)) t.push('🔪 前沿');
      if (fastRows.some((x) => feed.uid(x) === u)) t.push('⚡ 高效');
      if (zoneRows.some((x) => feed.uid(x) === u)) t.push('✅ 区内');
      return t.join(' + ');
    };

    // 图上未标注（气泡位不够 → 只有圆点没文字）的前沿点：**只作为提示**，告诉解读“提到它要注明
    // 图上未标注”。它曾经被当成选型依据（能力档先挑已标注的点），那是错的——
    // 气泡放不下是排版问题，不该把高分模型降级。
    const frontNames = new Set(labelInfo?.frontier ?? []);
    const placedNames = new Set(labelInfo?.placed ?? []);
    const isUnlabeled = (r) => !!r && !!labelInfo && frontNames.has(r.model) && !placedNames.has(r.model);

    // 三档候选只能取**图上真有的点**（feed.compute 的 plotted）。表的行比图上多：
    // AA 有「Index ≤ 20（图的 Y 轴下界）」和「成本未公布」的行——它们有分、有名字，
    // 但画不进图（X 是 log 轴 / Y 轴下界）。拿它们定档会推出「效率优先 = 一个 18 分、
    // 图上根本找不到的模型」这种误导结论。
    const plotRows = Array.isArray(sets.plotted) && sets.plotted.length ? sets.plotted : rows;
    const timed = plotRows.filter((r) => feed.effOf(r) > -Infinity);

    // ---- 可判定的量（脚本算，解读直接引，不用心算）----
    // 每美元得分：同一把尺子内 value / cost（AA = Index ÷ Cost/Task）——"性价比"最直接的量。
    const perDollar = (r) => (r.cost > 0 && feed.valueOf(r) != null ? feed.valueOf(r) / r.cost : null);
    // 时间名次（快 → 慢）：AA 的 effOf 越大越快。
    const bySpeed = [...timed].sort((a, b) => feed.effOf(b) - feed.effOf(a));
    const effRank = new Map(bySpeed.map((r, i) => [feed.uid(r), i + 1]));
    const inZone = (r) => zoneRows.some((x) => feed.uid(x) === feed.uid(r));
    const flagsOf = (r) => {
      const f = [];
      if (inZone(r)) f.push('✅区内');
      else if (frontRows.some((x) => feed.uid(x) === feed.uid(r))) f.push(`⚠️掉出高性价比区（${zoneLabel(feed.zone)}）`);
      const pd = perDollar(r);
      if (pd != null) f.push(`每美元 ${pd.toFixed(0)} 分/$`);
      const rk = effRank.get(feed.uid(r));
      if (rk != null) {
        f.push(rk === 1 ? `Time/Task 最短（共 ${timed.length}）`
          : rk === timed.length ? `Time/Task 最慢（共 ${timed.length}）`
            : `Time/Task 第 ${rk}/${timed.length} 快`);
      }
      if (isUnlabeled(r)) f.push('⚠️图上未标注（只有圆点没文字）');
      return f;
    };

    const d = (r) => (r
      ? `${r.model} · ${[feed.summaryOf ? feed.summaryOf(r).x : '', feed.summaryOf ? feed.summaryOf(r).y : '', feed.summaryOf ? feed.summaryOf(r).eff : ''].filter(Boolean).join(' · ')}  [${tagsOf(r) || '无徽标'}]`
      : '(无)');
    // 行尾：说明 → 图上未标注标记 → 链接（链接放最后，免得跟括号里的说明黏在一起）
    const L = (r, note) => `${d(r)}${note ? `（${note}）` : ''}${isUnlabeled(r) ? '  ⚠️图上未标注' : ''}  ${r ? (links[feed.uid(r)] ?? '') : ''}`;
    // 候选行：判据标签跟在徽标后面
    const C = (r) => `${d(r)}  ${flagsOf(r).map((x) => `· ${x}`).join('  ')}  ${r ? (links[feed.uid(r)] ?? '') : ''}`;

    // ---- 候选池（每档给 2–3 个点，附判据；不去重成"唯一答案"）----
    const minCost = (a, b) => ((b.cost ?? Infinity) < (a.cost ?? Infinity) ? b : a);
    const maxPd = (a, b) => ((perDollar(b) ?? -Infinity) > (perDollar(a) ?? -Infinity) ? b : a);
    const maxVal = (a, b) => ((feed.valueOf(b) ?? -Infinity) > (feed.valueOf(a) ?? -Infinity) ? b : a);
    const pickMax = (list, cmp) => (list.length ? list.reduce(cmp) : null);
    const uniqRows = (arr) => {
      const seen = new Set();
      return arr.filter((r) => {
        if (!r) return false;
        const k = feed.uid(r);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    };

    // 成本档：区内最低价（预算有限但要够用）+ 前沿绝对最低价 + 每美元得分最高
    const cheapestFront = pickMax(frontRows, minCost);
    const cheapestZone = pickMax(zoneRows, minCost);
    const bestPerDollar = pickMax(plotRows.filter((r) => perDollar(r) != null), maxPd);
    const costCands = uniqRows([cheapestZone, cheapestFront, bestPerDollar]);
    // 效率档：Time/Task 最短的三个
    const effCands = bySpeed.slice(0, 3);
    // 能力档：**绝对最高分优先**。
    //
    // ⚠️ 以前这里先挑「图上已标注」的点，理由看着很实在：“读者在图上找得到那个名字”。
    // 但那是**渲染限制**在反向决定选型结论：气泡放不下（画布角落拥挤）是排版问题，
    // 不该把一个 65 分的模型降级、换成 62 分那个——这等于说“画不出来就不推荐”。
    // 现在：能力优先 = Index 绝对最高，不图上不图上无关。
    // 候选池回到**显示行**（而不是 plotRows）：能力档只用 Y（Index）排序，不需要 X 坐标，
    // 所以「成本未公布」的点（如 Muse Wonder Full 50 分）也完全有资格参与。
    // 图上未标注只当**提示**（告诉解读要注明），当不了排除理由。
    const capPool = rows.filter((r) => feed.valueOf(r) != null);
    const byCap = [...capPool].sort((a, b) => (feed.valueOf(b) ?? -Infinity) - (feed.valueOf(a) ?? -Infinity));
    const capCands = uniqRows(byCap.slice(0, 3));

    // ---- 默认档位（脚本给的默认：解读可直接抄，偏离要在解读里说明理由）----
    const costPick = cheapestZone ?? cheapestFront;   // 区内最便宜 = "预算有限但要够用"
    const effPick = effCands[0] ?? null;
    const capPick = capCands[0] ?? null;

    push('📌 三档候选（成本 / 效率 / 能力全部取自本榜这一把尺子；脚本只给判据，选谁由解读决定）:');
    push('  成本档候选（判据：区内最低价 / 绝对最低价 / 每美元得分最高）:');
    for (const r of costCands) push(`    - ${C(r)}`);
    push('  效率档候选（判据：Time per Task 最短）:');
    for (const r of effCands) push(`    - ${C(r)}`);
    push('  能力档候选（判据：Index 绝对最高；图上标没标不影响选型）:');
    for (const r of capCands) push(`    - ${C(r)}`);
    push('  ⭐ 默认档位（脚本给的默认；解读可直接抄，换人要说明理由）:');
    push(`    成本优先 → ${L(costPick, cheapestZone ? '区内最便宜' : '前沿绝对最低价（区内没有点）')}`);
    push(`    效率优先 → ${L(effPick, 'Time per Task 最短')}`);
    // 能力优先不看气泡：未标注只是要解读里注明“图上未标注”，不是不推荐的理由。
    push(`    能力优先 → ${L(capPick, 'Index 最高')}`
      + (isUnlabeled(capPick) ? '  （该点图上只有圆点、无文字气泡：画布角落位置不够，属排版限制；表里可查）' : ''));

    // 撞车：同一台机器占了两档 → 解读要点明（否则读者以为"三档 = 三个模型"）
    const pickRows = [['成本优先', costPick], ['效率优先', effPick], ['能力优先', capPick]].filter(([, r]) => r);
    const groups = new Map();
    for (const [n, r] of pickRows) {
      const k = feed.uid(r);
      const g = groups.get(k) ?? { names: [], model: r.model };
      g.names.push(n);
      groups.set(k, g);
    }
    const dups = [...groups.values()].filter((g) => g.names.length > 1);
    if (dups.length) {
      push(`  ⚠️ 本轮 ${dups.map((g) => `「${g.names.join('」与「')}」同解（${g.model}）`).join('；')}：解读里要么点明这台两头都占，要么换一个候选。`);
    }

    picksInfo = {
      cost: { default: costPick?.model ?? null, candidates: costCands.map((r) => r.model) },
      efficiency: { default: effPick?.model ?? null, candidates: effCands.map((r) => r.model) },
      capability: { default: capPick?.model ?? null, candidates: capCands.map((r) => r.model) },
      duplicates: dups.map((g) => g.names),
    };
  }

  // 全部行（按 Y 降序）：核对用——"上一代 X 的 Y 分"里，X 往往既不在前沿也不在区里。
  // 68 行的展开行是 45KB 摘要的主要部分（本轮实测），解读用不到的还得逐行核对名字。
  // 折叠成：前沿/高效/区名单（上文已有）+ 一行「其余行」清单（按 Y 降序）。
  //
  // ⚠️ 这一行**必须带分数与名次**：解读契约要求「点名任务换人时带具体名次」
  //（"Claude Fable 5.2 在金融榜只排第 8（63.58%）"）。以前只打名字，为了拿那个 8 和
  // 63.58 得临时写 node -e 回去翻 <id>-data.json——摘要存在的意义就是免掉这一步。
  // rank 按**显示行**（= 上表的行）算，与页面表格的排序一致；门槛外的行不参与排名。
  const named = new Set([...frontRows, ...fastRows, ...zoneRows].map((r) => feed.uid(r)));
  const byValue = [...rows].sort((x, y) => (feed.valueOf(y) ?? -Infinity) - (feed.valueOf(x) ?? -Infinity));
  const rankOf = _rankOf;
  const others = byValue.filter((r) => !named.has(feed.uid(r)));
  const brief = (r) => {
    const d = feed.summaryOf ? feed.summaryOf(r) : {};
    const bits = [d.y, d.x, d.eff].filter(Boolean).join(' · ');
    return `${r.model} #${rankOf.get(feed.uid(r))}${bits ? ` (${bits})` : ''}`;
  };
  if (COMPACT) {
    push(`📋 其余行：${others.length} 行已折叠（--rank <名字> 按名查名次，或 --json 取全量）`);
  } else {
    push(`📋 其余行（不在前沿/高效/区，按 Y 降序，带 #名次 + 分/代价/时长，共 ${others.length} 行）:`);
    push(`   ${others.map(brief).join('、')}`);
  }

  // ---- ⬜ 未实测（本榜没收录的模型）----
  // 本榜的「信号」——前沿/高效/区名单——里，有哪些模型本榜自己没收录。
  // 覆盖判定用各榜 coverage 索引（**全量行**，同 join.mjs 口径）。没有 coverage 的榜
  //（订阅两榜）这段不打——那两榜的「没分」是 AA 没给分，不是「没收录」，语义不同，
  // 打了会误导（见 SKILL.md「订阅两榜不打 ⬜ 未实测 徽标」）。
  if (feed.coverage && coverBoards.length) {
    const me = coverBoards.find((b) => b.feed.id === feed.id);
    const missing = [];
    for (const o of coverBoards) {
      if (o.feed.id === feed.id) continue;
      const theirRows = boards.find((x) => x.feed.id === o.feed.id);
      if (!theirRows) continue;
      const sig = [...new Map([...(theirRows.sets.frontier ?? []), ...(theirRows.sets.zone ?? [])]
        .map((r) => [feed.uid(r), r])).values()];
      for (const r of sig) {
        if (!me || hasIn(me, r.model)) continue;
        const prior = referencesFor(feed, r.model, links);
        missing.push({
          model: r.model,
          from: o.feed.id,
          // ⚠️ 尺子属于**来源榜**（o.feed），不是本榜（feed）：这里的 y 是 r 在 o.feed 上的分。
          // 写成 scaleOf(feed) 会让每一条都挂上本榜 tab 名（"在 vc 榜 科研任务执行 63.96"），
          // 解读时根本读不出那 63.96 是哪把尺子量的。
          scale: scaleOf(o.feed),
          y: feed.valueOf(r) ?? null,
          url: linkOfRow(o.feed, r, null),
          // 参照分必须连**尺子 + 来源榜**一起给：`Gemini 4 Hydrogen（金融 66.14）`
          // 后面的 62.63 是 AA 智力，不是金融指数。不标清楚就是把两把尺子写进同一行。
          pred: prior[0] ? {
            model: prior[0].model, y: prior[0].y, via: prior[0].via, rel: prior[0].rel, url: prior[0].url,
            board: prior[0].board ?? null, scale: prior[0].scale ?? null,
          } : null,
        });
      }
    }
    json.missingOnThisBoard = dedupMissing(missing);
    push(`⬜ 未实测 (${json.missingOnThisBoard.length}：本榜没收录的模型，即页面徽标的语义）:`);
    for (const m of json.missingOnThisBoard) {
      const yTxt = m.y != null ? `（在 ${m.from} 榜 ${m.scale} ${m.y}）` : '';
      const predTxt = m.pred ? `（${predPhrase(m.pred, feed.tab)}）` : '（同族无已实测参照，只能说“无分可引”）';
      push(`  - ${m.model}${yTxt} ${m.url ?? ''} ${predTxt}`);
    }
  }

  // 本榜未实测清单（dedup 与文本输出共用同一份）
  const missingRows = json.missingOnThisBoard ?? [];

  // 还没有 Y 值（智力）的行：订阅两榜 = AA 无分，只进表格；代价轴榜（分数即 Y）不会出现
  const noIntel = rows.filter((r) => feed.valueOf(r) == null);
  if (noIntel.length) {
    // 订阅两榜的「没分」≠ 缺测：模型照样在榜、次数照样有。**不要**按「⬜ 未实测」处理——
    // 智力列留「—」就够了（见 SKILL.md「订阅两榜不打 ⬜ 未实测 徽标」）。
    // ⚠️ 术语统一：以前这里有三种说法（「还没有智力分」「无分」「未命中任何智力源」），
    // 同一个事实三种叫法，读摘要时极易混。现在全文只用「**无 AA 智力分**」一个词。
    push(`🕳 无 AA 智力分（模型在榜、次数照样有，只进表格不上图；**不是缺测**，智力列留「—」不要贴未实测徽标）: 共 ${noIntel.length} 个`);
    // 🧬 同族已实测参照：契约要求“上一代自己也没分时拿同族已被实测的最近一代当参照”，
    // 这行直接给名字 + 分，省得写解读时回 aa-data.json 手找（且手找常找错——
    // 图上的名字是品牌全名，某个榜里可能根本不存在）。
    push('🧬 同族已实测参照（写"按代际推测 ≥/≤ …"时引它的分：参照比它**新**就写 ≤，比它**旧**就写 ≥，行尾已标好方向）：');
    const withRef = [];
    const withoutRef = [];
    for (const r of noIntel) {
      const refs = referencesFor(feed, r.model, links);
      (refs.length ? withRef : withoutRef).push({ r, refs });
    }
    // compact：只列有「能引用的分」的（rel != na），其余计数字；需要全表跑不带 --compact
    const showRef = COMPACT ? withRef.filter(({ refs }) => refs.some((x) => x.rel !== 'na')) : withRef;
    for (const { r, refs } of showRef) {
      const req = r.requests_month != null ? `${fmtReq(r.requests_month)} 次/月` : '— 次/月';
      const own = links[feed.uid(r)] ?? '';
      const refTxt = '→ ' + refs.map((x) => `${x.model}（${x.scale} ${x.y}${x.rel === 'na' ? `，${x.via}仅作参照` : `，${x.via}；推测 ${x.rel === 'above' ? '≤' : '≥'} ${x.y}`}）${x.url ? ' ' + x.url : ''}`).join(' / ');
      push(`  ${pad(r.model, 34)} ${pad(req, 14)} ${pad(own, 52)} ${refTxt}`);
    }
    if (COMPACT) push(`  （compact 折叠：另有 ${withRef.length - showRef.length} 条同族不同档参照与 ${withoutRef.length} 个无分可引，见 --json / 全量摘要）`);
    if (!COMPACT && withoutRef.length) push(`  另有 ${withoutRef.length} 个无同族已实测模型（只能写“无分可引”）: ${withoutRef.map(({ r }) => r.model).join(', ')}`);
  }

  // 缺字段点名：以前只给计数（「Time/Task 缺失 16 行」），写效率排名时只能猜哪几行没参与。
  // 放在 noIntel 块外：AA 榜没有「无智力分」的行（分数就是 Y），但它的 Time/Task 也会缺。
  // 哪些字段该查由 feed 自己声明（missingFields），引擎不认识具体列名。
  for (const f of feed.missingFields ?? []) {
    const lacking = rows.filter((r) => f.test(r)).map((r) => r.model);
    if (lacking.length) push(`❔ 缺「${f.label}」的模型（${f.why}）: ${lacking.join(', ')}`);
  }

  // 上一代参考：被族内弱支配 / 同请求数去重移除的旧代
  // 列表曾经长到 40–70 行（大部分智力是 —，对写解读没用，还淹没真正有分的那几个）。
  // 只打「智力有分」的（那是能引用的“前代 X 分”），其余折叠成一行计数。
  const sup = raw?.superseded ?? [];
  const same = raw?.same_req_dropped ?? [];
  const scoredOld = [...sup.map((x) => ({ ...x, kind: '' })), ...same.map((x) => ({ ...x, kind: '（同请求数去重）' }))]
    .filter((x) => x.index != null)
    .sort((a, b) => (b.index ?? 0) - (a.index ?? 0));
  if (scoredOld.length) {
    push(`📉 上一代参考（有分的旧代，能直接引“前代 X 分” · ${scoredOld.length}/${sup.length + same.length} 行）:`);
    for (const x of scoredOld) {
      const url = linkOfRow(feed, x, links[x.model]);
      push(`  ${x.model}（智力 ${x.index} / ${fmtReq(x.requests)} 次/月）← ${x.by}${x.kind}${url ? '  ' + url : ''}`);
    }
  }
  const unscoredOld = sup.length + same.length - scoredOld.length;
  if (unscoredOld) push(`  另有 ${unscoredOld} 个旧代无智力分（不列名，写解读时用上面的 🧬 同族参照）`);
  // raw.missed 是「 catalog 里有、AA 智力源里没有」的全量清单（本轮 CommandCode 71 个）。
  // 与上面的「🕳 无 AA 智力分」是同一件事的两种粒度（前者=全量 catalog，后者=最终表里的行），
  // 所以两边用**同一个词**，只标粒度差异，避免读成两个不同的问题。
  if (raw?.missed?.length) push(`🕳 无 AA 智力分（catalog 全量口径：这些模型在官方目录里但 AA 未收录）: 共 ${raw.missed.length} 个`);

  json.boards.push({
    id: feed.id, tab: feed.tab, sources: feed.sources ?? [], meta,
    thresholds: feed.zone, thresholdsText: zoneLabel(feed.zone),
    rows: rows.length,
    frontier: frontRows.map((r) => ({ model: r.model, rank: rankOf.get(feed.uid(r)), ...(feed.summaryOf ? feed.summaryOf(r) : {}), url: links[feed.uid(r)] ?? null })),
    fast: fastRows.map((r) => ({ model: r.model, rank: rankOf.get(feed.uid(r)), ...(feed.summaryOf ? feed.summaryOf(r) : {}), url: links[feed.uid(r)] ?? null })),
    zone: zoneRows.map((r) => ({ model: r.model, rank: rankOf.get(feed.uid(r)), ...(feed.summaryOf ? feed.summaryOf(r) : {}), url: links[feed.uid(r)] ?? null })),
    // 「其余行」——不在前沿/高效/区的行（带关键数值，核对「上一代 X 的 Y 分」时用）
    others: others.map((r) => ({
      model: r.model, rank: rankOf.get(feed.uid(r)),
      ...(feed.summaryOf ? feed.summaryOf(r) : {}),
      url: links[feed.uid(r)] ?? null,
    })),
    // ⬜ 未实测清单（本榜没收录的模型）——和页面徽标同定义，解读写「按代际推测」时引用
    missingOnThisBoard: missingRows,
    pendingIntel: noIntel.map((r) => ({
      model: r.model,
      requestsPerMonth: r.requests_month ?? null,
      url: links[feed.uid(r)] ?? null,
      references: referencesFor(feed, r.model, links),
    })),
    superseded: sup, same_req_dropped: same, missed: raw?.missed ?? [],
    // 三档默认值（primary 榜才有；非它为 null）
    picks: picksInfo,
  });
  picksInfo = null;
  json.missingOnThisBoard = undefined;   // 下一榜的 hasIn 会重设；这里清掉防止串榜
}

// ---- OpenRouter 周流量（候选池）----
// compact 下 OR 段只前 10 名（解读只引前排；30 行全列 5.5KB 需要时 --no-missing 会去掉，--or 会加回来）
const OR_TOP_N = COMPACT ? 10 : Infinity;
const orPath = path.join(DIR, 'or-data.json');
if (SHOW_OR && !RANK_ASK.length && existsSync(orPath)) {
  const or = JSON.parse(readFileSync(orPath, 'utf8'));
  // OR 详情页：permaslug 尾巴上的日期是版本号（-20261116），去掉才是稳定路径
  const orUrl = (r) => `https://openrouter.ai/${String(r.permaslug ?? '').replace(/-\d{8}$/, '')}`;
  const usd4 = (v) => `$${(+v).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0')}`;
  push();
  push('──── OpenRouter Top Weekly（候选池）────');
  const orShown = or.slice(0, OR_TOP_N);
  for (const r of orShown) {
    push(`  #${pad(r.rank, 3)} ${pad(r.short_name, 34)} ${pad((r.weekly_tokens / 1e12).toFixed(2) + 'T/周', 12)} ${usd4(r.input_price)}/${usd4(r.output_price)}${r.is_free ? '  [免费]' : ''}  ${orUrl(r)}`);
  }
  if (COMPACT) push(`  （compact 只列前 ${OR_TOP_N} 名；余 ${Math.max(0, or.length - OR_TOP_N)} 名见全量摘要或 --no-or 的 --json 版的 or 字段）`);
  json.or = or.map((r) => ({ rank: r.rank, name: r.short_name, weekly_tokens: r.weekly_tokens, input_price: r.input_price, output_price: r.output_price, is_free: r.is_free, url: orUrl(r) }));
}

// ---- 缺口（谁在被用但还没上某张榜）----
const tmPath = path.join(DIR, 'top-missing.json');
if (SHOW_OR && !RANK_ASK.length && existsSync(tmPath)) {
  const tm = JSON.parse(readFileSync(tmPath, 'utf8'));
  push();
  push('──── 缺口（用了但还没上某张榜）────');
  for (const x of tm.successors ?? []) push(`  🆕 ${x.name}（OR #${x.rank} · ${(x.weekly_tokens / 1e12).toFixed(2)}T/周）→ ${x.predecessor.board} 缺，锚点 ${x.predecessor.key}`);
  for (const x of tm.free ?? []) push(`  🆓 ${x.name}（OR #${x.rank} · ${(x.weekly_tokens / 1e12).toFixed(2)}T/周）`);
  // skipped 的语义：**已经上了别的榜**，只是「缺的那张榜上找不到可用锚点」，所以不画成 unbench 行。
  // 以前只写 "no pred, not free"，读起来像"哪张榜都没上"——实际这些模型往往只缺 science。
  for (const x of tm.skipped ?? []) {
    const where = (x.stillOn ?? []).join('/');
    push(`  ⚠️ 不画 unbench 行: ${x.name}（OR #${x.rank} · ${(x.weekly_tokens / 1e12).toFixed(2)}T/周）`
      + `——${where ? `已上 ${where}` : '已上别的榜'}，所缺的榜上没有可当锚点的上一代` + (x.missingOn?.length ? `（缺 ${x.missingOn.join('/')}）` : ''));
  }
  json.topMissing = tm;
}

// ---- --rank <name>…：按名查名次（跨榜合并，canon 去重）----
if (RANK_ASK.length) {
  const seenK = new Set();
  push();
  push(`──── 名次查询: ${RANK_ASK.join(' / ')} ────`);
  for (const name of RANK_ASK) {
    const keys = new Set(canonVariants(name));
    let hit = false;
    for (const b of boards) {
      const bv = [...b.rows].sort((x, y) => (b.feed.valueOf(y) ?? -Infinity) - (b.feed.valueOf(x) ?? -Infinity));
      const rk = new Map(bv.map((r, i) => [b.feed.uid(r), i + 1]));
      for (const r of b.rows) {
        if (!canonVariants(r.model).some((k) => keys.has(k))) continue;
        const k = canonKey(r.model) + b.feed.id;
        if (seenK.has(k)) continue; seenK.add(k); hit = true;
        const d = b.feed.summaryOf ? b.feed.summaryOf(r) : {};
        push(`  ${r.model} @ ${b.feed.tab} #${rk.get(b.feed.uid(r))} (${[d.y, d.x, d.eff].filter(Boolean).join(' · ')})`);
      }
    }
    if (!hit) push(`  ${name}：未在任一榜查到`);
  }
}

const OUT_FILE = argv('--out');
if (hasFlag('--json')) {
  const s = JSON.stringify(json, null, 1);
  if (OUT_FILE) writeFileSync(OUT_FILE, s);
  console.log(s);
} else {
  const s = out.join('\n');
  if (OUT_FILE) {
    writeFileSync(OUT_FILE, s);
    console.log(`摘要已存：${OUT_FILE}`);
  } else console.log(s);
}
