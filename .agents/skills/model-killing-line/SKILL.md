---
name: model-killing-line
description: "Draws the 模型斩杀线 as one self-contained HTML page with cost-versus-score charts and joint 解读: Artificial Analysis, Vals AI Vibe Code Bench, Terminal-Bench, Finance Index, Science Index, and the self-hosted MODEL WAR 游戏算法策略 season board. Use for 斩杀线, coding benchmark charts, or a Pareto frontier of models. The bundled scripts also render standalone CommandCode Max 10× and OpenCode Go quota charts."
---

# model-killing-line

零参数：抓榜 → 画 Pareto 斩杀线 → 自包含 `index.html`（每张评测榜一图一表，加一块联合解读）。评测榜由 `feeds/index.mjs` 的 `REPORT_FEEDS` 决定。**订阅两榜（CommandCode / OpenCode Go）默认不调用，脚本保留**：显式传 `fetch.mjs plans go` / `render.mjs plans go` / `summary.mjs plans go` 才跑，或改 `DEFAULT_FEEDS`。

**代码是唯一真源。** 每个脚本头注释写该榜口径/过滤/坑；改行为先改脚本。本文数字都应在脚本里找到出处。

## 跑一遍（写解读时必经）

```bash
S=.agents/skills/model-killing-line/scripts
node $S/all.mjs --with-top-missing --no-build   # 体检→抓榜→画图→缺口→links.json（页面留到解读注入后一次 build）
node $S/open.mjs                                 # 默认浏览器打开
```

也可以分步重跑（每步独立）：

```bash
node $S/doctor.mjs --snap -    # 自查无全局 fetch + 主机可达 + 新鲜度 + 行数突变
node $S/fetch.mjs              # 可选: fetch.mjs vc tb（指定榜）
node $S/render.mjs
node $S/join.mjs               # → top-missing.json
node $S/link.mjs --dump        # links.json（每轮跟着数据重生，别拿陈旧版）
# —— 写解读（中间动作：拿摘要→现写 HTML→校对） ——
node $S/summary.mjs --report --compact  # 页面评测榜与 OpenRouter 用量、缺口
node $S/summary.mjs --compact aa   # 单榜精简版：约 2.4KB，写单榜解读首选（去掉了 OR 名单和其余行罗列）
node $S/summary.mjs --rank "Claude Fable 5.2"   # 按名查名次（跨榜合并不重）
node $S/check-obs.mjs --obs /tmp/mkl-obs.html   # 校对：名次/数字/方向/版本号/尺子（仅提示，exit 恒 0）
node $S/build.mjs --with-top-missing --obs /tmp/mkl-obs.html  # 注入解读 → index.html（只跑一次）
```

失败行为：`fetch.mjs` 逐源隔离——可选源（tb/finance/science/plans/go/openrouter）失败继续、缺榜少 tab；必需源（aa/vc）跑完其余源后 exit 1。离线重画：`all.mjs --skip-doctor`（或直跑 `render.mjs`/`build.mjs`）。

产物在 `os.tmpdir()/model-killing-line/`（`MKL_DIR` 可覆盖），`index.html` 自包含可拷走。有图有数据的评测榜各有一个 tab。

## 代码结构（一个源 = 一个 feed）

```text
feeds/<id>.mjs   ← 该源全部口径；新增榜 = 新建文件 + index.mjs 注册一行
feeds/index.mjs  ← 注册表（顺序 = tab 顺序）
doctor / fetch / render / join / link / build / summary / check-obs / all  ← 驱动器（见各脚本头注释）
lib/             ← 引擎，无榜单知识：绘图/表格/tooltip/网络/logo/链接/解析/猜上一代；canon.mjs 是跨榜身份归一唯一真源，fonts.mjs 是全站字体表唯一真源，credit.mjs 是作者署名唯一真源，dates.mjs 是报告日期口径唯一真源
```

