// lib/zones.mjs — 高性价比区 / Pareto 阶梯的**判定逻辑**（阈值不在这里）
//
// 阈值是各源自己的口径，定义在 feeds/<id>.mjs 的 `zone` 字段里；这里只放怎么判。
// 以前这里有一份 ZONES 表，同时被 render 与 build 引用——两个消费者各自取一份常量，
// 想给某张榜调阈值就得记住"改的是这里"，而图上的区/表格里的名单是否一致全靠人盯着。
// 现在阈值跟着源走，消费者拿的是同一个对象。
//
// 判定方向：
//   · 代价轴（aa / vc / tb）：成本"越低越好"，区在**左上**，两边取严格不等号。
//   · 价值轴（plans / go）：次数"越多越好"，区在**右上**，两边取 ≥，缺值一律不算。
// 阈值本身的取舍理由写在对应 feeds/<id>.mjs 的 `zone` 注释里（代码是唯一真源）。

import { fmtReq } from './chart-common.mjs';   // 请求数格式化（1k → "1k"），与坐标轴同一份

// 订阅两榜 Pareto 阶梯的最小步长：智力只给 1 位小数，+0.1 这种步是测量噪声。
// 画图（feeds）与表格（build）必须用同一个值，否则阶梯点数和 🔪 数会对不上。
export const MIN_STEP = 0.5;

/**
 * zone 阈值 → 一行人话（"Index > 35 且 Cost < $2" / "智力 ≥ 35 且 ≥ 100k 次/月"）。
 *
 * 阈值只有一个真源 = 各 feed 自己的 `zone` 对象；以前 render 的日志只打像素矩形
 * （x= 70 → 373.8），想看判据得去翻 feeds/<id>.mjs 源码。这里把 zone 对象翻译成人话，
 * 图例 / render 日志 / build 日志 / summary 摘要四处共用同一份翻译，不再各写一遍。
 */
export const zoneLabel = (zone) => {
  if (!zone) return '(无阈值)';
  if (zone.cost != null) {
    const [v, c] = zone.labels ?? ['Value', 'Cost'];
    // 百分制榜的 Y 带 '%'：默认沿用历史写法（Score 才加），其它榜用 zone.unit 显式声明
    // （finance 的叫 Accuracy，不是 Score）。
    return `${v} > ${zone.value}${zone.unit ?? (v === 'Score' ? '%' : '')} 且 ${c} < $${zone.cost}`;
  }
  if (zone.reqMin != null) return `智力 ≥ ${zone.valueMin} 且 ≥ ${fmtReq(zone.reqMin)} 次/月`;
  return '(无阈值)';
};

/** 代价轴榜：该行是否落在左上高性价比区（zone = { cost, value }，严格不等号） */
export const inCostZone = (zone, value, cost) =>
  value != null && cost != null && value > zone.value && cost < zone.cost;

/** 价值轴榜：该行是否落在右上高性价比区（zone = { reqMin, valueMin }，缺值不算） */
export const inCallZone = (zone, value, requests) =>
  value != null && requests != null && value >= zone.valueMin && requests >= zone.reqMin;
