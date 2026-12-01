// 宿主路由验收：不启动 DSH，直接把 index.js 的 web 路由注册出来，
// 用一份 run 状态的副本调一遍列表 / 详情接口。
// 副本放在临时 HOME 里，不会动到真实状态文件。
//
// 默认用 test/fixtures/demo-runs.json；想看自己的历史：
//   AH_RUNS=~/.dsh/autoharness-runs.json node test/host-routes.mjs
//
// 用法：node test/host-routes.mjs

import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const sourceFile = process.env.AH_RUNS || path.join(here, "fixtures", "demo-runs.json");
if (!fs.existsSync(sourceFile)) throw new Error("没有找到 run 数据：" + sourceFile);

// 复制到临时 HOME，让 index.js 里的 os.homedir() 指向副本
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-host-test-"));
fs.mkdirSync(path.join(tempHome, ".dsh"), { recursive: true });
const copyFile = path.join(tempHome, ".dsh", "autoharness-runs.json");
fs.copyFileSync(sourceFile, copyFile);
process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;

const before = fs.readFileSync(copyFile, "utf8");
const beforeRuns = JSON.parse(before);

const pluginDir = path.resolve(here, "..");
const mod = await import(pathToFileURL(path.join(pluginDir, "index.js")).href);

const routes = new Map();
const tools = [];
const webServer = {
  register(route) {
    if (routes.has(route.path)) throw new Error("duplicate route " + route.path);
    routes.set(route.path, route);
  },
};

const handlers = {};
const ctx = {
  get(name) {
    if (name === "webServer") return webServer;
    if (name === "tools") return { register: (def) => tools.push(def) };
    return null;
  },
  tools: { register: (def) => tools.push(def) },
  on(name, cb) { (handlers[name] = handlers[name] || []).push(cb); },
  effect(fn) { return fn(); },
};

mod.apply(ctx);

const sharedStore = globalThis.__dsh_autoharness_store__;

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
}

function call(routePath, url) {
  const route = routes.get(routePath);
  if (!route) throw new Error("route not registered: " + routePath);
  return new Promise((resolve) => {
    let status = 200;
    let body = "";
    const res = {
      writeHead(s) { status = s; },
      end(chunk) { if (chunk) body += chunk; resolve({ status, body }); },
    };
    route.handler({ url, method: "GET", on() {} }, res);
  });
}

function post(routePath, payload) {
  const route = routes.get(routePath);
  if (!route) throw new Error("route not registered: " + routePath);
  return new Promise((resolve) => {
    let status = 200;
    let body = "";
    const listeners = {};
    const res = {
      writeHead(s) { status = s; },
      end(chunk) { if (chunk) body += chunk; resolve({ status, body }); },
    };
    route.handler({ url: routePath, method: "POST", on(ev, cb) { listeners[ev] = cb; } }, res);
    if (listeners.data) listeners.data(Buffer.from(JSON.stringify(payload)));
    if (listeners.end) listeners.end();
  });
}

const list = JSON.parse((await call("/autoharness/api/v1/runs", "/autoharness/api/v1/runs")).body);
const afterRuns = JSON.parse(fs.readFileSync(copyFile, "utf8"));

check("注册了 9 条 web 路由", routes.size === 9, [...routes.keys()].join(", "));
check("autoharness_run 默认超时 8 小时", tools.some((t) => t.name === "autoharness_run" && t.timeoutMs === 28800000), String((tools.find((t) => t.name === "autoharness_run") || {}).timeoutMs));
check("超时可被 config 覆盖", mod.resolveToolTimeoutMs({ toolTimeoutMs: 7200000 }, {}) === 7200000);
check("超时可被环境变量覆盖", mod.resolveToolTimeoutMs({}, { AH_TOOL_TIMEOUT_MS: "3600000", AH_CONFIG_FILE: path.join(tempHome, "none.json") }) === 3600000);
check("超时收敛到定时器上限", mod.resolveToolTimeoutMs({ toolTimeoutMs: 99999999999 }, {}) === 2147483647);
check("注册了 v2 runs 路由", routes.has("/autoharness/api/v2/runs"));
const listV2 = JSON.parse((await call("/autoharness/api/v2/runs", "/autoharness/api/v2/runs")).body);
check("v2 runs 与 v1 数据一致", JSON.stringify(listV2.runs) === JSON.stringify(list.runs));
check("注册了 autoharness_run 工具", tools.some((t) => t.name === "autoharness_run"));

