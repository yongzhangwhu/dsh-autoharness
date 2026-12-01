// B2 / B5 验收：解析失败可见 + 深度弱契约 + 占位叶子重拆 / 契约不足。
//
// 用法：node test/plan-gate.mjs
//
// 纯逻辑（parseNodePlanResult / 占位符 / 弱契约 / planTree 事件 / plan gate）
// 用脚本化 spawn 直接断言；宿主行为用假的 subagents / webServer 驱动
// autoharness_run，不启动 DSH、不调真实模型。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-plan-gate-"));
fs.mkdirSync(path.join(tempHome, ".dsh"), { recursive: true });
process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;
fs.writeFileSync(path.join(tempHome, ".dsh", "autoharness-runs.json"), "[]", "utf8");

const STORE_KEY = "__dsh_autoharness_store__";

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
function eq(name, got, want) {
  check(name, Object.is(got, want), "want=" + JSON.stringify(want) + " got=" + JSON.stringify(got));
}

const mod = await import(new URL("../index.js", import.meta.url).href);
const {
  parseNodePlanResult,
  hasExecutableHint,
  isWeakContractLeaf,
  isPlaceholderText,
  planTree,
  flattenLeaves,
} = await import(new URL("../lib/plan-tree.mjs", import.meta.url).href);

// ---------- 1) parseNodePlanResult：解析失败带 reason: parse-error ----------

{
  const garbage = parseNodePlanResult("我觉得不用拆了");
  eq("B2 解析: 非 JSON → ok=false", garbage.ok, false);
  eq("B2 解析: 非 JSON → reason=parse-error", garbage.reason, "parse-error");
  eq("B2 解析: 非 JSON → detail=no-json", garbage.detail, "no-json");
  eq("B2 解析: 解析失败时 plan=null", garbage.plan, null);

  const empty = parseNodePlanResult("   ");
  eq("B2 解析: 空输出 → parse-error", empty.reason, "parse-error");
  eq("B2 解析: 空输出 → detail=empty-output", empty.detail, "empty-output");

  const badShape = parseNodePlanResult('{"foo": 1}');
  eq("B2 解析: 无有效字段 → parse-error", badShape.reason, "parse-error");
  eq("B2 解析: 无有效字段 → detail=invalid-shape", badShape.detail, "invalid-shape");

  const good = parseNodePlanResult('{"leaf":true,"goal":"实现 double","verify":"node test.js 退出码 0"}');
  eq("B2 解析: 合法输出 → ok=true", good.ok, true);
  eq("B2 解析: 合法输出 reason=null", good.reason, null);
  eq("B2 解析: 合法输出保留 goal", good.plan && good.plan.goal, "实现 double");
}

// ---------- 2) 占位符 / 弱契约判定 ----------

check("B5 占位: 省略号", isPlaceholderText("..."));
check("B5 占位: 全角省略号", isPlaceholderText("……"));
check("B5 占位: 空串", isPlaceholderText(""));
check("B5 占位: 「占位」", isPlaceholderText("占位"));
check("B5 占位: 「占位符」", isPlaceholderText("占位符"));
check("B5 占位: placeholder", isPlaceholderText("placeholder"));
check("B5 占位: 「完成」", isPlaceholderText("完成"));
check("B5 占位: 具体 goal 不算占位", !isPlaceholderText("实现 double 函数并写单测"));

check("B5 可执行: node 命令", hasExecutableHint("node test.js 退出码 0"));
check("B5 可执行: 文件路径", hasExecutableHint("docs/onboarding.md 文件存在"));
check("B5 可执行: 断言", hasExecutableHint("断言 3 个场景全部通过"));
check("B5 可执行: 空泛「完成 XX」不算", !hasExecutableHint("完成 XX"));
check("B5 可执行: 空串不算", !hasExecutableHint(""));

check("B5 弱契约: verify 为空 → weak", isWeakContractLeaf("实现登录", ""));
check("B5 弱契约: verify 空泛 → weak", isWeakContractLeaf("实现登录", "完成登录"));
check("B5 弱契约: verify 有命令 → 不 weak", !isWeakContractLeaf("实现登录", "node test/login.test.js 退出码 0"));
check("B5 弱契约: goal 占位 → weak", isWeakContractLeaf("...", "node test.js"));

// ---------- 3) planTree：连续非法 JSON → 重试阶梯 → 终止规划（不降级执行） ----------

