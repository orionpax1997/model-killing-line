// render.mjs — 通用画图驱动器：按 feeds/<id>.mjs 的口径把数据画成 SVG
//
// 每个数据源的全部绘图口径（字段、轴、阈值、配色、legend、data-*）都在
// feeds/<id>.mjs 里；本文件只负责「挑哪些 feed → 调它自己的 render() → 打日志」。
// 以前每张榜一个 render-<id>.mjs，五个文件里九成是同一份骨架的复制。
//
// 用法: node scripts/render.mjs                 # 默认集（订阅两榜 plans/go 默认不画）
//       node scripts/render.mjs plans go        # 显式画订阅两榜
//       node scripts/render.mjs vc tb           # 只画这两张
//       node scripts/render.mjs vc --in other.json --out other.svg   # 单张榜换文件
//   默认读写 os.tmpdir()/model-killing-line/（--dir / MKL_DIR 可覆盖）
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { argv, outputDir, outputPath, positional, runCmd } from './lib/net-fetch.mjs';
import { DEFAULT_FEEDS, pickFeeds } from './feeds/index.mjs';
import { today } from './lib/dates.mjs';

const DIR = outputDir();
const picks = pickFeeds(positional());
if (!picks.length) {
  console.error(`no feed selected — 默认: ${DEFAULT_FEEDS.map((f) => f.id).join(' ')}；订阅榜显式传 plans/go`);
  process.exit(1);
}

for (const feed of picks) {
  if (!feed.files.chart) continue;   // 无图表源（openrouter）：只抓数据，不进页面
  const IN = argv('--in') ?? path.join(DIR, feed.files.data);
  const OUT = outputPath(DIR, feed.files.chart);
  if (!existsSync(IN)) {
    if (feed.optional) console.log(`${feed.id}: ${path.basename(IN)} 未找到，跳过（${runCmd('fetch.mjs', feed.id)} 可启用）`);
    else { console.error(`missing ${IN} — 先跑 ${runCmd('fetch.mjs', feed.id)}`); process.exitCode = 1; }
    continue;
  }
  const out = feed.render({ IN, OUT, DIR });
  console.log(`${feed.files.chart} bytes:`, out.svg.length, '→', OUT);

  // 旁挂一份「图上到底标了谁」的清单（<id>-labels.json）。
  // placed 直接来自 placeCallouts 的真实返回（和画进 SVG 的是同一份），不是重算；
  // summary.mjs 拿它提醒「这两个前沿点图上没文字」。以前这条信息只打在控制台日志里，
  // 写解读的人看得到、但 agent 读 summary 时看不到，就容易点名一个图上找不到的点。
  const frontierNames = (out.frontier ?? []).map((f) => f.model ?? f);
  const placed = (out.placedLabels ?? []).map((l) => l.text);
  const labelsPath = path.join(DIR, `${feed.id}-labels.json`);
  writeFileSync(labelsPath, JSON.stringify({ rendered: today(), frontier: frontierNames, placed }, null, 1) + '\n');

  for (const line of feed.log?.(out, { DIR, IN, OUT }) ?? []) console.log(line);
}
