# 跨榜不变式（改脚本时别破坏）

改代码前读；改完跑 `doctor.mjs` 静态自查。

- **网络只走 `lib/net-fetch.mjs` 的 `getText`**：node 内置 `fetch` 不读 `http(s)_proxy`，直连必超时，且以 exit 13 / "unsettled top-level await" 退出、日志里看不出哪个源。`doctor.mjs` 静态检查。
- **一个源挂掉不拖死其它源**：`fetch.mjs` 逐源 try/catch，可选源失败继续、必需源失败最后统一 exit 1。新增驱动器保持此形状。
- **身份键 = model**：harness / agent / effort 不进任何展示面——图上圈、表格徽标、tooltip 三态一致。
- **跨榜归一化只认 `lib/canon.mjs`**：别在 feed 里写第二份 canonKey / override 表；漏一条就出现「榜上有这个模型，AA 那边却找不到分」。
  - `(latest)` = 该系列最新构建：仅名字明确写 `(latest)` 时按家族回退到最新构建，否则宁可判「未实测」。
  - 家族≠同一个模型；档次词元不同不是新旧关系，代际过滤不跨档支配。空词元≠同档：两边都空才叫同档。
- **版本号只留数据层**：`vc-meta.json` / 日志可见，页面与解读不出现（`check-obs.mjs` 会拦截）。
- **效率维取各榜自带口径**：Vals=Duration/Test，AA=Time per Task；别跨榜比 Duration 绝对值。订阅榜与游戏榜无效率维（feed 不声明 `effOf`），不打 ⚡——游戏榜的生成时长/步数是生成过程元数据，没有可见依据不拿来标模型。
- **🔪=2D 前沿，⚡=非前沿子集的 2D 前沿且分数过区线**：有 ⚡ 的五张代价轴榜（AA/VC/TB/金融/科研）的 🔪 与 ⚡ 用**同一条分数门槛 = 本榜高性价比区 Y 阈值（`zone.value`）**（renderCostChart 默认 `frontierFilter`/`fastValueMin`，各 feed `compute()` 同值）：前沿线起点落在高性价比区内，⚡ 只标过区线的非前沿点；游戏榜同门槛只管 🔪、没有 ⚡。分数没过区线的点只画背景圆点——纯 Pareto 下最便宜的弱点也是「前沿」，拿它当线头（或拿同级弱点当 ⚡）没有选型意义。解读里 ⚡ =「同等分数下时长更短」，带分数说口径，别说成吞吐或 AA 时间。
- **⚡ 为空是正常结果**：最快点若正好在前沿上，它只有 🔪 没有 ⚡；`summary.mjs` 会点名最快者是否在前沿。
- **Y 轴跨 tab 不可比**（Index vs 通过率 vs 加权指数 vs 智力）；唯一例外是两张订阅榜同用 AA 智力。tab 顶 `note` 须写清尺子，解读跨榜只做定性比较。
- **阈值唯一真源 = `feeds/<id>.mjs` 的 `zone`**：图、表、`join` 判定同读它。**绘图算法唯一真源 = `lib/chart-common.mjs` / `lib/cost-chart.mjs`**。表格/tooltip 唯有 `lib/table.mjs` / `lib/tip.mjs`。
- **署名唯一真源 = `lib/credit.mjs`**：`AUTHOR` 出现在页脚与 `<meta name="author">` / OG 卡片。别处写死作者名（包括旧署名）会被 `doctor.mjs` 抓到。**图表内不放角标水印**；页脚只留一行免责声明 + 「完整数据来源」链接（作者要求精简）。
- **抓取必须走公开接口 + 诚实 UA**：`lib/net-fetch.mjs` 的默认 UA 是 `model-killing-line/1.0`，各 feed 可追加但**不得伪装浏览器**、不得伪造 `origin` / `referer`。OpenRouter 旧版用内部前端接口 + 伪装 Chrome 违反了其 ToS（禁止 crawler / bypass technical measures），已改走公开的 `/api/v1/models`。改数据源前先看 `SOURCES.md` 的合规状态表。
- **候选池口径 = 新上架，不是周用量**：公开 API 没有用量字段，`or-data.json` 按 `created` 降序。解读里写「T/周」「周用量」「用得最多」就是在引用已停用的数据源，`check-obs.mjs` 第 6 项会拦。
- **许可双轨不可合并**：代码 Apache-2.0 / 内容 CC BY-SA 4.0。CC BY-SA 的「相同方式共享」是挡住「扒图做付费内容」的那条，换成纯 CC BY 或 MIT+署名声明都会丢掉这个约束力。
- **字体表唯一真源 = `lib/fonts.mjs`**：页面（`page.css` 的 `__FONT_*__` 占位，build 替换）与 SVG 图内文字（直接引 `FONT_SANS`）共用同一份栈；任何地方再写一份字面量字体栈都会让图里图外不一致，`doctor.mjs` 会告警。
- **日期口径唯一真源 = `lib/dates.mjs`**：页头报告日期、各榜 meta 的 `generated`、`links.json`、doctor 新鲜度都走 `today()`（时区 `REPORT_TZ`，默认 `Asia/Shanghai`）。**禁止 `new Date().toISOString().slice(0,10)`**——那是 UTC，而 cron 是本地 06:00 跑（= 前一天 22:00 UTC），页头会连续两轮写同一个日期，读者以为页面没更新，`build.mjs` 的 obs-stale 判定也会跟着误报。`doctor.mjs` 静态拦截这个写法。
- **Y 轴上沿默认 `ceil5(最大+2)`**，与 `yMaxFloor` 取大；分数段窄的榜（finance/science）用 `yMaxMode:'exact'`，加新榜时(取整顶−最大)/(顶−底)>10% 就换 exact。
- **高性价比区两条件按本榜分布重算**，不照抄别榜；但成本门槛原则上统一 **$2 内**（aa/vc/tb/finance/science 同尺）；唯一例外是游戏榜 `cost < $0.2`——单份策略成本本就只到个位数美元，$2 的区会占满整张图、圈不住「便宜」（理由见 `feeds/game.mjs` 的 zone 注释）。各榜只调 Y 阈值（如科研榜 `Index>50%`、游戏榜 `战力指数>1000`）。

## 新增榜

- 只改 `feeds/<id>.mjs` + 在 `index.mjs` 注册（顺序 = tab 顺序）；引擎不写榜单名。
- `lib/vals.mjs` 列解析按列数自适应（Vals 表会少/多列），不按榜名分支；多科合成榜（finance/science）只从同一页 Methodology 段（`id="methodology"`→`id="updates"`）解析公式，防 Related 父榜污染；`<span>` 先剥标签再匹配。
- 同步全部代价轴 feed 的 `freeTail` 与 `lagRank`（vc 1 / aa 2 / tb 3 / finance 4 / science 5 / game 6；总数变了时 freeTail 的「N榜暂缺」也要跟着改）。
- feed 字段清单看 `feeds/index.mjs` 附近注释或直接读 `feeds/<id>.mjs`（含 `id/tab/files/optional/fetch/rowsOf/uid/valueOf/effOf/zone/render/compute/summaryOf/linksOf/table/tip/log/coverage/lagRank/pool/highlight`）。
