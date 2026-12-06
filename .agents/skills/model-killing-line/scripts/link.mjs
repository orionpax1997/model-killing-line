// link.mjs — 模型名 → OpenRouter 链接（写解读时模型名要可点）
//
// 用法:
//   node scripts/link.mjs "Claude Haiku 5.5" "GPT-6.2 Sol"   # 打印 model<TAB>url
//   node scripts/link.mjs --dump [--out <file>]              # 写链接表（默认 <DIR>/links.json）
//   node scripts/link.mjs --list                              # 列出本轮已知模型名
//
// 链接来自各 feed 自己的 linksOf()——和页面表格用的是同一份实现，所以这里查到的 URL
// 跟页面上点开的一定一致。榜上没有的名字回退到 OpenRouter 搜索页（宁可给搜索页，
// 也不猜一个可能 404 的详情页）。
import { writeFileSync } from 'node:fs';
import { hasFlag, outputDir, outputPath, positional, runCmd } from './lib/net-fetch.mjs';
import { loadBoards } from './lib/boards.mjs';
import { searchUrl } from './lib/openrouter.mjs';
import { canonKey, canonVariants } from './lib/canon.mjs';
import { today } from './lib/dates.mjs';

const DIR = outputDir();
const boards = loadBoards(DIR);

// 每榜一份：uid → url
const perBoard = Object.fromEntries(boards.map((b) => [b.feed.id, b.links]));

// 扁平表：显示名 → url（同名取第一份）；另存一份归一化键 → url，
// 让 "DeepSeek V4.1 Flash (latest)" / "deepseek v4.1 flash 1017 (off-peak)" 这类
// 带后缀、大小写不同的写法也能查到同一条链接。
// 归一化键用 lib/canon.mjs 的 canonVariants（与跨榜匹配同一份规则）：
// 查 "Hy4" 能命中 AA 的 "Tencent Hy4"，查 "Qwen3.8 Flash" 能命中 "Qwen3.8-Flash-Next"。
const flat = {};
const byNorm = {};
for (const b of boards) {
  for (const [name, url] of Object.entries(b.links)) {
    if (!flat[name]) flat[name] = url;
    for (const k of [canonKey(name), ...canonVariants(name)]) {
      if (k && !byNorm[k]) byNorm[k] = url;
    }
  }
}

const lookup = (name) => flat[name] ?? byNorm[canonKey(name)] ?? byNorm[canonVariants(name)[0]] ?? searchUrl(name);

if (hasFlag('--dump')) {
  const out = outputPath(DIR, 'links.json');
  writeFileSync(out, JSON.stringify({
    generated: today(),
    boards: perBoard,
    flat,
    // 归一化键 → url：查 "DeepSeek V4.1 Flash (latest)" / "deepseek v4.1 flash 1017 (off-peak)"
    // 这类带后缀、大小写不同的写法时用这张表（内存里早就有，之前只没落盘）。
    norm: byNorm,
  }, null, 1) + '\n');
  console.log(`links.json → ${out}  (${boards.length} 榜 / ${Object.keys(flat).length} 个模型名 / ${Object.keys(byNorm).length} 个归一化键)`);
} else if (hasFlag('--list')) {
  for (const b of boards) {
    console.log(`\n== ${b.feed.tab} ==`);
    for (const name of Object.keys(b.links)) console.log(`  ${name}\t${b.links[name]}`);
  }
} else {
  const names = positional();
  if (!names.length) {
    console.error(`用法: ${runCmd('link.mjs')} "<模型名>" ["<模型名>" ...]   |   --dump   |   --list`);
    process.exit(1);
  }
  for (const n of names) console.log(`${n}\t${lookup(n)}`);
}