用户参数：`--dir/--out/--in/--top/--with-top-missing/--obs/--skip-doctor/--snap/--no-build/--compact/--rank`；环境 `MKL_DIR`、`MKL_INCLUDE_TOP_MISSING`、`MKL_OBS`、`MKL_HTTP_TIMEOUT_MS`（默认 30000）。`all.mjs --log <file>` 落盘整轮日志（父目录自动建，`~` 展开）。`--strict` 已废弃：`check-obs.mjs` 不再升失败（obs 写法不限），传了也不报错。

**`all.mjs` 不自动写解读。** 页面 `#llm-obs` 是空位（橙色「尚未写入」提示）。写好后 `build.mjs --obs <file>` 二次注入——别把空解读页面分发。

**重跑不抹解读**：没传 `--obs` 且上一份已有解读时沿用旧内容（行 `↩️`）。但**沿用≠还准**：数据已更新而解读是上一轮时，页面是「新表+旧数字」——`build.mjs` 会比对数据 mtime，在解读正上方插黄条 `div.obs-stale` 并打印重写命令。见黄条必须重写，别分发。同理 `top-missing.json` 存在但没传 `--with-top-missing` 时告警（页面上看不出少了 unbench 行）。

## 解读撰写（LLM 实时写，脚本不生成文案）

每次拿 `summary.mjs --report --compact` 本轮摘要，现写 HTML 片段（`ul.obs`+`li`，模型名用摘要链接），存文件后 `build.mjs --obs` 注入。`check-obs.mjs` 校对五项：模型存在性、分数/代价/时长名次、推测方向、版本号、尺子（仅提示告警，exit 恒 0；obs 写法不限，不要改标点/括号迁就校对器）。名次直接引摘要排行榜（前沿/⚡/区行带 `#名次`）；跨榜参照照抄摘要尺子标注。**解读里所有链接必须带 `target="_blank" rel="noopener"`**（从摘要的 markdown 链接转 HTML 时别漏）。

**榜单只在解读里用中文名，不写 benchmark 原名。** 读者不知道 `Terminal-Bench` 是什么，但知道「复杂任务完成」。对照表（`feeds/*.mjs` 的 `tab` 字段即唯一真源）：

| 原名（摘要/图表/代码里的叫法） | 解读里必须写成 |
|---|---|
| Artificial Analysis / AA | 综合模型能力 |
| Vals AI Vibe Code Bench / Vibe Code | 网站应用构建 |
| Terminal-Bench / 终端 | 复杂任务完成 |
| Finance Index / 金融 | 专业金融分析 |
| Science Index / 科研 | 科研任务执行 |
| MODEL WAR 赛季榜（自办） | 游戏算法策略（tab 本身就是中文名，照写；赛季在数据层，解读不写赛季号） |

摘要里 `──── 综合模型能力 ────` 这种小标题已经就是中文名，照抄即可；`check-obs.mjs` 会抓解读里残留的 `AA` / `Vibe Code` / `Terminal-Bench`。`OpenRouter` / `CommandCode` / `OpenCode` 是**产品名不是 benchmark**，照原样写。

**语气：说人话，不要 AI 感。** 解读是给人刷的，不是给机器人播报的。

- **先说结论，再说依据。** 一句能说清的，不要写三句排比、不要写「综上所述／值得注意的是／综上」这类汇报体。少用「显然、目前来看、整体而言、值得一提」——读起来像小作文。
- **像跟同事聊天，不像写榜单说明。** 可以有口语化表达（「这么便宜，先无脑用它跑回归」「贵有贵的道理，但这价差得有说法」），但别过火油腻。
- **分榜解析不要照抄摘要的榜首罗列**——摘要已经是一张完整的榜了，解读要做的不是复述而是提炼：谁在杀前沿、谁性价比爆了、谁在装好、谁被谁压着打。用「最狠的／最便宜的／最大黑马／最冤的」这种判断语，不要每榜一段以「前沿 X 个」开头。
- **断言要有数。** 但数字别全摆——已经在图和表里有，不要把图的每个点都抄一遍。作者只把让人做抉择的数字带出来：谁比谁便宜几倍、谁同分下快多少、谁在某个榜被压。没数就别说，宁可不说。
- **拉长产业链条，别只给一档。** 允许写「日常用 Ember 够了，想冲一下活就上 Sol，拿命拼就开 Fable」这种把成本分层和任务分层的关联写出来。这是「全榜」整体给出的不是单榜里没有的视角。避免出现「一台买断」单视角的写法。

