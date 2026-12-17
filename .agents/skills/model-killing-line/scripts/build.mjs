// build.mjs — 把各源（feeds/<id>.mjs）的图表 + 表格 + tooltip 组装成单文件 index.html
//
// 评测榜按注册表顺序各占一个 tab（图 + 表），最后一块联合解读。
// 序号、列名、徽标判据和 tooltip 内容由各 feed 定义。
//
// 可选 --with-top-missing（或 MKL_INCLUDE_TOP_MISSING=1）会把 OpenRouter Top 里
// "用了但还没上某张榜"的模型嵌进表格：上一代型（黄色行）挂在锚点上方，纯免费型（青色行）置顶。
// 判定逻辑在 join.mjs（源之间的关系），本文件只按 predecessor.board 把行分给对应表格。
// 需要 top-missing.json（join.mjs 这一步后处理生成）。
//
// 用法: node scripts/build.mjs [--dir <dir>] [--out <index.html>] [--with-top-missing] [--obs <html文件|->]
//   依赖每张榜的 <id>-data.json + <id>-chart.svg 都已生成（缺哪个就少哪个 tab）
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { argv, outputDir, outputPath, runCmd } from './lib/net-fetch.mjs';
import { logoFileOf, logoFileOfRow, logoUriOf } from './lib/logos.mjs';
import { REPORT_FEEDS } from './feeds/index.mjs';
import { loadBoards } from './lib/boards.mjs';
import { zoneLabel } from './lib/zones.mjs';
import { renderBenchRows } from './lib/table.mjs';
import { PAGE_TIP_HELPERS } from './lib/tip.mjs';
import { injectFonts } from './lib/fonts.mjs';
import { AUTHOR, COPYRIGHT, REPO, SITE } from './lib/credit.mjs';
import { today } from './lib/dates.mjs';

const DIR = outputDir();
const OUT = outputPath(DIR, 'index.html');
const WITH_TOP_MISSING = process.argv.includes('--with-top-missing') || process.env.MKL_INCLUDE_TOP_MISSING === '1';
/** 页面里的命令要转义：`<解读片段.html>` 直接写进 <code> 会被当成标签 */
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// LLM 解读注入：--obs <html文件|->（- 从 stdin 读）。内容直接填进 #llm-obs 占位。
const OBS = (() => {
  const v = argv('--obs') ?? process.env.MKL_OBS;
  if (!v) return '';
  return v === '-' ? readFileSync(0, 'utf8') : readFileSync(v, 'utf8');
})();

// ---- 重跑保护：本轮没给 --obs，但上一份 index.html 里已经写过解读 ----
// 以前这里直接退回占位框 → 「只是想调一下样式」或「忘了带 --obs」就把写好的八段解读
// 静默覆盖成“本轮解读尚未写入”。解读是这轮唯一不可再生的产物（脚本不生成文案），
// 所以宁可沿用旧文案并明确告警，也不要无声地把它抹掉。
// 提取靠下面两行注释标记（OBS_START / OBS_END），不靠“后面踉着什么标签”——
// 以前按 `<div class="card">` 当结尾，没有 --with-top-missing 时那个 card 不存在，就提不出旧文案。
const OBS_START = '<!--obs-start-->';
const OBS_END = '<!--obs-end-->';
const PREV_OBS = (() => {
  if (!existsSync(OUT)) return '';
  const prev = readFileSync(OUT, 'utf8');
  let body = '';
  const i = prev.indexOf(OBS_START), j = prev.indexOf(OBS_END);
  if (i >= 0 && j > i) {
    body = prev.slice(i + OBS_START.length, j).trim();
  } else {
    // 向下兼容：带标记之前的旧页面（标记是后加的）。按「本卡片的闭合 </div>」取：
    // 卡片是两格缩进，内层的 div 缩进更深，所以行首恰好两个空格 + </div> 只能是不卡片的结束。
    const k = prev.indexOf('<div id="llm-obs">');
    if (k >= 0) {
      const rest = prev.slice(k);
      const m = rest.match(/^<div id="llm-obs">([\s\S]*?)\n  <\/div>/);
      if (m) body = m[1].trim();
    }
  }
  // 占位框 / 空内容不算“已写过解读”
  if (!body || body.includes('本轮解读尚未写入')) return '';
  return body;
})();

