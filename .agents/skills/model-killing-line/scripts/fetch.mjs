// fetch.mjs — 通用抓取驱动器：按 feeds/<id>.mjs 的 fetch() 把榜单写成 JSON
//
// 每个源怎么抓（URL、选择器、过滤、折叠、写哪些文件）都在 feeds/<id>.mjs 里；
// 本文件只负责「挑源 → 给路径 → 调 fetch()」。以前每张榜一个 fetch-<id>.mjs，
// 各自解析 --out / MKL_DIR、各自拼日志前缀，加一个源就要再抄一遍这些。
//
// 失败处理：每个源单独 try/catch，**一个源挂掉不影响其它源**。
//   optional: true  → 打警告继续（数据文件不存在，后续 render/build 自动少一个 tab）；
//   optional: false → 其它源照旧跑完，最后以非 0 退出码收尾（必需源缺了页面不该当成功）
// 以前这里是裸 top-level await：tb / go 这种可选源网络抖一下，整条管线就停在 fetch，
// index.html 连上一轮的都生成不出来。
//
// 用法: node scripts/fetch.mjs                 # 默认集（aa/vc/tb/finance/science/game/openrouter；plans/go 默认不调）
//       node scripts/fetch.mjs plans go        # 显式抓订阅两榜（依赖 aa-data.json，先跑 aa）
//       node scripts/fetch.mjs vc tb           # 只抓这两张
//       node scripts/fetch.mjs vc --dir /tmp/x # 换产物目录
//   默认写到 os.tmpdir()/model-killing-line/（--dir / MKL_DIR 可覆盖）
import path from 'node:path';
import { argv, outputDir, positional } from './lib/net-fetch.mjs';
import { FETCH_ORDER, pickFeeds } from './feeds/index.mjs';

const DIR = outputDir();
const log = (...a) => console.log(...a);

// 指定了某几个源时，只要其中有必需源，失败就该算失败；只选了可选源时全失败也不算错。
const pickedAll = positional();
const picks = pickFeeds(pickedAll).slice().sort((a, b) => FETCH_ORDER.indexOf(a.id) - FETCH_ORDER.indexOf(b.id));

const failed = [];
for (const feed of picks) {
  if (!feed.fetch) continue;
  const OUT = path.join(DIR, feed.files.data);
  // 依赖别的源的榜（订阅两榜要 aa-data.json）自己检查并在缺失时抛错
  log(`\n== fetch ${feed.id} ==`);
  const t0 = Date.now();
  try {
    await feed.fetch({
      DIR,
      OUT,
      META_OUT: feed.files.meta ? path.join(DIR, feed.files.meta) : null,
      top: argv('--top'),
      log,
    });
    log(`✓ ${feed.id}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) {
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    failed.push({ id: feed.id, optional: !!feed.optional, message: e.message });
    const kind = feed.optional ? '可选源，跳过' : '必需源';
    log(`✗ ${feed.id}  ${secs}s  [${kind}]  ${e.message}`);
  }
}

if (failed.length) {
  log(`\n${failed.length} 个源失败：${failed.map((f) => f.id).join(', ')}`);
  for (const f of failed) log(`  · ${f.id}${f.optional ? '（可选）' : '（必需）'}：${f.message}`);
  // 必需源失败才算失败。以前这里的判据是「本次选了任意一个必需源 → 任何失败都算必修」，
  // 于是 `fetch.mjs vc tb` 里 vc 成功、tb（可选）失败也被判成必修，整轮白跑。
  const fatal = failed.filter((f) => !f.optional);
  if (fatal.length) {
    log(`\n❌ fetch 失败（必需源）：${fatal.map((f) => f.id).join(', ')}`);
    process.exit(1);
  }
  log('  （只有可选源失败，继续下一阶段；缺的那张榜不会有 tab）');
}
