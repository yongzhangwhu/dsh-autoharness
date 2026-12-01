// B3 / B4 验收：可配置预算（config > 文件 > 环境变量 > 默认 + 钳制）与
// 自适应每叶成本（EWMA 除数 2-8、落库 costModel、工具/路由/面板可见）。
//
// 用法：node test/budget-cost.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-budget-cost-"));
fs.mkdirSync(path.join(tempHome, ".dsh"), { recursive: true });
process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;
fs.writeFileSync(path.join(tempHome, ".dsh", "autoharness-runs.json"), "[]", "utf8");

const STORE_KEY = "__dsh_autoharness_store__";
const cfgPath = path.join(tempHome, ".dsh", "autoharness-config.json");
const missingCfg = path.join(tempHome, "missing-config.json");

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
function checkBudget(name, got, want) {
  var ok =
    got &&
    got.maxCalls === want.maxCalls &&
    got.maxDepth === want.maxDepth &&
    got.planBudget === want.planBudget &&
    got.maxLeaves === want.maxLeaves;
  check(name, !!ok, "want=" + JSON.stringify(want) + " got=" + JSON.stringify(got));
}

const mod = await import(new URL("../index.js", import.meta.url).href);

// ---------- 1) 默认值（与历史行为一致） ----------

{
  const b = mod.resolveBudgetLimits({}, { AH_CONFIG_FILE: missingCfg });
  checkBudget("B3 默认: 90 / 5 / 36 / 27", b, {
    maxCalls: 90,
    maxDepth: 5,
    planBudget: 36,
    maxLeaves: 27,
  });
  eq("B3 默认: calls 来源 default", b.sources.maxCalls, "default");
  eq("B3 默认: depth 来源 default", b.sources.maxDepth, "default");
  eq("B3 默认: planBudget 来源 default", b.sources.planBudget, "default");
  eq("B3 默认: maxLeaves 来源 default", b.sources.maxLeaves, "default");
}

// ---------- 2) 配置文件覆盖 ----------

{
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({ maxCalls: 120, maxDepth: 4, planBudget: 40, maxLeaves: 30 }),
    "utf8"
  );
  const b = mod.resolveBudgetLimits({}, { AH_CONFIG_FILE: cfgPath });
  checkBudget("B3 文件: 120 / 4 / 40 / 30", b, {
    maxCalls: 120,
    maxDepth: 4,
    planBudget: 40,
    maxLeaves: 30,
  });
  eq("B3 文件: calls 来源 file", b.sources.maxCalls, "file");
  eq("B3 文件: depth 来源 file", b.sources.maxDepth, "file");
}

// ---------- 3) 优先级：config > 文件 > 环境变量 > 默认 ----------

{
  const configWins = mod.resolveBudgetLimits(
    { maxCalls: 150, maxDepth: 6 },
    { AH_CONFIG_FILE: cfgPath, AH_MAX_CALLS: "500", AH_MAX_DEPTH: "7" }
  );
  eq("B3 优先级: config 覆盖文件与环境变量", configWins.maxCalls, 150);
  eq("B3 优先级: config 覆盖 depth", configWins.maxDepth, 6);
  eq("B3 优先级: 未给的 planBudget 用文件值", configWins.planBudget, 40);
  eq("B3 优先级: 未给的 maxLeaves 用文件值", configWins.maxLeaves, 30);
  eq("B3 优先级: calls 来源 config", configWins.sources.maxCalls, "config");
  eq("B3 优先级: planBudget 来源 file", configWins.sources.planBudget, "file");

  const fileWins = mod.resolveBudgetLimits(
    {},
    {
      AH_CONFIG_FILE: cfgPath,
      AH_MAX_CALLS: "300",
      AH_MAX_DEPTH: "8",
      AH_PLAN_BUDGET: "60",
      AH_MAX_LEAVES: "50",
    }
  );
  eq("B3 优先级: 文件覆盖环境变量（calls）", fileWins.maxCalls, 120);
  eq("B3 优先级: 文件覆盖环境变量（depth）", fileWins.maxDepth, 4);

  const envOnly = mod.resolveBudgetLimits(
    {},
    {
      AH_CONFIG_FILE: missingCfg,
      AH_MAX_CALLS: "200",
      AH_MAX_DEPTH: "7",
      AH_PLAN_BUDGET: "50",
      AH_MAX_LEAVES: "33",
    }
  );
  checkBudget("B3 环境变量: 200 / 7 / 50 / 33", envOnly, {
    maxCalls: 200,
    maxDepth: 7,
    planBudget: 50,
    maxLeaves: 33,
  });
  eq("B3 环境变量: calls 来源 env", envOnly.sources.maxCalls, "env");
  eq("B3 环境变量: depth 来源 env", envOnly.sources.maxDepth, "env");
}

