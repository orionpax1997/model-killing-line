// lib/dates.mjs — 「报告日期」（YYYY-MM-DD）的**唯一真源**
//
// 为什么单独一个文件：
//   以前到处是 `new Date().toISOString().slice(0, 10)`，那是 **UTC** 日期。
//   而本管线是每天 06:00（Asia/Shanghai，UTC+8）由 cron 触发 —— 那一刻 UTC 还停在**前一天 22:00**。
//   结果：连续两轮页面页头写同一个日期（12-05 / 12-05），读者一眼看不出页面更新了，
//   还在 06:00 前后正好踩上 `build.mjs` 的 obs-stale 判定（上一份页面日期 != 本轮日期 → 误报黄条）。
//
// 口径：页头日期、各榜 meta 的 `generated`、links.json、快照新鲜度，全部按**读者所在时区**取日期，
//   不随机器 TZ 环境变量漂移（cron 里 TZ 可能是空的，也可能是 UTC）。
//
// 改时区：只改 REPORT_TZ。想跟机器本地时区走就写 'local'（不推荐：cron 与 CI 的 TZ 通常不是本地）。

/** 报告时区。日期口径一律按它算，不看机器 TZ / 不用 UTC。 */
export const REPORT_TZ = 'Asia/Shanghai';

const FMT = REPORT_TZ === 'local'
  ? null
  : new Intl.DateTimeFormat('en-CA', {
    timeZone: REPORT_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  });

/**
 * 报告日期 `YYYY-MM-DD`（默认此刻）。传 Date 可算任意时刻在该时区的日期。
 * @param {Date} [d]
 * @returns {string}
 */
export const today = (d = new Date()) => (FMT
  ? FMT.format(d)
  : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);

/**
 * 两个 `YYYY-MM-DD` 相差几天（`to` 比 `from` 新则为正）。按日历日算，不受时刻影响。
 * 用于 doctor 的新鲜度：以前拿 Date 对象直接相减，同一份数据在 22:00 会被算成「1 天前」。
 * @param {string} from
 * @param {string} [to]
 * @returns {number|null}
 */
export function daysBetween(from, to = today()) {
  const a = Date.parse(from ?? '');
  const b = Date.parse(to ?? '');
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 864e5);
}
