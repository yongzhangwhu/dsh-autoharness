// 面板无浏览器验收 harness：用最小 React 桩件加载 client.js 的 factory，
// 用假 fetch + 手动计时器驱动 Panel，检查「选中任务后能不能看到任务信息」。
//
// 用法：node test/panel-harness.mjs
// 退出码 0 = 全部断言通过。

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { panelPhasesFromTree } from "../lib/plan-tree.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const clientSrc = fs.readFileSync(path.join(here, "..", "client.js"), "utf8");

// ---------- 假数据：一条已完成、一条进行中 ----------
const doneRun = {
  runId: "run-done-1",
  task: "写一个 JS 函数 double(n) 返回 n 乘以 2",
  type: "code",
  acceptance: "double(3)===6",
  status: "done",
  phase: "done",
  createdAt: 1795939819720,
  plan: [
    { id: "A1", goal: "实现 double", verify: "node -e …", status: "done" },
    { id: "A2", goal: "补断言测试", verify: "node test.js", status: "done" },
  ],
  phases: [
    {
      id: "P1",
      title: "实现阶段",
      goal: "写出 double 并测通",
      verify: "node test.js 退出码 0",
      status: "done",
      increments: [
        { id: "P1-A1", goal: "实现 double", verify: "node test.js", status: "done" },
      ],
    },
  ],
  steps: [
    { agent: "planner", label: "拆解项目阶段", status: "done", detail: "1 个阶段" },
    { agent: "executor", label: "执行 A1", status: "done", detail: "写了 function double" },
    { agent: "verifier", label: "验证 A1", status: "done", detail: "VERDICT: PASS" },
  ],
};

const liveRun = {
  runId: "run-live-1",
  task: "为项目补一份产品设计 v2 文档",
  type: "doc",
  acceptance: "生成 产品设计-v2.md",
  status: "executing",
  phase: "executing",
  createdAt: 1795944635296,
  current: "P1-A2",
  plan: [{ id: "P1-A1", goal: "审计 v1 偏差", verify: "清单存在", status: "done" }],
  phases: [
    {
      id: "P1",
      title: "现状审计",
      goal: "产出偏差清单",
      verify: "清单存在",
      status: "executing",
      increments: [
        { id: "P1-A1", goal: "审计 v1 偏差", verify: "清单存在", status: "done" },
        { id: "P1-A2", goal: "补齐缺口", verify: "文档存在", status: "pending" },
      ],
    },
  ],
  steps: [
    { agent: "planner", label: "拆解项目阶段", status: "done", detail: "1 个阶段" },
    { agent: "executor", label: "执行 P1-A1", status: "running", detail: "正在读文档" },
  ],
};

const errorRun = {
  runId: "run-error-1",
  task: "写一份技术选型笔记",
  type: "research",
  acceptance: "给出结论",
  status: "error",
  phase: "executing",
  createdAt: 1795940110781,
  plan: [{ id: "A1", goal: "对比两种数据库", verify: "笔记存在", status: "fail" }],
  phases: [],
  steps: [{ agent: "executor", label: "执行 A1", status: "done", detail: "写了草稿" }],
  error: "content.some is not a function",
  stack: "TypeError: content.some is not a function\n    at contentHasImage",
};

let RUNS = [
  { runId: liveRun.runId, task: liveRun.task, type: "doc", status: "executing", phase: "executing", createdAt: liveRun.createdAt, current: "P1-A2", planCount: 1, stepCount: 2 },
  { runId: doneRun.runId, task: doneRun.task, type: "code", status: "done", phase: "done", createdAt: doneRun.createdAt, planCount: 2, stepCount: 3 },
  { runId: errorRun.runId, task: errorRun.task, type: "research", status: "error", phase: "executing", createdAt: errorRun.createdAt, planCount: 1, stepCount: 1 },
];

// 宿主启动时会把上次残留的 executing 标成 interrupted
const interruptedRun = {
  ...liveRun,
  runId: "run-interrupted-1",
  task: "被重启打断的任务",
  status: "interrupted",
  error: "任务在 DSH 重启前未完成（执行进程已中断）",
  createdAt: 1795940000000,
};
RUNS.push({
  runId: interruptedRun.runId,
  task: interruptedRun.task,
  type: interruptedRun.type,
  status: interruptedRun.status,
  phase: interruptedRun.phase,
  createdAt: interruptedRun.createdAt,
  planCount: 1,
  stepCount: 2,
});

