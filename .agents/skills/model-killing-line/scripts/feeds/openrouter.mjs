// feeds/openrouter.mjs — OpenRouter 候选池（无图表源）
//
// 这个源不画图、也不进 index.html 的 tab：它只产出 or-data.json —— 也就是 join.mjs 的
// **候选池**（`pool: true`）。谁"用了但还没上某张榜"是源之间的关系，判断逻辑在 join.mjs；
// 本文件只负责"池子里有哪些模型、各自多少钱、多新"。
//
// ============================================================================
// ⚠️ 数据源历史（改回前端接口前请先读完，这关系到合规不是技术偏好）
//
// 旧版走的是 `https://openrouter.ai/api/frontend/v1/models/find?order=top-weekly`，
// 那是个**内部前端接口**，而且为了让它返回数据，代码把 UA 伪装成 Chrome、伪造了
// `origin` / `referer` 请求头。OpenRouter 的 ToS 明确禁止：
//
//   "develop, support or use software, devices, scripts, robots or any other means
//    or processes (such as crawlers, browser plugins, add-ons or any other automated
//    technology) to scrape or copy any information on the Site or the Services;
//    bypass any technical measures implemented by OpenRouter that are designed to
//    prevent scraping"
//
// 伪装 UA + 伪造 origin 踩的正是「bypass technical measures」。所以已改成**公开文档化接口**
// `/api/v1/models`（llms.txt 里明确列出的端点），UA 保持诚实标识，不带任何伪造头。
//
// 代价：公开接口**没有周用量字段**（top-weekly 的 `analytics` 只在前端接口里有，
// 无公开等价端点——`/api/v1/rankings`、`/api/v1/models/top` 均 404）。
// 于是「OR 周用量排名」这一维度取消了，改用公开字段能支撑的语义：
//
//   旧：这个模型在 OR 上周被用得最多（用量大 → 值得关注）
//   新：这个模型在 OR 上**刚上架、榜单还没测**（created 新 → 值得关注）
//
// 两者都是「候选池 = 值得补测的模型」，但新版语义更贴合页面原本的用途：
// unbench 行要回答的是「用了但还没上某张榜」，而不是「谁用得最多」。
// ============================================================================
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { getText } from '../lib/net-fetch.mjs';
import { today } from '../lib/dates.mjs';

/** OpenRouter 公开 API（llms.txt 文档化的端点，非内部接口） */
const MODELS_API = 'https://openrouter.ai/api/v1/models';

/**
 * 请求头：只发诚实标识 + Accept。
 * **不要**加 origin / referer / 伪装 UA —— 那就是旧版被合规否决的原因。
 */
const HONEST_HEADERS = {
  'user-agent': 'Mozilla/5.0 (compatible; model-killing-line/1.0; +https://github.com/orionpax1997/model-killing-line)',
  accept: 'application/json',
};

/** created 距今多少天内算「新上架」（候选池按此排序取前 N） */
const FRESH_DAYS = 180;

// 无图表源：只抓数据。top 参数来自 `node scripts/fetch.mjs openrouter --top N`。
export default {
  id: 'openrouter',
  tab: null,          // 不是 tab：无图表、无表格
  chartless: true,
  files: { data: 'or-data.json' },
  optional: true,
  // 候选池：join.mjs 拿这份数据去问各榜"你覆盖了谁"（依赖排序上排在最后）
  pool: true,
  /** 池行 → top-missing 条目里属于候选池的那部分字段（build 的 unbench 行要的） */
  entryOf(r) {
    return {
      rank: r.rank,
      name: r.name,
      short_name: r.short_name,
      provider: r.provider_display ?? r.provider,
      slug: r.slug,
      or_key: r.slug,          // OR 自己的 slug（详情页路径）= 同一模型的规范键
      created_at: r.created_at,
      fresh_days: r.fresh_days,
      input_price: r.input_price,
      output_price: r.output_price,
      context_length: r.context_length,
      is_free: r.is_free,
    };
  },
  fetch: fetchOpenRouter,
};

