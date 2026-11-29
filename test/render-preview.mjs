// 把面板的「任务详情」页渲染成静态 HTML，方便在浏览器里看一眼真实排版。
// 复用 panel-harness 的 React 桩件，序列化元素树 + 插件自带的 CSS。
//
// 默认用 test/fixtures/demo-runs.json 里的演示数据（仓库自带，不含个人数据）。
// 想看自己的历史 run：AH_RUNS=~/.dsh/autoharness-runs.json node test/render-preview.mjs
//
// 用法：node test/render-preview.mjs [输出路径]
//   AH_LIGHT=1    渲染浅色主题
//   AH_RUN=<id>   指定渲染哪条 run

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const clientSrc = fs.readFileSync(path.join(here, "..", "client.js"), "utf8");
const outPath = process.argv[2] || path.join(here, "out", "run-detail.html");
fs.mkdirSync(path.dirname(outPath), { recursive: true });

const fixtureFile = path.join(here, "fixtures", "demo-runs.json");
const runFile = process.env.AH_RUNS || fixtureFile;
if (!fs.existsSync(runFile)) throw new Error("找不到 run 数据：" + runFile);
const all = JSON.parse(fs.readFileSync(runFile, "utf8")).filter((r) => r && r.runId);
const pick = process.env.AH_RUN
  ? all.find((r) => r.runId === process.env.AH_RUN) || all[0]
  : all.find((r) => r.status === "executing") || all.find((r) => (r.phases || []).length) || all[0];
const runs = all
  .slice()
  .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
  .map((r) => ({
    runId: r.runId,
    task: r.task,
    type: r.type,
    status: r.status,
    phase: r.phase,
    createdAt: r.createdAt,
    current: r.current || null,
    planCount: (r.plan || []).length,
    stepCount: (r.steps || []).length,
  }));

// ---------- 最小 React ----------
const hooks = { list: [], effects: new Set(), refs: {}, idx: 0 };
let dirty = true;
const React = {
  createElement(type, props, ...children) {
    const flat = [];
    const push = (c) => { if (Array.isArray(c)) c.forEach(push); else if (c !== null && c !== undefined && c !== false) flat.push(c); };
    children.forEach(push);
    const p = {};
    if (props) for (const k of Object.keys(props)) p[k] = props[k];
    if (flat.length) p.children = flat.length === 1 ? flat[0] : flat;
    return { type, props: p };
  },
  useState(init) {
    const i = hooks.idx++;
    if (!(i in hooks.list)) hooks.list[i] = typeof init === "function" ? init() : init;
    return [hooks.list[i], (v) => { hooks.list[i] = typeof v === "function" ? v(hooks.list[i]) : v; dirty = true; }];
  },
  useEffect(fn) {
    const i = hooks.idx++;
    if (hooks.effects.has(i)) return;
    hooks.effects.add(i);
    Promise.resolve().then(fn);
  },
  useRef(v) { const i = hooks.idx++; if (!(i in hooks.refs)) hooks.refs[i] = { current: v }; return hooks.refs[i]; },
  useMemo(fn) { return fn(); },
  useCallback(fn) { return fn; },
};