// 递归树 state：顶层阶段本身就是叶子 —— 面板视图里阶段行 + 一个独立 id 的增量行，
// 不能把同一个 id（P1）渲染两遍。
const treeRoot = {
  id: "root",
  children: [
    {
      id: "P1",
      title: "单叶子阶段",
      goal: "实现唯一叶子",
      verify: "检查唯一叶子",
      leaf: true,
      status: "done",
      children: [],
      increments: [],
      deps: [],
    },
  ],
};
const treeRun = {
  runId: "run-tree-1",
  task: "递归树单叶子任务",
  type: "code",
  acceptance: "检查唯一叶子",
  status: "done",
  phase: "done",
  createdAt: 1795939000000,
  plan: [{ id: "P1", goal: "实现唯一叶子", verify: "检查唯一叶子", status: "done" }],
  phases: panelPhasesFromTree(treeRoot),
  steps: [
    { agent: "planner", label: "拆解 root", status: "done", detail: "1 个子节点" },
    { agent: "executor", label: "执行 P1", status: "done", detail: "实现唯一叶子" },
    { agent: "verifier", label: "验证 P1", status: "done", detail: "VERDICT: PASS" },
  ],
  tree: treeRoot,
  warnings: [{ kind: "leaf-cap", message: "历史运行留下的告警" }],
};
RUNS.push({
  runId: treeRun.runId,
  task: treeRun.task,
  type: treeRun.type,
  status: treeRun.status,
  phase: treeRun.phase,
  createdAt: treeRun.createdAt,
  planCount: 1,
  stepCount: 3,
  warningCount: treeRun.warnings.length,
});

const treeLiveRoot = {
  id: "root",
  children: [
    {
      id: "P1",
      title: "进行中叶子阶段",
      goal: "实现中叶子",
      verify: "检查中叶子",
      leaf: true,
      status: "running",
      children: [],
      increments: [],
      deps: [],
    },
  ],
};
const treeLiveRun = {
  runId: "run-tree-live-1",
  task: "递归树进行中任务",
  type: "code",
  acceptance: "检查中叶子",
  status: "executing",
  phase: "executing",
  current: "P1",
  createdAt: 1795938900000,
  plan: [{ id: "P1", goal: "实现中叶子", verify: "检查中叶子", status: "running" }],
  phases: panelPhasesFromTree(treeLiveRoot),
  steps: [
    { agent: "planner", label: "拆解 root", status: "done", detail: "1 个子节点" },
    { agent: "executor", label: "执行 P1", status: "running", detail: "正在实现唯一叶子" },
    { agent: "verifier", label: "验证 P1", status: "done", detail: "VERDICT: PASS" },
  ],
  warnings: [
    { kind: "leaf-cap", message: "叶子超限：1 个叶子保持 pending" },
    { kind: "leaf-cap-skipped", message: "本轮执行跳过超限叶子" },
    { kind: "many-children", message: "planner 给出 9 个子节点" },
    { kind: "execution-budget", message: "第四条第告警用于测试折叠" },
  ],
  tree: treeLiveRoot,
};
const runningRun = {
  runId: "run-running-1",
  task: "状态别名测试任务",
  type: "code",
  acceptance: "",
  status: "running",
  phase: "executing",
  createdAt: 1795938800000,
  plan: [],
  phases: [],
  steps: [],
};
const partialWarnRun = {
  runId: "run-partial-warn-1",
  task: "部分完成告警任务",
  type: "code",
  acceptance: "",
  status: "partial",
  phase: "done",
  createdAt: 1795938700000,
  plan: [{ id: "P1", goal: "半成品", verify: "检查", status: "fail" }],
  phases: [],
  steps: [],
  warnings: [
    { kind: "execution-budget", message: "预算耗尽" },
    { kind: "leaf-cap", message: "叶子超限" },
  ],
};