// ---- 沿用的旧解读到底还准不准？----
// 「沿用而不抹掉」是对的（解读是唯一不可再生的产物），但页面会出现**新表 + 旧数字**：
// 表和图是本轮数据，解读却写着上一轮的分数、上一轮的 tab 数。以前只打一行 `↩️`，
// 极易带着旧数字发布。这里做两件事：
//   1. 从上一份页面里抠出它的生成日期；
//   2. 比**数据文件 mtime** 与上一份页面的 mtime：数据比页面新 = 解读必然是旧的。
// 命中任一条就在页面上插一条醒目的黄条（不只是控制台），并给出重写命令。
const PREV_GEN_DATE = (() => {
  if (!existsSync(OUT)) return null;
  const prev = readFileSync(OUT, 'utf8');
  return prev.match(/<time datetime="(\d{4}-\d{2}-\d{2})" id="stale-date">/)?.[1]
    ?? prev.match(/报告生成日期 (\d{4}-\d{2}-\d{2})/)?.[1]
    ?? null;
})();
const DATA_NEWER_THAN_PREV = (() => {
  if (!existsSync(OUT)) return [];
  const base = statSync(OUT).mtimeMs;
  const out = [];
  for (const feed of REPORT_FEEDS) {
    for (const f of Object.values(feed.files ?? {})) {
      if (!f) continue;
      const p = path.join(DIR, f);
      if (!existsSync(p)) continue;
      if (statSync(p).mtimeMs > base) out.push(f);
    }
  }
  for (const f of ['top-missing.json', 'or-data.json']) {
    const p = path.join(DIR, f);
    if (existsSync(p) && statSync(p).mtimeMs > base) out.push(f);
  }
  return [...new Set(out)];
})();

// ---- OpenRouter Top 缺口（仅 --with-top-missing 时注入；可选 top-missing.json）----
const topMissingPath = path.join(DIR, 'top-missing.json');
if (!WITH_TOP_MISSING && existsSync(topMissingPath)) {
  // 有了 top-missing.json 却没开 flag，等于静默丢掉「OR Top 未上榜」卡片 + 表格里的 unbench 行。
  // （两处都只在 WITH_TOP_MISSING 下渲染，页面上看不出少了什么——最难排查的那种退化。）
  console.warn('⚠️ 检测到 top-missing.json 但没传 --with-top-missing：OR Top 缺口卡片与表格里的「尚未上本榜」行将不会出现。');
  console.warn(`   要完整页面请重跑：${runCmd('build.mjs', '--with-top-missing')}`);
}
const topMissing = (WITH_TOP_MISSING && existsSync(topMissingPath))
  ? JSON.parse(readFileSync(topMissingPath, 'utf8'))
  : { successors: [], free: [] };
const TM = {
  successors: topMissing.successors ?? [],
  free: topMissing.free ?? [],
};

// ---- 逐源装配 ----
// 数据装载（行 / 集合 / 链接）在 lib/boards.mjs 一份，summary.mjs / link.mjs 也用它。
const loaded = new Map(loadBoards(DIR, REPORT_FEEDS).map((b) => [b.feed.id, b]));
const boards = [];
for (const feed of REPORT_FEEDS) {
  const b = loaded.get(feed.id);
  const chartPath = path.join(DIR, feed.files.chart);
  if (!b || !existsSync(chartPath)) {
    if (feed.optional) console.log(`${feed.id}: ${feed.files.data}/${feed.files.chart} 未找到，跳过「${feed.tab}」榜`);
    else throw new Error(`missing ${feed.files.data} 或 ${feed.files.chart} — 先跑 fetch.mjs ${feed.id} + render.mjs ${feed.id}`);
    continue;
  }
  boards.push({ ...b, svg: inlineSvg(chartPath, `chart-${feed.domId}`) });
}