{
  const events = [];
  let calls = 0;
  const spawn = async () => {
    calls++;
    return "这不是 JSON，只是一段解释";
  };
  const root = await planTree({
    task: "解析失败任务",
    type: "code",
    acceptance: "",
    spawn,
    maxDepth: 5,
    planBudget: 10,
    onStep: (e) => events.push(e),
  });
  eq("P1-A planTree: 初始 + 修复 + 极简共 3 次 planner 调用", calls, 3);
  eq("P1-A planTree: 终止规划标记", !!root.planningFailed, true);
  eq("P1-A planTree: planningFailed.reason=parse-error", root.planningFailed && root.planningFailed.reason, "parse-error");
  eq("P1-A planTree: planningFailed.attempts=3", root.planningFailed && root.planningFailed.attempts, 3);
  const retries = events.filter((e) => e.event === "parse-retry");
  eq("P1-A planTree: 发出 2 次 parse-retry 事件", retries.length, 2);
  eq("P1-A planTree: 第一次重试是 repair-json", retries[0] && retries[0].strategy, "repair-json");
  eq("P1-A planTree: 第二次重试是 minimal-prompt", retries[1] && retries[1].strategy, "minimal-prompt");
  const ev = events.filter((e) => e.event === "parse-error");
  eq("P1-A planTree: 只发一次 fatal parse-error 事件", ev.length, 1);
  eq("P1-A planTree: 事件 reason=parse-error", ev[0] && ev[0].reason, "parse-error");
  eq("P1-A planTree: 事件带 detail", ev[0] && ev[0].detail, "no-json");
  eq("P1-A planTree: 事件节点 id", ev[0] && ev[0].node.id, "root");
  eq("P1-A planTree: 事件标 fatal", ev[0] && ev[0].fatal, true);
  eq("P1-A planTree: 事件带尝试次数 3", ev[0] && ev[0].attempts, 3);
}

// ---------- 3b) planTree：第 2 次（修复 JSON）就成功 → 正常采用 ----------

{
  const events = [];
  let calls = 0;
  const outputs = [
    "我想了想，这个任务不用拆。",
    JSON.stringify({ leaf: true, goal: "写实现", verify: "node test.js 退出码 0" }),
  ];
  const spawn = async () => {
    const out = outputs[Math.min(calls, outputs.length - 1)];
    calls++;
    return out;
  };
  const root = await planTree({
    task: "修复成功任务",
    type: "code",
    acceptance: "",
    spawn,
    maxDepth: 5,
    planBudget: 10,
    onStep: (e) => events.push(e),
  });
  const leaves = flattenLeaves(root);
  eq("P1-A 修复成功: 共 2 次 planner 调用", calls, 2);
  eq("P1-A 修复成功: 没有终止规划", !!root.planningFailed, false);
  eq("P1-A 修复成功: 只产生一个叶子", leaves.length, 1);
  eq("P1-A 修复成功: 采用修复后的 goal", leaves[0].goal, "写实现");
  eq("P1-A 修复成功: 不带 degraded 标记", leaves[0].degraded, "");
  eq("P1-A 修复成功: 发出 parse-repaired 事件", events.filter((e) => e.event === "parse-repaired").length, 1);
}

// ---------- 3c) planTree：极简提示那次才成功 → 仍然采用 ----------

{
  let calls = 0;
  const outputs = [
    "第一段解释",
    "还是解释",
    JSON.stringify({ leaf: true, goal: "写实现", verify: "node test.js 退出码 0" }),
  ];
  const spawn = async () => outputs[Math.min(calls++, outputs.length - 1)];
  const root = await planTree({
    task: "极简提示成功任务",
    type: "code",
    acceptance: "",
    spawn,
    maxDepth: 5,
    planBudget: 10,
  });
  eq("P1-A 极简成功: 共 3 次 planner 调用", calls, 3);
  eq("P1-A 极简成功: 不终止规划", !!root.planningFailed, false);
  eq("P1-A 极简成功: 叶子 goal 来自第 3 次输出", flattenLeaves(root)[0].goal, "写实现");
}

// ---------- 4) planTree：深度到限 + 空泛契约 → weakContract 事件 ----------