// ---------- 4) 非法值钳制 ----------

{
  const env = { AH_CONFIG_FILE: missingCfg };
  eq("B3 钳制: calls=5 → 20", mod.resolveBudgetLimits({ maxCalls: 5 }, env).maxCalls, 20);
  eq("B3 钳制: calls=10000 → 600", mod.resolveBudgetLimits({ maxCalls: 10000 }, env).maxCalls, 600);
  eq("B3 钳制: depth=1 → 2", mod.resolveBudgetLimits({ maxDepth: 1 }, env).maxDepth, 2);
  eq("B3 钳制: depth=99 → 8", mod.resolveBudgetLimits({ maxDepth: 99 }, env).maxDepth, 8);
  const plannerClamp = mod.resolveBudgetLimits({ maxCalls: 40, planBudget: 100 }, env);
  eq("B3 钳制: planBudget ≤ 0.5 × calls", plannerClamp.planBudget, 20);
  eq("B3 钳制: 非法 planBudget=0 回落 40%", mod.resolveBudgetLimits({ maxCalls: 40, planBudget: 0 }, env).planBudget, 16);
  eq("B3 钳制: maxLeaves=9999 → 400", mod.resolveBudgetLimits({ maxLeaves: 9999 }, env).maxLeaves, 400);
  eq("B3 钳制: maxLeaves=-3 回落默认", mod.resolveBudgetLimits({ maxLeaves: -3 }, env).maxLeaves, 27);
  eq("B3 钳制: 非数字 maxCalls 回落默认", mod.resolveBudgetLimits({ maxCalls: "abc" }, env).maxCalls, 90);
  eq("B3 钳制: 环境变量 5 → 20", mod.resolveBudgetLimits({}, { ...env, AH_MAX_CALLS: "5" }).maxCalls, 20);

  // 嵌套 budget.* 也认，且 clamp 后仍满足 planBudget ≤ 0.5 × calls。
  const nested = mod.resolveBudgetLimits({ budget: { maxCalls: 100, maxDepth: 4, planBudget: 90 } }, env);
  eq("B3 嵌套: budget.maxCalls 生效", nested.maxCalls, 100);
  eq("B3 嵌套: budget.maxDepth 生效", nested.maxDepth, 4);
  eq("B3 嵌套: budget.planBudget 被钳到 0.5 × calls", nested.planBudget, 50);
  [20, 90, 600].forEach(function (calls) {
    const b = mod.resolveBudgetLimits({ maxCalls: calls }, env);
    check(
      "B3 不变量: calls=" + calls + " 时 planBudget ≤ 0.5 × calls",
      b.planBudget >= 1 && b.planBudget <= Math.floor(calls * 0.5),
      "planBudget=" + b.planBudget
    );
    check(
      "B3 不变量: calls=" + calls + " 时 maxLeaves 合理",
      b.maxLeaves >= 1 && b.maxLeaves <= 400,
      "maxLeaves=" + b.maxLeaves
    );
  });
}

// ---------- 5) 成本模型（EWMA / 除数 / 钳制 / 归一化） ----------