// ---------- 工具输出必须可无损 JSON 化 ----------
check(
  "lossless: NaN/Infinity/undefined 被清洗",
  JSON.stringify(mod.toLosslessJson({ a: NaN, b: Infinity, c: undefined, d: [1, NaN] })) === '{"a":null,"b":null,"c":null,"d":[1,null]}',
  JSON.stringify(mod.toLosslessJson({ a: NaN, b: Infinity, c: undefined, d: [1, NaN] })),
);
check(
  "lossless: 循环引用不崩",
  (function () { var o = {}; o.self = o; return mod.toLosslessJson(o).self === "[Circular]"; })(),
);

// ---------- 模板目录 / 实例化 ----------
const TEMPLATE_IDS = ["code-feature", "code-test", "docs", "data-report", "research-brief", "design-review"];
check("注册了 templates 路由", routes.has("/autoharness/api/templates"));
const tplList = (await call("/autoharness/api/templates", "/autoharness/api/templates"));
const tplListBody = JSON.parse(tplList.body);
check("GET /templates 返回 6 个内置模板",
  tplList.status === 200 && Array.isArray(tplListBody) && tplListBody.length === 6,
  "status=" + tplList.status + " len=" + (Array.isArray(tplListBody) ? tplListBody.length : "非数组"));
check("模板每项含 id/name/description/task/type/acceptance",
  tplListBody.every((t) =>
    typeof t.id === "string" && t.id &&
    typeof t.name === "string" && t.name &&
    typeof t.description === "string" && t.description &&
    typeof t.task === "string" && t.task &&
    typeof t.type === "string" && t.type &&
    Array.isArray(t.acceptance) && t.acceptance.length > 0
  ),
  tplListBody.map((t) => t.id).join(", "));
check("模板 id 集合与内置顺序一致",
  JSON.stringify(tplListBody.map((t) => t.id)) === JSON.stringify(TEMPLATE_IDS));
const tplUnknownPost = await post("/autoharness/api/templates", { template: "does-not-exist" });
check("POST /templates 未知模板返回 400 并列出 6 个合法 id",
  tplUnknownPost.status === 400 && TEMPLATE_IDS.every((id) => tplUnknownPost.body.includes(id)),
  tplUnknownPost.body);
const tplUnknownGet = await call("/autoharness/api/templates", "/autoharness/api/templates?template=does-not-exist");
check("GET /templates?template=未知 返回 400 并列出 6 个合法 id",
  tplUnknownGet.status === 400 && TEMPLATE_IDS.every((id) => tplUnknownGet.body.includes(id)),
  tplUnknownGet.body);
const tplKnown = await post("/autoharness/api/templates", { template: "docs" });
const tplKnownBody = JSON.parse(tplKnown.body);
check("POST /templates 已知模板返回展开后的实例",
  tplKnown.status === 200 && tplKnownBody.id === "docs" && tplKnownBody.task === tplListBody.find((t) => t.id === "docs").task,
  tplKnown.body.slice(0, 120));
const startUnknown = await post("/autoharness/api/start", { template: "does-not-exist" });
check("/start 未知模板返回 400 并列出 6 个合法 id",
  startUnknown.status === 400 && TEMPLATE_IDS.every((id) => startUnknown.body.includes(id)),
  startUnknown.body);

const startEmpty = await post("/autoharness/api/start", { task: "" });
check("start 拒绝空任务", startEmpty.status === 400, startEmpty.body);
const startNoAgent = await post("/autoharness/api/start", { task: "跑一下" });
check("start 没有活跃 agent 时返回 409", startNoAgent.status === 409, startNoAgent.body);
const startGet = await call("/autoharness/api/start", "/autoharness/api/start");
check("start 只接受 POST", startGet.status === 405);

// 模拟一个会话 agent，验证 /start 真的把用户消息注入进去
let injected = null;
const fakeAgent = { id: "session-1", session: { header: {} }, followup(m) { injected = m; } };
(handlers["agent/created"] || []).forEach((cb) => cb({ agent: fakeAgent }));
const okStart = await post("/autoharness/api/start", { task: "补 RSS 接口", type: "code", acceptance: "pnpm test 全绿" });
check("start 注入用户消息并返回 submitted", okStart.status === 200 && JSON.parse(okStart.body).submitted === true, okStart.body);
check("注入的消息带任务和参数", !!injected && injected.role === "user"
  && injected.content[0].text.indexOf("补 RSS 接口") >= 0
  && injected.content[0].text.indexOf("pnpm test 全绿") >= 0,
  injected ? injected.content[0].text.slice(0, 80) : "没有注入");
