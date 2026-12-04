// lib/credit.mjs — 作者署名与许可的**唯一真源**（页脚与 meta/OG 标签从这里取）
//
// 为什么单独一个文件：
//   署名要出现在页脚、`<meta name="author">`、分享卡片 OG 三处。
//   分散写必然漏，所以集中在这里；`doctor.mjs` 会检查别的地方有没有再写死作者名。
//
// 图表内**不放角标水印**（作者明确要求）：署名统一走页脚。
//
// 改作者名 / 换账号：只改这个文件。
//
// 许可结构（双轨，见 references/invariants.md）：
//   · 代码      → Apache-2.0（LICENSE）
//   · 内容/文案/图表 → CC BY-SA 4.0（LICENSE-CONTENT）
//   两者都要求署名，但只有 CC BY-SA 带「相同方式共享」，能挡住「扒图做成付费墙内容」。

/** 作者署名（出现在所有对外可见位置） */
export const AUTHOR = '晴天 AI 实战';

/** 版权行（年份 + 署名）：meta copyright 用 */
export const COPYRIGHT = `© ${new Date().getFullYear()} ${AUTHOR}`;

/** 仓库地址：页脚的「完整数据来源」链接指向这里 */
export const REPO = 'https://github.com/orionpax1997/model-killing-line';

/** 站点名（页面标题 / meta / OG 卡片） */
export const SITE = '模型斩杀线';

