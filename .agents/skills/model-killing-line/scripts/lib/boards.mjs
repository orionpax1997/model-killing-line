// boards.mjs — 把各源的「数据文件 → 行 → 集合（🔪 前沿 / ⚡ 高效 / 区内）→ 链接」读成一组对象
//
// build（拼页面）、summary（写解读用的摘要）、link（查 OpenRouter 链接）三个驱动
// 都要做同一件事：读数据文件、按 feed 的口径算集合、拿链接。以前 build 里内联了一套，
// 另两个驱动各自再写一遍就会走样（尤其"行上多一个 k 字段"这种历史约定）。
//
// 这里只做装载，**不含任何榜单知识**：哪些源、什么口径、哪些列，全部问 feeds/<id>.mjs。
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { CHART_FEEDS } from '../feeds/index.mjs';

/**
 * 读出指定源里有数据的榜，默认装载全部图表源。
 * @returns {{feed, rows, raw, sets, links}[]} 每项：feed=源本身，rows=行（带 k=身份键），
 *   raw=数据文件原样，sets=compute() 的集合，links=uid → OpenRouter URL
 */
export const loadBoards = (DIR, feeds = CHART_FEEDS) => {
  const boards = [];
  for (const feed of feeds) {
    const dataPath = path.join(DIR, feed.files.data);
    if (!existsSync(dataPath)) continue;
    const raw = JSON.parse(readFileSync(dataPath, 'utf8'));
    // 身份键在 feed 里定义；这里补一个 r.k 供表格 / unbench 复用（Vals 两榜历史上就叫 k）
    const all = feed.rowsOf(raw).map((r) => ({ ...r, k: feed.uid(r) }));
    // **显示门槛**：feed.display 决定「哪些行上表 / 上图」（AA：Index > 20；Vibe Code：Score > 30）。
    // 数据文件本身仍是全量——订阅两榜要拿 AA 的低分行当智力源（不然 MiniMax-M3 这类
    // 会被误标成「未实测」），交叉判断（join.mjs）也走全量。
    const rows = feed.display ? all.filter(feed.display) : all;
    const sets = feed.compute ? feed.compute(rows, raw) : {};
    const links = feed.linksOf ? feed.linksOf(rows) : {};
    boards.push({ feed, rows, raw, sets, links });
  }
  return boards;
};