check("启动后没有 planning / executing 残留", list.runs.every((r) => r.status !== "planning" && r.status !== "executing"),
  list.runs.filter((r) => r.status === "planning" || r.status === "executing").map((r) => r.runId).join(","));
check("列表接口返回 runs 数组", Array.isArray(list.runs) && list.runs.length === beforeRuns.length, list.runs.length + " 条");
check("列表项含 current 字段", list.runs.every((r) => "current" in r));
check("列表项含 currentDisplay 字段", list.runs.every((r) => "currentDisplay" in r));
check("列表项含 warningCount 字段", list.runs.every((r) => "warningCount" in r));
const liveRow = list.runs.find((r) => r.runId === "run-demo-live");
check("currentDisplay 无 nodeId 映射时回退 current", !!liveRow && liveRow.currentDisplay === liveRow.current, liveRow ? liveRow.current + " -> " + liveRow.currentDisplay : "没有 run-demo-live");
check("warningCount 为数字", list.runs.every((r) => typeof r.warningCount === "number"), list.runs.map((r) => r.runId + "=" + r.warningCount).join(","));
check("列表项含 updatedAt 字段", list.runs.every((r) => "updatedAt" in r));
check("列表按 createdAt 倒序", list.runs.every((r, i) => i === 0 || (list.runs[i - 1].createdAt || 0) >= (r.createdAt || 0)));

const interrupted = afterRuns.filter((r) => r.status === "interrupted");
check("上次中断的 run 被标成 interrupted 并写了原因", beforeRuns.some((r) => r.status === "executing")
  ? interrupted.length > 0 && interrupted.every((r) => !!r.error)
  : true, interrupted.map((r) => r.runId).join(",") || "没有需要标记的");

const doneId = (list.runs.find((r) => r.status === "done") || list.runs[0]).runId;
const detail = JSON.parse((await call("/autoharness/api/state", "/autoharness/api/state?run=" + encodeURIComponent(doneId))).body);
check("指定 run 能取到完整状态", detail.runId === doneId && Array.isArray(detail.steps), doneId + " steps=" + (detail.steps || []).length);

const missing = await call("/autoharness/api/state", "/autoharness/api/state?run=run-not-exist");
check("不存在的 run 返回 404 且不带 runId", missing.status === 404 && !JSON.parse(missing.body).runId);

// ---------- 暂停 / 继续 ----------
function readRunsFile() {
  return JSON.parse(fs.readFileSync(copyFile, "utf8"));
}

check("注册了 pause / resume 路由", routes.has("/autoharness/api/pause") && routes.has("/autoharness/api/resume"));

const pauseGet = await call("/autoharness/api/pause", "/autoharness/api/pause");
check("pause 只接受 POST", pauseGet.status === 405, pauseGet.body);
const pauseNoId = await post("/autoharness/api/pause", {});
check("pause 缺 runId 返回 400", pauseNoId.status === 400, pauseNoId.body);
const pauseMissing = await post("/autoharness/api/pause", { runId: "run-not-exist" });
check("pause 不存在的 run 返回 404", pauseMissing.status === 404, pauseMissing.body);

// 有活动循环的 run：只置位，等执行循环在叶子边界停下。
const activeRun = {
  runId: "run-test-active",
  task: "活动循环任务",
  type: "code",
  status: "executing",
  phase: "executing",
  createdAt: Date.now(),
  updatedAt: Date.now(),
  current: "P1-A1",
  plan: [{ id: "P1-A1", goal: "叶子", verify: "检查", status: "running" }],
  phases: [],
  steps: [],
};
sharedStore.runs.set(activeRun.runId, activeRun);
const pauseActive = await post("/autoharness/api/pause", { runId: activeRun.runId });
const pauseActiveBody = JSON.parse(pauseActive.body);
check("pause 活动 run 只置位、不立即暂停",
  pauseActive.status === 200 && pauseActiveBody.paused === true && pauseActiveBody.immediate === false &&
    activeRun.status === "executing" && activeRun.pauseRequested === true,
  pauseActive.body + " status=" + activeRun.status);
