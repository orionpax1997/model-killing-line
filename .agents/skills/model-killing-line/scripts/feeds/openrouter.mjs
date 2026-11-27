// feeds/openrouter.mjs — OpenRouter Top Weekly 流量（无图表源）
//
// 这个源不画图、也不进 index.html 的 tab：它只产出 or-data.json —— 也就是 join.mjs 的
// **候选池**（`pool: true`）。谁"用了但还没上某张榜"是源之间的关系，判断逻辑在 join.mjs；
// 本文件只负责"池子里有哪些模型、各自多少钱多少用量"。
//
// 为什么不解析 SSR HTML：OpenRouter 的 /models 页面是 Next.js 客户端渲染，SSR HTML 里只有
//   "load more" 骨架和一堆 favicon。真正的数据走 /api/frontend/v1/models/find?order=top-weekly，
//   response 已经按"近 7 天处理 token 数"服务端排好序，top 30 一把抓下来；
//   analytics 块按 model_permaslug 给出每天的 prompt/completion tokens，累加即页面显示的
//   "周 tokens"（页面数字 ≈ analytics 总和，差一天的忽略不计——OpenRouter 自己也只展示这个数字）。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { getText } from '../lib/net-fetch.mjs';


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
      weekly_tokens: r.weekly_tokens,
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

  const URL = 'https://openrouter.ai/api/frontend/v1/models/find?order=top-weekly&input_modalities=text';

  // 走带代理感知的 GET（net-fetch.mjs）：直连不通的环境会自动读 http(s)_proxy 环境变量。
  // 别用内置 fetch——它不读代理环境变量，直连会超时。
  const body = JSON.parse(await getText(URL, {
    'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    accept: 'application/json',
    origin: 'https://openrouter.ai',
    referer: 'https://openrouter.ai/models?input_modalities=text&order=top-weekly',
  }));
  const models = body?.data?.models ?? [];
  const analytics = body?.data?.analytics ?? {};
  if (models.length === 0) throw new Error('no models in /find response — payload shape changed');

  // 累加 analytics → 周 token 总数（页面也是这么算的）
  const weeklyByPermaslug = new Map();
  for (const a of Object.values(analytics)) {
    const key = a.model_permaslug;
    weeklyByPermaslug.set(key, (weeklyByPermaslug.get(key) ?? 0) + (a.total_prompt_tokens ?? 0) + (a.total_completion_tokens ?? 0));
  }

  const out = [];
  for (let i = 0; i < Math.min(topArg, models.length); i++) {
    const m = models[i];
    if (!(m.input_modalities ?? []).includes('text')) continue;
    const pricing = m.endpoint?.pricing ?? {};
    const promptPerToken = parseFloat(pricing.prompt ?? '0');
    const completionPerToken = parseFloat(pricing.completion ?? '0');
    const permaslug = m.permaslug ?? m.slug;
    out.push({
      rank: i + 1,
      name: m.name,
      short_name: m.short_name,
      provider: m.author,
      provider_display: m.author_display_name,
      slug: m.slug.split('/')[1], // 去掉 org 前缀，留模型 slug 给归一化用
      permaslug,
      input_price: promptPerToken * 1e6,    // USD per 1M tokens
      output_price: completionPerToken * 1e6,
      context_length: m.context_length ?? 0,
      is_free: m.endpoint?.is_free ?? (promptPerToken === 0 && completionPerToken === 0),
      weekly_tokens: weeklyByPermaslug.get(permaslug) ?? 0,
      created_at: m.created_at ?? null,
    });
    if (out.length >= topArg) break;
  }

  writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  log(`source: ${URL}  parsed: ${models.length}  kept(text): ${out.length}  → ${OUT}`);
  log('top3:', out.slice(0, 3).map((r) => `#${r.rank} ${r.short_name} ($${r.input_price}/$${r.output_price}, ctx=${r.context_length}, is_free=${r.is_free})`).join(' | '));

  // ---- OR 完整模型 id 清单 → or-ids.json ----
  // 用途：lib/openrouter.mjs 用它判断「这个 org/slug 在 OR 上真的存在吗」。
  // 不存在就退回搜索页——AA 上新模型一上榜，手写的 slug 映射必然漏，拼出来的详情页是软 404。
  // 拉失败不影响本源的榜单数据（只是链接不做存在性校验）。
  try {
    const idsBody = JSON.parse(await getText('https://openrouter.ai/api/v1/models', {
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      accept: 'application/json',
    }));
    const ids = (idsBody?.data ?? []).map((m) => m.id).filter(Boolean);
    if (ids.length) {
      writeFileSync(path.join(DIR, 'or-ids.json'), JSON.stringify({ generated: new Date().toISOString().slice(0, 10), ids }, null, 0) + '\n');
      log(`OR 模型 id 清单: ${ids.length} 个 → or-ids.json（详情页链接存在性校验用）`);
    }
  } catch (e) {
    log(`⚠️ OR 模型 id 清单拉取失败（详情页链接不做存在性校验）: ${e.message}`);
  }
}