async function fetchOpenRouter({ DIR, OUT, log, top }) {
  const topArg = top == null ? 30 : +top;

  const body = JSON.parse(await getText(MODELS_API, HONEST_HEADERS));
  const models = body?.data ?? [];
  if (models.length === 0) throw new Error('no models in /api/v1/models response — payload shape changed');

  const nowSec = Date.now() / 1000;
  const rows = [];
  for (const m of models) {
    if (!(m.architecture?.input_modalities ?? []).includes('text')) continue;
    const pricing = m.pricing ?? {};
    const promptPerToken = parseFloat(pricing.prompt ?? '0');
    const completionPerToken = parseFloat(pricing.completion ?? '0');
    // -1 是 OR 用来表示「按次/动态定价」的哨兵值，不是真价格
    const priceOk = (v) => Number.isFinite(v) && v >= 0;
    const createdAt = m.created ?? null;
    const freshDays = createdAt ? Math.floor((nowSec - createdAt) / 86400) : null;
    rows.push({
      name: m.name,
      short_name: m.name?.includes(': ') ? m.name.split(': ').slice(1).join(': ') : m.name,
      provider: m.id?.split('/')[0],
      provider_display: m.id?.split('/')[0],
      // 去掉 org 前缀留模型 slug 给归一化用；`flint-latest:free` 的 `:free` 是变体后缀不是 slug 本身，
      // 剥掉它——否则 lib/table.mjs 的 tmUrl 会再追加一次变成 `...:free:free`（软 404）。
      slug: (m.id.split('/')[1] ?? m.id).replace(/:free$/, ''),
      permaslug: m.canonical_slug ?? m.id,
      input_price: priceOk(promptPerToken) ? promptPerToken * 1e6 : null,      // USD per 1M tokens
      output_price: priceOk(completionPerToken) ? completionPerToken * 1e6 : null,
      context_length: m.context_length ?? 0,
      is_free: promptPerToken === 0 && completionPerToken === 0,
      created_at: createdAt,
      fresh_days: freshDays,
    });
  }

  // 排序口径：**新上架优先**（created 降序）。
  // 旧版按周用量排序；改为新上架是因为公开 API 没有用量字段（见文件头注释）。
  // 没 created 的排最后（用 Infinity 让它们沉底），不因为字段缺失就丢掉这一行。
  rows.sort((a, b) => (a.fresh_days ?? Infinity) - (b.fresh_days ?? Infinity));

  const out = rows.slice(0, topArg).map((r, i) => ({ rank: i + 1, ...r }));

  writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  log(`source: ${MODELS_API}  parsed: ${models.length}  kept(text): ${out.length}  → ${OUT}`);
  log('排序口径: created 降序（新上架优先）——公开 API 无周用量字段，旧 top-weekly 口径已停用');
  log('top3:', out.slice(0, 3).map((r) => `#${r.rank} ${r.short_name} ($${r.input_price}/$${r.output_price}, ctx=${r.context_length}, ${r.fresh_days}天前)`).join(' | '));

  // ---- OR 完整模型 id 清单 → or-ids.json ----
  // 用途：lib/openrouter.mjs 用它判断「这个 org/slug 在 OR 上真的存在吗」。
  // 不存在就退回搜索页——AA 上新模型一上榜，手写的 slug 映射必然漏，拼出来的详情页是软 404。
  // 同一份响应里就有，不必再发一次请求（旧版为此多打了一次 /api/v1/models）。
  try {
    const ids = models.map((m) => m.id).filter(Boolean);
    if (ids.length) {
      writeFileSync(path.join(DIR, 'or-ids.json'), JSON.stringify({ generated: today(), ids }, null, 0) + '\n');
      log(`OR 模型 id 清单: ${ids.length} 个 → or-ids.json（详情页链接存在性校验用）`);
    }
  } catch (e) {
    log(`⚠️ OR 模型 id 清单写入失败（详情页链接不做存在性校验）: ${e.message}`);
  }
}
