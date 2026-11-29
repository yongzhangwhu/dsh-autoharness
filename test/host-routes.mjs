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
};

mod.apply(ctx);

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

check("注册了 6 条 web 路由", routes.size === 6, [...routes.keys()].join(", "));
check("autoharness_run 默认超时 8 小时", tools.some((t) => t.name === "autoharness_run" && t.timeoutMs === 28800000), String((tools.find((t) => t.name === "autoharness_run") || {}).timeoutMs));
check("超时可被 config 覆盖", mod.resolveToolTimeoutMs({ toolTimeoutMs: 7200000 }, {}) === 7200000);
check("超时可被环境变量覆盖", mod.resolveToolTimeoutMs({}, { AH_TOOL_TIMEOUT_MS: "3600000", AH_CONFIG_FILE: path.join(tempHome, "none.json") }) === 3600000);
check("超时收敛到定时器上限", mod.resolveToolTimeoutMs({ toolTimeoutMs: 99999999999 }, {}) === 2147483647);
check("注册了 v2 runs 路由", routes.has("/autoharness/api/v2/runs"));
const listV2 = JSON.parse((await call("/autoharness/api/v2/runs", "/autoharness/api/v2/runs")).body);
check("v2 runs 与 v1 数据一致", JSON.stringify(listV2.runs) === JSON.stringify(list.runs));
check("注册了 autoharness_run 工具", tools.some((t) => t.name === "autoharness_run"));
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

// 其余 run 的内容不应被启动流程改动（除了要被标 interrupted 的那条）
const keep = afterRuns.filter((r) => r.status !== "interrupted").map((r) => r.runId).sort().join(",");
const expectKeep = beforeRuns.filter((r) => r.status !== "executing" && r.status !== "planning").map((r) => r.runId).sort().join(",");
check("其它 run 原样保留", keep === expectKeep);

fs.rmSync(tempHome, { recursive: true, force: true });

const failed = results.filter((r) => !r.ok);
console.log("\n" + (failed.length ? failed.length + " 项失败" : "全部 " + results.length + " 项通过"));
process.exitCode = failed.length ? 1 : 0;