// 图表 id：SVG 内联进同一个页面，id 必须唯一，否则图例/裁剪路径会互相覆盖
function inlineSvg(file, id) {
  return readFileSync(file, 'utf8')
    .replace(/<\?xml[^?]*\?>\s*/g, '').trim()
    .replace('id="chart"', `id="${id}"`)
    .replace(/<g class="chart-legend">[\s\S]*?<\/g>/, '')
    // Cached benchmark SVGs from before the legend had its own group.
    .replace(/<line [^>]*y1="38" [^>]*\/>\s*<text [^>]*>Pareto frontier<\/text>\s*<rect [^>]*\/>\s*<text [^>]*>value zone<\/text>\s*<circle [^>]*\/>\s*<text [^>]*>efficient model<\/text>/, '')
    .replace(/<text [^>]*y="22" font-size="14"[^>]*>[^<]*<\/text>(?=\s*<\/svg>)/, '')
    // Trim the space reserved for the standalone heading. Plot labels start below it.
    .replace(/viewBox="0 0 (\d+) (\d+)"/, (_, width, height) => `viewBox="0 25 ${width} ${Number(height) - 25}"`);
}

// ---- logo（页面 tooltip 用）：把所有源里出现过的 logo 内联一份 ----
const usedFiles = [...new Set(boards
  .flatMap((b) => b.rows.map((r) => logoFileOfRow(r) ?? (r.aa_model ? logoFileOf(r.aa_model) : null)))
  .filter(Boolean))];
const LOGO_MAP = Object.fromEntries(usedFiles.map((f) => [f, logoUriOf(f)]));

// ---- 表格行（构建期生成；页面脚本只管交互）----
for (const b of boards) {
  const { feed, rows, sets } = b;
  const t = feed.table;
  const unbench = WITH_TOP_MISSING ? {
    successors: TM.successors, free: TM.free,
    board: feed.id, boardName: feed.boardName, numCols: t.numCols,
    anchorMissing: t.anchorMissing, anchorNote: t.anchorNote,
    prevWord: t.prevWord, freeTail: t.freeTail,
  } : null;
  b.trs = renderBenchRows({
    rows, survivors: sets.survivors, fast: sets.fast, sort: t.sort, cols: t.cols,
    keyOf: (r) => r.k, linkOf: (r) => b.links[r.k], fastTip: t.fastTip,
    board: feed.id, unbench,
  });
}

// ---- tooltip：feed 的 tip(proxy) 只在页面里可用（依赖内联的全局助手）----
//   proxy 是 SVG 的 data-* 字符串集合（全字符串！），所以 feed 里的判定写 === '1'。
const tipSources = boards.filter((b) => b.feed.tip).map((b) => `
const TIP_${b.feed.id.toUpperCase()} = ${b.feed.tip.toString()};
bindTip('chart-${b.feed.domId}', 'card-${b.feed.domId}', 'tip-${b.feed.domId}', (d) => TIP_${b.feed.id.toUpperCase()}(d.el.dataset, d.logo));`).join('\n');

// ---- 页面统计（控制台）：每张榜的前沿 / 区 / 最差，供写解读时核对 ----
// 阈值一起打出来（zoneLabel = 同一个 zone 对象的翻译），不用去翻 feeds/<id>.mjs 源码。
for (const b of boards) {
  const { feed, sets, rows } = b;
  const z = sets.zone ?? [];
  console.log(`${feed.id}: plotted ${sets.plotted?.length ?? sets.scored?.length ?? rows.length}/${rows.length} · `
    + `frontier ${sets.survivors.size}${feed.effOf ? ` · fast ${sets.fast?.size ?? 0}` : ''} · zone ${z.length} (${zoneLabel(feed.zone)})`
    + (z.length ? `: ${z.map((r) => r.model).join(', ')}` : '')
    + (sets.worst ? ` · worst ${sets.worst.model}` : ''));
}

