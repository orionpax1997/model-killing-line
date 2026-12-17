# 八张榜 · 口径速查

各榜细节读对应 `feeds/<id>.mjs` 头注释（数据源、字段、过滤、踩过的坑都在里面）。这里只做对照索引，数字以脚本为准。

| tab | 源 | X | Y | 脚本 |
|---|---|---|---|---|
| 综合模型能力 | Artificial Analysis | Cost/Task（log） | Intelligence Index | `feeds/aa.mjs` |
| 网站应用构建 | Vals AI Vibe Code Bench | Cost/Test（log） | Score % | `feeds/vc.mjs` |
| 复杂任务完成 | Vals AI Terminal-Bench 4.0 | Cost/Test（log） | Score % | `feeds/tb.mjs` |
| 专业金融分析 | Vals AI Finance Index | Cost/Test（log） | Finance Index %（三科 GDP 加权） | `feeds/finance.mjs` |
| 科研任务执行 | Vals AI Science Index | Cost/Test（log） | Science Index %（三科等权） | `feeds/science.mjs` |
| 游戏算法策略 | MODEL WAR 赛季榜（自办，bench.qingtianai.club） | 单份策略生成成本（log） | 战力指数（四人局名次 Plackett–Luce 锚定拟合 ×1000） | `feeds/game.mjs` |
| CommandCode | CommandCode 官方文档 | 官方次/月（log） | 智力（AA 单源） | `feeds/plans.mjs` |
| OpenCode Go | OpenCode Console + models API | 官方次/月（log） | 智力（AA 单源） | `feeds/go.mjs` |

- 前六张 X 越低越好（代价轴）；后两张 X 越多越好（价值轴），高性价比区在右上。代价轴成本门槛：aa/vc/tb/finance/science 统一 `cost < $2`，游戏榜例外 `cost < $0.2`（理由见其 zone 注释）；Y 阈值各榜自定（aa `Index>35`、vc `Score>60%`、tb `Score>30`、finance `Index>60%`、science `Index>50%`、game 战力指数`>1000`）；两张订阅榜同用 AA 智力、阈值统一（≥27 且 ≥100K 次/月）。
- 游戏榜与别不同三点：X 是写一份策略的**生成期一次性成本**（不随场次摊薄，不是 Cost/Test）；Y 是游戏内竞技的锚定指数，**不可与智力/通过率跨榜比数值**，只能定性比档；**没有效率维、不打 ⚡**（生成时长/步数是生成过程元数据，不进展示面）。（前沿线门槛 `分数>zone.value` 是统一规则，见 invariants。）**解读口径：只比这份策略算法的强弱（谁打得强、性价比如何），不提拟合方法。**
- 金融与科研是多科合成指数：仅全分量有分才算入（比终端短）；金融为 GDP 加权 `(1.6×Securities+0.5×Tax)/2.1`，科研为等权三科均值，别混读（科研%可读三科平均，金融%不行）。订阅两榜不解析官方 Intelligence 分（系统性偏高约 11 分且更新不可靠）。
- 显示门槛：AA `Index>20`（图 Y 下界 20）；VC `Score>50%`；Finance `Index>50%`；Science/终端/订阅榜无门槛。门槛只管显示不丢数据（`feed.display` + `lib/boards.mjs` / `render()`），与入图要求（成本为正、X 有坐标）不同：如 AA 的 Muse Wonder Full (Max) 在表里、图上没有。
