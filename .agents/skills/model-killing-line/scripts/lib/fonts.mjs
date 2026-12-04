// lib/fonts.mjs — 全站字体表的**唯一真源**（页面 CSS 与 SVG 图内文字共用这一份）
//
// 为什么单独一个文件：
//   以前字体栈散在三处——`page.css` 的 `:root`、`page.css` 里若干处 `font: ... var(--serif)`、
//   以及 `lib/chart-common.mjs` 给 SVG 写的内联 `style="font-family:-apple-system,..."`。
//   三套栈各写各的，改一处忘一处（图里和图外的中文就会来自不同字体），而且谁也说不清
//   「本机到底用了哪个字」——只能靠 print-to-pdf + pdffonts 反查。
//   现在：这里定义 → build.mjs 把 `__FONT_*__` 占位符替换进 page.css → SVG 也用同一份。
//
// ⚠️ 只改这个文件。页面里再出现字面量字体栈 = `doctor.mjs` 会告警（见「字体表」自查项）。
//
// ============================================================================
// 排序原则（作者要求）：**尽量好看的放前面，没有就降级**。
//   浏览器逐字符走这张清单，取第一个**本机真有这个字形**的族。所以顺序 = 偏好顺序，
//   缺字体不会报错、只是跳过——一份栈同时服务 macOS / Windows / Linux。
//
// 结构固定四段（别打乱，每段各司其职）：
//   ① 系统关键字      system-ui / -apple-system：拿各平台**原生默认字体**，最稳的兜底起点
//   ② 具体字体名      macOS → SF / 苹方 / 冬青黑；Windows → Segoe / 雅黑；Linux → 思源 / Noto
//   ③ emoji           🔪⚡🆓⬜ 是页面徽标的主体，必须点名，否则某些系统会掉成黑白或豆腐块
//   ④ 通用族          sans-serif / serif / monospace：保证任何环境都有字可显示
//
// ---- 各平台实际会落到哪个字体（按下面的栈推导，改栈时请同步这张表）----
//
//   | 用途   | macOS 14+                      | Windows 10/11                    | Linux（本机实测）        |
//   |--------|--------------------------------|----------------------------------|--------------------------|
//   | 正文   | SF Pro Text → 中文 PingFang SC  | Segoe UI Variable Text → 微软雅黑 | Noto Sans → Noto Sans CJK SC |
//   | 标题   | Songti SC（宋体）               | SimSun（宋体）                     | Noto Serif CJK SC        |
//   | 数字   | SF Mono                        | Cascadia Mono → Consolas          | JetBrains Mono → DejaVu Sans Mono |
//   | emoji  | Apple Color Emoji              | Segoe UI Emoji                    | Noto Color Emoji         |
//
//   验证方法（本机）：`google-chrome --headless --print-to-pdf` 后 `pdffonts page.pdf`，
//   看实际嵌入了哪些字族——比「看着像」可靠。别用 `document.fonts.check()`：
//   它对任何名字都返回 true（回退也算「可用」），判断不了「本机有没有」。
//
// ---- 坑：两个“假字体名”会抢栈（实测踩过，改栈前必读）----
//   · `ui-monospace` / `ui-serif`：系统关键字，在 Linux 上直接解析成系统默认等宽/衬线，
//     放最前会把想用的 JetBrains Mono / 思源宋体全部堵在后面。所以它们排在“具体字体名”之后。
//   · `Courier New` / `Arial` / `Times New Roman`：fontconfig 把它们注册成
//     Liberation 系（或 DejaVu）的**别名**，`fc-match "Courier New"` 返回 Liberation Mono。
//     一旦写在 JetBrains Mono 前面就会直接命中 Liberation，看不到想要的效果。
//     所以“全平台都有的拉丁兼底字”一律放在栈尾。
// ============================================================================

