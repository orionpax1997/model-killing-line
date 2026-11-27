// net-fetch.mjs — 带代理感知的 HTTPS GET（纯 node stdlib）
//
// 背景：部分网络环境（国内直连）只能经 HTTP 代理出网。node 内置 fetch 不读
// http(s)_proxy 环境变量（要 --use-env-proxy / NODE_USE_ENV_PROXY，而本 skill 是零参数调用），
// 所以这里手搓 CONNECT 隧道。没有代理环境变量时就是直连。
//
// 用法: import { getText } from './net-fetch.mjs';
//   const html = await getText('https://example.com/page');
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';

const PROXY = process.env.https_proxy || process.env.HTTPS_PROXY || process.env.http_proxy || process.env.HTTP_PROXY || '';
const NO_PROXY = (process.env.no_proxy || process.env.NO_PROXY || '').split(',').map((s) => s.trim()).filter(Boolean);

// 超时与重试：以前这里两种失败会**静默挂死**——
//   1. 代理把 CONNECT 连接直接关掉（既不发响应也不发 'error'）→ promise 永不 settle，
//      node 以 exit 13 / "unsettled top-level await" 退出，且日志里没有任何 URL 可查；
//   2. TCP 半开（SYN 丢包、隧道被中间设备掐断）→ 同样是永不 settle。
// 所以每个 socket 都挂 setTimeout，并在建隧道前监听 'close'（关连接 = 失败，不是等待）。
// 重试只针对网络层失败与 408/429；4xx/5xx 是目标站的态度，重试只是浪费一轮抓取时间。
const TIMEOUT_MS = +process.env.MKL_HTTP_TIMEOUT_MS || 30000;
const RETRY = 1;

/** 单次 GET（不重试）：3xx 自动跟随，>=400 抛错，超时/半开连接抛错。 */
const getOnce = (url, headers = {}, depth = 0) => new Promise((resolve, reject) => {
  if (depth > 5) return reject(new Error(`重定向超过 5 次：${url}`));
  const u = new URL(url);
  const ua = { 'user-agent': 'Mozilla/5.0 (compatible; model-killing-line/1.0)', ...headers };
  const bypass = NO_PROXY.some((h) => u.hostname === h || u.hostname.endsWith('.' + h));
  const viaProxy = PROXY && !bypass;

  // 一个请求只允许产生一个结果：resolve 或 reject 之后到达的事件全部忽略
  let settled = false;
  const ok = (v) => { if (!settled) { settled = true; resolve(v); } };
  const fail = (e) => { if (!settled) { settled = true; reject(e instanceof Error ? e : new Error(String(e))); } };

  const onResponse = (r) => {
    if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
      r.resume();
      return getOnce(new URL(r.headers.location, url).href, headers, depth + 1).then(ok, fail);
    }
    let body = '';
    r.setEncoding('utf8');
    r.on('data', (c) => { body += c; });
    r.on('aborted', () => fail(new Error(`响应中断：${url}`)));
    r.on('error', (e) => fail(new Error(`读响应失败：${url} — ${e.message}`)));
    r.on('end', () => (r.statusCode === 200 ? ok(body) : fail(new Error(`${r.statusCode} for ${url}`))));
  };

  const doGet = (socket) => {
    const req = https.get({ host: u.hostname, port: 443, path: u.pathname + u.search, headers: { ...ua, host: u.host }, socket, agent: false }, onResponse);
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`超时 ${TIMEOUT_MS}ms（GET ${url}）`)));
    req.on('error', (e) => fail(new Error(`GET ${url} 失败：${e.message}`)));
  };

  if (!viaProxy) return doGet(undefined);

  const p = new URL(PROXY.includes('://') ? PROXY : `http://${PROXY}`);
  let tunneled = false;
  const sock = net.connect({ host: p.hostname, port: +p.port || 8080 }, () => {
    sock.write(`CONNECT ${u.hostname}:443 HTTP/1.1\r\nHost: ${u.hostname}:443\r\n\r\n`);
  });
  sock.setTimeout(TIMEOUT_MS, () => sock.destroy(new Error(`超时 ${TIMEOUT_MS}ms（代理 CONNECT ${p.host} → ${u.hostname}）`)));
  sock.on('error', (e) => fail(new Error(`代理 ${p.host} → ${u.hostname} 失败：${e.message}`)));
  // 建隧道前就被关掉 = 代理拒绝了这次 CONNECT（以前这里静默挂死）
  sock.on('close', () => { if (!tunneled) fail(new Error(`代理 ${p.host} 在建隧道时关闭了连接（→ ${u.hostname}）`)); });

  let buf = '';
  const onData = (c) => {
    buf += c.toString('latin1');
    const end = buf.indexOf('\r\n\r\n');
    if (end === -1) return;
    sock.off('data', onData);
    if (!/^HTTP\/1\.[01] 200/.test(buf)) {
      sock.destroy();
      return fail(new Error(`代理 CONNECT 被拒（→ ${u.hostname}）：${buf.split('\r\n')[0]}`));
    }
    tunneled = true;
    doGet(sock);
  };
  sock.on('data', onData);
});

