// 执行租约（H1）集成回归：A 旧 8 小时租约接管 / B 并发 409 / C 过期与旧租约接管 /
// D 心跳续租 / E 异常与暂停释放 / F 冷启动迁移 / G force 接管。
//
// 用法：node test/lease.mjs
//
// 假 DSH 环境（subagents / webServer / agent 事件）复用 test/self-iteration.mjs
// 的脚手架写法。USERPROFILE 与 AH_CONFIG_FILE 都指向临时目录：runs 文件、
// 配置文件、指标文件都不会碰到真实 ~/.dsh，也不会读到用户自己的 lease 配置。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-lease-"));
const dshDir = path.join(tempHome, ".dsh");
fs.mkdirSync(dshDir, { recursive: true });
const runsFile = path.join(dshDir, "autoharness-runs.json");
const configFile = path.join(tempHome, "autoharness-config.json");
fs.writeFileSync(runsFile, "[]", "utf8");
fs.writeFileSync(configFile, "{}", "utf8");

process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;
process.env.AH_CONFIG_FILE = configFile;
process.env.AH_METRICS_FILE = path.join(dshDir, "autoharness-metrics.jsonl");
// 清掉可能来自 CI / 开发机的环境覆盖，保证租约默认值与各 phase 的 config 可预期。
[
  "AH_LEASE_TTL_MS",
  "AH_LEASE_MAX_TTL_MS",
  "AH_LEASE_HEARTBEAT_MS",
  "AH_MAX_RUN_CALLS",
  "AH_AUTO_RESUME_ROUNDS",
  "AH_TOOL_TIMEOUT_MS",
].forEach((k) => delete process.env[k]);

const STORE_KEY = "__dsh_autoharness_store__";
const STATE_PATH = "/autoharness/api/state";
const RESUME_PATH = "/autoharness/api/resume";
const PAUSE_PATH = "/autoharness/api/pause";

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