let capturedCss = "";
const intervals = [];
const doc = {
  documentElement: { getAttribute: () => null, className: "" },
  head: { appendChild() {} },
  createElement: () => {
    const el = { style: {}, textContent: "" , setAttribute() {} };
    Object.defineProperty(el, "textContent", { set(v) { capturedCss = v; }, get() { return capturedCss; } });
    return el;
  },
  querySelector: () => null,
};
const response = (d) => Promise.resolve({ ok: true, json: () => Promise.resolve(d) });
const sandbox = {
  console: { log() {}, warn() {}, error() {} },
  document: doc,
  fetch: (url) => {
    const u = String(url);
    if (u === "/autoharness/api/v1/runs") return response({ runs });
    if (u === "/autoharness/api/state") return response(pick);
    const m = /\/autoharness\/api\/state\?run=([^&]+)/.exec(u);
    if (m) {
      const hit = all.find((r) => r.runId === decodeURIComponent(m[1]));
      return hit ? response(hit) : Promise.resolve({ ok: false, json: () => Promise.resolve({}) });
    }
    return response({});
  },
  localStorage: { getItem: () => null, setItem() {} },
  getComputedStyle: () => ({ colorScheme: process.env.AH_LIGHT ? "light" : "dark" }),
  MutationObserver: class { observe() {} disconnect() {} },
  matchMedia: () => ({ matches: !process.env.AH_LIGHT, addEventListener() {}, removeEventListener() {} }),
  setInterval: (cb) => { intervals.push(cb); return 1; },
  clearInterval() {},
  setTimeout: (cb) => 1,
  clearTimeout() {},
  Date, Math, JSON, Promise, URL, String, Number, Object, Array,
  encodeURIComponent, decodeURIComponent,
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
let captured = null;
sandbox.__ModuleLoader__ = { load: (d) => { captured = d; } };
const req = (n) => { if (n === "react") return React; throw new Error("require " + n); };
vm.createContext(sandbox);
vm.runInContext(clientSrc, sandbox, { filename: "client.js" });
const mod = captured.factory(req);

let Panel = null;
mod.apply({
  slots: { inject: (_n, cb) => cb(), register: (desc, comp) => { if (desc && desc.name === "main") Panel = comp; return null; } },
  effect: (cb) => cb(),
});
if (!Panel) throw new Error("没拿到 Panel");

let tree = null;
let renders = 0;
function renderOnce() { hooks.idx = 0; dirty = false; renders++; return Panel(); }
async function settle(rounds = 14) {
  for (let i = 0; i < rounds; i++) { tree = renderOnce(); await new Promise((r) => setTimeout(r, 0)); }
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) { node.forEach((n) => findAll(n, pred, out)); return out; }
  if (typeof node !== "object" || !node.props) return out;
  if (pred(node)) out.push(node);
  findAll(node.props.children, pred, out);
  return out;
}
function textOf(node) {
  if (node === null || node === undefined || node === true || node === false) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (typeof node === "object" && node.props) return textOf(node.props.children);
  return "";
}

// ---------- 序列化 ----------
const VOID = new Set(["img", "br", "hr", "input", "meta", "link"]);
function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
const UNITLESS = new Set(["flex", "flexgrow", "flexshrink", "opacity", "zindex", "fontweight", "lineheight", "order", "aspectratio", "columncount", "gridrow", "gridcolumn"]);
function styleStr(style) {
  if (!style) return "";
  return Object.keys(style)
    .filter((k) => style[k] !== undefined && style[k] !== null)
    .map((k) => {
      const cssKey = k.replace(/([A-Z])/g, "-$1").toLowerCase();
      let v = style[k];
      // React 会给数字补 px，静态序列化也要补，否则整页布局会塌
      if (typeof v === "number" && v !== 0 && !UNITLESS.has(k.toLowerCase())) v = v + "px";
      return cssKey + ":" + v;
    })
    .join(";");
}
function attrName(k) {
  if (k === "className") return "class";
  if (k === "htmlFor") return "for";
  if (k === "viewBox") return "viewBox";
  if (k === "tabIndex") return "tabindex";
  // React 的 SVG 驼峰属性（fontSize / fontWeight / fillOpacity…）在 HTML 里要写成 kebab
  if (/[A-Z]/.test(k)) return k.replace(/([A-Z])/g, "-$1").toLowerCase();
  return k;
}
function ser(node) {
  if (node === null || node === undefined || node === false || node === true) return "";
  if (typeof node === "string" || typeof node === "number") return esc(node);
  if (Array.isArray(node)) return node.map(ser).join("");
  if (typeof node !== "object" || !node.props) return "";
  const { type, props } = node;
  if (typeof type !== "string") return ser(props.children);
  if (type === "select" || type === "textarea" || type === "input") {
    // 表单控件在静态页里只保留外观
  }
  let attrs = "";
  for (const k of Object.keys(props)) {
    if (k === "children" || k === "key" || k === "onClick" || k === "onChange" || k === "onKeyDown" || k === "defaultValue") continue;
    if (k === "style") { const s = styleStr(props.style); if (s) attrs += ` style="${esc(s)}"`; continue; }
    const an = attrName(k);
    if (!an) continue;
    if (props[k] === true) attrs += ` ${an}`;
    else if (props[k] !== false && props[k] != null) attrs += ` ${an}="${esc(props[k])}"`;
  }
  if (type === "textarea" || type === "input") {
    const v = props.value != null ? props.value : props.defaultValue != null ? props.defaultValue : "";
    if (type === "input") return `<input${attrs}${v ? ` value="${esc(v)}"` : ""}>`;
    return `<textarea${attrs}>${esc(v)}</textarea>`;
  }
  if (type === "select") {
    // 只保留当前值那项，避免静态页里 options 全展开
    const opts = Array.isArray(props.children) ? props.children : [props.children];
    const cur = opts.find((o) => o && o.props && o.props.value === props.value);
    return `<select${attrs}>${ser(cur || opts[0])}</select>`;
  }
  if (VOID.has(type)) return `<${type}${attrs}>`;
  return `<${type}${attrs}>${ser(props.children)}</${type}>`;
}