📌 **太长不看**（第一条，标题就写这四个字，别加「· 全榜三档」之类后缀）：**全榜综合**的三档，不迷信 AA 单榜——每档先说「哪张榜上这个数我敢拍板」，再给横向提醒。**只有三档，写完「能力优先」首条就结束**：不要补「任务换人」段——专科榜翻车（Fable 金融 #9 / 科研 #3 这类）放逐榜那几条里说，别塞进首条。**三档必须分段写**：首条内部用 `<p>` 把「成本优先 / 效率优先 / 能力优先」各自成段（标题 `<strong>` 加粗），不要挤成一整块长文——`page.css` 给首条内的 `<p>` 留了段间间距：

- **成本优先**：……（AA 上最便宜且过门槛的；Vibe Code / 终端榜同样便宜佐证；日常默认）
- **效率优先**：……（AA Time per Task 最短；同时点出其他榜的「同分下更快」⚡，但别只写「快」——带分数）
- **能力优先**：……（AA 封顶；预算紧的降档是 Astra）

> 样本写法（仅示意结构，数字按本轮摘要重填，不要抄）：
>
> 「**成本优先**：[Muse Ember (Max)]，AA 36 分/$0.14/3.8 min，是高性价比区最便宜的，Vibe Code $0.05/63.96%、金融 $0.06/60.91% 同样兜底；错了再升，不心疼钱。**效率优先**：还是它（AA Time per Task 最短）；真要指定同分更快的那类，再看 Vibe Code 的 ⚡（Haiku 76.59%/34m36s、Hydrogen 76.16%/14m25s）、终端榜同分的 Fable 55m07s。**能力优先**：[Claude Fable 5.2 (Max, Default Fallback)] 65 分 $26.54；预算紧退 [GPT-6.2 Astra (Max)] 62 分 $4。」

缺测写「按代际推测」（方向由摘要 `rel` 给，`≤`/`≥` 不写死；不同档只写参照值+不可套用）。

OR Top Weekly 单独成段（量级读 `or-data.json` 的 `weekly_tokens`）。逐榜「⬜ 未实测」直接引用摘要清单，不回数据文件挑。⚡ 不要写成「跑得快」（那是同等分数下时长更短，须带分数说口径）。**图排版信息一律不写进解读**：气泡没放下、图上只有圆点、表里能查——这类跟选型无关，读者也不需要，摘要里的 `⚠️ 图上未标注` 只是提示你别依赖「图上有名字」这个前提，不是让你往正文抄。DTO 不推荐。

**订阅两榜（CommandCode / OpenCode Go）不写进本期解读。** 它们不在页面的 `REPORT_FEEDS` 里（页面只有六张代价轴榜），解读再给它们写一段就是「读者在页面上找不到对应的图和表」。要看订阅数据：`render.mjs plans go` 单独出图 + `summary.mjs plans go` 单榜摘要。

## 改代码前必读（按分支）

- **跨榜不变式 + 新增榜**：读 [`references/invariants.md`](references/invariants.md)（网络/隔离/canon/版本号/⚡/域取整/zone 唯一源/绘图唯一源/新增榜同步项）。
- **各榜口径 + 显示门槛 + 合成公式**：读 [`references/boards.md`](references/boards.md)，细节看 `feeds/<id>.mjs` 头注释。

## 完成标准