{
  const fresh = mod.createCostModel();
  eq("B4 成本: 新模型除数默认 2", fresh.divisor, 2);
  eq("B4 成本: 新模型样本为 0", fresh.samples, 0);
  eq("B4 成本: 新模型来源 default-2", fresh.divisorSource, "default-2");

  const expensive = mod.updateCostModel(mod.createCostModel(), 4);
  check("B4 成本: 每叶 4 次后除数 > 2", expensive.divisor > 2, "divisor=" + expensive.divisor);
  eq("B4 成本: 每叶 4 次后 EWMA=2.6", expensive.ewmaCallsPerLeaf, 2.6);
  eq("B4 成本: 样本数 1", expensive.samples, 1);
  check("B4 成本: 除数来源含 ewma", /ewma/.test(expensive.divisorSource), expensive.divisorSource);

  const cheap = mod.updateCostModel(mod.createCostModel(), 1);
  eq("B4 成本: 每叶 1 次后除数回到 2", cheap.divisor, 2);
  eq("B4 成本: 每叶 1 次 EWMA=1.7", cheap.ewmaCallsPerLeaf, 1.7);

  eq("B4 成本: 除数下限钳到 2", mod.clampCostDivisor(0.5), 2);
  eq("B4 成本: 除数上限钳到 8", mod.clampCostDivisor(10), 8);
  eq("B4 成本: 正常除数保留", mod.clampCostDivisor(3), 3);
  eq("B4 成本: 非法除数回落 2", mod.clampCostDivisor("abc"), 2);

  // 连续高成本叶子会把除数推到 8 附近，但永远不超过 8。
  let model = mod.createCostModel();
  for (let i = 0; i < 20; i++) model = mod.updateCostModel(model, 8);
  check("B4 成本: 连续高成本除数不超过 8", model.divisor <= 8, "divisor=" + model.divisor);
  check("B4 成本: 连续高成本除数明显大于 2", model.divisor > 7.9, "divisor=" + model.divisor);
  check("B4 成本: 样本数累计 20", model.samples === 20, "samples=" + model.samples);

  const normalized = mod.normalizeCostModel({
    ewmaCallsPerLeaf: 4.25,
    samples: 7,
    divisor: 4.25,
    divisorSource: "ewma(4.25)/7",
  });
  eq("B4 成本: 落库字段可归一化（EWMA）", normalized.ewmaCallsPerLeaf, 4.25);
  eq("B4 成本: 落库字段可归一化（样本）", normalized.samples, 7);
  eq("B4 成本: 落库字段可归一化（除数）", normalized.divisor, 4.25);
  eq("B4 成本: 落库字段可归一化（来源）", normalized.divisorSource, "ewma(4.25)/7");
  eq("B4 成本: 空模型归一化回默认", mod.normalizeCostModel(null).divisor, 2);

  // 叶子上限公式：除数 2 → 44；除数 8 → 11（同一份预算下差价）。
  eq("B4 上限: 除数 2 / planCalls 1 → 44", mod.resolveLeafCap(90, 1, 2), 44);
  eq("B4 上限: 除数 2 / planCalls 11 → 39", mod.resolveLeafCap(90, 11, 2), 39);
  eq("B4 上限: 除数 4 → 22", mod.resolveLeafCap(90, 1, 4), 22);
  eq("B4 上限: 除数 8 → 11", mod.resolveLeafCap(90, 1, 8), 11);
  eq("B4 上限: 除数超限时按 8 钳制", mod.resolveLeafCap(90, 1, 99), 11);
}

// ---------- 假 DSH 环境 ----------

// 单元用例写过配置文件；集成用例要测默认/显式 config，先清掉临时 HOME 里的配置文件。
try {
  fs.unlinkSync(cfgPath);
} catch (e) {
  /* 不存在也正常 */
}