{
  const outputs = [
    JSON.stringify({
      leaf: false,
      children: [{ title: "第一层", goal: "拆第一层", verify: "后续", leaf: false }],
    }),
    JSON.stringify({
      leaf: false,
      children: [{ title: "更细", goal: "继续拆", leaf: false }],
    }),
  ];
  let call = 0;
  const events = [];
  const spawn = async () => outputs[Math.min(call++, outputs.length - 1)];
  const root = await planTree({
    task: "弱契约任务",
    type: "code",
    acceptance: "",
    spawn,
    maxDepth: 2,
    planBudget: 10,
    onStep: (e) => events.push(e),
  });
  const leaves = flattenLeaves(root);
  eq("B5 planTree: 深度到限只剩一个叶子", leaves.length, 1);
  eq("B5 planTree: 叶子标 weakContract", leaves[0].weakContract, true);
  eq("B5 planTree: 叶子仍补默认 verify", typeof leaves[0].verify === "string" && leaves[0].verify.length > 0, true);
  const weak = events.filter((e) => e.event === "weak-contract");
  eq("B5 planTree: 发出 weak-contract 事件", weak.length, 1);
  eq("B5 planTree: 事件 reason=depth-leaf-weak", weak[0] && weak[0].reason, "depth-leaf-weak");
}

// ---------- 5) plan gate：占位 / 解析失败降级都算契约不足 ----------

{
  const tree = {
    id: "root",
    leaf: false,
    children: [
      { id: "P1", leaf: true, goal: "...", verify: "...", children: [], degraded: "" },
      {
        id: "P2",
        leaf: true,
        goal: "实现 RSS 渲染",
        verify: "node check-feed.mjs 退出码 0",
        children: [],
        degraded: "parse-error",
      },
      {
        id: "P3",
        leaf: true,
        goal: "补单测",
        verify: "npm test exit 0",
        children: [],
        degraded: "",
      },
    ],
  };
  const gate = mod.gatePlanContract(tree, "");
  check("B5 gate: 有契约不足时 ok=false", gate.ok === false);
  check(
    "B5 gate: 报出占位 gap",
    gate.gaps.some((g) => g.type === "placeholder" && g.nodeId === "P1"),
    JSON.stringify(gate.gaps)
  );
  check(
    "B5 gate: 报出解析失败降级 gap",
    gate.gaps.some((g) => g.type === "parse-degraded" && g.nodeId === "P2"),
    JSON.stringify(gate.gaps)
  );
  const clean = mod.gatePlanContract(
    { id: "root", leaf: false, children: [tree.children[2]] },
    ""
  );
  eq("B5 gate: 正常叶子通过", clean.ok, true);
  const contractIds = mod.contractGapLeaves(tree).map((leaf) => leaf.id);
  eq("B5 gate: contractGapLeaves 命中占位与降级叶子", contractIds.join(","), "P1,P2");
}

// ---------- 假 DSH 环境 ----------

const stats = { planner: 0, executor: 0, verifier: 0, reflector: 0, runVerifier: 0 };
const prompts = { planner: [], verifier: [] };
const execIds = [];
const verifyIds = [];
let plannerScript = [];
let verifierPass = () => true;
let runVerdict = () => "VERDICT: PASS\n- 整体验收逐项通过";

function leafIdOf(text) {
  const m = /叶子节点[：:\s]*([A-Za-z0-9._\-]+)/.exec(String(text));
  return m ? m[1] : "?";
}

const subagents = {
  async startActivation(opts) {
    const role = opts.label;
    const text = (opts.prompt && opts.prompt[0] && opts.prompt[0].text) || "";
    if (role === "planner") {
      stats.planner++;
      prompts.planner.push(text);
      const out = plannerScript.shift();
      if (out == null) throw new Error("unexpected planner call");
      return { result: Promise.resolve({ output: typeof out === "function" ? out(text) : out }) };
    }
    if (role === "executor") {
      stats.executor++;
      const id = leafIdOf(text);
      execIds.push(id);
      return { result: Promise.resolve({ output: "完成 " + id }) };
    }
    if (role === "verifier") {
      stats.verifier++;
      const id = leafIdOf(text);
      verifyIds.push(id);
      const ok = verifierPass(id);
      return {
        result: Promise.resolve({
          output: "VERDICT: " + (ok ? "PASS" : "FAIL") + "\n- 逐项检查\nMAIN_EXIT: 0",
        }),
      };
    }
    if (role === "reflector") {
      stats.reflector++;
      return { result: Promise.resolve({ output: "按验收项重做" }) };
    }
    if (role === "run-verifier") {
      stats.runVerifier++;
      return { result: Promise.resolve({ output: runVerdict(text) }) };
    }
    throw new Error("unknown role: " + role);
  },
};