/** GET 一个 URL，返回响应体文本；3xx 自动跟随，>=400 抛错，超时/断连抛错（带 URL）。 */
export const getText = async (url, headers = {}) => {
  let lastErr;
  for (let i = 0; i <= RETRY; i++) {
    try {
      return await getOnce(url, headers);
    } catch (e) {
      lastErr = e;
      const m = /^(\d{3}) for /.exec(e.message);
      // 4xx/5xx（408/429 除外）= 目标站的态度，不是网络抖动，重试没有意义
      if (m && m[1] !== '408' && m[1] !== '429') break;
      if (i < RETRY) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastErr;
};

// ---- 输出目录 / 路径（所有脚本共用的 --dir / --out / MKL_DIR 约定）----
/** `--flag value` → value；未出现返回 null */
export const argv = (flag) => {
  const i = process.argv.indexOf(flag);
  return i === -1 ? null : process.argv[i + 1];
};

/** 布尔开关：`--json` / `--dump` 这类不带值的 flag 出现过就返回 true
 *  （argv() 只认“带值”的 flag，用它判布尔开关会把下一个参数当成值） */
export const hasFlag = (flag) => process.argv.includes(flag);

/** 位置参数（跳过 --flag 及其值）：`node x.mjs vc --in a.json` → ['vc'] */
export const positional = (withValue = ['--dir', '--in', '--out', '--obs', '--top', '--file']) => {
  const out = [];
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (withValue.includes(a)) { i++; continue; }
    if (a.startsWith('-')) continue;
    out.push(a);
  }
  return out;
};

/** 产物目录：--dir > MKL_DIR > os.tmpdir()/model-killing-line（不存在则创建） */
export const outputDir = () => {
  const dir = argv('--dir') ?? process.env.MKL_DIR ?? path.join(os.tmpdir(), 'model-killing-line');
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** 产物路径：--out > <dir>/<name>；顺带保证父目录存在 */
export const outputPath = (dir, name) => {
  const p = argv('--out') ?? path.join(dir, name);
  mkdirSync(path.dirname(p), { recursive: true });
  return p;
};

/**
 * 打印用的「本目录下某个脚本」的可直接粘贴命令。
 *
 * 以前所有提示都硬写 `node scripts/xxx.mjs`——那是 skill 换目录布局前的写法。
 * 现在脚本在 `.agents/skills/model-killing-line/scripts/`，仓库根目录下根本没有
 * `scripts/`，照抄提示 100% 报 MODULE_NOT_FOUND。这里按**当前工作目录**算相对路径
 *（跨盘 / 太远就退回绝对路径），保证复制粘贴就能跑。
 * @param {string} script 文件名，如 'summary.mjs'
 * @param {...string} rest 追加的参数
 */
export const runCmd = (script, ...rest) => {
  // 本文件在 lib/，脚本在它上一级
  const scriptsDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  let rel = path.relative(process.cwd(), path.join(scriptsDir, script));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) rel = path.join(scriptsDir, script);
  // Windows 路径里的反斜杠在 shell 里要转义，这里统一用正斜杠
  return ['node', rel.replace(/\\/g, '/'), ...rest].join(' ');
};
