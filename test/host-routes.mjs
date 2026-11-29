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

const ctx = {
  get(name) {
    if (name === "webServer") return webServer;
    if (name === "tools") return { register: (def) => tools.push(def) };
    return null;
  },
  tools: { register: (def) => tools.push(def) },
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

const list = JSON.parse((await call("/autoharness/api/v1/runs", "/autoharness/api/v1/runs")).body);
const afterRuns = JSON.parse(fs.readFileSync(copyFile, "utf8"));

check("注册了 3 条 web 路由", routes.size === 3, [...routes.keys()].join(", "));
check("注册了 autoharness_run 工具", tools.some((t) => t.name === "autoharness_run"));
check("启动后没有 planning / executing 残留", list.runs.every((r) => r.status !== "planning" && r.status !== "executing"),
  list.runs.filter((r) => r.status === "planning" || r.status === "executing").map((r) => r.runId).join(","));
check("列表接口返回 runs 数组", Array.isArray(list.runs) && list.runs.length === beforeRuns.length, list.runs.length + " 条");
check("列表项含 current 字段", list.runs.every((r) => "current" in r));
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