const routes = new Map();
const webServer = {
  register(route) {
    routes.set(route.path, route);
  },
};

let tool = null;
const ctx = {
  get(name) {
    if (name === "webServer") return webServer;
    if (name === "subagents") return subagents;
    if (name === "systemPrompt") return null;
    return null;
  },
  tools: {
    register(def) {
      if (def.name === "autoharness_run") tool = def;
    },
  },
  on() {},
  effect(fn) {
    return fn();
  },
};
mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 0 } });
const agent = { id: "agent-plan-gate", session: { header: {} }, followup() {} };

function run(args) {
  return tool.execute(args, { agent: { id: "session-plan-gate" }, signal: undefined });
}

function routeGet(url) {
  const route = routes.get("/autoharness/api/state");
  if (!route) throw new Error("state route not registered");
  return new Promise((resolve) => {
    let status = 200;
    let body = "";
    const res = {
      writeHead(s) {
        status = s;
      },
      end(chunk) {
        if (chunk) body += chunk;
        resolve({ status, body });
      },
    };
    route.handler({ url, method: "GET", on() {} }, res);
  });
}

function stepLabels(r) {
  return (r.steps || []).map((s) => s.label);
}

function reset(script) {
  plannerScript = script.slice();
  stats.planner = 0;
  stats.executor = 0;
  execIds.length = 0;
  verifyIds.length = 0;
  prompts.planner.length = 0;
  verifierPass = () => true;
}

