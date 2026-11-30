// P7 验收：run 级关键指标必须同时出现在「工具输出格式化函数」与「面板渲染」。
//
// 断言分四层：
//   1) 静态：index.js 导出的 renderRunOutput 函数体含 calls / byRole /
//      elapsedMs / activeMs / leafDone / leafTotal / retryRate / resumes /
//      userCorrections 指标字段；
//   2) 静态：client.js 的 metricsText 面板渲染函数含同一组指标字段；
//   3) 行为：直接调用 renderRunOutput，断言返回文本同时含 calls 与 retryRate，
//      且带实际数值（calls 12 / retryRate 0.5 / leafDone 3/leafTotal 4 /
//      resumes 1 / userCorrections 2 / elapsedMs 130000 / activeMs 120000）；
//   4) 集成：注册插件后调用 tool.output.render，输出与导出函数一致；
//      旧 run 没有 metrics 时不伪造指标行、不崩溃。
//
// 用法：node test/metrics-display.mjs
// 退出码 0 = 全部断言通过。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");

// 端到端段会跑一个假 subagent 的 run：HOME 重定向到临时目录，避免污染
// 真实 ~/.dsh/autoharness-runs.json 与 metrics.jsonl。
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-metrics-display-"));
fs.mkdirSync(path.join(tempHome, ".dsh"), { recursive: true });
process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;

const mod = await import(new URL("../index.js", import.meta.url).href);

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log("PASS  " + name + (detail ? "  — " + detail : ""));
  } else {
    failed++;
    console.log("FAIL  " + name + (detail ? "  — " + detail : ""));
  }
}

// 11 键 metrics 里展示的 9 个指标（attemptsTotal / leafFail 不在本行展示口径内）。
const DISPLAY_KEYS = [
  "calls",
  "byRole",
  "elapsedMs",
  "activeMs",
  "leafDone",
  "leafTotal",
  "retryRate",
  "resumes",
  "userCorrections",
];

// ---------- 1) 静态：工具输出格式化函数含指标字段 ----------
const indexSrc = fs.readFileSync(path.join(root, "index.js"), "utf8");
const fnStart = indexSrc.indexOf("export function renderRunOutput");
check("index.js 导出 renderRunOutput 格式化函数", fnStart >= 0);
const fnEnd = indexSrc.indexOf("\n}", fnStart);
const fnBody = fnStart >= 0 ? indexSrc.slice(fnStart, fnEnd) : "";
check("renderRunOutput 函数体非空", fnBody.length > 100, "length=" + fnBody.length);
DISPLAY_KEYS.forEach(function (key) {
  check("工具输出格式化函数含指标字段 " + key, fnBody.indexOf(key) >= 0);
});

// ---------- 2) 静态：面板渲染代码含同一组指标字段 ----------
const clientSrc = fs.readFileSync(path.join(root, "client.js"), "utf8");
check("面板定义 metricsText 渲染函数", clientSrc.indexOf("function metricsText(run)") >= 0);
check("面板详情插入指标行 metricsLine", clientSrc.indexOf("metricsLine") >= 0);
DISPLAY_KEYS.forEach(function (key) {
  check("面板渲染代码含指标字段 " + key, clientSrc.indexOf(key) >= 0);
});

// ---------- 3) 行为：直接调用输出格式化函数 ----------
const value = {
  runId: "run-p7-verify",
  status: "partial",
  usage: {
    calls: 12,
    maxRunCalls: 180,
    byRole: { planner: 1, executor: 5, verifier: 5, reflector: 1 },
    elapsedMs: 130000,
  },
  metrics: {
    calls: 12,
    byRole: { planner: 1, executor: 5, verifier: 5, reflector: 1 },
    elapsedMs: 130000,
    activeMs: 120000,
    leafTotal: 4,
    leafDone: 3,
    leafFail: 1,
    attemptsTotal: 2,
    retryRate: 0.5,
    resumes: 1,
    userCorrections: 2,
  },
  warningCount: 1,
  phases: [],
  plan: [],
  steps: [],
};

