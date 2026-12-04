// all.mjs — 一键跑完整条管线：体检 → 抓榜 → 画图 → 交叉（OR Top 缺口）→ 生成 index.html
//
// 用法: node scripts/all.mjs [--dir <dir>] [--with-top-missing] [--obs <html|->] [--log <file>] [--no-build]
//   默认产物目录 os.tmpdir()/model-killing-line/（--dir / MKL_DIR 可覆盖）
//   --no-build：跳过最后的 build.mjs（只跑到 link.mjs --dump），给「新数据+旧解读」页面不落盘的机会
//     ——这就是“跑两遍 build”的避免：第一次新数据+旧解读的页面不会分发，写好解读后用 build.mjs --obs 注入一次即可
//   缺数据的可选榜会自动跳过，不中断（tb 需要 fetch 成功；订阅两榜 plans/go 默认不调，显式传才跑）
//   --log <file>：把整轮日志（父进程打印的 + 各子步骤的 stdout/stderr）落盘一份，
//     写解读时对着它核对；不加就只在终端里滚过去。
//   --skip-doctor：跳过开头的体检（离线、只想用已有数据重画时用）
//
// 解读（#llm-obs）：本脚本**不生成文案**。没传 --obs 时 build 会沿用上一份 index.html
// 里已写好的解读（见 build.mjs 的 PREV_OBS），只在两份都没有时才留空位；
// 完成消息按**实际结果**提示，不一律说“是空位”。
//
// 每一步都是独立可跑的子命令，这里只按顺序 spawn：
//   doctor.mjs → fetch.mjs → render.mjs → join.mjs → link.mjs --dump → build.mjs
// link.mjs --dump 放在 build 前：它落的 links.json 是写解读时查链接的依据，
// 以前不在管线里——只有人手动 --dump 才会更新，于是经常是「页面上的链接是对的、
// links.json 还是几天前的」，而那 25 个陈旧详情页（OR 上已不存在）就靠它查出来。
// 只重画某张图不必跑全流程：node scripts/render.mjs vc
import { spawnSync } from 'node:child_process';
import { appendFileSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argv, runCmd } from './lib/net-fetch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const WITH_TM = args.includes('--with-top-missing') || process.env.MKL_INCLUDE_TOP_MISSING === '1';
// --no-build：跳过最后的 build（首次跑只为拿新数据，页面等解读写好后一次 build--obs 注入）。
const NO_BUILD = args.includes('--no-build');
// --obs 透传：fetch/render/join 用不到，但 build 会用（--obs 已在 pass 里原样传给每一步）
const SKIP_DOCTOR = args.includes('--skip-doctor');
// --with-top-missing 只对 build 有意义；其余参数（--dir / --obs …）原样传给每一步，
// 各脚本只认自己的那几个（net-fetch.mjs 的 argv / positional 会忽略不认识的）。
// --log / --skip-doctor 只给父进程用，不往下传。
const LOG_FILE = argv('--log');
const pass = args.filter((a) => a !== '--with-top-missing' && a !== '--log' && a !== LOG_FILE && a !== '--skip-doctor' && a !== '--no-build');

const expandTilde = (p) => (p === '~' || p.startsWith('~/')) ? path.join(os.homedir(), p.slice(1)) : p;
const logPath = LOG_FILE ? expandTilde(LOG_FILE) : null;
if (logPath) { mkdirSync(path.dirname(logPath), { recursive: true }); writeFileSync(logPath, ''); }   // 每轮覆盖（父目录不存在先建，不然 ENOENT 直接崩）
/** 父进程自己的输出：终端 + 日志文件 */
const say = (...a) => {
  const s = a.join(' ') + '\n';
  process.stdout.write(s);
  if (logPath) appendFileSync(logPath, s);
};

const steps = [
  ...(SKIP_DOCTOR ? [] : [['doctor.mjs', ['--snap', '-', '--optional']]]),
  ['fetch.mjs', []],
  ['render.mjs', []],
  ['join.mjs', ['--optional']],   // 没有 or-data.json 就安静跳过
  // links.json 必须跟着本轮数据重生：它存的是「模型名 → OpenRouter 链接」，
  // 数据一换（新模型上表 / OR 下架旧页）就跟页面不一致。--out 不要改成别的名字，
  // 默认就写 <DIR>/links.json，和页面用同一份 linkOf 实现。
  ['link.mjs', ['--dump', '--optional']],
  ...(NO_BUILD ? [] : [['build.mjs', WITH_TM ? ['--with-top-missing'] : []]]),
];
if (NO_BUILD) say('↷ --no-build：已跳过 build（新数据已落盘，页面等解读写好后用 build.mjs --obs 一次注入）');

for (const [script, extra] of steps) {
  say(`\n$ ${runCmd(script, ...pass, ...extra)}`);
  // 子进程输出走管道：一边转发到终端，一边落进日志文件
  const r = spawnSync(process.execPath, [path.join(HERE, script), ...pass, ...extra],
    { stdio: ['inherit', 'pipe', 'pipe'], encoding: 'utf8' });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (logPath) {
    if (r.stdout) appendFileSync(logPath, r.stdout);
    if (r.stderr) appendFileSync(logPath, r.stderr);
  }
  const optional = extra.includes('--optional');
  if (r.status !== 0 && !optional) {
    say(`\n❌ ${script} 失败（退出码 ${r.status}）`);
    process.exit(r.status ?? 1);
  }
}
say('\n✅ 完成');
say(`写解读：${runCmd('summary.mjs', '--compact')}   （精简摘要）`);
say(`写好解读后：${runCmd('check-obs.mjs', '--obs', '<解读片段.html>')}  校对 →  ${runCmd('build.mjs', '--obs', '<解读片段.html>', '--with-top-missing')}`);
if (!argv('--obs') && !process.env.MKL_OBS) {
  // all.mjs 不自动写解读，所以默认只留占位。但 build.mjs 现在会在「上一份已经有解读、
  // 本轮又没给 --obs」时沿用它（不静默抹掉）。所以提示得看**实际结果**，不能一律说“空位”——
  // 否则就会明明保留了旧文案、却告诉用户页面是空的（反过来也同样误导）。
  const outFile = path.join(argv('--dir') ?? process.env.MKL_DIR ?? path.join(os.tmpdir(), 'model-killing-line'), 'index.html');
  const hasObs = (() => {
    try { return !readFileSync(outFile, 'utf8').includes('本轮解读尚未写入'); } catch { return false; }
  })();
  say(hasObs
    ? '↩️ 解读区沿用了上一份已写好的内容（本轮没传 --obs）。要换文案：--obs <片段.html>'
    : `⚠️ 解读区目前是空位（#llm-obs 未灌入）。写好解读后跑：${runCmd('build.mjs', '--obs', '<解读片段.html>', '--with-top-missing')}`);
}
if (logPath) say(`日志已存：${logPath}`);