const stats = { planner: 0, executor: 0, verifier: 0, reflector: 0, runVerifier: 0 };
const prompts = { planner: [] };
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
      return { result: Promise.resolve({ output: "完成 " + leafIdOf(text) }) };
    }
    if (role === "verifier") {
      stats.verifier++;
      const ok = verifierPass(leafIdOf(text));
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

function applyWith(config) {
  // P1-B：本文件只验证预算 / 成本模型与调用计数，关闭迭代重规划以隔离新增的 planner 调用。
  mod.apply(ctx, Object.assign({ replan: { maxReplans: 0 } }, config || {}));
}
function run(args) {
  return tool.execute(args, { agent: { id: "session-budget-cost" }, signal: undefined });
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
function runsGet() {
  const route = routes.get("/autoharness/api/v2/runs");
  if (!route) throw new Error("runs route not registered");
  return new Promise((resolve) => {
    let body = "";
    const res = {
      writeHead() {},
      end(chunk) {
        if (chunk) body += chunk;
        resolve(JSON.parse(body));
      },
    };
    route.handler({ url: "/autoharness/api/v2/runs", method: "GET", on() {} }, res);
  });
}
function reset(script) {
  plannerScript = script.slice();
  stats.planner = 0;
  stats.executor = 0;
  stats.verifier = 0;
  prompts.planner.length = 0;
  verifierPass = () => true;
}

try {
  // ---------- B3 集成：config 预算生效并在工具/路由/面板透出 ----------

  applyWith({
    autoResume: { maxRounds: 0 },
    budget: { maxCalls: 40, maxDepth: 3, planBudget: 10, maxLeaves: 8 },
  });
  {
    reset([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "叶子一", goal: "写实现", verify: "node test.js 退出码 0", leaf: true },
          { title: "叶子二", goal: "补文档", verify: "docs/a.md 文件存在，含命令示例", leaf: true },
        ],
      }),
    ]);
    const r = await run({ task: "预算生效任务", type: "code", acceptance: "npm test exit 0" });
    eq("B3 集成: run done", r.status, "done");
    eq("B3 集成: 工具返回 budget.maxCalls", r.budget && r.budget.maxCalls, 40);
    eq("B3 集成: 工具返回 budget.maxDepth", r.budget && r.budget.maxDepth, 3);
    eq("B3 集成: 工具返回 budget.planBudget", r.budget && r.budget.planBudget, 10);
    eq("B3 集成: 工具返回 budget.maxLeaves", r.budget && r.budget.maxLeaves, 8);
    eq("B3 集成: 预算来源 config", r.budget && r.budget.sources.maxCalls, "config");
    check(
      "B3 集成: planner prompt 带生效深度 3",
      prompts.planner[0].indexOf("0 / 3") >= 0,
      (prompts.planner[0] || "").slice(0, 160)
    );
    check(
      "B3 集成: planner prompt 带生效叶子上限 8",
      prompts.planner[0].indexOf("规划期粗上限 8") >= 0,
      (prompts.planner[0] || "").slice(0, 260)
    );
    check(
      "B3 集成: planner prompt 带生效规划预算 10",
      prompts.planner[0].indexOf("1 / 10") >= 0,
      (prompts.planner[0] || "").slice(0, 200)
    );

    const rendered = tool.output.render({}, r).map((b) => b.text).join("\n");
    check(
      "B3 集成: 工具输出显示生效预算",
      rendered.indexOf("预算：calls 40 · depth 3 · planBudget 10 · maxLeaves 8") >= 0,
      rendered.split("\n").filter((l) => l.indexOf("预算") === 0)[0] || ""
    );

    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    eq("B3 集成: /state 透出 budget", persisted.budget && persisted.budget.maxCalls, 40);
    const list = await runsGet();
    const row = (list.runs || []).find((x) => x.runId === r.runId);
    eq("B3 集成: 列表透出 budget", row && row.budget && row.budget.maxCalls, 40);
    check("B3 集成: 列表透出 costModel", !!row && !!row.costModel, row ? JSON.stringify(row.costModel) : "缺少行");
    eq(
      "B3 集成: 列表透出最终叶子上限（按除数 2 计算）",
      row && row.finalLeafCap,
      19
    );
  }

  // ---------- B4 集成：每叶成本自适应 + costModel 落库 ----------

  {
    // 默认预算（90/5/36/27）：验证成本模型在真实执行中更新并落库。
    applyWith({ autoResume: { maxRounds: 0 } });
    reset([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "甲", goal: "实现甲", verify: "node a.js 退出码 0", leaf: true },
          { title: "乙", goal: "实现乙", verify: "node b.js 退出码 0", leaf: true },
        ],
      }),
    ]);
    const r = await run({ task: "成本模型落库任务", type: "code", acceptance: "" });
    eq("B4 集成: 两叶 run done", r.status, "done");
    check("B4 集成: costModel 落库", !!r.costModel && typeof r.costModel === "object");
    eq("B4 集成: 样本数=叶子数", r.costModel.samples, 2);
    eq("B4 集成: 每叶 2 次时除数保持 2", r.costModel.divisor, 2);
    eq("B4 集成: 每叶 2 次时 EWMA=2", r.costModel.ewmaCallsPerLeaf, 2);
    check("B4 集成: 除数来源含 ewma", /ewma/.test(r.costModel.divisorSource), r.costModel.divisorSource);
    eq("B4 集成: 规划期最终上限（除数 2）", r.finalLeafCap, 44);
    check(
      "B4 集成: 工具输出显示成本除数",
      tool.output
        .render({}, r)
        .map((b) => b.text)
        .join("\n")
        .indexOf("成本除数 2（ewma(2)/2）") >= 0,
      JSON.stringify(r.costModel)
    );
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    eq("B4 集成: 落盘 costModel.ewmaCallsPerLeaf", persisted.costModel && persisted.costModel.ewmaCallsPerLeaf, 2);
    eq("B4 集成: 落盘 costModel.samples", persisted.costModel && persisted.costModel.samples, 2);
    eq("B4 集成: 落盘 costModel.divisor", persisted.costModel && persisted.costModel.divisor, 2);
    check(
      "B4 集成: 落盘 costModel.divisorSource",
      !!persisted.costModel && /ewma/.test(persisted.costModel.divisorSource),
      persisted.costModel && persisted.costModel.divisorSource
    );
  }

  // ---------- B4 集成：高成本叶子把除数推高（2-8 之间）、上限随之收缩 ----------

  {
    applyWith({ autoResume: { maxRounds: 0 } });
    const eight = {
      leaf: false,
      children: Array.from({ length: 8 }, (_, i) => ({
        title: "必败 " + (i + 1),
        goal: "实现必败项 " + (i + 1),
        verify: "node check.js 退出码 1（负向用例应失败）",
        leaf: true,
      })),
    };
    reset([JSON.stringify(eight)]);
    verifierPass = () => false;
    const r = await run({ task: "高成本叶子任务", type: "code", acceptance: "" });
    eq("B4 高成本: run partial", r.status, "partial");
    eq("B4 高成本: 8 个叶子都执行过", stats.executor >= 24, true);
    check("B4 高成本: 除数 > 2", r.costModel.divisor > 2, "divisor=" + r.costModel.divisor);
    check("B4 高成本: 除数 ≤ 8", r.costModel.divisor <= 8, "divisor=" + r.costModel.divisor);
    eq("B4 高成本: 样本数=8", r.costModel.samples, 8);
    eq("B4 高成本: 规划期上限仍按除数 2", r.finalLeafCap, 44);
    check(
      "B4 高成本: 实测上限按新除数收缩",
      r.dynamicLeafCap != null && r.dynamicLeafCap < r.finalLeafCap,
      "final=" + r.finalLeafCap + " dynamic=" + r.dynamicLeafCap
    );
    const persisted = JSON.parse((await routeGet("/autoharness/api/state?run=" + r.runId)).body);
    check(
      "B4 高成本: 落盘除数 > 2 且来源含 ewma",
      persisted.costModel &&
        persisted.costModel.divisor > 2 &&
        /ewma/.test(persisted.costModel.divisorSource),
      JSON.stringify(persisted.costModel)
    );
    eq("B4 高成本: 落盘 dynamicLeafCap", persisted.dynamicLeafCap, r.dynamicLeafCap);
    const rendered = tool.output.render({}, r).map((b) => b.text).join("\n");
    check(
      "B4 高成本: 工具输出显示收缩后的实测上限",
      rendered.indexOf("实测上限 " + r.dynamicLeafCap) >= 0,
      rendered.split("\n").filter((l) => l.indexOf("预算") === 0)[0] || ""
    );
    eq("B4 高成本: 列表透出 costModel 除数", (await runsGet()).runs.find((x) => x.runId === r.runId).costModel.divisor > 2, true);
  }
} finally {
  fs.rmSync(tempHome, { recursive: true, force: true });
}

const summary = failed ? failed + " 项失败" : "全部 " + passed + " 项通过";
console.log("\n" + summary);
process.exitCode = failed ? 1 : 0;