RUNS.push({
  runId: treeLiveRun.runId,
  task: treeLiveRun.task,
  type: treeLiveRun.type,
  status: treeLiveRun.status,
  phase: treeLiveRun.phase,
  createdAt: treeLiveRun.createdAt,
  current: treeLiveRun.current,
  currentDisplay: "P1-A1",
  planCount: 1,
  stepCount: 3,
  warningCount: treeLiveRun.warnings.length,
});
RUNS.push({
  runId: runningRun.runId,
  task: runningRun.task,
  type: runningRun.type,
  status: runningRun.status,
  phase: runningRun.phase,
  createdAt: runningRun.createdAt,
  planCount: 0,
  stepCount: 0,
});
RUNS.push({
  runId: partialWarnRun.runId,
  task: partialWarnRun.task,
  type: partialWarnRun.type,
  status: partialWarnRun.status,
  phase: partialWarnRun.phase,
  createdAt: partialWarnRun.createdAt,
  planCount: 1,
  stepCount: 0,
  warningCount: partialWarnRun.warnings.length,
});

let stateMap = new Map([
  [liveRun.runId, liveRun],
  [doneRun.runId, doneRun],
  [errorRun.runId, errorRun],
  [interruptedRun.runId, interruptedRun],
  [treeRun.runId, treeRun],
  [treeLiveRun.runId, treeLiveRun],
  [runningRun.runId, runningRun],
  [partialWarnRun.runId, partialWarnRun],
]);

// AH_RUNS=<autoharness-runs.json> 时改用真实历史数据跑一遍（覆盖老格式：没有 phases 的 run）
const REAL_DATA = !!process.env.AH_RUNS;
if (REAL_DATA) {
  const fileRuns = JSON.parse(fs.readFileSync(process.env.AH_RUNS, "utf8"));
  stateMap = new Map(fileRuns.filter((r) => r && r.runId).map((r) => [r.runId, r]));
  RUNS = fileRuns
    .filter((r) => r && r.runId)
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
}

// ---------- 最小 React 桩件 ----------
const hooks = { list: [], effects: new Set(), refs: {}, idx: 0 };
let dirty = true;

const React = {
  createElement(type, props, ...children) {
    const flat = [];
    const push = (c) => {
      if (Array.isArray(c)) c.forEach(push);
      else if (c !== null && c !== undefined && c !== false) flat.push(c);
    };
    children.forEach(push);
    const p = {};
    if (props) for (const k of Object.keys(props)) p[k] = props[k];
    if (flat.length) p.children = flat.length === 1 ? flat[0] : flat;
    return { type, props: p };
  },
  useState(init) {
    const i = hooks.idx++;
    if (!(i in hooks.list)) hooks.list[i] = typeof init === "function" ? init() : init;
    return [hooks.list[i], (v) => {
      hooks.list[i] = typeof v === "function" ? v(hooks.list[i]) : v;
      dirty = true;
    }];
  },
  useEffect(fn) {
    const i = hooks.idx++;
    if (hooks.effects.has(i)) return;
    hooks.effects.add(i);
    Promise.resolve().then(fn);
  },
  useRef(v) {
    const i = hooks.idx++;
    if (!(i in hooks.refs)) hooks.refs[i] = { current: v };
    return hooks.refs[i];
  },
  useMemo(fn) { return fn(); },
  useCallback(fn) { return fn; },
};

// ---------- 假浏览器环境 ----------
const intervals = [];
const timeouts = [];
const fetched = [];

function response(data) {
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(data), text: () => Promise.resolve("") });
}

function fakeFetch(url, opts) {
  const u = String(url);
  fetched.push({ url: u, method: (opts && opts.method) || "GET" });
  if (u === "/autoharness/api/v1/runs") return response({ runs: RUNS });
  if (u === "/autoharness/api/state") {
    const newest = RUNS[0] ? stateMap.get(RUNS[0].runId) : null;
    return newest ? response(newest) : response({ status: "idle" });
  }
  const m = /\/autoharness\/api\/state\?run=([^&]+)/.exec(u);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const hit = stateMap.get(id);
    return hit ? response(hit) : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
  }
  if (u === "/autoharness/api/delete") return response({ deleted: true });
  return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
}

const doc = {
  documentElement: { getAttribute: () => null, className: "" },
  head: { appendChild() {}, removeChild() {} },
  createElement: () => ({ setAttribute() {}, style: {}, textContent: "" }),
  querySelector: () => null,
};