check("pause 置位带时间戳并已落盘",
  typeof activeRun.pauseRequestedAt === "number" &&
    (readRunsFile().find((r) => r.runId === activeRun.runId) || {}).pauseRequested === true);

// 没有活动循环的 run（done）：直接进入 paused，current 清空。
const pauseDone = await post("/autoharness/api/pause", { runId: "run-demo-done" });
const pauseDoneBody = JSON.parse(pauseDone.body);
const pausedDone = readRunsFile().find((r) => r.runId === "run-demo-done");
check("pause 无活动循环的 run 立即进入 paused",
  pauseDone.status === 200 && pauseDoneBody.immediate === true && !!pausedDone &&
    pausedDone.status === "paused" && pausedDone.phase === "paused" && pausedDone.current === null,
  pauseDone.body);

const resumeGet = await call("/autoharness/api/resume", "/autoharness/api/resume");
check("resume 只接受 POST", resumeGet.status === 405, resumeGet.body);
const resumeNoId = await post("/autoharness/api/resume", {});
check("resume 缺 runId 返回 400", resumeNoId.status === 400, resumeNoId.body);
const resumeMissing = await post("/autoharness/api/resume", { runId: "run-not-exist" });
check("resume 不存在的 run 返回 404", resumeMissing.status === 404, resumeMissing.body);

// 没有活跃 agent → 409。先 dispose 前面造的 fake agent，再恢复。
(handlers["agent/disposed"] || []).forEach((cb) => cb({ agent: fakeAgent }));
const resumeNoAgent = await post("/autoharness/api/resume", { runId: "run-demo-done" });
check("resume 没有活跃 agent 时返回 409", resumeNoAgent.status === 409, resumeNoAgent.body);

(handlers["agent/created"] || []).forEach((cb) => cb({ agent: fakeAgent }));
const resumed = await post("/autoharness/api/resume", { runId: "run-demo-done" });
const resumedBody = JSON.parse(resumed.body);
const resumeMsg =
  '请用 AutoHarness 续跑任务 runId：run-demo-done。直接调用 autoharness_run 工具并传 resume="run-demo-done"，从中断处继续，不要先追问。';
check("resume 注入用户消息并返回 submitted/agentId",
  resumed.status === 200 && resumedBody.submitted === true && resumedBody.runId === "run-demo-done" &&
    resumedBody.agentId === "session-1" && !!injected && injected.role === "user" &&
    injected.content[0].text === resumeMsg,
  resumed.body + " msg=" + (injected ? injected.content[0].text.slice(0, 80) : "没有注入"));
check("resume 清掉 pauseRequested",
  (readRunsFile().find((r) => r.runId === "run-demo-done") || {}).pauseRequested === false);

// 带 cwd 的 run：续跑消息必须带上工作目录，避免子代理落到默认目录。
const store = globalThis["__dsh_autoharness_store__"];
const runDone = store.runs.get("run-demo-done");
runDone.cwd = "E:\\tmp\\ah-proj";
const resumedCwd = await post("/autoharness/api/resume", { runId: "run-demo-done" });
check("resume 注入消息带 cwd",
  resumedCwd.status === 200 && !!injected &&
    injected.content[0].text.indexOf('cwd="E:\\tmp\\ah-proj"') >= 0 &&
    injected.content[0].text.indexOf("工作目录：E:\\tmp\\ah-proj") >= 0,
  injected ? injected.content[0].text.slice(0, 160) : "没有注入");
delete runDone.cwd;

// 其余 run 的内容不应被启动流程改动（除了要被标 interrupted 的那条）
const keep = afterRuns.filter((r) => r.status !== "interrupted").map((r) => r.runId).sort().join(",");
const expectKeep = beforeRuns.filter((r) => r.status !== "executing" && r.status !== "planning").map((r) => r.runId).sort().join(",");
check("其它 run 原样保留", keep === expectKeep);

fs.rmSync(tempHome, { recursive: true, force: true });

const failed = results.filter((r) => !r.ok);
console.log("\n" + (failed.length ? failed.length + " 项失败" : "全部 " + results.length + " 项通过"));
process.exitCode = failed.length ? 1 : 0;