// ---------- 假 DSH 环境（与 test/self-iteration.mjs 同一套脚手架） ----------
function createEnv(mod, config) {
  const stats = { planner: 0, executor: 0, verifier: 0, reflector: 0, runVerifier: 0 };
  const execIds = [];
  const verifyIds = [];
  let plannerScript = [];
  let verifierPass = () => true;
  let runVerdict = () => "VERDICT: PASS\n- 整体验收通过";
  // 在第一次 executor 执行中挂起（测并发 resume / 心跳 / 暂停）。
  let holdExecutor = null;

  const subagents = {
    async startActivation(opts) {
      const role = opts.label;
      const text = (opts.prompt && opts.prompt[0] && opts.prompt[0].text) || "";
      if (role === "planner") {
        stats.planner++;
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
        // verifierPass 允许抛错：覆盖「验证器异常也要释放租约」的分支。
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
        return { result: Promise.resolve({ output: runVerdict(text) }) };
      }
      throw new Error("unknown role: " + role);
    },
  };

  const routes = new Map();
  const webServer = {
    register(route) {
      // 同一 phase 内后注册的覆盖前一个；跨 phase 各自持有自己的 routes Map。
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
  // P1-B：本文件验证租约 / 并发 / 暂停语义，关闭迭代重规划以隔离新增的 planner 调用。
  mod.apply(ctx, Object.assign({ replan: { maxReplans: 0 } }, config || {}));
  // 让 currentAgent() 有值（resume 路由的非 409 分支需要它）。
  const agent = { id: "agent-lease-test", session: { header: {} }, followup() {} };
  (eventHandlers.get("agent/created") || []).forEach((cb) => cb({ agent }));

  return {
    tool,
    stats,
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

async function stateOf(env, runId) {
  const res = await routeGet(env, STATE_PATH, STATE_PATH + "?run=" + encodeURIComponent(runId));
  return JSON.parse(res.body);
}

// ---------- run / lease 构造 ----------
function leaseOf(owner, acquiredAt, expiresAt) {
  return { owner, acquiredAt, expiresAt, heartbeatAt: acquiredAt };
}
function activeShortLease() {
  const now = Date.now();
  return leaseOf("holder-active", now - 30000, now + 90000); // window 120s，仍在有效期
}
function expiredShortLease() {
  const now = Date.now();
  return leaseOf("holder-expired", now - 180000, now - 60000); // window 120s，已过期
}
function legacy8hLease() {
  const now = Date.now();
  // 历史版本默认 TTL 8 小时：acquiredAt=now-1h、expiresAt=now+7h。
  return leaseOf("holder-old-8h", now - 60 * 60 * 1000, now + 7 * 60 * 60 * 1000);
}

function leafNode(id, title, status) {
  return {
    id,
    title,
    goal: title,
    verify: "node test/lease.mjs 断言 " + id,
    leaf: true,
    status,
    children: [],
    increments: [],
    deps: [],
  };
}

function makeTree(leafStatuses) {
  return {
    id: "root",
    title: "租约测试任务",
    goal: "租约测试任务",
    verify: "",
    leaf: false,
    status: "partial",
    children: leafStatuses.map((status, i) =>
      leafNode("P" + (i + 1), "租约测试叶子 P" + (i + 1), status)
    ),
    increments: [],
    deps: [],
  };
}

function makeRun(runId, lease, leafStatuses) {
  const now = Date.now();
  return {
    runId,
    task: "租约测试任务 " + runId,
    type: "code",
    acceptance: "",
    status: "executing",
    phase: "executing",
    plan: [],
    phases: [],
    steps: [],
    current: null,
    tree: makeTree(leafStatuses),
    planningComplete: true,
    pauseRequested: false,
    pauseRequestedAt: null,
    warnings: [],
    usage: { calls: 0, byRole: {}, elapsedMs: 0, startedAt: now, maxRunCalls: 180 },
    autoResume: { rounds: 0, maxRounds: 0, totalRounds: 0 },
    resumes: 0,
    manualResumes: 0,
    contractEdits: 0,
    pausedMs: 0,
    leafAttempts: {},
    createdAt: now - 60 * 60 * 1000,
    updatedAt: now,
    lease,
  };
}

function seedRun(runId, lease, leafStatuses) {
  const st = globalThis[STORE_KEY];
  const run = makeRun(runId, lease, leafStatuses);
  st.runs.set(runId, run);
  st.lastRunId = runId;
  return run;
}

try {
  // ================= phase 主环境：A / B / C / E / G（默认短 TTL 120s） =================
  const mod = await import(new URL("../index.js?phase=lease-main", import.meta.url).href);
  const main = createEnv(mod, { autoResume: { maxRounds: 0 }, maxRunCalls: 180 });

  // ---------- A：旧 8 小时租约 + status=executing，工具 resume 接管且只跑 pending 叶子 ----------
  {
    const oldLease = legacy8hLease();
    eq("A 旧 8 小时租约 window = 8h", mod.leaseWindowMs(oldLease), 8 * 60 * 60 * 1000);
    check("A 旧 8 小时租约判定为 legacy", mod.leaseIsLegacy(oldLease, 600000) === true);

    const seeded = seedRun("run-A-old-8h", oldLease, ["done", "pending"]);
    eq("A 注入 run 的 status = executing", seeded.status, "executing");
    eq(
      "A 注入 run 为一个 done 叶子 + 一个 pending 叶子",
      seeded.tree.children.map((x) => x.status).join(","),
      "done,pending"
    );
    const execStart = main.execIds.length;
    const r = await main.run({ resume: "run-A-old-8h" });
    eq("A 工具 resume 成功接管旧 8h 租约并完成", r.status, "done");

    const ranIds = main.execIds.slice(execStart);
    eq("A 只执行 pending 叶子 P2", ranIds.join(","), "P2");
    eq("A 不重跑 done 叶子 P1", ranIds.filter((x) => x === "P1").length, 0);

    const state = await stateOf(main, "run-A-old-8h");
    eq("A 结束后 lease = null", state.lease, null);
    check(
      "A 结束后两片叶子都 done",
      (state.plan || []).length === 2 && (state.plan || []).every((x) => x.status === "done"),
      JSON.stringify(state.plan)
    );
  }

  // ---------- B：真实执行中的活跃短租约 → 工具与路由都 409，叶子不重复执行 ----------
  {
    main.setPlanner([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "慢叶子", goal: "g1", verify: "v1", leaf: true },
          { title: "第二个叶子", goal: "g2", verify: "v2", leaf: true },
        ],
      }),
    ]);
    main.setVerifierPass(() => true);
    main.setRunVerdict(() => "VERDICT: PASS\n- 整体验收通过");

    const execStart = main.execIds.length;
    let toolBusy = null;
    let routeBusy = null;
    main.holdNextExecutor(async () => {
      const inFlight = latestRun();
      toolBusy = await main.run({ resume: inFlight.runId });
      routeBusy = await routePost(main, RESUME_PATH, { runId: inFlight.runId });
    });
    const bRun = await main.run({ task: "B 并发租约任务", type: "code", acceptance: "两片叶子都完成" });

    check(
      "B 活跃租约下工具 resume 返回 409",
      !!toolBusy && toolBusy.httpStatus === 409 && toolBusy.busy === true,
      JSON.stringify(toolBusy && { status: toolBusy.status, httpStatus: toolBusy.httpStatus })
    );
    const routeBusyBody = routeBusy ? JSON.parse(routeBusy.body) : {};
    check(
      "B 活跃租约下 /api/resume 返回 409（lease 未过期）",
      !!routeBusy && routeBusy.status === 409 && /lease|执行中/.test(String(routeBusyBody.error || "")),
      routeBusy ? routeBusy.body : "没有调路由"
    );

    const ranIds = main.execIds.slice(execStart);
    eq("B 并发 resume 没有重复执行 P1", ranIds.filter((x) => x === "P1").length, 1);
    eq("B 正常流程两片叶子各执行一次", ranIds.join(","), "P1,P2");

    const state = await stateOf(main, bRun.runId);
    eq("B 结束后 lease = null", state.lease, null);
  }

  // ---------- C：已过期短租约 + 旧 8h 租约都可被接管 ----------
  {
    const expired = expiredShortLease();
    check("C 已过期短租约不被误判为 legacy", mod.leaseIsLegacy(expired, 600000) === false);

    seedRun("run-C-expired", expired, ["done", "pending"]);
    const execStart = main.execIds.length;
    const r = await main.run({ resume: "run-C-expired" });
    eq("C 已过期短租约可被工具 resume 接管", r.status, "done");
    eq("C 过期租约接管后只执行 pending 叶子", main.execIds.slice(execStart).join(","), "P2");
    const state = await stateOf(main, "run-C-expired");
    eq("C 过期租约接管结束后 lease = null", state.lease, null);

    // 旧 8h 租约走 HTTP 路由同样能接管（与工具共用仲裁）。
    seedRun("run-C-legacy-route", legacy8hLease(), ["done", "pending"]);
    const routeRes = await routePost(main, RESUME_PATH, { runId: "run-C-legacy-route" });
    check(
      "C 旧 8h 租约可被 /api/resume 接管（200 submitted）",
      routeRes.status === 200 && JSON.parse(routeRes.body).submitted === true,
      routeRes.body
    );
    const routeState = await stateOf(main, "run-C-legacy-route");
    eq("C 路由接管旧 8h 租约后 lease = null", routeState.lease, null);
  }

  // ---------- D：心跳续租（leaseTtlMs=1000、leaseHeartbeatMs=200，挂起 1500ms） ----------
  {
    const modHb = await import(new URL("../index.js?phase=lease-heartbeat", import.meta.url).href);
    const hb = createEnv(modHb, {
      autoResume: { maxRounds: 0 },
      maxRunCalls: 180,
      leaseTtlMs: 1000,
      leaseHeartbeatMs: 200,
    });
    hb.setPlanner([JSON.stringify({ leaf: true, goal: "心跳任务", verify: "validate" })]);
    hb.setVerifierPass(() => true);

    const startedAt = Date.now();
    let probe = null;
    let hbRunId = null;
    hb.holdNextExecutor(async () => {
      hbRunId = latestRun().runId;
      // 挂起 1500ms：超过 1000ms TTL，只有心跳续租才能让 lease 仍然有效。
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const state = await stateOf(hb, hbRunId);
      probe = { lease: state.lease, at: Date.now() };
    });
    const dRun = await hb.run({ task: "D 心跳任务", type: "code", acceptance: "整体通过" });

    check(
      "D 执行中 /state 的 lease 非空",
      !!probe && !!probe.lease && typeof probe.lease.owner === "string" && probe.lease.owner.length > 0,
      JSON.stringify(probe && probe.lease)
    );
    check(
      "D 挂起超过 TTL 后 expiresAt > Date.now()（心跳续租生效）",
      !!probe && probe.at - startedAt > 1000 && probe.lease.expiresAt > probe.at,
      probe ? "挂起 " + (probe.at - startedAt) + "ms, expiresAt 余量 " + (probe.lease.expiresAt - probe.at) + "ms" : "没有探针"
    );
    check(
      "D lease.heartbeatAt 晚于 acquiredAt（心跳确实运行过）",
      !!probe && probe.lease.heartbeatAt > probe.lease.acquiredAt,
      probe ? "heartbeatAt - acquiredAt = " + (probe.lease.heartbeatAt - probe.lease.acquiredAt) + "ms" : "没有探针"
    );

    const state = await stateOf(hb, dRun.runId);
    eq("D 结束后 lease = null", state.lease, null);
  }

  // ---------- E：verifier 抛错 / pauseRequested 触发 AH_PAUSED，结束后都释放租约 ----------
  {
    // E1：verifier 异常。
    main.setPlanner([JSON.stringify({ leaf: true, goal: "验证器崩溃", verify: "validate" })]);
    main.setVerifierPass(() => {
      throw new Error("verifier 崩溃");
    });
    const errRun = await main.run({ task: "E 验证器异常任务", type: "code", acceptance: "整体通过" });
    eq("E verifier 抛错时 run = error", errRun.status, "error");
    check("E verifier 异常原因写入 run.error", /verifier 崩溃/.test(String(errRun.error || "")), errRun.error);
    const errState = await stateOf(main, errRun.runId);
    eq("E 异常结束后 lease = null", errState.lease, null);

    // E2：执行中请求暂停，下一个叶子边界抛 AH_PAUSED。
    main.setVerifierPass(() => true);
    main.setRunVerdict(() => "VERDICT: PASS\n- 整体验收通过");
    main.setPlanner([
      JSON.stringify({
        leaf: false,
        children: [
          { title: "暂停前叶子", goal: "g1", verify: "v1", leaf: true },
          { title: "暂停后叶子", goal: "g2", verify: "v2", leaf: true },
        ],
      }),
    ]);
    let pauseResponse = null;
    let pauseRunId = null;
    main.holdNextExecutor(async () => {
      pauseRunId = latestRun().runId;
      pauseResponse = await routePost(main, PAUSE_PATH, { runId: pauseRunId });
    });
    const pausedRun = await main.run({
      task: "E 暂停任务",
      type: "code",
      acceptance: "两片叶子都完成",
    });
    check(
      "E 执行中暂停请求被接受",
      !!pauseResponse && pauseResponse.status === 200 && JSON.parse(pauseResponse.body).paused === true,
      pauseResponse ? pauseResponse.body : "没有调暂停路由"
    );
    eq("E pauseRequested 触发 AH_PAUSED → paused", pausedRun.status, "paused");
    const pausedState = await stateOf(main, pauseRunId);
    eq("E 暂停结束后 lease = null", pausedState.lease, null);
    check(
      "E 暂停分支被记录为暂停 step",
      (pausedState.steps || []).some((s) => s.label === "暂停"),
      (pausedState.steps || []).map((s) => s.label).join(",")
    );
    check(
      "E 暂停后剩余叶子保持 pending",
      (pausedState.plan || []).some((x) => x.status === "pending"),
      JSON.stringify(pausedState.plan)
    );
  }

  // ---------- G：force 强制接管活跃有效租约（工具与路由） ----------
  {
    // G1：工具 resume force=true 接管并执行剩余叶子。
    seedRun("run-G-tool", activeShortLease(), ["done", "pending"]);
    const busy = await main.run({ resume: "run-G-tool" });
    check(
      "G 未带 force 时工具 resume 仍被活跃租约挡住（409）",
      !!busy && busy.httpStatus === 409 && busy.busy === true,
      JSON.stringify(busy && { status: busy.status, httpStatus: busy.httpStatus })
    );

    const execStart = main.execIds.length;
    const forced = await main.run({ resume: "run-G-tool", force: true });
    eq("G force=true 工具 resume 成功接管", forced.status, "done");
    eq("G force 接管后只执行剩余 pending 叶子", main.execIds.slice(execStart).join(","), "P2");
    const forcedState = await stateOf(main, "run-G-tool");
    eq("G 工具 force 接管结束后 lease = null", forcedState.lease, null);

    // G2：路由 body.force=true 返回 200 而不是 409。
    seedRun("run-G-route", activeShortLease(), ["done", "pending"]);
    const routeBusy = await routePost(main, RESUME_PATH, { runId: "run-G-route" });
    check("G 路由未带 force 时活跃租约返回 409", routeBusy.status === 409, routeBusy.body);
    const routeForced = await routePost(main, RESUME_PATH, { runId: "run-G-route", force: true });
    check(
      "G 路由 body.force=true 返回 200 而不是 409",
      routeForced.status === 200 && JSON.parse(routeForced.body).submitted === true,
      routeForced.body
    );
    const routeState = await stateOf(main, "run-G-route");
    eq("G 路由 force 接管结束后 lease = null", routeState.lease, null);
  }

  // ---------- F：冷启动迁移（清掉 store 后从磁盘加载：旧 8h 清掉、120s 新租约保留） ----------
  {
    delete globalThis[STORE_KEY];
    const now = Date.now();
    const oldLease = leaseOf("migrate-old", now - 60 * 60 * 1000, now + 7 * 60 * 60 * 1000);
    const newLease = leaseOf("migrate-new", now - 30000, now + 90000); // window 120s
    const diskRuns = [
      {
        runId: "run-F-old-8h",
        task: "迁移旧租约 run",
        type: "code",
        status: "partial",
        createdAt: now - 60 * 60 * 1000,
        updatedAt: now,
        lease: oldLease,
      },
      {
        runId: "run-F-new-120s",
        task: "迁移新租约 run",
        type: "code",
        status: "partial",
        createdAt: now - 30000,
        updatedAt: now,
        lease: newLease,
      },
    ];
    fs.writeFileSync(runsFile, JSON.stringify(diskRuns, null, 2), "utf8");

    const modMigrate = await import(new URL("../index.js?phase=migrate", import.meta.url).href);
    createEnv(modMigrate, { autoResume: { maxRounds: 0 }, maxRunCalls: 180 });

    const runs = globalThis[STORE_KEY].runs;
    check("F 冷启动从磁盘加载两个 run", runs.size >= 2, "size=" + runs.size);
    eq("F 迁移后旧 8h lease 清成 null", runs.get("run-F-old-8h").lease, null);

    const kept = runs.get("run-F-new-120s").lease;
    check(
      "F 迁移后 120s 新租约保留",
      !!kept && kept.owner === "migrate-new" && kept.expiresAt === newLease.expiresAt,
      JSON.stringify(kept)
    );
    eq("F 旧租约 run 状态仍为 partial", runs.get("run-F-old-8h").status, "partial");
    eq("F 新租约 run 状态仍为 partial", runs.get("run-F-new-120s").status, "partial");

    const persisted = JSON.parse(fs.readFileSync(runsFile, "utf8"));
    const persistedOld = persisted.find((x) => x.runId === "run-F-old-8h");
    const persistedNew = persisted.find((x) => x.runId === "run-F-new-120s");
    check(
      "F 迁移结果已落盘（旧 null / 新保留）",
      !!persistedOld && persistedOld.lease === null && !!persistedNew && persistedNew.lease && persistedNew.lease.owner === "migrate-new",
      JSON.stringify({ old: persistedOld && persistedOld.lease, new: persistedNew && persistedNew.lease })
    );
  }
} finally {
  try {
    fs.rmSync(tempHome, { recursive: true, force: true });
  } catch (e) {
    /* 清理失败不影响断言结果 */
  }
}

const summary = failed ? failed + " 项失败" : "全部 " + passed + " 项通过";
console.log("\n" + summary);
process.exitCode = failed ? 1 : 0;
