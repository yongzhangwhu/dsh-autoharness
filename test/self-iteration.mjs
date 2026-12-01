// 自迭代最小闭环集成测试：B1 验收契约 / plan gate / run 级整体验收、
// C1 run 级成本账本 + 硬上限、H1 run 租约 + 幂等续跑、K5 有界自动续跑。
// （D1 判定口径在 test/verdict.mjs 里锁定。）
//
// 用法：node test/self-iteration.mjs
//
// 三组配置各用一个模块实例（共享同一份 globalThis store 与同一个 runs 文件）：
//   phase A：autoResume 0、maxRunCalls 180 —— B1 / C1 / H1 基线
//   phase B：autoResume 2、maxRunCalls 40  —— K5「最多 2 轮、不重跑 done」
//   phase C：autoResume 2、maxRunCalls 6   —— C1/K5「硬上限截断、总调用不超上限」

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-self-iteration-"));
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

function leafIdOf(text) {
  const m = /叶子节点[：:\s]*([A-Za-z0-9._\-]+)/.exec(text);
  return m ? m[1] : "?";
}

// ---------- 假 DSH 环境 ----------
// 同一个 phase 内多次 run 共用环境；统计按 run 取差值。
function createEnv(mod, config) {
  const stats = { planner: 0, executor: 0, verifier: 0, reflector: 0, runVerifier: 0 };
  const prompts = { planner: [], verifier: [], runVerifier: [] };
  const execIds = [];
  const verifyIds = [];
  let plannerScript = [];
  let verifierPass = () => true;
  let runVerdict = () => "VERDICT: PASS\n- 整体验收逐项通过";
  // 在第一次 executor 执行中挂起（测并发 resume / 租约）。
  let holdExecutor = null;

  const subagents = {
    async startActivation(opts) {
      const role = opts.label;
      const text = (opts.prompt && opts.prompt[0] && opts.prompt[0].text) || "";
      if (role === "planner") {
        stats.planner++;
        prompts.planner.push(text);
        const out = plannerScript.shift();
        if (out == null) throw new Error("unexpected planner call");
        const value = typeof out === "function" ? out(text) : out;
        return { result: Promise.resolve({ output: value }) };
      }
      if (role === "executor") {
        stats.executor++;
        const id = leafIdOf(text);
        execIds.push(id);
        if (holdExecutor) {
          const hold = holdExecutor;
          holdExecutor = null;
          await hold(id);
        }
        await new Promise((r) => setTimeout(r, 3)); // 让 elapsedMs 可观测
        return { result: Promise.resolve({ output: "完成 " + id }) };
      }
      if (role === "verifier") {
        stats.verifier++;
        const id = leafIdOf(text);
        verifyIds.push(id);
        prompts.verifier.push(text);
        const ok = verifierPass(id);
        return {
          result: Promise.resolve({
            output: "VERDICT: " + (ok ? "PASS" : "FAIL") + "\n- 逐项检查\nMAIN_EXIT: 0",
          }),
        };
      }
      if (role === "reflector") {
        stats.reflector++;
        return { result: Promise.resolve({ output: "修复建议：按验收项重做" }) };
      }
      if (role === "run-verifier") {
        stats.runVerifier++;
        prompts.runVerifier.push(text);
        return { result: Promise.resolve({ output: runVerdict(text) }) };
      }
      throw new Error("unknown role: " + role);
    },
  };

  const routes = new Map();
  const webServer = {
    register(route) {
      // 多 phase 共用 store，后注册的覆盖前一个（真实插件热重载也是替换语义）。
      routes.set(route.path, route);
    },
  };

  const eventHandlers = new Map();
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
    on(ev, cb) {
      if (!eventHandlers.has(ev)) eventHandlers.set(ev, []);
      eventHandlers.get(ev).push(cb);
    },
    effect(fn) {
      return fn();
    },
  };
  // P1-B：本文件验证自动续跑 / 配额语义，关闭迭代重规划以隔离新增的 planner 调用。
  mod.apply(ctx, Object.assign({ replan: { maxReplans: 0 } }, config || {}));
  // 让 currentAgent() 有值（resume 路由的非 409 分支需要它）。
  const agent = { id: "agent-test", session: { header: {} }, followup() {} };
  (eventHandlers.get("agent/created") || []).forEach((cb) => cb({ agent }));

  return {
    tool,
    stats,
    prompts,
    execIds,
    verifyIds,
    routes,
    setPlanner(list) {
      plannerScript = list.slice();
    },
    setVerifierPass(fn) {
      verifierPass = fn;
    },
    setRunVerdict(fn) {
      runVerdict = fn;
    },
    holdNextExecutor(fn) {
      holdExecutor = fn;
    },
    async run(args) {
      return tool.execute(args, { agent: { id: "session-test" }, signal: undefined });
    },
  };
}