- `doctor.mjs`：无全局 fetch、自查通过、主机可达、新鲜度中、行数突变无异常（与快照差 ≥40% 单独告警；量级突变先读 `feeds/<id>.mjs` `fetch()` 头注释，别改阈值凑数）；字体表自查通过（字体栈只写在 `lib/fonts.mjs`，页面与图共用一份）。
- **署名只改 `scripts/lib/credit.mjs`**（`AUTHOR`）：页脚与 `<meta author>` / OG 卡片共用这一份，`doctor.mjs` 会查别处有没有把作者名写死（含旧署名残留）。图表内**不加角标水印**；页脚只放一行免责声明 + 「完整数据来源」链接，**不放许可声明、不放署名行、不放返回顶部**——许可在仓库 LICENSE 文件里即生效，页面写不写不影响法律效力。
- **许可双轨**：代码 Apache-2.0（`LICENSE`）、内容 CC BY-SA 4.0（`LICENSE-CONTENT`）。动到「署名 / 转载」相关的文案时，两处和 `SOURCES.md` 的许可段落要一起改。**两轨都只覆盖自创部分，不转授权第三方榜单数值**——图表虽由本项目渲染，底层数据版权仍归原榜方。
- **抓取只用公开接口 + 诚实 UA**：不得伪装浏览器、不得伪造 `origin`/`referer`、不得打内部前端接口。OpenRouter 曾因此违反其 ToS（禁 crawler / bypass technical measures），已改走 `/api/v1/models`；代价是失去周用量维度，候选池口径改成「新上架」(`created` 降序)。各源合规状态见 `SOURCES.md` 的表。
- **字体只改 `scripts/lib/fonts.mjs`**（`FONT_SANS` / `FONT_SERIF` / `FONT_MONO`）：栈内按「尽量好看的放前、没有就降级」排。`page.css` 用 `__FONT_*__` 占位（build 替换），SVG 直接引 `FONT_SANS`；**不要在 CSS / feed 里再写字面量字体栈**（`doctor.mjs` 会告警）。
- **字体栈必须兼顾别人的机器**（读者在 macOS / Windows / Linux 上打开）：三组栈都要覆盖各平台**默认字体**，且按此顺排——具体好看的字体名 → 系统关键字（`system-ui` / `ui-monospace` / `ui-serif`）→ 通用族。已知两个“拓栈”坑写在 `fonts.mjs` 头注释：`ui-*` 关键字 / `Courier New`+`Arial` 在 Linux 上是 Liberation 的别名，写前面会把偏好字体全堵住。改完用 `print-to-pdf` + `pdffonts` 验证实际落的字族。
- `build.mjs` 打印的 frontier/fast/zone 名单与页面表格 🔪/⚡/区同一份 `compute()`，连阈值判据一起；`labeled: X/N` 的未放下项只是排版结果，**不进解读**。
- `index.html`：hover 出卡片；行与模型名可点（OR 详情，无则搜索）；页头生成日期（`lib/dates.mjs` 的 `today()`，按 `REPORT_TZ` 算，**不是 UTC**），超 15 天过期提示。
- 解读基于本轮数据且已跑 `check-obs`（仅提示）；📌 首条标题就是 **📌 太长不看**（不加「· 全榜三档」），**只有三档**（成本优先 / 效率优先 / 能力优先，名不能去掉，**不写「任务换人」段**）——三档都带跨榜佐证（不只 AA）；**三档各占一个 `<p>` 段落**，不能挤成一整块；语气像跟人说话，不照搬摘要罗列。
- 解读只写页面上的六张代价轴榜（+ OR Top Weekly）；游戏算法策略是自办赛季榜，分数是游戏内名次拟合的锚定战力指数，**只能定性比强弱档，不和智力/通过率混读**（见 `feeds/game.mjs` 头注释）；**订阅两榜（CommandCode / OpenCode Go）不进解读**——它们不在页面 tab 里。
