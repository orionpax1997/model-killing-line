# 跨榜不变式（改脚本时别破坏）

改代码前读；改完跑 `doctor.mjs` 静态自查。

- **网络只走 `lib/net-fetch.mjs` 的 `getText`**：node 内置 `fetch` 不读 `http(s)_proxy`，直连必超时，且以 exit 13 / "unsettled top-level await" 退出、日志里看不出哪个源。`doctor.mjs` 静态检查。
- **一个源挂掉不拖死其它源**：`fetch.mjs` 逐源 try/catch，可选源失败继续、必需源失败最后统一 exit 1。新增驱动器保持此形状。
- **身份键 = model**：harness / agent / effort 不进任何展示面——图上圈、表格徽标、tooltip 三态一致。
- **跨榜归一化只认 `lib/canon.mjs`**：别在 feed 里写第二份 canonKey / override 表；漏一条就出现「榜上有这个模型，AA 那边却找不到分」。
  - `(latest)` = 该系列最新构建：仅名字明确写 `(latest)` 时按家族回退到最新构建，否则宁可判「未实测」。
  - 家族≠同一个模型；档次词元不同不是新旧关系，代际过滤不跨档支配。空词元≠同档：两边都空才叫同档。
- **版本号只留数据层**：`vc-meta.json` / 日志可见，页面与解读不出现（`check-obs.mjs` 会拦截）。
- **效率维取各榜自带口径**：Vals=Duration/Test，AA=Time per Task；科研榜 ⚡ 门槛按分数（30%）非时间；别跨榜比 Duration 绝对值。订阅榜无效率维，不打 ⚡。
- **🔪=2D 前沿，⚡=非前沿子集的 2D 前沿且分数≥榜 ⚡ 下限**（`fastValueMin`；AA=20、VC=50、Finance=50、Science=30、TB=10）。0 分行不当高效。解读里 ⚡ =「同等分数下时长更短」，带分数说口径，别说成吞吐或 AA 时间。
- **⚡ 为空是正常结果**：最快点若正好在前沿上，它只有 🔪 没有 ⚡；`summary.mjs` 会点名最快者是否在前沿。
- **Y 轴跨 tab 不可比**（Index vs 通过率 vs 加权指数 vs 智力）；唯一例外是两张订阅榜同用 AA 智力。tab 顶 `note` 须写清尺子，解读跨榜只做定性比较。
- **阈值唯一真源 = `feeds/<id>.mjs` 的 `zone`**：图、表、`join` 判定同读它。**绘图算法唯一真源 = `lib/chart-common.mjs` / `lib/cost-chart.mjs`**。表格/tooltip 唯有 `lib/table.mjs` / `lib/tip.mjs`。
- **Y 轴上沿默认 `ceil5(最大+2)`**，与 `yMaxFloor` 取大；分数段窄的榜（finance/science）用 `yMaxMode:'exact'`，加新榜时(取整顶−最大)/(顶−底)>10% 就换 exact。
- **高性价比区两条件按本榜分布重算**，不照抄别榜（科研榜 `Index>50% 且 <$5`）。

## 新增榜

- 只改 `feeds/<id>.mjs` + 在 `index.mjs` 注册（顺序 = tab 顺序）；引擎不写榜单名。
- `lib/vals.mjs` 列解析按列数自适应（Vals 表会少/多列），不按榜名分支；多科合成榜（finance/science）只从同一页 Methodology 段（`id="methodology"`→`id="updates"`）解析公式，防 Related 父榜污染；`<span>` 先剥标签再匹配。
- 同步全部代价轴 feed 的 `freeTail` 与 `lagRank`（vc 1 / aa 2 / tb 3 / finance 4 / science 5）。
- feed 字段清单看 `feeds/index.mjs` 附近注释或直接读 `feeds/<id>.mjs`（含 `id/tab/files/optional/fetch/rowsOf/uid/valueOf/effOf/zone/render/compute/summaryOf/linksOf/table/tip/log/coverage/lagRank/pool/highlight`）。
