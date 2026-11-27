// families.mjs — 订阅两榜（CommandCode / OpenCode Go）共用的「同族多代」清洗
//
// 两个榜单都会把一款模型的历代版本都列出来（Claude Opus 4.6/4.7/4.8/5、Muse Spark 1.2/1.3、
// DeepSeek V4/V4.1 …）。直接全画上去会有两种冗余：
//   1. 旧代被新代全面压制（智力不低、次数不少）——纯粹是同一款模型的旧版本；
//   2. 同族同 tier 官方给的额度/请求数**完全相同**（= 同一个价），多点重合、表里只差版本号。
// 这两个过滤原来在 fetch-plans.mjs 与 fetch-go.mjs 里各写了一遍（连注释都抄），
// 改一条规则要记得改两处。现在只在这里实现，两边传入各自的行与日志措辞。
//
// 注意这两条判定**不是** Pareto 支配（那是绘图层 chart-common.efficientSet 的事）：
//   · 族内弱支配：新一代要在智力 + 次数两轴都**不差**（且至少一轴更好）才允许淘汰旧代。
//     不能简单按版本号取最大——DeepSeek V4 Pro 是唯一 Pro 档、V4.1 只有 Flash，
//     按版本号会把 Pro 删掉；MiniMax M2.5 比 M3 次数更多，也会被删。
//   · 同请求数去重：只认"官方给了同一个数"，因此对还没评分（index == null）的行同样生效。

import { tierCompatible } from './canon.mjs';

/** 'MiniMax-M2.5' → { fam: 'MiniMax-M', ver: '2.5' }；没有版本号的 → { fam: name, ver: null } */
const splitFamVer = (name) => {
  const m = name.match(/^(.*?)(\d+(?:\.\d+)*)(.*)$/);
  if (!m) return { fam: name, ver: null };
  return { fam: m[1].replace(/[-\s]+$/, '').trim(), ver: m[2] };
};

/** 版本号比较（数值感知："4.10" > "4.9"，"4.6" > "4") */
const vcmp = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

/**
 * 清洗同族多代。返回 { kept, superseded, sameReqDropped, final }：
 *   kept            族内弱支配过滤后的行（已带 family / gen 字段）
 *   superseded      被同族新一代支配而移除的行（供日志/数据留痕）
 *   sameReqDropped  同族同额度去重移除的行
 *   final           最终按 requests 升序的行
 */