function statsTotal(stats) {
  return stats.planner + stats.executor + stats.verifier + stats.reflector + stats.runVerifier;
}

function routeGet(env, routePath, url) {
  const route = env.routes.get(routePath);
  if (!route) throw new Error("route not registered: " + routePath);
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

function routePost(env, routePath, payload) {
  const route = env.routes.get(routePath);
  if (!route) throw new Error("route not registered: " + routePath);
  return new Promise((resolve) => {
    let status = 200;
    let body = "";
    const listeners = {};
    const res = {
      writeHead(s) {
        status = s;
      },
      end(chunk) {
        if (chunk) body += chunk;
        resolve({ status, body });
      },
    };
    route.handler({ url: routePath, method: "POST", on(ev, cb) { listeners[ev] = cb; } }, res);
    if (listeners.data) listeners.data(Buffer.from(JSON.stringify(payload)));
    if (listeners.end) listeners.end();
  });
}

function latestRun() {
  const st = globalThis[STORE_KEY];
  const all = Array.from(st.runs.values());
  return all[all.length - 1];
}

function stepLabels(run) {
  return (run.steps || []).map((s) => s.label);
}

try {
  // ================= phase A：B1 / C1 / H1（autoResume 0，maxRunCalls 180） =================
  const modA = await import(new URL("../index.js", import.meta.url).href);
  const A = createEnv(modA, { autoResume: { maxRounds: 0 }, maxRunCalls: 180 });

  // ---------- B1：planner 把大任务填成单叶子、只交部分产物 → run 级验收判 partial ----------
  {
    const acceptance = "需求甲：npm test exit 0；需求乙：新增测试覆盖 D1/B1/C1/H1/K5";
    A.setPlanner([JSON.stringify({ leaf: true, goal: "跑通 npm test", verify: "npm test exit 0" })]);
    A.setVerifierPass(() => true);
    A.setRunVerdict(() => "VERDICT: FAIL\n- 需求甲：通过 npm test exit 0\n- 需求乙：不通过，五项新测试并未全部落地");

    const r = await A.run({ task: "大任务只交部分产物", type: "code", acceptance });
    eq("B1-部分: 叶子都过了但 run 判 partial", r.status, "partial");
    eq("B1-部分: 整体验收未通过", r.acceptancePassed, false);
    check("B1-部分: 叶子确实全部 done", r.plan.every((x) => x.status === "done"), JSON.stringify(r.plan));
    check(
      "B1-部分: plan gate 报出未覆盖验收项",
      !!r.contractGap && r.contractGap.gaps.some((g) => g.type === "uncovered"),
      JSON.stringify(r.contractGap && r.contractGap.gaps)
    );
    check("B1-部分: steps 记录契约不足", stepLabels(r).indexOf("契约不足") >= 0, stepLabels(r).join(","));
    check("B1-部分: steps 记录整体验收失败", r.steps.some((s) => s.label === "整体验收" && s.status === "fail"));
    check("B1-部分: planner prompt 带完整 acceptance 原文", A.prompts.planner[0].indexOf(acceptance) >= 0);
    check("B1-部分: 叶子 verifier prompt 带完整 acceptance 原文", A.prompts.verifier[0].indexOf(acceptance) >= 0);
    check("B1-部分: run verifier prompt 带完整 acceptance 原文", A.prompts.runVerifier[0].indexOf(acceptance) >= 0);
    const persisted = JSON.parse((await routeGet(A, "/autoharness/api/state", "/autoharness/api/state?run=" + r.runId)).body);
    const persistedKinds = (persisted.warnings || []).map((w) => w.kind);
    check("B1-部分: warning 含 contract-gap", persistedKinds.indexOf("contract-gap") >= 0, persistedKinds.join(","));
    check("B1-部分: warning 含 run-acceptance", persistedKinds.indexOf("run-acceptance") >= 0, persistedKinds.join(","));
    eq("B1-部分: 落盘 status partial", persisted.status, "partial");
    check("B1-部分: 落盘 contractGap 非空", !!persisted.contractGap && persisted.contractGap.gapCount >= 1);
  }

  // ---------- B1：planner 用省略号占位当叶子 → 契约不足，run 最多 partial ----------
  {
    A.setPlanner([JSON.stringify({ leaf: true, goal: "...", verify: "..." })]);
    A.setVerifierPass(() => true);
    A.setRunVerdict(() => "VERDICT: PASS\n- 整体验收通过");
    const r = await A.run({ task: "占位符计划任务", type: "code", acceptance: "npm test exit 0" });
    eq("B1-占位: run 判 partial（不是 done）", r.status, "partial");
    eq("B1-占位: 整体验收本身通过", r.acceptancePassed, true);
    check(
      "B1-占位: contractGap 类型为 placeholder",
      !!r.contractGap && r.contractGap.gaps[0] && r.contractGap.gaps[0].type === "placeholder",
      JSON.stringify(r.contractGap && r.contractGap.gaps)
    );
    const persisted = JSON.parse((await routeGet(A, "/autoharness/api/state", "/autoharness/api/state?run=" + r.runId)).body);
    const kinds = (persisted.warnings || []).map((w) => w.kind);
    check("B1-占位: warning 含 contract-gap", kinds.indexOf("contract-gap") >= 0, kinds.join(","));
    check("B1-占位: steps 记录契约不足", stepLabels(r).indexOf("契约不足") >= 0);
  }

  // ---------- C1：run.usage 记录 calls / byRole / elapsedMs，工具与列表可见 ----------
  {
    A.setPlanner([JSON.stringify({ leaf: true, goal: "写测试", verify: "node test/self-iteration.mjs" })]);
    A.setVerifierPass(() => true);
    const delta0 = statsTotal(A.stats);
    const r = await A.run({ task: "成本账本任务", type: "code" });
    eq("C1: run done", r.status, "done");
    eq("C1: usage.calls 等于本次实际子代理调用数", r.usage.calls, statsTotal(A.stats) - delta0);
    eq("C1: byRole 记录 planner", r.usage.byRole.planner, 1);
    eq("C1: byRole 记录 executor", r.usage.byRole.executor, 1);
    eq("C1: byRole 记录 verifier", r.usage.byRole.verifier, 1);
    check("C1: usage.elapsedMs 有值", Number.isFinite(r.usage.elapsedMs) && r.usage.elapsedMs >= 1, "elapsedMs=" + r.usage.elapsedMs);
    eq("C1: usage.maxRunCalls 暴露上限", r.usage.maxRunCalls, 180);
    const rendered = A.tool.output.render({}, r).map((b) => b.text).join("\n");
    check("C1: 工具输出显示 usage 与上限", rendered.indexOf("调用 " + r.usage.calls + " / 180") >= 0, rendered.split("\n")[1] || "");
    const list = JSON.parse((await routeGet(A, "/autoharness/api/v2/runs", "/autoharness/api/v2/runs")).body);
    const row = (list.runs || []).find((x) => x.runId === r.runId);
    check("C1: 列表透出 usage.calls", !!row && row.usage && row.usage.calls === r.usage.calls, row ? JSON.stringify(row.usage) : "缺少行");
    eq("C1: 列表透出 maxRunCalls", row && row.maxRunCalls, 180);
  }

  // ---------- H1：执行中并发 resume → 工具与路由都 409，叶子只执行一次 ----------
  {
    A.setPlanner([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "慢叶子", goal: "g1", verify: "v1", leaf: true },
          { title: "第二个叶子", goal: "g2", verify: "v2", leaf: true },
        ],
      }),
    ]);
    A.setVerifierPass(() => true);
    A.setRunVerdict(() => "VERDICT: FAIL\n- 只完成一部分");
    const execStart = A.execIds.length;
    let busyResult = null;
    let routeBusy = null;
    A.holdNextExecutor(async () => {
      const inFlight = latestRun();
      busyResult = await A.run({ resume: inFlight.runId });
      routeBusy = await routePost(A, "/autoharness/api/resume", { runId: inFlight.runId });
    });
    const leaseRun = await A.run({ task: "租约任务", type: "code", acceptance: "整体要求" });
    check(
      "H1: 并发 resume 返回 409（工具）",
      !!busyResult && busyResult.httpStatus === 409 && busyResult.busy === true,
      JSON.stringify(busyResult && { status: busyResult.status, httpStatus: busyResult.httpStatus })
    );
    check("H1: 并发 resume 返回 409（路由）", !!routeBusy && routeBusy.status === 409, routeBusy ? routeBusy.body : "没有调路由");
    const ranIds = A.execIds.slice(execStart);
    eq("H1: 并发 resume 没有重复执行叶子", ranIds.filter((x) => x === "P1").length, 1);
    eq("H1: 正常流程两个叶子各执行一次", ranIds.join(","), "P1,P2");
    const leaseState = JSON.parse((await routeGet(A, "/autoharness/api/state", "/autoharness/api/state?run=" + leaseRun.runId)).body);
    eq("H1: 结束后租约释放", leaseState.lease, null);
    check("H1: 租约任务收口为 partial（整体验收未过）", leaseRun.status === "partial", leaseRun.status);

    // ---------- C1：resume 后 usage.calls 累计不重置 ----------
    const callsBefore = leaseState.usage.calls;
    const plannerBefore = A.stats.planner;
    A.setRunVerdict(() => "VERDICT: PASS\n- 整体验收通过");
    const resumed = await A.run({ resume: leaseRun.runId });
    eq("C1: resume 复用完成态树后 done", resumed.status, "done");
    eq("C1: resume 不重新规划", A.stats.planner, plannerBefore);
    check("C1: resume 后 usage.calls 累计不重置", resumed.usage.calls > callsBefore, "before=" + callsBefore + " after=" + resumed.usage.calls);
    eq("C1: resume 只补一次整体验收调用", resumed.usage.calls, callsBefore + 1);
    check("C1: resume 后 elapsedMs 继续累计", resumed.usage.elapsedMs >= 1, "elapsedMs=" + resumed.usage.elapsedMs);
  }

  // ================= phase B：K5 有界自动续跑（maxRounds 2） =================
  {
    const modB = await import(new URL("../index.js?phase=b", import.meta.url).href);
    const B = createEnv(modB, { autoResume: { maxRounds: 2 }, maxRunCalls: 40 });
    B.setPlanner([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "一次就过", goal: "g1", verify: "v1", leaf: true },
          { title: "一直失败", goal: "g2", verify: "v2", leaf: true },
        ],
      }),
    ]);
    B.setVerifierPass((id) => id !== "P2");
    const r = await B.run({ task: "自动续跑任务", type: "code" });
    eq("K5: 一直失败时 run 收口 partial", r.status, "partial");
    const autoSteps = stepLabels(r).filter((x) => /^自动续跑 第\d+轮$/.test(x));
    eq("K5: 自动续跑最多 2 轮", autoSteps.length, 2);
    check("K5: 没有第 3 轮", stepLabels(r).indexOf("自动续跑 第3轮") < 0, stepLabels(r).join(","));
    eq("K5: 落盘 autoResume.rounds=2", r.autoResume.rounds, 2);
    eq("K5: 落盘 autoResume.maxRounds=2", r.autoResume.maxRounds, 2);
    eq("K5: 首轮一轮 + 自动 2 轮 = 3 次叶子执行", B.execIds.filter((x) => x === "P2").length, 9);
    eq("K5: 已完成叶子不重跑", B.execIds.filter((x) => x === "P1").length, 1);
    // 1 planner + P1(exec+verify) + P2 3 轮 × (3 exec + 3 verify + 2 reflect)
    eq("K5: 总调用不超 maxRunCalls", r.usage.calls, 27);
  }

  // ================= phase C：C1/K5 硬上限截断（maxRunCalls 6） =================
  {
    const modC = await import(new URL("../index.js?phase=c", import.meta.url).href);
    const C = createEnv(modC, { autoResume: { maxRounds: 2 }, maxRunCalls: 6 });
    C.setPlanner([JSON.stringify({ leaf: true, goal: "不可能通过", verify: "永远失败" })]);
    C.setVerifierPass(() => false);
    const r = await C.run({ task: "硬上限任务", type: "code" });
    eq("C1-上限: run 状态 partial", r.status, "partial");
    eq("C1-上限: usage.calls 正好停在上限", r.usage.calls, 6);
    eq("C1-上限: usage.maxRunCalls 透出配置值", r.usage.maxRunCalls, 6);
    const persisted = JSON.parse((await routeGet(C, "/autoharness/api/state", "/autoharness/api/state?run=" + r.runId)).body);
    const w = (persisted.warnings || []).find((x) => x.kind === "execution-budget");
    check("C1-上限: warning 记录 run 硬上限", !!w && w.hardCap === true && w.runCalls === 6, w ? JSON.stringify(w) : "缺少 warning");
    check("C1-上限: 未跑完叶子保持 pending", r.plan.every((x) => x.status === "pending"), JSON.stringify(r.plan));
    check("C1-上限: steps 记录 run 调用硬上限", stepLabels(r).indexOf("run 调用硬上限") >= 0, stepLabels(r).join(","));
    eq("C1-上限: 预算耗尽后不再自动续跑", stepLabels(r).filter((x) => /^自动续跑 /.test(x)).length, 0);
    eq("C1-上限: 总调用不超过 maxRunCalls", statsTotal(C.stats), 6);
  }

  // ---------- H1：落盘原子（临时文件 + rename），正常结束后不残留 .tmp ----------
  {
    const dshDir = path.join(tempHome, ".dsh");
    const leftovers = fs.readdirSync(dshDir).filter((f) => f.indexOf("autoharness-runs.json.tmp-") === 0);
    eq("H1: 原子落盘不残留临时文件", leftovers.length, 0);
    const saved = JSON.parse(fs.readFileSync(path.join(dshDir, "autoharness-runs.json"), "utf8"));
    check("H1: 落盘 JSON 可解析", Array.isArray(saved) && saved.length >= 1, "runs=" + (Array.isArray(saved) ? saved.length : "?"));
    check("H1: 落盘内容含 usage 账本", saved.some((r) => r.usage && typeof r.usage.calls === "number"));
  }
} finally {
  fs.rmSync(tempHome, { recursive: true, force: true });
}

const summary = failed ? failed + " 项失败" : "全部 " + passed + " 项通过";
console.log("\n" + summary);
process.exitCode = failed ? 1 : 0;