await settle();
const view = process.env.AH_VIEW || "detail"; // home | list | detail | wizard
if (view === "wizard") {
  const byText = (s) => findAll(tree, (n) => typeof n.props.onClick === "function" && textOf(n).trim() === s)[0];
  const newBtn = findAll(tree, (n) => typeof n.props.onClick === "function" && textOf(n).indexOf("新建任务") >= 0)[0];
  if (!newBtn) throw new Error("没有找到「新建任务」入口");
  newBtn.props.onClick();
  await settle();
  const opt = byText("交给 AI 优化需求 →");
  if (!opt) throw new Error("没有找到「交给 AI 优化需求」");
  opt.props.onClick();
  await settle();
  const planBtn = byText("确认，去拆解 →");
  if (!planBtn) throw new Error("没有找到「确认，去拆解」");
  planBtn.props.onClick();
  await settle();
}
if (view !== "home" && view !== "wizard") {
  const tasksBtn = findAll(tree, (n) => typeof n.props.onClick === "function" && textOf(n).trim() === "任务")[0];
  if (!tasksBtn) throw new Error("没有找到「任务」入口");
  tasksBtn.props.onClick();
  await settle();
}
if (view === "detail") {
  const card = findAll(tree, (n) => {
    if (typeof n.props.onClick !== "function") return false;
    if (String(n.props.className || "").indexOf("card") < 0) return false;
    const t = textOf(n);
    return t.indexOf(pick.task) >= 0 || (pick.task.length > 400 && t.indexOf(pick.task.slice(0, 120)) >= 0);
  })[0];
  if (!card) throw new Error("列表里找不到这条 run 的卡片");
  card.props.onClick();
  await settle();
  if (textOf(tree).indexOf(pick.task.slice(0, 40)) < 0) {
    throw new Error("点开后显示的不是 " + pick.runId + "：可能列表里有同前缀任务，卡片匹配错了");
  }
  // AH_STAGE=0..4 切到某一步（需求 / 优化 / 计划 / 执行 / 交付）
  if (process.env.AH_STAGE !== undefined) {
    const labels = ["需求", "优化", "计划", "执行", "交付"];
    const label = labels[Number(process.env.AH_STAGE)] || labels[0];
    const tab = findAll(tree, (n) => typeof n.props.onClick === "function" && textOf(n).trim() === label)[0];
    if (tab) { tab.props.onClick(); await settle(); }
  }
  // AH_MAP=1 展开思维导图；AH_MAPSIZE=mini|compact|full 选大小
  if (process.env.AH_MAP === "1") {
    const mapBtn = findAll(tree, (n) => typeof n.props.onClick === "function" && textOf(n).trim() === "展开导图")[0];
    if (mapBtn) { mapBtn.props.onClick(); await settle(); }
    const firstNode = findAll(tree, (n) => n.type === "g" && typeof n.props.onClick === "function")[0];
    if (firstNode) { firstNode.props.onClick(); await settle(); }
    const sizeLabel = { mini: "迷你", compact: "紧凑", full: "标准" }[process.env.AH_MAPSIZE];
    if (sizeLabel) {
      const sizeBtn = findAll(tree, (n) => typeof n.props.onClick === "function" && textOf(n).trim() === sizeLabel)[0];
      if (sizeBtn) { sizeBtn.props.onClick(); await settle(); }
    }
  }
}

const title = view === "home" ? "AutoHarness" : view === "list" ? "AutoHarness · 任务管理" : "AutoHarness · 任务详情";
const body = ser(tree);
const html = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
html,body{margin:0;background:#0a0a12;}
body{display:flex;justify-content:center;}
/* 预览画布：默认 420，窄屏（如 375）自动收窄，绝不固定超宽 */
.sheet{width:100%;max-width:420px;height:900px;overflow:auto;}
${capturedCss}
</style>
<div class="sheet">${body}</div>
`;
fs.writeFileSync(outPath, html, "utf8");
console.log("written: " + outPath + "  (view=" + view + ", run=" + pick.runId + ", renders=" + renders + ", css=" + capturedCss.length + " chars)");