try {
  // ---------- P1-A 集成：连续 3 次非法 JSON → 终止规划、executor 零调用、run partial ----------

  {
    // 3 个非法输出对应「初始 / 修复 JSON / 极简提示」三次 planner 调用。
    reset(["这不是 JSON", "仍然不是 JSON", "{leaf: 缺引号}"]);
    const r = await run({ task: "解析失败任务", type: "code", acceptance: "npm test exit 0" });
    eq("P1-A 集成: run 收口 partial（不 error）", r.status, "partial");
    check("P1-A 集成: 没有 run.error", !r.error, r.error || "");
    eq("P1-A 集成: planner 共 3 次（初始 + 2 次重试）", stats.planner, 3);
    eq("P1-A 集成: executor 零调用", stats.executor, 0);
    eq("P1-A 集成: verifier 零调用", stats.verifier, 0);
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    const parseWarnings = (persisted.warnings || []).filter((w) => w.kind === "parse-error");
    check(
      "P1-A 集成: warning 含 parse-error",
      parseWarnings.length >= 1,
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    eq("P1-A 集成: warning 记录致命（fatal）", parseWarnings[0] && parseWarnings[0].fatal, true);
    eq("P1-A 集成: warning 记录尝试次数 3", parseWarnings[0] && parseWarnings[0].attempts, 3);
    check(
      "P1-A 集成: step 记录解析失败终止规划",
      stepLabels(r).some((l) => /^解析失败终止规划 /.test(l)),
      stepLabels(r).join(",")
    );
    check("P1-A 集成: step 记录规划终止", stepLabels(r).indexOf("规划终止") >= 0, stepLabels(r).join(","));
    eq("P1-A 集成: planningFailed 落库", persisted.planningFailed && persisted.planningFailed.reason, "parse-error");
    eq("P1-A 集成: planningComplete=false（resume 会重新规划）", persisted.planningComplete, false);
    check(
      "P1-A 集成: 工具输出没有执行记录",
      !(r.steps || []).some((s) => s.agent === "executor"),
      JSON.stringify(stepLabels(r))
    );

    // resume：半棵树被丢弃、重新规划；给出合法 JSON 后正常执行完成。
    reset([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现 A", goal: "实现 A", verify: "node a.js 退出码 0", leaf: true },
          { title: "补 B", goal: "补 B", verify: "npm test exit 0", leaf: true },
        ],
      }),
    ]);
    const resumed = await run({ resume: r.runId });
    eq("P1-A 集成: resume 重新规划", stats.planner, 1);
    eq("P1-A 集成: resume 后 done", resumed.status, "done");
    eq("P1-A 集成: resume 执行两个叶子", execIds.join(","), "P1,P2");
  }

  // ---------- P1-A 集成：第 2 次（修复 JSON）就成功 → 正常执行，run done ----------

  {
    reset([
      "这不是 JSON，只是一段解释",
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现渲染器", goal: "实现 RSS 渲染器", verify: "node check-feed.mjs 退出码 0", leaf: true },
          { title: "补单测", goal: "补 RSS 单测", verify: "npm test exit 0", leaf: true },
        ],
      }),
    ]);
    const r = await run({ task: "解析失败后修复", type: "code", acceptance: "npm test exit 0" });
    eq("P1-A 修复: run done", r.status, "done");
    eq("P1-A 修复: planner 共 2 次（初始 + 修复成功）", stats.planner, 2);
    check(
      "P1-A 修复: 第 2 次 prompt 是修复 JSON 提示",
      (prompts.planner[1] || "").indexOf("无法被解析为 JSON") >= 0,
      (prompts.planner[1] || "").slice(0, 80)
    );
    eq("P1-A 修复: 修复后两个叶子都执行", execIds.join(","), "P1,P2");
    eq("P1-A 修复: 没有 degraded 标记", r.plan.every((x) => !x.degraded), true);
    check("P1-A 修复: 没有契约不足", r.contractGap === null, JSON.stringify(r.contractGap));
    check(
      "P1-A 修复: step 记录解析修复成功",
      stepLabels(r).some((l) => /^解析修复成功 /.test(l)),
      stepLabels(r).join(",")
    );
  }

  // ---------- P1-A：占位叶子重拆时也走重试阶梯 → 仍不可解析则契约不足、不执行 ----------

  {
    reset([
      JSON.stringify({ leaf: true, goal: "...", verify: "..." }),
      "这不是 JSON",
      "仍然不是 JSON",
      "{leaf: 缺引号}",
    ]);
    const r = await run({ task: "解析失败占位任务", type: "code", acceptance: "npm test exit 0" });
    eq("P1-A 重拆阶梯: run partial", r.status, "partial");
    eq("P1-A 重拆阶梯: planner 共 4 次（首规划 + 重拆 3 次）", stats.planner, 4);
    eq("P1-A 重拆阶梯: 占位叶子不被执行", stats.executor, 0);
    eq("P1-A 重拆阶梯: plan 项保持 pending", r.plan[0] && r.plan[0].status, "pending");
    eq("P1-A 重拆阶梯: 叶子标 contractGap（不交给 executor）", r.plan[0] && r.plan[0].contractGap, true);
  }

  // ---------- B5 集成：占位叶子 → 重拆一次成功 → 正常执行完成 ----------

  {
    reset([
      JSON.stringify({ leaf: true, goal: "...", verify: "..." }),
      JSON.stringify({
        leaf: false,
        children: [
          { title: "实现渲染器", goal: "实现 RSS 渲染器", verify: "node check-feed.mjs 退出码 0", leaf: true },
          { title: "补单测", goal: "补 RSS 单测", verify: "npm test exit 0", leaf: true },
        ],
      }),
    ]);
    const r = await run({ task: "重拆成功任务", type: "code", acceptance: "npm test exit 0" });
    eq("B5 重拆成功: run done", r.status, "done");
    eq("B5 重拆成功: planner 共 2 次（首规划 + 重拆一次）", stats.planner, 2);
    check(
      "B5 重拆成功: 重拆 prompt 要求可执行叶子",
      prompts.planner[1].indexOf("请给出可执行叶子") >= 0,
      (prompts.planner[1] || "").slice(0, 120)
    );
    eq("B5 重拆成功: 重拆后的叶子按路径 id 接回主树", r.plan.map((x) => x.id).join(","), "P1.1,P1.2");
    eq("B5 重拆成功: 两个新叶子都执行", execIds.join(","), "P1.1,P1.2");
    check("B5 重拆成功: 没有契约不足", r.contractGap === null, JSON.stringify(r.contractGap));
    check(
      "B5 重拆成功: step 记录重拆成功",
      stepLabels(r).indexOf("重拆成功 P1") >= 0,
      stepLabels(r).join(",")
    );
  }

  // ---------- B5 集成：重拆仍占位 → run partial、占位叶子不执行 ----------

  {
    reset([
      JSON.stringify({ leaf: true, goal: "...", verify: "..." }),
      JSON.stringify({ leaf: true, goal: "占位", verify: "占位" }),
    ]);
    const r = await run({ task: "重拆仍占位任务", type: "code", acceptance: "npm test exit 0" });
    eq("B5 仍占位: run partial", r.status, "partial");
    eq("B5 仍占位: 只重拆一次（planner 共 2 次）", stats.planner, 2);
    eq("B5 仍占位: 占位叶子没有被执行", stats.executor, 0);
    eq("B5 仍占位: 占位叶子保持 pending", r.plan[0] && r.plan[0].status, "pending");
    eq("B5 仍占位: 叶子标 contractGap", r.plan[0] && r.plan[0].contractGap, true);
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check(
      "B5 仍占位: warning 含 contract-gap",
      (persisted.warnings || []).some((w) => w.kind === "contract-gap"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    check(
      "B5 仍占位: warning 含重拆未解决",
      (persisted.warnings || []).some((w) => w.kind === "contract-resplit"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    check("B5 仍占位: step 记录契约不足", stepLabels(r).indexOf("契约不足") >= 0, stepLabels(r).join(","));
    check(
      "B5 仍占位: step 记录跳过占位叶子",
      stepLabels(r).indexOf("跳过占位叶子") >= 0,
      stepLabels(r).join(",")
    );
    eq("B5 仍占位: 落盘 plan 项带 contractGap", persisted.plan[0] && persisted.plan[0].contractGap, true);
    check(
      "B5 仍占位: 落盘 contractGap 类型 placeholder",
      !!persisted.contractGap &&
        persisted.contractGap.gaps[0] &&
        persisted.contractGap.gaps[0].type === "placeholder",
      JSON.stringify(persisted.contractGap && persisted.contractGap.gaps)
    );

    // resume 不重新规划、不执行占位叶子：仍然 partial，且不会把 run 弄成 error。
    reset([]);
    const resumed = await run({ resume: r.runId });
    eq("B5 仍占位: resume 后仍 partial", resumed.status, "partial");
    eq("B5 仍占位: resume 不重新规划", stats.planner, 0);
    eq("B5 仍占位: resume 仍不执行占位叶子", stats.executor, 0);
  }

  // ---------- B5 集成：深度到限弱契约 → warning + 面板标记，仍执行 ----------

  {
    // 这个用例需要把深度上限调到 2：深度到限时 planner 不再被调用，节点被迫当叶子。
    mod.apply(ctx, { autoResume: { maxRounds: 0 }, budget: { maxDepth: 2 }, replan: { maxReplans: 0 } });
    reset([
      JSON.stringify({
        leaf: false,
        children: [{ title: "第一层", goal: "拆第一层", verify: "后续", leaf: false }],
      }),
      JSON.stringify({
        leaf: false,
        children: [{ title: "更细", goal: "继续拆", leaf: false }],
      }),
    ]);
    const r = await run({ task: "深度弱契约任务", type: "code", acceptance: "" });
    eq("B5 弱契约: 叶子仍执行（warning 不阻塞）", r.status, "done");
    eq("B5 弱契约: 唯一叶子被执行", stats.executor, 1);
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check(
      "B5 弱契约: warning 含 depth-leaf-weak",
      (persisted.warnings || []).some((w) => w.kind === "depth-leaf-weak"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    check(
      "B5 弱契约: step 记录弱契约",
      stepLabels(r).some((l) => /^弱契约 /.test(l)),
      stepLabels(r).join(",")
    );
    eq("B5 弱契约: plan 项带 weakContract", r.plan[0] && r.plan[0].weakContract, true);
    eq("B5 弱契约: 落盘 plan 项带 weakContract", persisted.plan[0] && persisted.plan[0].weakContract, true);
  }

  // ---------- B5 集成：占位叶子重拆时 planner 抛错 → 按契约不足处理，不 error ----------

  {
    reset([
      JSON.stringify({ leaf: true, goal: "...", verify: "..." }),
      () => {
        throw new Error("planner boom");
      },
    ]);
    const r = await run({ task: "重拆失败任务", type: "code", acceptance: "npm test exit 0" });
    eq("B5 重拆抛错: run 不是 error", r.status, "partial");
    check("B5 重拆抛错: 没有 run.error", !r.error, r.error || "");
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check(
      "B5 重拆抛错: warning 含 contract-resplit",
      (persisted.warnings || []).some((w) => w.kind === "contract-resplit"),
      JSON.stringify((persisted.warnings || []).map((w) => w.kind))
    );
    eq("B5 重拆抛错: 占位叶子不执行", stats.executor, 0);
  }
} finally {
  fs.rmSync(tempHome, { recursive: true, force: true });
}

const summary = failed ? failed + " 项失败" : "全部 " + passed + " 项通过";
console.log("\n" + summary);
process.exitCode = failed ? 1 : 0;
