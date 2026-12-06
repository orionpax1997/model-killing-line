// doctor.mjs — 管线体检（不抓榜、不画图，只回答「这套脚本现在还能不能跑」）
//
// 用法: node scripts/doctor.mjs [--dir <dir>] [--snap <file>]
//   --snap <file>  把本轮各榜行数写到快照文件（下次运行自动比对，行数突变 = 榜单改版警告）
//   --dir <dir>    产物目录（默认 os.tmpdir()/model-killing-line）
//
// 做四件事：
//   1. 代码自查：有没有 feed 直接用了全局 fetch（不读 http(s)_proxy，直连必超时）。
//      这个坑踩过——tb / openrouter 用全局 fetch，整条管线在 fetch 阶段挂死，
//      而且报错栈里看不出是哪个源。
//   2. 网络自检：对每个源的主机名发一次 HEAD/GET，看代理通不通；失败只告警不退出
//      （离线环境下仍可用已有数据重建页面）。
//   3. 数据新鲜度：各榜数据文件是否存在、meta 的 generated / updated 是多少天前（日历日差，口径 = REPORT_TZ）。
//      日期口径自查：报告日期只能从 lib/dates.mjs 取，不许再用 UTC 的 toISOString().slice(0,10)。
//   4. 行数突变：与快照（--snap 文件）比对，单榜变化超过 40% 提示「先读该源 fetch() 头注释」。
//      以前这条只写在 SKILL.md 的完成标准里，全靠人眼盯——这轮 AA 203→32、CC 107→61
//      都是正常的过滤结果，肉眼分辨不出是过滤还是改版。
//
// 退出码：有硬错误（feed 用全局 fetch）→ 1；只有告警 → 0。
import { readFileSync, existsSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { argv, outputDir, getText, runCmd } from './lib/net-fetch.mjs';
import { DEFAULT_FEEDS } from './feeds/index.mjs';
// doctor 默认只查默认集：订阅两榜（plans/go）默认不调，不应为它们缺数据报硬错误；
// 显式传 plans/go 时走 fetch/render 单命令，不经 doctor。
import { FONT_TOKENS } from './lib/fonts.mjs';
import { AUTHOR } from './lib/credit.mjs';
import { REPORT_TZ, today, daysBetween } from './lib/dates.mjs';

const DIR = outputDir();
// --snap -  = 快照放在产物目录里（all.mjs 默认这么用，这样 --dir / MKL_DIR 换了目录快照跟着走）
const SNAP = (() => {
  const v = argv('--snap');
  if (v === '-') return path.join(DIR, '.rows-snapshot.json');
  return v;
})();
const HERE = path.dirname(new URL(import.meta.url).pathname);

const problems = [];
const warns = [];
const ok = [];

// ---- 1. 代码自查：feed 里不许出现裸 fetch( ----
// 只扫 feeds/（引擎里 lib/net-fetch.mjs 自己实现协议，不受此限）
for (const feed of DEFAULT_FEEDS) {
  const p = path.join(HERE, 'feeds', `${feed.id}.mjs`);
  if (!existsSync(p)) continue;
  const src = readFileSync(p, 'utf8');
  // 匹配 `await fetch(` / `= fetch(` / `return fetch(`，排除：
  //   feed.fetch( / xxx.fetch(        方法调用（前面是 `.`）
  //   async fetch({ DIR, ... })        本文件自己的定义（前面是 `async` 关键字）
  //   fetchOpenRouter(                 名字以 fetch 开头的自定义函数（\s*\( 不会命中）
  const hits = [...src.matchAll(/\bfetch\s*\(/g)].filter((m) => {
    let j = m.index - 1;
    while (j >= 0 && /\s/.test(src[j])) j--;            // 跳过空白，看紧邻的字符
    if (src[j] === '.') return false;                   // feed.fetch(...) 方法调用
    const word = (src.slice(0, m.index).match(/([\w$]+)\s*$/) ?? [])[1] ?? '';
    if (word === 'async') return false;                  // async fetch({ ... }) 方法定义
    return true;
  });
  if (hits.length) {
    problems.push(`${feed.id}: ${hits.length} 处直接用了全局 fetch —— 不读 http(s)_proxy，直连必超时；改用 lib/net-fetch.mjs 的 getText`);
  }
}
if (!problems.length) ok.push('代码自查：没有 feed 使用全局 fetch（全部走 lib/net-fetch.mjs）');

// ---- 1b. 字体表自查：字体栈只能写在 lib/fonts.mjs ----
// 字体栈散写过一次（page.css 的 :root + chart-common 的 SVG 内联 style），结果图里图外
// 中文来自不同字体、且谁也不知道本机到底用了哪个。现在统一走 fonts.mjs，这里只查"又写回去了"。
const FONT_FILES = ['page.css', 'page.js'];
const FONT_SUBDIR = ['lib', 'feeds'];
// 已知的通用族名单独出现不算字面量栈；只有「带引号的具体字体名」或「≥3 个逗号分量的 font-family:」才告警
const fontLiteralRe = /font-family\s*:\s*([^;}"']{12,})/g;
for (const rel of FONT_FILES) {
  const p = path.join(HERE, rel);
  if (!existsSync(p)) continue;
  const src = readFileSync(p, 'utf8');
  for (const m of src.matchAll(fontLiteralRe)) {
    // 允许：var(--mono) / var(--serif) / inherit / 占位符 __FONT_*__
    if (/^(?:var\(|inherit|__FONT_)/.test(m[1].trim())) continue;
    warns.push(`${rel}: 出现字面量字体栈「${m[1].trim().slice(0, 48)}…」—— 字体表唯一真源是 lib/fonts.mjs，改用 var(--sans/--serif/--mono)`);
  }
}
for (const dir of FONT_SUBDIR) {
  for (const f of readdirSync(path.join(HERE, dir))) {
    if (!f.endsWith('.mjs')) continue;
    if (dir === 'lib' && f === 'fonts.mjs') continue;   // 真源自己可以写
    const src = readFileSync(path.join(HERE, dir, f), 'utf8');
    for (const m of src.matchAll(fontLiteralRe)) {
      if (/^(?:var\(|inherit|__FONT_|\$\{)/.test(m[1].trim())) continue;
      if (/\$\{FONT_/.test(m[1])) continue;             // 模板里引用字体表常量：合法
      warns.push(`${dir}/${f}: 字面量字体栈「${m[1].trim().slice(0, 48)}…」—— 改用 lib/fonts.mjs 的 FONT_SANS / FONT_SERIF / FONT_MONO`);
    }
  }
}
if (!warns.some((w) => w.includes('字面量字体栈'))) {
  const n = Object.keys(FONT_TOKENS).length;
  ok.push(`字体表：${n} 组栈只在 lib/fonts.mjs 维护（无散落的字面量声明）`);
}

// ---- 1b2. 抓取合规自查：不许伪装浏览器 / 伪造来源头 / 打内部前端接口 ----
// 起因：feeds/openrouter.mjs 曾为拿周用量去打 OpenRouter 的内部前端接口，
// 并伪装成 Chrome、伪造 origin/referer。其 ToS 明令禁止 crawler + bypass technical measures。
// 这类写法没有运行时报错，只能靠静态自查守住——改数据源时最容易顺手抄回来。
const CRAWL_SCAN = [];
for (const rel of ['join.mjs', 'fetch.mjs', 'all.mjs']) {
  if (existsSync(path.join(HERE, rel))) CRAWL_SCAN.push([rel, readFileSync(path.join(HERE, rel), 'utf8')]);
}
for (const dir of ['lib', 'feeds']) {
  for (const f of readdirSync(path.join(HERE, dir))) {
    if (f.endsWith('.mjs')) CRAWL_SCAN.push([`${dir}/${f}`, readFileSync(path.join(HERE, dir, f), 'utf8')]);
  }
}
// 去掉注释再查：解释历史的注释里会提到旧路径 / 旧 UA，那是文档不是代码。
// （feeds/openrouter.mjs 头注释整段在讲为什么不能用 /api/frontend/，不能因此告警）
const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n')
  .filter((l) => !/^\s*\/\//.test(l))
  .join('\n');
const crawlBad = [];
for (const [label, raw] of CRAWL_SCAN) {
  const src = stripComments(raw);
  // 1) 伪装成真实浏览器的 UA（Chrome/Safari/Firefox 版本号出现在 user-agent 行里）
  if (/user-agent['"]\s*:\s*['"][^'"]*(?:Chrome\/\d+|Safari\/\d+|Firefox\/\d+|Edg\/\d+)/i.test(src)) {
    crawlBad.push(`${label}: 伪装浏览器 UA —— 改成 model-killing-line/1.0 诚实标识`);
  }
  // 2) 伪造来源头（只为骗过服务端来源校验）
  if (/\borigin\s*:\s*['"]https?:\/\//.test(src) || /\breferer\s*:\s*['"]https?:\/\//i.test(src)) {
    crawlBad.push(`${label}: 伪造 origin/referer 请求头 —— 属 ToS 禁止的 bypass technical measures`);
  }
  // 3) 内部前端接口（/api/frontend/...）不是公开文档化端点
  if (/\/api\/frontend\//.test(src)) {
    crawlBad.push(`${label}: 调用内部前端接口 /api/frontend/ —— 改用公开文档化端点（见 SOURCES.md 合规表）`);
  }
}
if (crawlBad.length) {
  for (const b of crawlBad) warns.push(`抓取合规：${b}`);
} else {
  ok.push('抓取合规：无伪装 UA / 伪造来源头 / 内部前端接口调用（全部走公开端点 + 诚实 UA）');
}

// ---- 1b1. 日期口径自查：报告日期只能从 lib/dates.mjs 取 ----
// 起因：全管线曾用 `new Date().toISOString().slice(0, 10)`（UTC 日期）当报告日期。
// cron 每天 06:00 CST = 前一天 22:00 UTC 跑，页头连续两轮写同一个日期，
// 读者以为「页面没更新」，build 的黄条判定也跟着误报。这类写法不会报错，只能静态守。
const DATE_SCAN = [...CRAWL_SCAN];
for (const rel of ['doctor.mjs', 'build.mjs', 'summary.mjs', 'render.mjs', 'link.mjs']) {
  const p = path.join(HERE, rel);
  if (existsSync(p)) DATE_SCAN.push([rel, readFileSync(p, 'utf8')]);
}
const dateBad = [];
// 先脱字符串字面量再查：doctor 自己的告警文案里就写着这个写法，不脱会“自己抓自己”。
const stripStrings = (src) => src
  .replace(/'(?:[^'\\]|\\.)*'/g, "''")
  .replace(/"(?:[^"\\]|\\.)*"/g, '""')
  .replace(/`(?:[^`\\]|\\.)*`/g, '``');
for (const [label, src] of DATE_SCAN) {
  if (label === 'lib/dates.mjs') continue;          // 真源自己可以写
  const body = stripStrings(stripComments(src));
  if (/toISOString\(\)\s*\.\s*slice\(\s*0\s*,\s*10\s*\)/.test(body)) {
    dateBad.push(label);
  }
}
if (dateBad.length) {
  warns.push(`日期口径：${dateBad.join('、')} 里用 UTC 取日期（toISOString().slice(0,10)）—— 报告时间是 ${REPORT_TZ} 06:00，UTC 还停在前一天；改用 lib/dates.mjs 的 today()`);
} else {
  ok.push(`日期口径：报告日期（今天 ${today()}，${REPORT_TZ}）只在 lib/dates.mjs 取，无 UTC 写法`);
}

// ---- 1c. 署名自查：作者名只能写在 lib/credit.mjs ----
// 署名出现在页脚 + <meta author> + OG 卡片。统一走 credit.mjs，这里只查「又写死回去了」：
// 别处再出现作者名字面量（而不是引 AUTHOR 常量）就会在改署名时漏掉某一处。
const CREDIT_SCAN = ['build.mjs', 'render.mjs', 'summary.mjs', 'page.js', 'page.css'];
// 除了「当前作者名」，还要查「曾经用过的署名」——改署名时最容易漏掉某个硬编码的旧名字。
// 新名字加进 AUTHOR 常量即可；旧名字留在这里做墓碑，防止被改回去。
const CREDIT_STALE = ['OrionPax', 'orionpax1997 著'];
const creditHits = [];
const creditStale = [];
const scanCredit = (label, src) => {
  if (src.includes(AUTHOR)) creditHits.push(label);
  for (const old of CREDIT_STALE) if (src.includes(old)) creditStale.push(`${label}（旧署名 ${old}）`);
};
for (const rel of CREDIT_SCAN) {
  const p = path.join(HERE, rel);
  if (existsSync(p)) scanCredit(rel, readFileSync(p, 'utf8'));
}
for (const dir of ['lib', 'feeds']) {
  for (const f of readdirSync(path.join(HERE, dir))) {
    if (!f.endsWith('.mjs') || f === 'credit.mjs') continue;   // 真源自己可以写
    scanCredit(`${dir}/${f}`, readFileSync(path.join(HERE, dir, f), 'utf8'));
  }
}
if (creditStale.length) warns.push(`发现旧署名残留：${creditStale.join('、')} —— 统一改成 lib/credit.mjs 的 AUTHOR`);
if (creditHits.length) {
  warns.push(`署名「${AUTHOR}」被写死在 ${creditHits.join('、')} —— 唯一真源是 lib/credit.mjs 的 AUTHOR，改用常量`);
} else {
  ok.push(`署名：作者名只在 lib/credit.mjs 维护（页脚 / meta 共用一份）`);
}

// ---- 2. 网络自检：每个源的主机名通不通 ----
const hosts = new Map();
for (const feed of DEFAULT_FEEDS) {
  for (const u of feed.sources ?? []) {
    try { hosts.set(new URL(u).hostname, (hosts.get(new URL(u).hostname) ?? []).concat(feed.id)); } catch { /* 非法 URL 忽略 */ }
  }
}
for (const [host, ids] of hosts) {
  const t0 = Date.now();
  try {
    await getText(`https://${host}/`, { accept: '*' });
    ok.push(`网络：${host} 可达（${Date.now() - t0}ms）— ${ids.join(', ')}`);
  } catch (e) {
    // 401/403/404 说明 TLS + 代理都通，只是根路径不给内容 —— 算可达
    if (/^(401|403|404|405) for /.test(e.message)) {
      ok.push(`网络：${host} 可达（${e.message.split(' for ')[0]}，根路径无内容属正常）— ${ids.join(', ')}`);
    } else {
      warns.push(`网络：${host} 不可达（${e.message}）— 受影响的源：${ids.join(', ')}`);
    }
  }
}

// ---- 3. 数据新鲜度 + 4. 行数突变 ----
const snap = existsSync(SNAP ?? '') ? JSON.parse(readFileSync(SNAP, 'utf8')) : {};
const nextSnap = {};
for (const feed of DEFAULT_FEEDS) {
  const dataPath = path.join(DIR, feed.files.data);
  const metaPath = feed.files.meta ? path.join(DIR, feed.files.meta) : null;
  if (!existsSync(dataPath)) {
    (feed.optional ? warns : problems).push(`${feed.id}: 缺数据文件 ${feed.files.data}（先跑 ${runCmd('fetch.mjs', feed.id)}）`);
    continue;
  }
  let rows = null;
  try {
    const raw = JSON.parse(readFileSync(dataPath, 'utf8'));
    rows = Array.isArray(raw) ? raw.length : (raw.rows ?? []).length;
  } catch (e) {
    problems.push(`${feed.id}: ${feed.files.data} 解析失败（${e.message}）`);
    continue;
  }
  const meta = metaPath && existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : {};
  const gen = meta.generated ?? null;
  // 天数差按**日历日**算（lib/dates.mjs），不拿 Date 对象硬减：
  // 以前 `today - new Date('2026-12-05')` 在 22:00 会四舍五入成「1 天前」，同一份当天的数据被报成旧的。
  const ageDays = daysBetween(gen);
  const ageTxt = ageDays == null ? '未知' : `${ageDays} 天前`;
  nextSnap[feed.id] = rows;

  const prev = snap[feed.id];
  let line = `${feed.id}: ${rows} 行 · 数据生成 ${gen ?? '—'}（${ageTxt}）${meta.updated ? ` · 榜单 updated ${meta.updated}` : ''}`;
  if (prev != null && prev > 0) {
    const delta = (rows - prev) / prev;
    if (Math.abs(delta) >= 0.4) {
      warns.push(`${feed.id}: 行数 ${prev} → ${rows}（${delta > 0 ? '+' : ''}${(delta * 100).toFixed(0)}%）—— 数量级突变，先读 feeds/${feed.id}.mjs 的 fetch() 头注释里的列约定，别改阈值凑数`);
      line += `  ⚠️ 与上次快照 ${prev} 行差异 ${(delta * 100).toFixed(0)}%`;
    } else if (rows !== prev) {
      line += `  （上次 ${prev} 行）`;
    }
  }
  (ageDays != null && ageDays > 30 ? warns : ok).push(line);
}

// ---- 输出 ----
const say = (s) => console.log(s);
say(`模型斩杀线 · 体检   目录: ${DIR}   ${SNAP ? `快照: ${SNAP}` : '（未指定 --snap，跳过行数突变比对）'}`);
say('');
for (const s of ok) say(`  ✓ ${s}`);
for (const s of warns) say(`  ⚠️ ${s}`);
for (const s of problems) say(`  ✗ ${s}`);
say('');
if (problems.length) say(`结论：${problems.length} 个硬错误、${warns.length} 个告警 —— 先修硬错误`);
else if (warns.length) say(`结论：${warns.length} 个告警，管线可跑`);
else say('结论：全部正常');

if (SNAP) {
  writeFileSync(SNAP, JSON.stringify(nextSnap, null, 1) + '\n');
  say(`快照已写：${SNAP}`);
}
// 退出码：只有当**会阻止整条管线跑下去**的问题才算硬错误（feed 用了全局 fetch、必需源缺数据）。
// 行数突变 / 网络不可达 / 可选源缺数据 → 告警，退出 0（离线也能用已有数据重建页面）。
// all.mjs 用 --optional 调它：体检出问题不应该拦住“用旧数据重画页面”。
process.exit(problems.length ? 1 : 0);
