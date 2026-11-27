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
//   3. 数据新鲜度：各榜数据文件是否存在、meta 的 generated / updated 是多少天前。
//   4. 行数突变：与快照（--snap 文件）比对，单榜变化超过 40% 提示「先读该源 fetch() 头注释」。
//      以前这条只写在 SKILL.md 的完成标准里，全靠人眼盯——这轮 AA 203→32、CC 107→61
//      都是正常的过滤结果，肉眼分辨不出是过滤还是改版。
//
// 退出码：有硬错误（feed 用全局 fetch）→ 1；只有告警 → 0。
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { argv, outputDir, getText, runCmd } from './lib/net-fetch.mjs';
import { FEEDS } from './feeds/index.mjs';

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
for (const feed of FEEDS) {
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

// ---- 2. 网络自检：每个源的主机名通不通 ----
const hosts = new Map();
for (const feed of FEEDS) {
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
const today = new Date();
for (const feed of FEEDS) {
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
  const ageDays = gen ? Math.round((today - new Date(gen)) / 864e5) : null;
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