export const cleanFamilies = (rows, {
  dominationLabel = '代际过滤',
  sameReqLabel = '同请求数去重',
  sameReqNote = '同族同价，只留最新一代',
  // 代际过滤的判据（默认就是绘图用的 Y 值）。与绘图口径**刻意分开**：
  // “旧代被新代取代” 是事实判定，不该因为绘图换了尺子就失效——绘图用 AA 单源时，
  // 旧代往往只有 CommandCode 自己的分（AA 没测），此时用该行**可得的最高分**
  // （AA 优先、CC 兜底）来比，判定方向仍然是“新代更强”。
  // ⚠️ 名字不能叫 valueOf：解构默认值会被 Object.prototype.valueOf 抢走（原型上的那个
  //   不是函数箭头，调用会报 "Cannot convert undefined or null to object"）。
  scoreOf = (r) => r.index,
  // 未实测的行（旧代 / 新模型）也参与代际判定吗？
  //   false（默认，OpenCode Go 榜用这个）：没分 → 不参与，旧代留在表里。
  //   true（CommandCode 榜用这个）：旧代被“同族、版本号更高、已被 AA 实测、官方次数不更少”
  //   的新代表代时也移除——"被新一代取代"是代际事实，不该因为旧代没被 AA 测过就留在表里。
  //   注意此时不能比智力（我方没分），只比次数；否则会把 GPT-6 Luna 这类当前代误删。
  dominateUnscored = false,
  log = true,
} = {}) => {
  // ---- 1. 族内弱支配过滤：同一族只留新一代，且必须"支配"才淘汰 ----
  const fams = new Map();
  for (const r of rows) {
    const { fam, ver } = splitFamVer(r.model);
    if (ver == null || scoreOf(r) == null) continue;   // 无分：当不了支配者
    if (!fams.has(fam)) fams.set(fam, []);
    fams.get(fam).push({ ...r, _ver: ver, _tier: r.tier ?? 'off-peak' });
  }
  const superseded = [];
  const kept = [];
  for (const r of rows) {
    const { fam, ver } = splitFamVer(r.model);
    const myVal = scoreOf(r);
    if (ver == null || (myVal == null && !dominateUnscored)) { kept.push(r); continue; }
    const myTier = r.tier ?? 'off-peak';
    // 支配者可能自己也被更新一代支配（Grok 4.5 ← 4.6 ← 4.7）。取版本号最高的那个当 "by"，
    // 这样留给用户的提示指向最终仍在图上的模型，而不是一个中间态。
    // tier 必须隔离：off-peak 与它的 peak 孪生是同一款模型的两个时段，不是两个档次——
    // peak 价更高 → 次数必然更少，跨 tier 比较会把 peak 当成"被支配的旧代"删掉。
    const dominates = (o) => {
      if (vcmp(o._ver, ver) <= 0) return false;
      if ((o._tier ?? 'off-peak') !== myTier) return false;
      if (scoreOf(o) == null) return false;               // 支配者自己得有分
      if (myVal == null) return (o.requests_month ?? 0) >= (r.requests_month ?? 0);
      return scoreOf(o) >= myVal &&
        (o.requests_month ?? 0) >= (r.requests_month ?? 0) &&
        (scoreOf(o) > myVal || (o.requests_month ?? 0) > (r.requests_month ?? 0));
    };
    // 候选支配者先按版本/分数筛，再**优先挑档次可比的那个**（同档才算新旧关系）：
    // 'GLM-5.2' 应该被 'GLM-5.3' 代替，而不是被同代的 'GLM-5.3 Flash'；
    // 'DeepSeek V4 Pro'（Pro 档）不能被 'DeepSeek V4.1 Flash'（Flash 档）当成旧代删掉。
    const sameTier = (fams.get(fam) ?? []).filter(dominates).filter((o) => tierCompatible(o.model, r.model));
    const doms = sameTier.length ? sameTier : [];
    const dom = doms.length
      ? doms.reduce((a, b) => (vcmp(b._ver, a._ver) > 0 || (b._ver === a._ver && b.requests_month > a.requests_month) ? b : a))
      : null;
    if (dom) superseded.push({ model: r.model, index: myVal, requests: r.requests_month, by: dom.model });
    else kept.push(r);
  }
  if (log && superseded.length) {
    console.log(`${dominationLabel}: ${superseded.length} 个被同族更新一代支配而移除`);
    for (const x of superseded) console.log(`  ${x.model} (智力${x.index}/${Math.round(x.requests).toLocaleString()}次) ← ${x.by}`);
  }

  // family / gen 必须在任何按族分组的逻辑之前算好（下面的同请求数去重要按族分组，
  // 顺序反了会拿到一堆 undefined 当族名，静默什么都不删）。
  for (const r of kept) {
    const { fam, ver } = splitFamVer(r.model);
    r.family = fam;
    r.gen = ver;
  }

  // ---- 2. 同请求数去重：同族同 tier 官方额度**完全相同**的多代，只留最新 ----
  // Claude Opus 4.6/4.7/4.8/5 官方月请求数都是 2,990（单价同为 $5/$25/$0.5），
  // 四点在图上完全重合、表格里是四行一模一样的数，除了版本号没有任何区别信息 → 只留 Opus 5。
  // 同代（gen 相同）的两个模型请求数撞了不动——那是同代不同档次，撞数只是巧合。
  const byFamReq = new Map();
  for (const r of kept) {
    const k = `${r.family}|${r.tier ?? 'off-peak'}|${r.requests_month}`;
    if (!byFamReq.has(k)) byFamReq.set(k, []);
    byFamReq.get(k).push(r);
  }
  const sameReqDropped = [];
  const afterSameReq = [];
  for (const r of kept) {
    const arr = byFamReq.get(`${r.family}|${r.tier ?? 'off-peak'}|${r.requests_month}`);
    const newer = arr && arr.length > 1 ? arr.find((o) => vcmp(o.gen ?? '', r.gen ?? '') > 0) : null;
    // index 也带上：写解读时要说"上一代 X 分"，被去重的旧代同样要能查到分
    if (newer) { sameReqDropped.push({ model: r.model, index: scoreOf(r), requests: r.requests_month, by: newer.model }); continue; }
    afterSameReq.push(r);
  }
  if (log && sameReqDropped.length) {
    console.log(`${sameReqLabel}: ${sameReqDropped.length} 个（${sameReqNote}）`);
    for (const x of sameReqDropped) console.log(`  ${x.model} (${Math.round(x.requests).toLocaleString()} 次/月) ← ${x.by}`);
  }

  const final = afterSameReq.sort((a, b) => (a.requests_month ?? -1) - (b.requests_month ?? -1));
  return { kept, superseded, sameReqDropped, final };
};