const rendered = mod.renderRunOutput({}, value);
check("renderRunOutput 返回单个 text 块", Array.isArray(rendered) && rendered.length === 1 && rendered[0].type === "text");
const text = rendered[0].text;
DISPLAY_KEYS.forEach(function (key) {
  check("工具输出文本含指标名 " + key, text.indexOf(key) >= 0);
});
check("工具输出同时含 calls 与 retryRate", text.indexOf("calls") >= 0 && text.indexOf("retryRate") >= 0);
check("工具输出带实际 calls 数值", text.indexOf("calls 12") >= 0, text.split("\n").filter(function (l) { return l.indexOf("指标") === 0; })[0] || "");
check("工具输出带实际 retryRate 数值", text.indexOf("retryRate 0.5") >= 0);
check("工具输出带实际 leafDone / leafTotal", text.indexOf("leafDone 3/leafTotal 4") >= 0);
check("工具输出带实际 elapsedMs / activeMs", text.indexOf("elapsedMs 130000") >= 0 && text.indexOf("activeMs 120000") >= 0);
check("工具输出带实际 resumes / userCorrections", text.indexOf("resumes 1") >= 0 && text.indexOf("userCorrections 2") >= 0);
check("工具输出保留 usage 调用数与上限", text.indexOf("调用 12 / 180") >= 0);

// ---------- 4) 集成：注册后的工具 render 复用同一格式化函数 ----------
const registered = [];
const subagentCalls = [];
const subagents = {
  async startActivation(opts) {
    const role = opts.label;
    subagentCalls.push(role);
    if (role === "planner") {
      return {
        result: Promise.resolve({
          output: JSON.stringify({
            leaf: true,
            goal: "写一个占位文件",
            verify: "node -e \"require('fs').writeFileSync('out.txt','ok')\"",
          }),
        }),
      };
    }
    if (role === "executor") {
      return { result: Promise.resolve({ output: "已写出占位文件" }) };
    }
    return { result: Promise.resolve({ output: "VERDICT: PASS\n- 验收项：[通过] 占位文件存在" }) };
  },
};
const ctx = {
  tools: {
    register(tool) {
      registered.push(tool);
    },
  },
  get(name) {
    if (name === "subagents") return subagents;
    return undefined;
  },
};
mod.apply(ctx, {});
const tool = registered.find(function (t) {
  return t && t.name === "autoharness_run";
});
check("注册了 autoharness_run 工具", !!tool);
const toolRendered = tool.output.render({}, value);
check("tool.output.render 与导出函数输出一致", JSON.stringify(toolRendered) === JSON.stringify(rendered));

// ---------- 4b) 端到端：真实跑一个假 subagent 的 run，再格式化它的实际返回 ----------
const fakeAgent = { id: "fake-agent-p7", session: { header: {} } };
const run = await tool.execute(
  { task: "P7 指标展示验收任务（假 subagent，不调真实模型）", type: "code" },
  { agent: fakeAgent, signal: undefined }
);
check("端到端 run 到达终态 done", run.status === "done", "status=" + run.status);
check("端到端 run 带 metrics", !!run.metrics && typeof run.metrics === "object");
const realText = tool.output
  .render({}, run)
  .map(function (b) { return b.text; })
  .join("\n");
check("端到端工具输出同时含 calls 与 retryRate", realText.indexOf("calls") >= 0 && realText.indexOf("retryRate") >= 0);
check(
  "端到端工具输出 calls 等于 run.metrics.calls",
  realText.indexOf("calls " + run.metrics.calls) >= 0,
  "calls=" + run.metrics.calls
);
check(
  "端到端工具输出 retryRate 等于 run.metrics.retryRate",
  realText.indexOf("retryRate " + run.metrics.retryRate) >= 0,
  "retryRate=" + run.metrics.retryRate
);
check(
  "端到端工具输出 leafDone/leafTotal 等于 run.metrics",
  realText.indexOf("leafDone " + run.metrics.leafDone + "/leafTotal " + run.metrics.leafTotal) >= 0,
  "leaf=" + run.metrics.leafDone + "/" + run.metrics.leafTotal
);
check(
  "端到端工具输出 byRole 与实际子代理调用一致",
  run.metrics.byRole.planner === 1 && run.metrics.byRole.executor === 1 && run.metrics.byRole.verifier >= 1 &&
    realText.indexOf("byRole planner 1") >= 0,
  JSON.stringify(run.metrics.byRole)
);

// ---------- 5) 旧 run 没有 metrics：不伪造指标行、不崩溃 ----------
const legacy = mod.renderRunOutput(
  {},
  {
    runId: "run-legacy",
    status: "done",
    usage: { calls: 3, maxRunCalls: 90, byRole: { planner: 1, executor: 1, verifier: 1 } },
    phases: [],
    plan: [],
    steps: [],
  }
);
const legacyText = legacy[0].text;
check("旧 run 仍渲染 usage", legacyText.indexOf("调用 3 / 90") >= 0);
check("旧 run 没有 metrics 时不输出 retryRate", legacyText.indexOf("retryRate") < 0);

fs.rmSync(tempHome, { recursive: true, force: true });
console.log("\nP7 指标展示：PASS " + passed + " / FAIL " + failed);
if (failed > 0) process.exit(1);
process.exit(0);