const GEN_DATE = today();
// 沿用旧解读时页面上那条黄条：把「为什么可能是旧的」说清楚（不再是只藏在控制台的 ↩️）。
const staleObsBanner = () => {
  const why = [];
  if (PREV_GEN_DATE && PREV_GEN_DATE !== GEN_DATE) why.push(`上一份页面生成于 ${PREV_GEN_DATE}，本页是 ${GEN_DATE}`);
  if (DATA_NEWER_THAN_PREV.length) why.push(`本轮数据文件比上一份页面新：${DATA_NEWER_THAN_PREV.slice(0, 4).join('、')}${DATA_NEWER_THAN_PREV.length > 4 ? ' 等' : ''}`);
  return `<div class="obs-stale">⚠️ <b>下面的解读是上一轮写的</b>（本轮没传 <code>--obs</code>，为避免抹掉文案而沿用）。`
    + (why.length ? `<br>依据：${why.join('；')}。` : '')
    + `<br>图与表已是本轮数据，<b>解读里的分数 / 名次 / 名单可能已经对不上</b>。重写：<code>${escapeHtml(runCmd('summary.mjs', '--report', '--compact'))}</code> 后 <code>${escapeHtml(runCmd('build.mjs', '--obs', '<解读片段.html>', '--with-top-missing'))}</code></div>`;
};
const number = new Intl.NumberFormat('zh-CN');
const escapeAttr = (text) => escapeHtml(text).replace(/"/g, '&quot;');
const TABS = boards.map(({ feed }, i) => `
        <button class="tab" id="tab-${feed.domId}" type="button" role="tab" aria-controls="board-${feed.domId}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${feed.tab}</button>`).join('');

const socialLink = (url, label, icon) => `
      <a href="${url}" title="${label}" aria-label="${label}" target="_blank" rel="noopener">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icon}</svg>
      </a>`;
const SOCIAL_LINKS = [
  socialLink(`${REPO}`, 'GitHub', '<path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12c0 4.42 2.87 8.17 6.84 9.49.5.09.68-.22.68-.48l-.01-1.87c-2.78.6-3.37-1.18-3.37-1.18-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.64-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.99 1.03-2.69-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.03a9.6 9.6 0 0 1 5 0c1.91-1.3 2.75-1.03 2.75-1.03.55 1.38.2 2.4.1 2.65.64.7 1.03 1.6 1.03 2.69 0 3.84-2.34 4.69-4.57 4.94.36.31.68.92.68 1.85l-.01 2.76c0 .27.18.58.69.48A10 10 0 0 0 22 12c0-5.52-4.48-10-10-10Z"/>'),
  socialLink('https://b23.tv/xqsZEd7', 'B 站', '<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.75" y="7.5" width="18.5" height="13.25" rx="3"/><path d="m7 3.25 4 4.25m6-4.25-4 4.25m-6 6.25 2.5-.9m5 0 2.5.9m-7.5 2.75 1.3 1.1 1.2-1 1.2 1 1.3-1.1"/></g>'),
  socialLink('https://v.douyin.com/6mhIbzfFIAc/', '抖音', '<path fill="currentColor" d="M14 2.25h3.15c.24 2.58 1.85 4.1 4.35 4.3v3.22a8.19 8.19 0 0 1-4.3-1.28v7.26a6 6 0 1 1-6.82-5.94v3.29a2.8 2.8 0 1 0 3.62 2.65z"/>'),
].join('');

const renderGuide = ({ feed, sets }) => {
  const { cost, value, unit, labels } = feed.zone;
  const isPassRate = labels?.[0] === 'Score';
  const metric = isPassRate ? '通过率' : '指数';
  const score = `${value}${unit ?? (isPassRate ? '%' : ' 分')}`;
  return `
          <details class="method">
            <summary>读图说明</summary>
            <div class="method-body">
              <p>${escapeHtml(feed.note ?? '纵轴是这张榜的评测分数。')}横轴越往左成本越低，越往上得分越高。各榜测试的能力不同，分数只在本榜内比较。</p>
              <dl class="chart-key">
                <div><dt><i class="key-frontier" aria-hidden="true"></i>绿虚线 · 斩杀线</dt><dd>沿线的模型在成本和得分之间各有取舍。想压低成本，沿线往左看。想拿更高分，沿线往右看。</dd></div>
                <div><dt><i class="key-zone" aria-hidden="true"></i>浅绿底 · 高性价比区</dt><dd>单次成本低于 $${cost}，且${metric}高于 ${score}。预算有限时可以先看这里。</dd></div>
                ${feed.effOf ? `<div><dt><i class="key-fast" aria-hidden="true"></i>蓝圈 · 高效模型</dt><dd>${sets.fast?.size ? (feed.guideFast ?? '蓝圈标出部分达标的非前沿模型。分数接近时，可以比较它们做完一题要多久。') : '蓝圈用于标记部分达标的非前沿模型，本榜没有单独标出蓝圈。'}</dd></div>` : ''}
              </dl>
            </div>
          </details>`;
};

const renderPanel = ({ feed, rows, sets, svg, trs }, index) => `
    <section class="board" id="board-${feed.domId}" role="tabpanel" aria-labelledby="tab-${feed.domId}"${index === 0 ? '' : ' hidden'}>
      <figure aria-label="${feed.chartTitle}">
        <div class="chart-scroll" id="card-${feed.domId}" role="region" tabindex="0" aria-label="交互图表，可横向滚动">
          ${svg}
          <div class="tooltip" id="tip-${feed.domId}"></div>
        </div>
        <figcaption class="plot-caption">
          <div class="plot-tools">
            <dl class="board-stats">
              <div><dt>图中模型</dt><dd>${number.format(sets.plotted?.length ?? rows.length)}</dd></div>
              <div><dt>前沿模型</dt><dd>${number.format(sets.survivors.size)}</dd></div>
              <div><dt>性价比区</dt><dd>${number.format(sets.zone?.length ?? 0)}</dd></div>
            </dl>
            <button type="button" class="chart-zoom" aria-controls="card-${feed.domId}" aria-pressed="false" hidden>放大图表</button>
          </div>
          ${renderGuide({ feed, sets })}
        </figcaption>
      </figure>
      <details class="rankings">
        <summary><span>模型排名</span><span class="table-total">${number.format(trs.length)} 条记录</span></summary>
        <div class="table-toolbar">
          <p class="result-count" aria-live="polite">${number.format(trs.length)} 条记录</p>
          <div class="table-controls" hidden>
            <label class="model-search"><span class="sr-only">搜索模型</span><input type="search" placeholder="搜索模型名称"></label>
            <button type="button" class="frontier-filter" aria-pressed="false">仅看前沿</button>
          </div>
        </div>
        <div class="table-scroll" role="region" tabindex="0" aria-label="模型排名表，可横向滚动">
          <table>
            <thead><tr>${feed.table.head}</tr></thead>
            <tbody id="tbody-${feed.domId}">${trs.map((tr) => `
              <tr${tr.cls ? ` class="${tr.cls}"` : ''}${tr.title ? ` title="${escapeAttr(tr.title)}"` : ''} data-url="${escapeAttr(tr.url ?? '')}"${tr.frontier ? ' data-frontier' : ''}>${tr.html}</tr>`).join('')}
            </tbody>
          </table>
          <p class="table-empty" hidden>没有匹配的模型。试试其他关键词，或取消前沿筛选。</p>
        </div>
      </details>
    </section>`;

const titles = boards.map((b) => b.feed.tab).join(' × ');

// 解读空位：以前留的是纯空白，打开页面看到一块什么都没有的卡片，很容易被当成渲染坏了。
// 现在给一句说明 + 命令，同时提示这个页面还没完成。
const OBS_PLACEHOLDER = `
      <div class="obs-empty">
        <p>⚠️ <b>本轮解读尚未写入</b>——这块是给 agent 现写的地方（脚本不生成文案）。</p>
        <p>写完解读后重跑：<code>${escapeHtml(runCmd('build.mjs', '--obs', '<解读片段.html>', '--with-top-missing'))}</code></p>
      </div>`;

// 「本轮未归类的 Top 模型」附录已**删除**：join.mjs 从头到尾就把 skipped 定义为
// 「不渲染，只在日志里报」（那三个模型既没上任何榜、也猜不到锚点、又不是免费 = 纯噪音）。
// 以前 build 单方面又渲染成一张卡片，与 join 的契约矛盾；而且卡片里的链接是手拼
// `openrouter.ai/<provider>/<slug>`，绕过了 lib/openrouter.mjs 的存在性校验（与表格里
// 同一个模型一个指向详情页、一个指向搜索页）。要看这几个模型：`node scripts/join.mjs`
// 的日志，或 `summary.mjs` 的「缺口」段。

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${SITE}：${titles}</title>
<meta name="author" content="${AUTHOR}">
<meta name="description" content="${SITE}：${titles}。按单次任务成本对主流大模型做性价比排名，含 Artificial Analysis 与 Vals AI 五张公开榜单及自办的游戏算法策略榜。">
<meta name="copyright" content="${COPYRIGHT} · 内容 CC BY-SA 4.0 / 代码 Apache-2.0">
<meta property="og:type" content="article">
<meta property="og:site_name" content="${SITE}">
<meta property="og:title" content="${SITE}：${titles}">
<meta property="og:description" content="按单次任务成本对主流大模型做性价比排名。作者：${AUTHOR}">
<meta property="og:locale" content="zh_CN">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${SITE}：${titles}">
<meta name="twitter:description" content="按单次任务成本对主流大模型做性价比排名。作者：${AUTHOR}">
<style>
${injectFonts(readFileSync(new URL('page.css', import.meta.url), 'utf8'))}
</style>
</head>
<body>
<header class="masthead" id="top">
  <div class="wrap topbar">
    <h1>模型斩杀线</h1>
    <p class="report-meta"><span class="date-label">报告日期</span> <time datetime="${GEN_DATE}" id="stale-date">${GEN_DATE}</time></p>
    <nav class="social-links" aria-label="作者主页">${SOCIAL_LINKS}
    </nav>
  </div>
</header>
<main class="report-layout">
  <aside class="report-rail" aria-label="报告导航">
    <div class="tabs" role="tablist" aria-label="切换榜单" aria-orientation="vertical">${TABS}
    </div>
    <label class="board-picker" hidden>
      <span class="sr-only">切换榜单</span>
      <select>${boards.map(({ feed }) => `<option value="tab-${feed.domId}">${escapeHtml(feed.tab)}</option>`).join('')}</select>
    </label>
    <a class="insights-link" href="#insights"><span class="insights-label">本期解读</span><span class="insights-arrow" aria-hidden="true">↓</span></a>
  </aside>
  <div class="report-content">
    <p class="stale" id="stale-tip" role="status" hidden>这份报告已超过 15 天，请查看最新版本。</p>
    <section class="benchmarks" id="leaderboards" aria-label="评测榜单">
${boards.map(renderPanel).join('\n')}
    </section>
    <section class="insights" id="insights" aria-labelledby="insights-title">
      <h2 id="insights-title">本期解读</h2>
      ${OBS || !PREV_OBS ? '' : staleObsBanner()}
      <div id="llm-obs">${OBS_START}${OBS || PREV_OBS || OBS_PLACEHOLDER}${OBS_END}</div>
    </section>
  </div>
</main>
<footer class="site-footer" id="sources">
  <div class="wrap footer-inner">
    <p class="footer-note">榜单数据来自第三方公开来源，仅供学习交流，不构成选型或采购建议；商标与原始数据归各权利人所有。<a href="${escapeAttr(REPO + '/blob/main/SOURCES.md')}" target="_blank" rel="noopener">完整数据来源 ↗</a></p>
  </div>
</footer>

<script>
const LOGO_MAP = ${JSON.stringify(LOGO_MAP)};
${PAGE_TIP_HELPERS}
${readFileSync(new URL('page.js', import.meta.url), 'utf8')}
${tipSources}
</script>
</body>
</html>`;

writeFileSync(OUT, html);
console.log('index.html bytes:', html.length, '→', OUT);
// 黄条状态直报：grep 'obs-stale' 会翻到 CSS 类定义，误判；这里只看 banner 本身
const _stale = (!OBS && PREV_OBS && (PREV_GEN_DATE !== GEN_DATE || DATA_NEWER_THAN_PREV.length > 0));
console.log(`黄条 obs-stale: ${_stale ? '有' : '无'}${_stale ? '（沿用上一轮解读，数据已更新）' : ''}`);
if (!OBS && PREV_OBS) {
  console.log('↩️  本轮未传 --obs：沿用了上一份 index.html 里已写好的解读（没有被清空）。');
  if (PREV_GEN_DATE) console.log(`   上一份页面生成于 ${PREV_GEN_DATE}，本页 ${GEN_DATE}${PREV_GEN_DATE === GEN_DATE ? '（同一天）' : '——解读里的数字可能已经过时'}。`);
  if (DATA_NEWER_THAN_PREV.length) {
    console.log(`   ⚠️ 本轮数据文件比上一份页面新（${DATA_NEWER_THAN_PREV.join(', ')}）：解读必然是上一轮的。`);
    console.log('      页面上已插入一条黄色提示条；重写解读：');
    console.log(`      ${runCmd('summary.mjs', '--report', '--compact')}   →   ${runCmd('check-obs.mjs', '--obs', '<解读片段.html>')}   →   ${runCmd('build.mjs', '--obs', '<解读片段.html>', '--with-top-missing')}`);
  }
}
if (OBS) console.log('obs 已灌入本轮解读（TIPS：build --obs <片段> --with-top-missing → 黄条无）');