const sandbox = {
  console: { log() {}, warn() {}, error() {} },
  document: doc,
  fetch: fakeFetch,
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  getComputedStyle: () => ({ colorScheme: "light" }),
  MutationObserver: class { observe() {} disconnect() {} },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  setInterval: (cb) => { intervals.push(cb); return intervals.length; },
  clearInterval: () => {},
  setTimeout: (cb) => { timeouts.push(cb); return timeouts.length; },
  clearTimeout: () => {},
  Date,
  Math,
  JSON,
  Promise,
  URL,
  encodeURIComponent,
  decodeURIComponent,
  String,
  Number,
  Object,
  Array,
  console,
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.self = sandbox;

let captured = null;
sandbox.__ModuleLoader__ = { load: (def) => { captured = def; } };
sandbox.require = (name) => {
  if (name === "react") return React;
  throw new Error("unexpected require: " + name);
};

vm.createContext(sandbox);
vm.runInContext(clientSrc, sandbox, { filename: "client.js" });

if (!captured || typeof captured.factory !== "function") throw new Error("client.js 没有通过 __ModuleLoader__.load 注册 factory");
const mod = captured.factory(sandbox.require);

// ---------- 取注册进 main 的面板组件 ----------
let Panel = null;
mod.apply({
  slots: {
    inject: (_name, cb) => cb(),
    register: (desc, comp) => {
      if (desc && desc.name === "main") Panel = comp;
      return null;
    },
  },
  effect: (cb) => { cb(); },
});
if (!Panel) throw new Error("apply 没有注册 main 面板");

// ---------- 渲染驱动 ----------
let tree = null;
let renders = 0;

function renderOnce() {
  hooks.idx = 0;
  dirty = false;
  renders++;
  return Panel();
}

async function settle(rounds = 12) {
  for (let i = 0; i < rounds; i++) {
    tree = renderOnce();
    await new Promise((r) => setTimeout(r, 0));
    if (!dirty) { await new Promise((r) => setTimeout(r, 0)); }
  }
}

function textOf(node) {
  if (node === null || node === undefined || node === true || node === false) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (typeof node === "object" && node.props) {
    const c = node.props.children;
    return (c === undefined ? "" : textOf(c));
  }
  return "";
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) { node.forEach((n) => findAll(n, pred, out)); return out; }
  if (typeof node !== "object" || !node.props) return out;
  if (pred(node)) out.push(node);
  findAll(node.props.children, pred, out);
  return out;
}

function buttonByText(label) {
  const buttons = findAll(tree, (n) => n.props && typeof n.props.onClick === "function" && (n.type === "button" || n.type === "div"));
  for (const b of buttons) {
    const t = textOf(b).trim();
    if (t === label) return b;
  }
  return null;
}

function cardByText(substr) {
  const cards = findAll(tree, (n) => n.props && typeof n.props.onClick === "function" && n.props.className && String(n.props.className).indexOf("card") >= 0);
  for (const c of cards) if (textOf(c).indexOf(substr) >= 0) return c;
  return null;
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
}

