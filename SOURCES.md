# 数据来源与第三方声明（SOURCES）

本项目的可视化框架、渲染代码与解读文案为原创，采用 [MIT](LICENSE) 许可。
除此之外，页面所有分数、成本、用量与定价均抄自下列公开榜单，**版权归原榜单方所有**。
数字本身是事实采集，不单独构成著作权作品；整表再分发、转载或批量爬取，请遵守原站点的服务条款（ToS）。

为了保持每张图的归属准确，下列来源和页面上的 `sources` 字段一一对应；更新时请沿用同样维护顺序——新增榜单时在 `feeds/index.mjs` 注册一行，脚注来源会同步生成。

## Artificial Analysis（综合能力榜）

- 来源：[artificialanalysis.ai/leaderboards/models](https://artificialanalysis.ai/leaderboards/models)
- 用途：图 1「综合模型能力」的 Intelligence Index 与 Cost per Task；另外订阅两榜（CommandCode 与 OpenCode Go）Y 轴与归一化也统一只用 AA 的 Intelligence Index。
- 抓取入口：`feeds/aa.mjs`（`URL` 字段），所有行原样留档，显示层再按门槛过滤。
- 署名：图表 footer 的「来源：Artificial Analysis Intelligence Index」、本页的脚注与下方 SOURCES 表共同构成署名。

## Vals AI（编码 / 终端 / 金融 / 科研）

同站四张基准，来源链接与截图日期在各自 `URL` 常量里：

| Tab | 榜单 | URL |
|---|---|---|
| 网站应用构建 | Vals AI Vibe Code Bench v1.1.1 | [https://www.vals.ai/benchmarks/vibe-code-v1-1-1](https://www.vals.ai/benchmarks/vibe-code-v1-1-1) |
| 复杂任务完成 | Vals AI Terminal-Bench 4.0 | [https://www.vals.ai/benchmarks/terminal-bench-4](https://www.vals.ai/benchmarks/terminal-bench-4) |
| 专业金融分析 | Vals AI Finance Index（GDP 加权） | [https://www.vals.ai/benchmarks/finance_index](https://www.vals.ai/benchmarks/finance_index) |
| 科研任务执行 | Vals AI Science Index（三科等权平均） | [https://www.vals.ai/benchmarks/science_index](https://www.vals.ai/benchmarks/science_index) |

- 四张榜同站同构：Cost / Test（log 轴），按成本升序求 Pareto 前沿，左上角为高性价比区。
- 抓取入口：`feeds/vc.mjs`、`feeds/tb.mjs`、`feeds/finance.mjs`、`feeds/science.mjs`。

## OpenRouter（候选池 & Top Weekly 用量）

- 来源：[openrouter.ai/models?order=top-weekly](https://openrouter.ai/models?order=top-weekly)（Top 30 用量排序）
- 用途：`feeds/openrouter.mjs` 通过前端 API `GET /api/frontend/v1/models/find?order=top-weekly` 抓取 Top 30，累加 `analytics` 里的 prompt/completion tokens 得到周用量；问题不是画图，而是为 `join.mjs` 提供「被用但未上榜」的候选池。
- 数据文件：`or-data.json` 只记 rank/name/weekly_tokens，未上传本表的全量逐日明细在内存里聚合。

## CommandCode（订阅榜 Max 10×）

- 来源：[commandcode.ai/docs/plans/max](https://commandcode.ai/docs/plans/max)；辅：[pricing-limits](https://commandcode.ai/docs/resources/pricing-limits)、[plans/pro](https://commandcode.ai/docs/plans/pro)
- 用途：图 6「CommandCode」—— X = 官方每月可跑请求数（log 轴，向右越好），Y = AA Intelligence Index（单源，原因见 `feeds/plans.mjs` 头部注释）。
- 抓取入口：`feeds/plans.mjs`（`SRC` 常量）。

## OpenCode Go（订阅榜 Go）

- 来源：[opencode.ai/console/go](https://opencode.ai/console/go)；Models API：`https://opencode.ai/inference/go/v1/models`
- 用途：图 7「OpenCode Go」—— X = 官方估算每月可跑请求数（log 轴，向右越好），Y = AA Intelligence Index（单源）；只画 Go 档（$10/月），Go Plus / Go Teams 不混入。
- 抓取入口：`feeds/go.mjs`（`SRC` / `MODELS_API` 常量）。

## 图表脚注 & 派生数据的处置

- 页面每张图左上角尾注一直引用上表链接；footer 给出全部来源 URL，`index.html` 页脚还有原文：「榜单数据来自第三方公开来源，仅供学习交流，不构成选型或采购建议」。
- **Benchmark 行的设计原则**（与 `real-api-pricing` 的 README 约定一致）：
  - 只保留最高分那次 harness run（`foldByModel`），其余 harness 的原始分数不分发；
  - AA 订阅榜 Y 值只从 AA 取，CommandCode 自己发出的 Intelligence 列在数据流水线里直接丢弃（不入数据文件），避免把两把不同尺子混进一条 Y 轴；
  - OR 候选池`or-data.json` 只存汇总数，不存 prompt token 明细；
  - 这些过滤都不是再发布的前置授权，只是本项目的截断口径。

## 厂商 Logo 与商标

- `logos/` 下 27 个厂商 logo（Anthropic、OpenAI、Google Gemini、DeepSeek、Meta、Mistral、Qwen、MiniMax、xAI、NVIDIA、Vercel 等）仅用于「这是 X 模型」的指代（nominative fair use），属各厂商商标。它们**不在 MIT 许可范围内**，不得被理解为开源再分发。
- 页面端通过 `logoFileOf` / `logoUriOf` 以 data URI 内联；想去商标化，把 `logos/` 这一目录删掉或替换即可（代码里留了纯字母回退 fallback）。

## 免责 & 不构成背书

- 本页面与 Artificial Analysis、Vals AI、OpenRouter、CommandCode、OpenCode 及所有模型厂商不存在任何隶属、担保或官方联合关系。所有分析均为个人独立作品。
- 引用方式：欢迎转发与科研引用，请保留「来源：Artificial Analysis / Vals AI / OpenRouter …」与 SOURCES 文件链接，不要删除署名。
- 数字快照与版本更新说明见 [build.mjs](./.agents/skills/model-killing-line/scripts/build.mjs) 的注释。

---

**附**：MIT 只覆盖本仓库内的自创原创代码，不转授权任何第三方榜单、Model 名称或品牌标识。
原始数据的再利用遵照各自榜单的条款 / 使用协议。