/** 正文 / 表格 / 图内文字：无衬线 */
export const FONT_SANS = [
  // ① 系统原生默认（macOS = SF Pro，Windows = Segoe UI Variable，Linux = Noto Sans）
  'system-ui',
  '-apple-system',
  'BlinkMacSystemFont',       // 老版 Chrome 上 -apple-system 的等价写法
  // ② macOS
  '"SF Pro Text"',            // macOS 11+ 系统文本字
  '"SF Pro Display"',         // 大字号回退
  '"PingFang SC"',            // 苹方：macOS 10.11+ 中文默认
  '"Hiragino Sans GB"',       // 冬青黑体：更老的 macOS
  // ② Windows
  '"Segoe UI Variable Text"', // Windows 11
  '"Segoe UI Variable"',
  '"Segoe UI"',               // Windows 7+
  '"Microsoft YaHei UI"',     // 微软雅黑（UI 版，Win 8.1+）
  '"Microsoft YaHei"',
  '微软雅黑',                  // 上面两个的中文本地化名
  '"DengXian"',               // 等线（Office 附带，Win 10+ 可选装）
  '等线',
  // ② Linux / 国产系统（思源系 + 华为/小米/统信）
  '"HarmonyOS Sans SC"',
  '"MiSans"',
  '"Source Han Sans SC"',     // 思源黑体（Adobe 名）
  '思源黑体',
  '"Noto Sans CJK SC"',       // 思源黑体（Google 名）——多数 Linux 桌面装的是这个
  '"Noto Sans SC"',
  '"WenQuanYi Micro Hei"',    // 文泉驿：老发行版兜底
  // 最后两个「几乎处处都有」的拉丁无衬线，防止上面全缺时掉回衬线
  '"Helvetica Neue"',
  'Arial',
  // ③ emoji：徽标 🔪⚡🆓⬜ 靠它，缺了某些系统会变豆腐块
  '"Apple Color Emoji"',
  '"Segoe UI Emoji"',
  '"Noto Color Emoji"',
  // ④ 通用族
  'sans-serif',
].join(', ');

/** 标题 / 小标题：衬线（页头「模型斩杀线」、侧栏「本期解读」、解读小标题、页脚 h2） */
export const FONT_SERIF = [
  // ② macOS：宋体是标题横细竖粗的「报头」感来源
  '"Songti SC"',
  '"Songti TC"',
  '"STSong"',
  // ② Windows：宋体（SimSun）是系统自带的中文衬线
  '"SimSun"',
  '宋体',
  '"NSimSun"',                // 新宋体
  // ② Linux / 思源宋体
  '"Source Han Serif SC"',
  '思源宋体',
  '"Noto Serif CJK SC"',
  '"Noto Serif SC"',
  '"AR PL UMing CN"',         // 文鼎明体（部分发行版）
  // ① 系统原生衬线：**必须排在具体字体名之后**。
  //    ui-serif 在 Linux 上直接解析到 serif（可能是无中文的 DejaVu/Liberation Serif），
  //    放最前会把下面的宋体/思源宋体全堵住。macOS（New York）同理。
  'ui-serif',
  // ③ emoji（标题里偶尔有）
  '"Apple Color Emoji"',
  '"Segoe UI Emoji"',
  '"Noto Color Emoji"',
  // ④ 通用族
  'serif',
].join(', ');

/** 数字 / 代码：等宽（日期、统计值、表格数值列、命令） */
export const FONT_MONO = [
  // ② Linux（JetBrains Mono 观感最好，放最前）
  '"JetBrains Mono"',
  // ② macOS
  '"SF Mono"',
  'Menlo',
  'Monaco',
  // ② Windows
  '"Cascadia Mono"',          // Win 11 自带
  '"Cascadia Code"',
  'Consolas',                 // Win 7+
  // ② Linux 原生
  '"Noto Sans Mono"',
  '"DejaVu Sans Mono"',       // 几乎每台 Linux 都有
  // ① 系统原生等宽：**必须排在具体字体名之后**。
  //    ui-monospace 在 Linux 上解析到系统默认（LibreOffice/DejaVu/Liberation）——
  //    实测正是它把 JetBrains Mono 插队成了 Liberation Mono；macOS 上它等于 SF Mono，
  //    排在后面不丢东西。
  'ui-monospace',
  // ⚠️ Courier New / Liberation Mono 放到最后：fontconfig 在 Linux 上把 `Courier New`
  //    注册成 **Liberation Mono 的别名**（fc-match 实测），写前面会直接抢掉上面所有字体。
  //    它们是「到处都有的拉丁等宽兜底」，不是偏好项。
  '"Liberation Mono"',
  '"Courier New"',
  // ③ emoji
  '"Apple Color Emoji"',
  '"Segoe UI Emoji"',
  '"Noto Color Emoji"',
  // ④ 通用族
  'monospace',
].join(', ');

/** CSS 变量名 → 栈。page.css 里以 `__FONT_SANS__` 占位、build 时替换。 */
export const FONT_TOKENS = {
  __FONT_SANS__: FONT_SANS,
  __FONT_SERIF__: FONT_SERIF,
  __FONT_MONO__: FONT_MONO,
};

/** 把 page.css 里的占位符换成字体表（build.mjs 调它） */
export const injectFonts = (css) =>
  Object.entries(FONT_TOKENS).reduce((out, [k, v]) => out.split(k).join(v), css);