async function main() {
  // 1) 首屏
  await settle();
  check("首屏渲染且拉取了任务列表", fetched.some((f) => f.url === "/autoharness/api/v1/runs"), "fetched=" + fetched.map((f) => f.url).join(","));

  // 2) 进入任务管理
  const tasksBtn = buttonByText("任务");
  check("头部有「任务」入口", !!tasksBtn);
  if (!tasksBtn) return;
  tasksBtn.props.onClick();
  await settle();
  const listText = textOf(tree);
  check("任务列表显示已完成任务", listText.indexOf("double(n)") >= 0, listText.slice(0, 120));
  check("任务列表显示进行中任务", listText.indexOf("产品设计 v2") >= 0);
  check("任务列表把中断的任务标成「已中断」", listText.indexOf("已中断") >= 0, "");

  // 3) 点已完成任务
  const doneCard = cardByText("double(n)");
  check("已完成任务卡可点击", !!doneCard);
  if (doneCard) {
    doneCard.props.onClick();
    await settle();
    let t = textOf(tree);
    check("点已完成任务后能看到它的信息", t.indexOf("double(n)") >= 0 && t.indexOf("交付结果") >= 0,
      t.slice(0, 200).replace(/\s+/g, " "));
    check("旧 run 没有 warnings 时不显示告警卡", t.indexOf("告警 ·") < 0, t.slice(0, 120).replace(/\s+/g, " "));
    // 五步页可以切换：计划 → 流程图，执行 → 轨迹
    const planTab = buttonByText("计划");
    if (planTab) { planTab.props.onClick(); await settle(); }
    t = textOf(tree);
    check("已完成任务能切到计划流程图", t.indexOf("计划与进度") >= 0 && t.indexOf("P1-A1") >= 0, t.slice(0, 200).replace(/\s+/g, " "));
    // 阶段可收起 / 展开（思维导图里始终有 P1-A1，所以按出现次数比较）
    const countP1A1 = () => textOf(tree).split("P1-A1").length - 1;
    const findPhaseRow = () => findAll(tree, (n) => typeof n.props.onClick === "function" && String(n.props.className || "").indexOf("trow") >= 0 && textOf(n).indexOf("P1") >= 0 && textOf(n).indexOf("-A") < 0)[0];
    const before = countP1A1();
    let phaseRow = findPhaseRow();
    if (phaseRow) { phaseRow.props.onClick(); await settle(); }
    check("计划树阶段可收起", countP1A1() === before - 1, "before=" + before + " after=" + countP1A1());
    phaseRow = findPhaseRow();
    if (phaseRow) { phaseRow.props.onClick(); await settle(); }
    check("计划树阶段可再展开", countP1A1() === before, "before=" + before + " after=" + countP1A1());
    const execTab = buttonByText("执行");
    if (execTab) { execTab.props.onClick(); await settle(); }
    t = textOf(tree);
    check("已完成任务能切到执行轨迹", t.indexOf("执行轨迹") >= 0 && t.indexOf("VERDICT: PASS") >= 0, t.slice(0, 200).replace(/\s+/g, " "));
    // 3b) 计时器轮询一次（模拟 2.5s 后的 /state 轮询）
    intervals.forEach((cb) => cb());
    await settle();
    t = textOf(tree);
    check("轮询后选中的已完成任务仍在", t.indexOf("double(n)") >= 0 && t.indexOf("产品设计 v2") < 0, t.slice(0, 200).replace(/\s+/g, " "));
  }

  // 4) 回到任务列表，点进行中任务
  let back = buttonByText("← 任务列表") || buttonByText("← 返回") || buttonByText("← 任务") || buttonByText("任务");
  if (back) { back.props.onClick(); await settle(); }
  else {
    const tasks = buttonByText("任务");
    if (tasks) { tasks.props.onClick(); await settle(); }
  }
  const liveCard = cardByText("产品设计 v2");
  check("进行中任务卡可点击", !!liveCard);
  if (liveCard) {
    liveCard.props.onClick();
    await settle();
    let t = textOf(tree);
    check("点进行中任务后能看到它的信息", t.indexOf("产品设计 v2") >= 0 && t.indexOf("当前增量") >= 0 && t.indexOf("执行轨迹") >= 0, t.slice(0, 200).replace(/\s+/g, " "));
    check("进行中任务显示当前增量", t.indexOf("P1-A2") >= 0 && t.indexOf("补齐缺口") >= 0, t.slice(0, 300).replace(/\s+/g, " "));
    intervals.forEach((cb) => cb());
    await settle();
    t = textOf(tree);
    check("轮询后选中的进行中任务仍在", t.indexOf("产品设计 v2") >= 0, t.slice(0, 160).replace(/\s+/g, " "));
  }

  // 5) 返回列表落点正确，且失败任务能看错误信息
  let back2 = buttonByText("任务") || buttonByText("← 任务列表");
  check("详情页有返回任务列表的入口", !!back2);
  if (back2) {
    back2.props.onClick();
    await settle();
    const listAgain = textOf(tree);
    check("从详情返回后停在任务列表（不是新建任务表单）", listAgain.indexOf("任务管理") >= 0 && listAgain.indexOf("用一句话描述你想要什么") < 0, listAgain.slice(0, 100).replace(/\s+/g, " "));
    const runningCard = cardByText("状态别名测试任务");
    const runningText = runningCard ? textOf(runningCard) : "";
    check("runStatusMeta: running 显示为运行中", !!runningCard && runningText.indexOf("运行中") >= 0 && runningText.indexOf("running") < 0, runningText.replace(/\s+/g, " ").slice(0, 120));
    const liveTreeCard = cardByText("递归树进行中任务");
    const liveTreeText = liveTreeCard ? textOf(liveTreeCard) : "";
    check("列表卡用展示 current（P1-A1）", liveTreeText.indexOf("当前 P1-A1") >= 0, liveTreeText.replace(/\s+/g, " ").slice(0, 160));
    check("列表卡显示 warnings 角标", liveTreeText.indexOf("⚠ 4") >= 0, liveTreeText.replace(/\s+/g, " ").slice(0, 160));
    const partialCard = cardByText("部分完成告警任务");
    const partialText = partialCard ? textOf(partialCard) : "";
    check("partial + warnings 显示角标", !!partialCard && partialText.indexOf("⚠ 2") >= 0, partialText.replace(/\s+/g, " ").slice(0, 120));
    const errCard = cardByText("技术选型笔记");
    check("失败任务卡可点击", !!errCard);
    if (errCard) {
      errCard.props.onClick();
      await settle();
      const et = textOf(tree);
      check("失败任务能看到错误与堆栈", et.indexOf("content.some is not a function") >= 0 && et.indexOf("失败") >= 0, et.slice(0, 180).replace(/\s+/g, " "));
    }
  }

  // 6) 递归树 state：顶层叶子阶段不重复渲染同一个 id
  let backTree = buttonByText("任务") || buttonByText("← 任务列表");
  if (backTree) { backTree.props.onClick(); await settle(); }
  const treeCard = cardByText("递归树单叶子");
  check("树形 state 任务卡可点击", !!treeCard);
  check("done + warnings 不显示列表角标", !!treeCard && textOf(treeCard).indexOf("⚠") < 0, treeCard ? textOf(treeCard).replace(/\s+/g, " ").slice(0, 120) : "");
  if (treeCard) {
    treeCard.props.onClick();
    await settle();
    const planTab = buttonByText("计划");
    if (planTab) { planTab.props.onClick(); await settle(); }
    const idRows = findAll(tree, (n) => n.props && String(n.props.className || "").indexOf("trow") >= 0)
      .map((row) => findAll(row, (c) => c.props && c.props.className === "tid")[0])
      .filter(Boolean)
      .map((c) => textOf(c).trim());
    const p1Rows = idRows.filter((x) => x === "P1");
    const p1aRows = idRows.filter((x) => x === "P1-A1");
    check("树形 state: 行序为 需求,P1,P1-A1", idRows.join(",") === "需求,P1,P1-A1", "ids=" + idRows.join(","));
    check("树形 state: 叶子阶段只渲染一行 P1", p1Rows.length === 1, "ids=" + idRows.join(","));
    check("树形 state: 叶子增量用独立 id", p1aRows.length === 1, "ids=" + idRows.join(","));
    const tt = textOf(tree);
    check("树形 state: 叶子 goal/verify 可见", tt.indexOf("实现唯一叶子") >= 0 && tt.indexOf("检查唯一叶子") >= 0, tt.slice(0, 180).replace(/\s+/g, " "));
    check("done run 详情保留历史告警", tt.indexOf("告警 · 1 条") >= 0 && tt.indexOf("历史运行留下的告警") >= 0, tt.slice(0, 260).replace(/\s+/g, " "));

    // live 树 run：焦点落到展示 id P1-A1；点导图节点后链路用 nodeId 找回 P1 的步骤
    let backLiveTree = buttonByText("任务") || buttonByText("← 任务列表");
    if (backLiveTree) { backLiveTree.props.onClick(); await settle(); }
    const liveTreeCard2 = cardByText("递归树进行中任务");
    check("live 树任务卡可点击", !!liveTreeCard2);
    if (liveTreeCard2) {
      liveTreeCard2.props.onClick();
      await settle();
      let lt = textOf(tree);
      check("详情当前增量用展示 id", lt.indexOf("当前增量 · P1-A1") >= 0, lt.slice(0, 200).replace(/\s+/g, " "));
      check("详情展示 warnings 条数", lt.indexOf("告警 · 4 条") >= 0, lt.slice(0, 220).replace(/\s+/g, " "));
      check("详情展示 warnings 内容", lt.indexOf("叶子超限") >= 0 && lt.indexOf("本轮执行跳过超限叶子") >= 0);
      check("warnings 超过 3 条时折叠提示", lt.indexOf("还有 1 条，见 /state") >= 0, lt.slice(0, 260).replace(/\s+/g, " "));
      const livePlanTab = buttonByText("计划");
      if (livePlanTab) { livePlanTab.props.onClick(); await settle(); }
      const selectedRows = findAll(tree, (n) => n.props && String(n.props.className || "").indexOf("trow") >= 0 && String(n.props.className || "").indexOf("sel") >= 0);
      const selectedId = selectedRows.length
        ? (findAll(selectedRows[0], (c) => c.props && c.props.className === "tid")[0])
        : null;
      check("live 树焦点落到展示 id P1-A1", !!selectedId && textOf(selectedId).trim() === "P1-A1",
        selectedId ? textOf(selectedId).trim() : "没有选中行");
      const expandBtn = buttonByText("展开导图");
      if (expandBtn) { expandBtn.props.onClick(); await settle(); }
      const mapNodes = findAll(tree, (n) => n.type === "g" && n.props && typeof n.props.onClick === "function" && textOf(n).indexOf("P1-A1") >= 0);
      check("导图里有叶子节点 P1-A1", mapNodes.length > 0, "nodes=" + mapNodes.length);
      if (mapNodes.length) {
        mapNodes[0].props.onClick();
        await settle();
      }
      lt = textOf(tree);
      check("点导图节点后链路含执行/验证", lt.indexOf("执行链路") >= 0 && lt.indexOf("执行 P1") >= 0 && lt.indexOf("验证 P1") >= 0,
        lt.slice(-400).replace(/\s+/g, " "));

      // 首页 live 卡：当前增量同样用展示 id
      const homeBtn = buttonByText("首页");
      if (homeBtn) { homeBtn.props.onClick(); await settle(); }
      const homeText = textOf(tree);
      check("首页 live 卡展示 current 的展示 id", homeText.indexOf("递归树进行中任务") >= 0 && homeText.indexOf("当前增量 · P1-A1") >= 0,
        homeText.slice(0, 220).replace(/\s+/g, " "));
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log("\n" + (failed.length ? failed.length + " 项失败" : "全部 " + results.length + " 项通过") + "（渲染 " + renders + " 次）");
  process.exitCode = failed.length ? 1 : 0;
}

// 真实历史数据模式：逐条点开每条 run，确认都能落到详情页并显示它自己的信息。
async function realDataMain() {
  await settle();
  const tasksBtn = buttonByText("任务");
  if (!tasksBtn) throw new Error("没有「任务」入口");
  tasksBtn.props.onClick();
  await settle();
  check("任务列表渲染出全部历史任务", textOf(tree).indexOf("任务管理") >= 0, RUNS.length + " 条");

  let okCount = 0;
  for (const r of RUNS) {
    const backBtn = buttonByText("任务") || buttonByText("← 任务列表");
    if (backBtn) { backBtn.props.onClick(); await settle(); }
    else {
      const t = buttonByText("任务");
      if (t) { t.props.onClick(); await settle(); }
    }
    const card = cardByText(r.task);
    if (!card) { check("任务可点开：" + r.runId, false, "列表里找不到这条任务的卡片"); continue; }
    card.props.onClick();
    await settle();
    const t = textOf(tree);
    const isDetail = t.indexOf("计划与进度") >= 0 || t.indexOf("交付结果") >= 0 || t.indexOf("执行轨迹") >= 0;
    const showsTask = r.task ? t.indexOf(r.task.slice(0, 24)) >= 0 : true;
    const notStuck = t.indexOf("正在读取任务信息") < 0;
    const hasBody = t.indexOf("交付结果") >= 0 || t.indexOf("计划与进度") >= 0 || t.indexOf("执行轨迹") >= 0;
    const ok = isDetail && showsTask && notStuck && hasBody;
    if (ok) okCount++;
    check("点开 " + r.runId + "（" + r.status + "）能看到信息", ok,
      ok ? "" : t.slice(0, 160).replace(/\s+/g, " "));
  }

  console.log("\n" + okCount + "/" + RUNS.length + " 条历史任务可正常查看（渲染 " + renders + " 次）");
  check("全部历史任务都能查看", okCount === RUNS.length);
  const failed = results.filter((x) => !x.ok);
  process.exitCode = failed.length ? 1 : 0;
}

(REAL_DATA ? realDataMain() : main()).catch((e) => { console.error(e); process.exitCode = 1; });
