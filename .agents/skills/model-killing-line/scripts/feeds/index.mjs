// feeds/index.mjs — 源注册表（顺序 = 页面 tab 顺序）
//
// 一个源 = 一个 feeds/<id>.mjs，包含该源**全部**口径。引擎（lib/）里不出现任何具体榜单的
// 名字；驱动器（fetch / render / build）只读这张注册表，所以新增一个源 = 新建一个
// feed 文件 + 在下面加一行，不用碰驱动器。
//
// feed 文件的字段约定（文件内按这个顺序排，跨源对比时好找）：
//
//   身份     id / tab（页面 tab 名）/ domId（DOM id 后缀）/ heading（表格标题）
//            chartTitle（图内标题）/ boardName（unbench 文案里的榜名）/ sources（脚注来源）
//            files（data / chart / meta 文件名）/ optional（缺数据时跳过还是报错）
//            primary（= 解读「太长不看」的定档依据，只有 aa 有）
//
//   数据口径 rowsOf(raw) → 行数组；uid(r) 身份键；valueOf(r) Y 值；effOf(r) 效率维（越大越好，
//            时间类取负）；zone 高性价比区阈值（画图 / 表格 / 缺口判定共用的唯一一份）
//
//   抓取     fetch({ DIR, OUT, META_OUT, log })：站点解析 + 过滤 + 折叠 + 清洗 + 落盘
//   画图     render({ IN, OUT })：调 lib/cost-chart.mjs 的整图函数，给本源的轴/配色/legend
//   页面     compute(rows) 前沿 / 高效 / 区集合（与图上大圆同一份实现）
//            table 列 / 排序 / 徽标判据；tip(m, logo) tooltip 卡片；linksOf(rows) 模型名 → 链接
//   日志     log(out) → string[]（frontier / fast / zone 名单，写解读时核对）
//
//   后处理   pool: true            —— 这份数据是「候选池」（谁在被用），join.mjs 拿它去问各榜
//            entryOf(row)          —— 池行 → top-missing 条目的公共字段
//            lagRank: 1|2|3        —— 多榜同时缺一个模型时先补哪张（数值小的优先）
//            coverage.index(rows)  —— Map<规范键, 行>：这张榜"有没有"某个模型
//            coverage.labelOf(row) —— 锚点回填用的键（= 表格 uid）
//            highlight(rows)       —— 本榜的 highlight 条目（只有 AA 有：能力信号，与用量无关）
//            signal.entry(a, rows) —— highlight 条目 → top-missing 条目里属于本源的字段
//            注意：这些字段描述的是「源之间怎么对上」，join.mjs 里不出现任何榜单名字。
//
// 无图表的源（openrouter）：标记 chartless + pool，只给 fetch / files / entryOf。
import aa from './aa.mjs';
import vc from './vc.mjs';
import tb from './tb.mjs';
import finance from './finance.mjs';
import science from './science.mjs';
import game from './game.mjs';
import plans from './plans.mjs';
import go from './go.mjs';
import openrouter from './openrouter.mjs';

// 顺序即 tab 顺序：代价轴榜（成本越低越好）在前，最后是候选池（不进 tab；join.mjs 拿它去问各榜覆盖了谁）。
// 金融 / 科研两张指数榜排在编码 / 综合能力 / 终端三张之后：它们是 2026-10 才上线的
// 多科加权指数（金融按 GDP 加权、科研等权），而前三张是读者最常查的；
// 游戏算法策略（自办赛季榜）排在代价轴末位：它是按季整表更替的参照榜，不和
// 长期公开榜抢「同缺先补」的优先级；
// tab 位置也决定了「多榜同缺时先补哪张」（见各 feed 的 lagRank：vc 1 / aa 2 / tb 3 / finance 4 / science 5 / game 6）。
//
// ⚠️ 订阅两榜（plans / go）**保留脚本、默认不调用**：files / fetch / render 全部留着，
//    `render.mjs plans go`、`fetch.mjs plans go`、`summary.mjs plans go` 显式指定时照常跑；
//    但默认一轮（fetch 空参 / render 空参 / doctor / all）不抓、不画、不体检它们。
//    与之前的区别：`always: false`（显式）≠ `optional: true`（失败仍继续）。
//    想跑订阅图或加新榜时，先把该 feed 的 `always: true` 加上再说，不要把 FEEDS 改回默认集。
export const FEEDS = [aa, vc, tb, finance, science, game, plans, go, openrouter];

/** 默认调用集：代价轴六榜 + 候选池；订阅两榜（plans / go）要显式传 id 才跑。 */
export const DEFAULT_FEEDS = FEEDS.filter((f) => f.id !== 'plans' && f.id !== 'go');

/** 可独立渲染的图表源，包括评测和订阅数据。 */
export const CHART_FEEDS = FEEDS.filter((f) => !f.chartless);

/** 页面只展示按次计费的评测榜，解读摘要也用这一组。 */
export const REPORT_FEEDS = CHART_FEEDS.filter((f) => f.table?.kind === 'bench');

/** 抓取顺序：订阅两榜要读 aa-data.json（Y 轴兜底），必须排在 aa 之后 */
export const FETCH_ORDER = ['aa', 'vc', 'tb', 'finance', 'science', 'game', 'openrouter', 'plans', 'go'];

export const byId = (id) => {
  const f = FEEDS.find((x) => x.id === id);
  if (!f) throw new Error(`unknown feed "${id}" — 可用: ${FEEDS.map((x) => x.id).join(' ')}`);
  return f;
};

/**
 * 命令行位置参数 → feed 列表；空参数 = 默认集（plans / go 不参与）；
 * 传 `all` = 全部（含订阅两榜，显式全跑）。
 * 驱动器拿到 feed 列表后，订阅两榜无数据时自动跳过（optional 语义不变）。
 */
export const pickFeeds = (ids) => {
  const wanted = ids.filter((s) => s !== 'all');
  if (ids.includes('all')) return [...FEEDS];
  return wanted.length ? wanted.map(byId) : DEFAULT_FEEDS;
};
