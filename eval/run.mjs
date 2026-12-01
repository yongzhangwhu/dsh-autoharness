#!/usr/bin/env node
/**
 * eval/run.mjs — AutoHarness L1 回放评测（假 subagents，0 真实模型调用）。
 *
 * 用法：
 *   node eval/run.mjs --replay              逐条回放 eval/tasks/*.json，打印五项指标
 *   node eval/run.mjs --replay --verbose    额外打印每个任务的角色调用明细
 *   node eval/run.mjs --replay --json path  把同一份快照写到 path（给 diff / baseline 用）
 *   node eval/run.mjs --replay --baseline path  用指定基线替代 eval/baseline.json
 *   node eval/run.mjs --replay --diff path      门禁失败时把差异写到指定路径
 *
 * L1 门禁（docs/OPTIMIZATION-ROADMAP.md §3）：
 *   - 每次回放都读 eval/baseline.json，实测指标越过基线（见 evaluateBaseline）时
 *     退出码 1，stdout / stderr 打印 `baseline` 与具体未达标项，并把差异写到
 *     eval/diff.json；门禁通过时删除上一次留下的 diff。
 *   - 除了五项指标，还要求 planner 输出符合 JSON + 叶子契约（schemaInvalid=0），
 *     并且 planner prompt 里仍保留 JSON 契约、leaf:true / leaf:false 判定规则与
 *     整体验收原文；prompt 被改坏时同样 exit 1（stdout / stderr 带 `planner`）。
 *   - 故障注入：AH_EVAL_CORRUPT_PLANNER=1 / invalid-json / break-leaf / break-prompt
 *     可模拟 planner 输出破坏 JSON 契约、叶子判定被破坏或 prompt 契约缺失，用来
 *     证明门禁确实能拦住退化（正常回放不要设置该变量）。
 *
 * 与 docs/OPTIMIZATION-ROADMAP.md §3 的 L1 门禁对齐：
 *   - 复用 test/integration-recursive.mjs 的假 subagents 模式：注册一个假 ctx
 *     （tools / webServer / subagents / systemPrompt），planner / executor /
 *     verifier / reflector / run-verifier 全部由本文件的固定脚本应答；
 *   - 每个任务跑一次真实的 index.js 执行引擎（autoharness_run 工具），任务参数
 *     直接取自 eval/tasks/<id>.json（task / type / acceptance），不读真实模型；
 *   - 回放脚本：把 acceptance 的每一项拆成一个叶子（goal/verify = 该项原文），
 *     code 类型任务的第一个叶子「首次验证失败 → reflector → 修复后通过」，用来
 *     覆盖重试路径与记账；其余叶子一次通过。输入固定，输出因此可复现；
 *   - 虚拟时钟：回放期间 Date.now 由每次假子代理调用的固定角色延迟推进，
 *     run.metrics.elapsedMs / durationMs 是「固定回放工时」而不是墙钟时间，
 *     所以连续跑两次的 stdout 可以逐字比对；
 *   - 指标口径与 index.js run.metrics / metrics.jsonl 完全一致：
 *       successRate     = done / (done + partial + error)   （paused / interrupted 不计分母）
 *       calls           = Σ run.usage.calls
 *       durationMs      = Σ run.metrics.elapsedMs
 *       retryRate       = Σ attemptsTotal / Σ startedLeaves
 *                         （attemptsTotal = Σ attempts - startedLeaves，见 index.js:437）
 *       userCorrections = Σ run.metrics.userCorrections（回放无人工介入，应为 0）
 *   - 自检（任一失败 → 退出码 1）：
 *       1) 每个任务终态 === expect.status；
 *       2) 假 subagent 计数器 === Σ run.usage.calls === 任务数 × 逐任务规划/执行用量；
 *       3) 回放期间 fetch / http(s).request / http(s).get / net.connect 一次都没有
 *          被调用（没有真实 API 调用；被调用时直接拦截并计失败）；
 *       4) usage.byRole / elapsedMs / attemptsTotal / leafTotal / userCorrections
 *          与固定脚本逐项一致，calls ≤ 任务的 maxCalls；
 *       5) 再把同一任务集回放一遍，逐任务结果与五项指标逐项一致（输出稳定）。
 *
 * 输出是确定性的：无时间戳、无 runId、无随机 id、无墙钟耗时。
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import http from "node:http";
import https from "node:https";
import net from "node:net";

const EVAL_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.dirname(EVAL_DIR);
const TASKS_DIR = path.join(EVAL_DIR, "tasks");
const BASELINE_FILE = path.join(EVAL_DIR, "baseline.json");
const DIFF_FILE = path.join(EVAL_DIR, "diff.json");
const STORE_KEY = "__dsh_autoharness_store__";

// 固定角色延迟 = 回放的「工时」。虚拟时钟按它推进，durationMs 因此可复现。
const ROLE_LATENCY_MS = {
  planner: 40,
  executor: 25,
  verifier: 20,
  reflector: 15,
  "run-verifier": 30,
};
const KNOWN_ROLES = ["planner", "executor", "verifier", "reflector", "run-verifier"];
// 虚拟时钟起点：只用于让 createdAt / elapsedMs 由固定延迟合成，与真实日期无关。
const CLOCK_BASE = Date.UTC(2026, 10, 30, 0, 0, 0);

// ---------- 脚本级状态（假环境与回放脚本共用） ----------
const stats = Object.fromEntries(KNOWN_ROLES.map((role) => [role, 0]));
const verifyAttempts = new Map();
const leafIdsSeen = new Set();
// planner prompt 契约问题（去重）：每次假 planner 调用都校验 index.js 实际发出的 prompt。
const plannerPromptIssues = new Set();
// 故障注入：只用于验证门禁能拦住 planner 退化，正常回放保持空字符串。
const corruptPlannerMode = normalizeCorruptMode(process.env.AH_EVAL_CORRUPT_PLANNER);
let currentReplay = null;
let virtualNow = CLOCK_BASE;
let tool = null;
let verboseFlag = false;

function normalizeCorruptMode(raw) {
  const value = String(raw == null ? "" : raw).trim().toLowerCase();
  if (!value || value === "0" || value === "off" || value === "false" || value === "no") return "";
  if (value === "1" || value === "true" || value === "yes" || value === "invalid-json" || value === "json") {
    return "invalid-json";
  }
  if (value === "leaf" || value === "break-leaf" || value === "leaf-rule") return "break-leaf";
  if (value === "prompt" || value === "break-prompt" || value === "prompt-contract") return "break-prompt";
  return "invalid-json";
}

// ---------- 断言与输出 ----------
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

function errorText(error) {
  if (error == null) return "unknown error";
  if (error instanceof Error) return error.message || String(error);
  return String(error);
}

function round(value, digits) {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function fmtRate(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return "0";
  return String(round(n, 3));
}

// ---------- planner prompt / 输出契约 ----------
// 回放虽然用假 planner，但 prompt 仍由 index.js 真实生成。篡改 planner prompt
// （删掉 JSON 契约、leaf 判定或整体验收原文）必须能被 L1 门禁发现，否则「改坏
// prompt 后 eval 仍绿」就是假门禁。
const PLANNER_PROMPT_CONTRACT = [
  {
    id: "json-only",
    text: "「只输出一个 JSON 对象」的 JSON 契约",
    test: (prompt) => prompt.includes("只输出一个 JSON 对象"),
  },
  {
    id: "leaf-true",
    text: '叶子输出示例 {"leaf": true, ...}',
    test: (prompt) => /"leaf"\s*:\s*true/.test(prompt),
  },
  {
    id: "leaf-false",
    text: '拆解输出示例 {"leaf": false, "children": [...]}',
    test: (prompt) => /"leaf"\s*:\s*false/.test(prompt),
  },
  {
    id: "leaf-rule",
    text: "leaf:true / leaf:false 的叶子判定规则",
    test: (prompt) => prompt.includes("leaf:true") && prompt.includes("leaf:false"),
  },
  {
    id: "acceptance-raw",
    text: "整体验收原文（不得截断或改写）",
    test: (prompt) => prompt.includes("【整体验收（原文，不得截断或改写）】"),
  },
];

function validatePlannerPrompt(text) {
  const prompt = String(text == null ? "" : text);
  if (!prompt.trim()) {
    plannerPromptIssues.add("planner prompt 为空");
    return;
  }
  for (const rule of PLANNER_PROMPT_CONTRACT) {
    if (!rule.test(prompt)) plannerPromptIssues.add("planner prompt 缺少" + rule.text);
  }
}

// break-prompt 模式不改文件，只在回放侧模拟「prompt 被改坏」，用来验证门禁分支。
function simulateCorruptPrompt(text) {
  if (corruptPlannerMode !== "break-prompt") return text;
  return String(text)
    .replace("只输出一个 JSON 对象", "可以自由输出解释")
    .replace("子项 leaf:true 表示它已是可执行叶子，不会再拆；leaf:false 表示还需要继续拆。", "")
    .replace("【整体验收（原文，不得截断或改写）】", "【整体验收】");
}

// 检查回放 planner 的输出契约：必须是 JSON 对象、根节点 leaf:false、children 非空，
// 且每个子项 leaf:true 并带 goal/verify。故意改坏（invalid-json / break-leaf）时
// schemaInvalid > 0，门禁必须失败。
function inspectPlannerOutput(text, expectedLeaves) {
  const issues = [];
  const raw = String(text == null ? "" : text).trim();
  if (!raw) return ["planner 输出为空"];
  let value;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    return ["planner 输出不是合法 JSON（JSON 契约被破坏）：" + errorText(error)];
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return ["planner 输出必须是 JSON 对象"];
  }
  if (value.leaf !== false) {
    issues.push(
      "planner 根节点 leaf=" +
        JSON.stringify(value.leaf) +
        "（叶子判定被破坏：应继续拆成 children，而不是把整体当叶子）"
    );
  }
  if (!Array.isArray(value.children) || value.children.length === 0) {
    issues.push("planner 输出 children 为空（没有拆出可执行叶子）");
    return issues;
  }
  if (value.children.length !== expectedLeaves) {
    issues.push("planner 输出子项 " + value.children.length + " 个 ≠ 验收项 " + expectedLeaves + " 个");
  }
  value.children.forEach((child, index) => {
    const label = "planner 第 " + (index + 1) + " 个子项";
    if (!child || typeof child !== "object") {
      issues.push(label + " 不是对象");
      return;
    }
    if (child.leaf !== true) {
      issues.push(label + " leaf≠true（叶子判定被破坏）");
    }
    if (typeof child.goal !== "string" || !child.goal.trim()) issues.push(label + " 缺少 goal");
    if (typeof child.verify !== "string" || !child.verify.trim()) issues.push(label + " 缺少 verify");
  });
  return issues;
}

// 正常：按验收项拆成叶子；故障注入：破坏 JSON 契约 / 把根节点判成叶子。
function buildPlannerOutput(task, children) {
  if (corruptPlannerMode === "invalid-json") {
    return '{"leaf": false, "children": [' + children.map((child) => child.goal).join(", ") + "]";
  }
  if (corruptPlannerMode === "break-leaf") {
    return JSON.stringify({ leaf: true, goal: task.task, verify: acceptanceText(task.acceptance) });
  }
  return JSON.stringify({ leaf: false, children });
}

// ---------- 参数 ----------
function printUsage() {
  console.log("用法: node eval/run.mjs --replay [--verbose] [--json <path>] [--baseline <path>] [--diff <path>]");
  console.log("  --replay        逐条回放 eval/tasks/*.json（假 subagents，0 真实模型调用）");
  console.log("  --verbose       额外打印每个任务的角色调用明细");
  console.log("  --json          把同样的指标与逐任务结果写成 JSON 快照");
  console.log("  --baseline      基线文件（默认 eval/baseline.json）；实测越过基线即 exit 1");
  console.log("  --diff          门禁失败时差异文件的路径（默认 eval/diff.json）");
  console.log("  AH_EVAL_CORRUPT_PLANNER=1|invalid-json|break-leaf|break-prompt  故障注入（验证门禁用）");
}

function parseArgs(argv) {
  const opts = {
    mode: "replay",
    verbose: false,
    json: null,
    baseline: BASELINE_FILE,
    diff: DIFF_FILE,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--replay") opts.mode = "replay";
    else if (arg === "--live") opts.mode = "live";
    else if (arg === "--verbose" || arg === "-v") opts.verbose = true;
    else if (arg === "--json") {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error("--json 需要一个文件路径");
      opts.json = value;
    } else if (arg === "--baseline") {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error("--baseline 需要一个文件路径");
      opts.baseline = value;
    } else if (arg === "--diff") {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error("--diff 需要一个文件路径");
      opts.diff = value;
    } else if (arg === "--help" || arg === "-h") opts.help = true;
    else throw new Error("未知参数：" + arg);
  }
  return opts;
}

// ---------- 任务集 ----------
function loadTasks() {
  const files = fs
    .readdirSync(TASKS_DIR)
    .filter((name) => name.toLowerCase().endsWith(".json"))
    .sort();
  if (!files.length) throw new Error("eval/tasks 下没有任务 JSON");

  const tasks = [];
  for (const file of files) {
    const full = path.join(TASKS_DIR, file);
    const raw = fs.readFileSync(full, "utf8").replace(/^\uFEFF/, "");
    let task;
    try {
      task = JSON.parse(raw);
    } catch (error) {
      throw new Error(file + " 不是合法 JSON：" + errorText(error));
    }
    for (const field of ["id", "task", "type", "acceptance"]) {
      if (typeof task[field] !== "string" || !task[field].trim()) {
        throw new Error(file + " 缺少非空字段 " + field);
      }
    }
    if (!task.expect || typeof task.expect !== "object") {
      throw new Error(file + " 缺少 expect 期望结果（回放需要 expect.status）");
    }
    tasks.push(task);
  }
  tasks.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return tasks;
}

function expectedStatusOf(task) {
  const status = task.expect && task.expect.status;
  return typeof status === "string" && status.trim() ? status.trim() : "done";
}

function acceptanceText(value) {
  if (Array.isArray(value)) return value.join("\n");
  return String(value == null ? "" : value);
}

// 与 index.js splitAcceptanceItems 同一套拆分规则（换行 / 中文分号 / 英文分号，
// 去掉列表前缀，丢掉 <2 字符的项），保证 planner 的叶子与 plan gate 的验收项一一对应。
function splitAcceptanceItems(value) {
  return acceptanceText(value)
    .split(/\r?\n|[；;]/)
    .map((item) => item.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, "").trim())
    .filter((item) => item.length >= 2);
}

// ---------- 回放脚本 ----------
// 固定 planner / verifier 输出。code 类型的第一个叶子先 FAIL 一次再通过，
// 让 retryRate / attemptsTotal 有非零值，且每次回放都走同一条重试路径。
function buildReplay(task) {
  const items = splitAcceptanceItems(task.acceptance);
  if (!items.length) throw new Error(task.id + "：acceptance 拆不出验收项");

  const children = items.map((text, index) => ({
    title: "验收项 " + (index + 1),
    goal: text,
    verify: "验收：" + text,
    leaf: true,
  }));

  const leaves = children.length;
  const leavesById = {};
  children.forEach((child, index) => {
    leavesById["P" + (index + 1)] = child.goal;
  });

  const retryIds = new Set(task.type === "code" ? ["P1"] : []);
  const plannerOutput = buildPlannerOutput(task, children);
  const plannerSchemaIssues = inspectPlannerOutput(plannerOutput, leaves);
  const expectedByRole = {
    planner: 1,
    executor: leaves + retryIds.size,
    verifier: leaves + retryIds.size,
    reflector: retryIds.size,
    "run-verifier": 1,
  };
  const expectedCalls = KNOWN_ROLES.reduce((sum, role) => sum + expectedByRole[role], 0);
  const expectedElapsedMs = KNOWN_ROLES.reduce(
    (sum, role) => sum + expectedByRole[role] * ROLE_LATENCY_MS[role],
    0
  );

  return {
    plannerOutput,
    plannerSchemaIssues,
    schemaInvalid: plannerSchemaIssues.length ? 1 : 0,
    leavesById,
    leaves,
    retryIds,
    expectedByRole,
    expectedCalls,
    // attemptsTotal = Σ attempts - startedLeaves：每个重试叶子多 1 次 executor 轮次。
    expectedAttemptsTotal: retryIds.size,
    expectedElapsedMs,
    shouldPass(id, attempt) {
      if (!retryIds.has(id)) return true;
      return attempt >= 2;
    },
  };
}

function leafIdOf(text) {
  const match = /叶子节点[：:\s]*([A-Za-z0-9._\-]+)/.exec(String(text || ""));
  return match ? match[1] : "?";
}

function tick(role) {
  virtualNow += ROLE_LATENCY_MS[role] || 10;
}

// ---------- 假 DSH 环境（模式与 test/integration-recursive.mjs 一致） ----------
function createEnv(mod) {
  const routes = new Map();
  const webServer = {
    register(route) {
      routes.set(route.path, route);
    },
  };
  const systemPrompt = {
    section() {
      /* 回放不消费提示词 */
    },
  };

  const subagents = {
    async startActivation(options) {
      const role = options && options.label;
      if (!KNOWN_ROLES.includes(role)) throw new Error("unknown role: " + role);
      const text = (options.prompt && options.prompt[0] && options.prompt[0].text) || "";
      stats[role] += 1;
      tick(role);

      if (role === "planner") {
        if (!currentReplay) throw new Error("planner 调用时没有回放脚本");
        // 校验 index.js 真实发出的 planner prompt；break-prompt 注入会在这里被门禁抓到。
        validatePlannerPrompt(simulateCorruptPrompt(text));
        return { result: Promise.resolve({ output: currentReplay.plannerOutput }) };
      }
      if (role === "executor") {
        const id = leafIdOf(text);
        leafIdsSeen.add(id);
        return {
          result: Promise.resolve({ output: "完成 " + id + "：" + (currentReplay.leavesById[id] || "") }),
        };
      }
      if (role === "verifier") {
        const id = leafIdOf(text);
        const attempt = (verifyAttempts.get(id) || 0) + 1;
        verifyAttempts.set(id, attempt);
        const ok = currentReplay.shouldPass(id, attempt);
        return {
          result: Promise.resolve({
            output:
              "VERDICT: " +
              (ok ? "PASS" : "FAIL") +
              "\n- 逐项检查" +
              (ok ? "通过" : "未通过") +
              "\nMAIN_EXIT: " +
              (ok ? 0 : 1),
          }),
        };
      }
      if (role === "reflector") {
        return { result: Promise.resolve({ output: "修复建议：按验收项补齐后重跑" }) };
      }
      // run-verifier：叶子都按回放脚本通过了，整体验收固定通过。
      return { result: Promise.resolve({ output: "VERDICT: PASS\n- 整体验收逐项通过" }) };
    },
  };

  const ctx = {
    get(name) {
      if (name === "webServer") return webServer;
      if (name === "subagents") return subagents;
      if (name === "systemPrompt") return systemPrompt;
      if (name === "agents") return { list: () => [] };
      return null;
    },
    tools: {
      register(definition) {
        if (definition && definition.name === "autoharness_run") tool = definition;
      },
    },
    on() {},
    effect(fn) {
      return fn();
    },
  };

  // autoResume 关闭（每个任务只跑一轮），maxRunCalls 用默认上限级别即可：
  // 回放每个任务最多 13 次调用，远低于 180。
  // P1-B 的迭代重规划也关闭：回放的逐角色调用次数是固定脚本，重规划会改变计数。
  mod.apply(ctx, { autoResume: { maxRounds: 0 }, maxRunCalls: 180, replan: { maxReplans: 0 } });
  if (!tool) throw new Error("autoharness_run 工具没有注册");
}

// ---------- 隔离与拦截 ----------
function isolateHome(tempHome) {
  fs.mkdirSync(path.join(tempHome, ".dsh"), { recursive: true });
  fs.writeFileSync(path.join(tempHome, ".dsh", "autoharness-runs.json"), "[]", "utf8");
  process.env.USERPROFILE = tempHome;
  process.env.HOME = tempHome;
  // 指标 JSONL 也落在临时目录，绝不污染用户的 ~/.dsh。
  process.env.AH_METRICS_FILE = path.join(tempHome, "autoharness-metrics.jsonl");
  process.env.AH_CONFIG_FILE = path.join(tempHome, "autoharness-config.json");
}

// 真实网络守卫：回放只需要假 subagents，任何 HTTP / socket 调用都视为越界。
function installNetworkGuard(restore) {
  const attempts = [];
  const guard = (target, key, label) => {
    const original = target[key];
    if (typeof original !== "function") return;
    target[key] = function guarded() {
      attempts.push(label);
      throw new Error("[replay] 真实网络调用被拦截：" + label);
    };
    restore.push(() => {
      target[key] = original;
    });
  };
  guard(http, "request", "http.request");
  guard(http, "get", "http.get");
  guard(https, "request", "https.request");
  guard(https, "get", "https.get");
  guard(net, "connect", "net.connect");
  guard(net, "createConnection", "net.createConnection");

  const originalFetch = globalThis.fetch;
  globalThis.fetch = function guardedFetch() {
    attempts.push("fetch");
    throw new Error("[replay] 真实网络调用被拦截：fetch");
  };
  restore.push(() => {
    if (typeof originalFetch === "function") globalThis.fetch = originalFetch;
    else delete globalThis.fetch;
  });
  return attempts;
}

// 虚拟时钟：回放期间 Date.now 只由假子代理调用推进，保证耗时指标可复现。
function installVirtualClock(restore) {
  virtualNow = CLOCK_BASE;
  const realNow = Date.now;
  Date.now = () => virtualNow;
  restore.push(() => {
    Date.now = realNow;
  });
}

function resetEngine(runsFile) {
  virtualNow = CLOCK_BASE;
  for (const role of KNOWN_ROLES) stats[role] = 0;
  verifyAttempts.clear();
  leafIdsSeen.clear();
  currentReplay = null;
  globalThis[STORE_KEY] = { runs: new Map(), lastRunId: null };
  try {
    fs.writeFileSync(runsFile, "[]", "utf8");
  } catch (error) {
    /* 临时文件写不了不阻塞：store 已重置 */
  }
}

// ---------- 单个任务 ----------
function deltaTotal(delta) {
  return KNOWN_ROLES.reduce((sum, role) => sum + (delta[role] || 0), 0);
}

function buildRow(task, replay, result, delta) {
  const usage = (result && result.usage) || {};
  const metrics = (result && result.metrics) || null;
  const byRole = {};
  for (const role of KNOWN_ROLES) {
    byRole[role] = Number((usage.byRole && usage.byRole[role]) || 0);
  }
  return {
    id: task.id,
    type: task.type,
    status: result ? result.status : "error",
    expectedStatus: expectedStatusOf(task),
    calls: Number(usage.calls) || 0,
    deltaCalls: deltaTotal(delta),
    elapsedMs: metrics ? Number(metrics.elapsedMs) || 0 : 0,
    retryRate: metrics ? Number(metrics.retryRate) || 0 : 0,
    attemptsTotal: metrics ? Number(metrics.attemptsTotal) || 0 : 0,
    leafTotal: metrics ? Number(metrics.leafTotal) || 0 : 0,
    leafDone: metrics ? Number(metrics.leafDone) || 0 : 0,
    leafFail: metrics ? Number(metrics.leafFail) || 0 : 0,
    userCorrections: metrics ? Number(metrics.userCorrections) || 0 : 0,
    schemaInvalid: replay.schemaInvalid || 0,
    plannerSchemaIssues: replay.plannerSchemaIssues || [],
    warnings: result && Number(result.warningCount) ? Number(result.warningCount) : 0,
    byRole,
    expectedCalls: replay.expectedCalls,
    expectedElapsedMs: replay.expectedElapsedMs,
    expectedAttemptsTotal: replay.expectedAttemptsTotal,
    contractGap: !!(result && result.contractGap),
    acceptancePassed: !result || result.acceptancePassed !== false,
    issueCount: 0,
  };
}

function collectIssues(task, replay, result, delta) {
  const issues = [];
  if (!result) return ["执行没有返回结果"];
  const usage = result.usage || {};
  const metrics = result.metrics || null;
  const expectStatus = expectedStatusOf(task);

  if (result.error) issues.push("run error：" + result.error);
  if (result.status !== expectStatus) {
    issues.push("终态 " + result.status + " ≠ expect.status " + expectStatus);
  }
  if (result.contractGap) issues.push("plan gate 报了契约不足 contractGap");
  if (result.acceptancePassed === false) issues.push("run 级整体验收未通过（acceptancePassed=false）");
  if (!metrics) issues.push("缺少 run.metrics");
  for (const issue of replay.plannerSchemaIssues || []) issues.push(issue);

  if (Number(usage.calls) !== deltaTotal(delta)) {
    issues.push("usage.calls " + Number(usage.calls) + " ≠ 假 subagent 计数 " + deltaTotal(delta));
  }
  if (deltaTotal(delta) !== replay.expectedCalls) {
    issues.push("假 subagent 计数 " + deltaTotal(delta) + " ≠ 固定用量 " + replay.expectedCalls);
  }
  for (const role of KNOWN_ROLES) {
    const gotByRole = Number((usage.byRole && usage.byRole[role]) || 0);
    if (gotByRole !== delta[role]) {
      issues.push("usage.byRole." + role + " " + gotByRole + " ≠ 假计数 " + delta[role]);
    }
    if (delta[role] !== replay.expectedByRole[role]) {
      issues.push("角色 " + role + " 调用 " + delta[role] + " ≠ 固定用量 " + replay.expectedByRole[role]);
    }
  }

  if (metrics) {
    if (Number(metrics.calls) !== Number(usage.calls)) issues.push("metrics.calls ≠ usage.calls");
    if (Number(metrics.elapsedMs) !== replay.expectedElapsedMs) {
      issues.push("metrics.elapsedMs " + Number(metrics.elapsedMs) + " ≠ 固定回放工时 " + replay.expectedElapsedMs);
    }
    if (Number(metrics.attemptsTotal) !== replay.expectedAttemptsTotal) {
      issues.push("attemptsTotal " + Number(metrics.attemptsTotal) + " ≠ " + replay.expectedAttemptsTotal);
    }
    if (Number(metrics.leafTotal) !== replay.leaves) {
      issues.push("leafTotal " + Number(metrics.leafTotal) + " ≠ " + replay.leaves);
    }
    if (Number(metrics.leafDone) !== replay.leaves) {
      issues.push("leafDone " + Number(metrics.leafDone) + " ≠ " + replay.leaves);
    }
    if (Number(metrics.leafFail) !== 0) issues.push("leafFail " + Number(metrics.leafFail) + " ≠ 0");
    if (Number(metrics.userCorrections) !== 0) {
      issues.push("userCorrections " + Number(metrics.userCorrections) + " ≠ 0（回放没有人工介入）");
    }
    const wantRate = replay.leaves ? replay.expectedAttemptsTotal / replay.leaves : 0;
    if (Math.abs(Number(metrics.retryRate) - wantRate) > 1e-9) {
      issues.push("retryRate " + Number(metrics.retryRate) + " ≠ " + wantRate);
    }
  }

  if (task.maxCalls != null && Number(usage.calls) > Number(task.maxCalls)) {
    issues.push("calls " + Number(usage.calls) + " > maxCalls " + task.maxCalls);
  }

  const expectedIds = Array.from({ length: replay.leaves }, (_, index) => "P" + (index + 1));
  for (const id of expectedIds) {
    if (!leafIdsSeen.has(id)) issues.push("叶子 " + id + " 没有被 executor 执行");
  }
  for (const id of leafIdsSeen) {
    if (!expectedIds.includes(id)) issues.push("出现意外叶子 id " + id);
  }
  for (const id of expectedIds) {
    const want = replay.retryIds.has(id) ? 2 : 1;
    const got = verifyAttempts.get(id) || 0;
    if (got !== want) issues.push("叶子 " + id + " 验证次数 " + got + " ≠ " + want);
  }
  return issues;
}

async function executeTask(task, assert) {
  const replay = buildReplay(task);
  currentReplay = replay;
  verifyAttempts.clear();
  leafIdsSeen.clear();

  const before = Object.fromEntries(KNOWN_ROLES.map((role) => [role, stats[role]]));
  const result = await tool.execute(
    { task: task.task, type: task.type, acceptance: acceptanceText(task.acceptance) },
    { agent: { id: "eval-replay" }, signal: undefined }
  );
  const delta = {};
  for (const role of KNOWN_ROLES) delta[role] = stats[role] - (before[role] || 0);

  const row = buildRow(task, replay, result, delta);
  const issues = collectIssues(task, replay, result, delta);
  row.issueCount = issues.length;

  if (assert) {
    const ok = issues.length === 0;
    const detail = ok
      ? row.status +
        " · calls " +
        row.calls +
        "/" +
        (task.maxCalls == null ? "?" : task.maxCalls) +
        " · elapsedMs " +
        row.elapsedMs +
        " · retryRate " +
        fmtRate(row.retryRate)
      : issues.join("；");
    check("replay " + task.id, ok, detail);
    if (verboseFlag && ok) {
      const roleText = KNOWN_ROLES.filter((role) => row.byRole[role])
        .map((role) => role + " " + row.byRole[role])
        .join(" · ");
      console.log("      byRole " + roleText + " · 假 subagent " + row.deltaCalls);
    }
  }
  return row;
}

function errorRow(task, error) {
  const replay = (() => {
    try {
      return buildReplay(task);
    } catch (_) {
      return { expectedCalls: 0, expectedElapsedMs: 0, expectedAttemptsTotal: 0 };
    }
  })();
  return {
    id: task.id,
    type: task.type,
    status: "error",
    expectedStatus: expectedStatusOf(task),
    calls: 0,
    deltaCalls: 0,
    elapsedMs: 0,
    retryRate: 0,
    attemptsTotal: 0,
    leafTotal: 0,
    leafDone: 0,
    leafFail: 0,
    userCorrections: 0,
    schemaInvalid: 0,
    warnings: 0,
    byRole: Object.fromEntries(KNOWN_ROLES.map((role) => [role, 0])),
    expectedCalls: replay.expectedCalls,
    expectedElapsedMs: replay.expectedElapsedMs,
    expectedAttemptsTotal: replay.expectedAttemptsTotal,
    contractGap: false,
    acceptancePassed: false,
    issueCount: 1,
    error: errorText(error),
  };
}

async function runPass(tasks, assert, runsFile) {
  resetEngine(runsFile);
  const rows = [];
  for (const task of tasks) {
    try {
      rows.push(await executeTask(task, assert));
    } catch (error) {
      if (assert) check("replay " + task.id, false, "执行抛错：" + errorText(error));
      rows.push(errorRow(task, error));
    }
  }
  return rows;
}

// ---------- 聚合与稳定性 ----------
function aggregateRows(rows) {
  const count = (status) => rows.filter((row) => row.status === status).length;
  const done = count("done");
  const partial = count("partial");
  const error = count("error");
  const paused = count("paused");
  const denominator = done + partial + error;
  const startedLeaves = rows.reduce((sum, row) => sum + row.leafDone + row.leafFail, 0);
  const attemptsTotal = rows.reduce((sum, row) => sum + row.attemptsTotal, 0);
  return {
    tasks: rows.length,
    done,
    partial,
    error,
    paused,
    calls: rows.reduce((sum, row) => sum + row.calls, 0),
    durationMs: rows.reduce((sum, row) => sum + row.elapsedMs, 0),
    attemptsTotal,
    startedLeaves,
    userCorrections: rows.reduce((sum, row) => sum + row.userCorrections, 0),
    schemaInvalid: rows.reduce((sum, row) => sum + (row.schemaInvalid || 0), 0),
    warnings: rows.reduce((sum, row) => sum + row.warnings, 0),
    successRate: denominator ? round(done / denominator, 4) : 0,
    retryRate: startedLeaves ? round(attemptsTotal / startedLeaves, 3) : 0,
  };
}

// ---------- baseline 门禁 ----------
const BASELINE_METRIC_KEYS = ["successRate", "calls", "durationMs", "retryRate", "userCorrections"];

function resolveFromCwd(file) {
  return path.resolve(process.cwd(), file);
}

function loadBaseline(file) {
  const target = resolveFromCwd(file);
  if (!fs.existsSync(target)) throw new Error("baseline 文件不存在：" + target);
  const raw = fs.readFileSync(target, "utf8").replace(/^\uFEFF/, "");
  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw new Error("baseline 不是合法 JSON：" + errorText(error));
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("baseline 必须是 JSON 对象");
  }
  if (!data.metrics || typeof data.metrics !== "object" || Array.isArray(data.metrics)) {
    throw new Error("baseline.metrics 缺失或不是对象");
  }
  for (const key of BASELINE_METRIC_KEYS) {
    const value = data.metrics[key];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error(
        "baseline.metrics." + key + " 必须是有限数字（当前 " + JSON.stringify(value) + "）"
      );
    }
  }
  if (data.metrics.successRate < 0) throw new Error("baseline.metrics.successRate 不能为负");
  if (data.metrics.calls < 0) throw new Error("baseline.metrics.calls 不能为负");
  if (data.metrics.durationMs < 0) throw new Error("baseline.metrics.durationMs 不能为负");
  if (data.metrics.retryRate < 0) throw new Error("baseline.metrics.retryRate 不能为负");
  if (data.metrics.userCorrections < 0) throw new Error("baseline.metrics.userCorrections 不能为负");
  return data;
}

function aggregateMetricsForGate(agg) {
  return {
    successRate: agg.successRate,
    calls: agg.calls,
    durationMs: agg.durationMs,
    retryRate: agg.retryRate,
    userCorrections: agg.userCorrections,
    schemaInvalid: agg.schemaInvalid,
  };
}

// 与 docs/OPTIMIZATION-ROADMAP.md §3 L1 一致：
//   successRate ≥ baseline；calls ≤ baseline×1.10；retryRate ≤ baseline；
//   durationMs ≤ baseline×1.20；userCorrections 不增加；schemaInvalid = 0。
// 返回每一项的 {key, actual, limit, text}；text 带 baseline 与具体数值。
function evaluateBaseline(baseline, agg, versions) {
  const failures = [];
  const metrics = baseline.metrics;
  const tolerances = baseline.tolerances && typeof baseline.tolerances === "object" ? baseline.tolerances : {};
  const callsFactor =
    Number.isFinite(Number(tolerances.callsFactor)) && Number(tolerances.callsFactor) > 0
      ? Number(tolerances.callsFactor)
      : 1.1;
  const durationFactor =
    Number.isFinite(Number(tolerances.durationFactor)) && Number(tolerances.durationFactor) > 0
      ? Number(tolerances.durationFactor)
      : 1.2;
  const differs = (a, b) => Math.abs(Number(a) - Number(b)) > 1e-9;
  const fail = (key, actual, limit, text) => {
    failures.push({ key, actual, limit, text: "baseline 未达标：" + text });
  };

  if (differs(agg.successRate, metrics.successRate) && agg.successRate < metrics.successRate) {
    fail(
      "successRate",
      agg.successRate,
      metrics.successRate,
      "successRate " + fmtRate(agg.successRate) + " < 基线 " + metrics.successRate
    );
  }

  const callsLimit = round(metrics.calls * callsFactor, 3);
  if (agg.calls > callsLimit && differs(agg.calls, callsLimit)) {
    fail(
      "calls",
      agg.calls,
      callsLimit,
      "calls " + agg.calls + " > 基线上限 " + callsLimit + "（基线 " + metrics.calls + " × " + callsFactor + "）"
    );
  }

  if (agg.retryRate > metrics.retryRate && differs(agg.retryRate, metrics.retryRate)) {
    fail(
      "retryRate",
      agg.retryRate,
      metrics.retryRate,
      "retryRate " + fmtRate(agg.retryRate) + " > 基线 " + fmtRate(metrics.retryRate)
    );
  }

  const durationLimit = round(metrics.durationMs * durationFactor, 3);
  if (agg.durationMs > durationLimit && differs(agg.durationMs, durationLimit)) {
    fail(
      "durationMs",
      agg.durationMs,
      durationLimit,
      "durationMs " + agg.durationMs + " > 基线上限 " + durationLimit + "（基线 " + metrics.durationMs + " × " + durationFactor + "）"
    );
  }

  if (agg.userCorrections > metrics.userCorrections) {
    fail(
      "userCorrections",
      agg.userCorrections,
      metrics.userCorrections,
      "userCorrections " + agg.userCorrections + " > 基线 " + metrics.userCorrections
    );
  }

  const schemaLimit =
    Number.isFinite(Number(metrics.schemaInvalid)) && Number(metrics.schemaInvalid) >= 0
      ? Number(metrics.schemaInvalid)
      : 0;
  if (agg.schemaInvalid > schemaLimit) {
    fail(
      "schemaInvalid",
      agg.schemaInvalid,
      schemaLimit,
      "schemaInvalid " + agg.schemaInvalid + " > 基线 " + schemaLimit + "（planner 输出契约非法）"
    );
  }

  if (baseline.taskSetVersion != null) {
    const current = Array.isArray(versions) ? versions.join(",") : String(versions == null ? "" : versions);
    const baselineVersion = String(baseline.taskSetVersion);
    if (baselineVersion !== current) {
      fail(
        "taskSetVersion",
        current,
        baselineVersion,
        "任务集版本 " + current + " ≠ 基线 taskSetVersion " + baselineVersion
      );
    }
  }

  return failures;
}

function writeDiff(file, baseline, agg, failures) {
  const target = resolveFromCwd(file);
  const payload = {
    schemaVersion: 1,
    ok: failures.length === 0,
    taskSetVersion: agg.taskSetVersion == null ? null : agg.taskSetVersion,
    baseline: {
      taskSetVersion: baseline && baseline.taskSetVersion != null ? baseline.taskSetVersion : null,
      metrics: baseline ? baseline.metrics : null,
      tolerances: baseline && baseline.tolerances ? baseline.tolerances : null,
    },
    actual: aggregateMetricsForGate(agg),
    failures,
  };
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(payload, null, 2) + "\n", "utf8");
  return target;
}

function removeStaleDiff(file) {
  const target = resolveFromCwd(file);
  try {
    if (fs.existsSync(target)) fs.unlinkSync(target);
  } catch (error) {
    /* 删不掉旧 diff 不改变门禁结论 */
  }
}

function snapshotPass(rows) {
  return JSON.stringify({
    tasks: rows.map((row) => ({
      id: row.id,
      type: row.type,
      status: row.status,
      calls: row.calls,
      byRole: row.byRole,
      elapsedMs: row.elapsedMs,
      attemptsTotal: row.attemptsTotal,
      leafTotal: row.leafTotal,
      leafDone: row.leafDone,
      userCorrections: row.userCorrections,
    })),
    metrics: aggregateRows(rows),
  });
}

// ---------- 主流程 ----------
async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error("[replay] " + errorText(error));
    printUsage();
    return 2;
  }
  verboseFlag = opts.verbose;

  if (opts.help) {
    printUsage();
    return 0;
  }
  if (opts.mode !== "replay") {
    console.error("[replay] 目前只实现 --replay；真模型 smoke 属于 L2，另行提供 smoke 脚本。");
    return 2;
  }

  const tasks = loadTasks();
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-eval-replay-"));
  const runsFile = path.join(tempHome, ".dsh", "autoharness-runs.json");
  const restore = [];
  const removeTempHome = () => {
    try {
      fs.rmSync(tempHome, { recursive: true, force: true });
    } catch (error) {
      /* 临时目录清理失败不改变结论 */
    }
  };
  // 输出被管道截断（EPIPE）等异常退出时，也保证临时目录不残留。
  process.once("exit", removeTempHome);

  try {
    isolateHome(tempHome);
    const realApiAttempts = installNetworkGuard(restore);
    installVirtualClock(restore);

    const mod = await import(pathToFileURL(path.join(REPO_ROOT, "index.js")).href);
    createEnv(mod);

    const versions = Array.from(new Set(tasks.map((task) => String(task.taskSetVersion || "?")))).sort();
    console.log(
      "[replay] 任务集 eval/tasks · " +
        tasks.length +
        " 个任务 · taskSetVersion " +
        versions.join(",") +
        " · 模式 replay（假 subagents，0 真实模型调用）"
    );
    if (corruptPlannerMode) {
      console.log(
        "[replay] 注意：AH_EVAL_CORRUPT_PLANNER=" +
          corruptPlannerMode +
          "（故障注入，仅用于证明门禁能拦住 planner 退化；正常回放不要设置）"
      );
    }

    // 第一遍：带断言，产出面板/指标。
    const rows1 = await runPass(tasks, true, runsFile);
    const fakeCalls1 = KNOWN_ROLES.reduce((sum, role) => sum + stats[role], 0);
    const agg1 = aggregateRows(rows1);

    // 全局断言：假 subagent 计数 = Σ run.usage.calls = 任务数×逐任务固定用量。
    const sumUsage = rows1.reduce((sum, row) => sum + row.calls, 0);
    const sumDelta = rows1.reduce((sum, row) => sum + row.deltaCalls, 0);
    const sumExpected = rows1.reduce((sum, row) => sum + row.expectedCalls, 0);
    check(
      "全部任务终态 == expect.status",
      rows1.every((row) => row.status === row.expectedStatus),
      rows1.filter((row) => row.status === row.expectedStatus).length +
        "/" +
        rows1.length +
        " 匹配 · done " +
        agg1.done +
        " · partial " +
        agg1.partial +
        " · error " +
        agg1.error
    );
    check(
      "假 subagent 计数器 == Σ run.usage.calls（无真实模型路径）",
      fakeCalls1 === sumUsage && sumUsage === sumDelta,
      fakeCalls1 + " = " + sumUsage + " = " + sumDelta
    );
    check(
      "假 subagent 计数器 == 任务数×逐任务规划/执行用量",
      fakeCalls1 === sumExpected,
      fakeCalls1 + " = " + rows1.length + " 个任务用量之和 " + sumExpected
    );
    check(
      "每个任务 usage.byRole / 调用数 / 耗时 / 重试 / 修正与固定脚本一致",
      rows1.every((row) => row.issueCount === 0),
      rows1.filter((row) => row.issueCount > 0).map((row) => row.id).join(",") ||
        rows1.length + "/" + rows1.length + " 一致"
    );
    const maxCallRatio = rows1.reduce(
      (worst, row) => {
        const task = tasks.find((item) => item.id === row.id);
        if (!task || task.maxCalls == null) return worst;
        const ratio = row.calls / Number(task.maxCalls);
        return ratio > worst.ratio ? { ratio, text: row.calls + "/" + task.maxCalls + "（" + row.id + "）" } : worst;
      },
      { ratio: -1, text: "无 maxCalls" }
    );
    check(
      "每个任务 calls ≤ maxCalls",
      rows1.every((row) => {
        const task = tasks.find((item) => item.id === row.id);
        return task == null || task.maxCalls == null || row.calls <= Number(task.maxCalls);
      }),
      "最紧 " + maxCallRatio.text
    );
    check(
      "durationMs 来自固定角色延迟（虚拟时钟，可复现）",
      rows1.every((row) => row.elapsedMs === row.expectedElapsedMs),
      "Σ " + agg1.durationMs + "ms"
    );

    // ---- L1 门禁：planner 输出契约 / planner prompt 契约 / baseline ----
    const schemaIssueText = Array.from(
      new Set(rows1.flatMap((row) => row.plannerSchemaIssues || []))
    );
    check(
      "planner 输出契约：JSON 合法 + 叶子判定（schemaInvalid=0）",
      agg1.schemaInvalid === 0,
      agg1.schemaInvalid === 0
        ? rows1.length + "/" + rows1.length + " 个任务的 planner 输出符合契约"
        : "schemaInvalid " + agg1.schemaInvalid + "；" + schemaIssueText.slice(0, 8).join("；")
    );
    if (agg1.schemaInvalid !== 0) {
      for (const issue of schemaIssueText.slice(0, 8)) console.error("[planner] FAIL " + issue);
    }

    check(
      "planner prompt 契约完整（JSON 契约 / 叶子判定 / 整体验收原文）",
      plannerPromptIssues.size === 0,
      plannerPromptIssues.size === 0
        ? tasks.length + " 个任务的 planner prompt 均含完整契约"
        : Array.from(plannerPromptIssues).join("；")
    );
    if (plannerPromptIssues.size) {
      for (const issue of plannerPromptIssues) console.error("[planner] FAIL " + issue);
    }

    let baseline = null;
    let baselineFailures = [];
    try {
      baseline = loadBaseline(opts.baseline);
      baselineFailures = evaluateBaseline(baseline, agg1, versions);
    } catch (error) {
      baselineFailures = [
        { key: "baseline-file", text: "baseline 不可用：" + errorText(error) },
      ];
    }
    check(
      "baseline 门禁：实测指标不低于 eval/baseline.json",
      baselineFailures.length === 0,
      baselineFailures.length
        ? baselineFailures.map((failure) => failure.text).join("；")
        : "successRate " +
            agg1.successRate +
            " · calls " +
            agg1.calls +
            " · durationMs " +
            agg1.durationMs +
            " · retryRate " +
            agg1.retryRate +
            " · userCorrections " +
            agg1.userCorrections +
            " · schemaInvalid " +
            agg1.schemaInvalid
    );
    if (baselineFailures.length) {
      for (const failure of baselineFailures) console.error("[baseline] FAIL " + failure.text);
      try {
        const diffFile = writeDiff(
          opts.diff,
          baseline,
          {
            ...agg1,
            taskSetVersion: versions.length === 1 ? Number(versions[0]) || versions[0] : versions,
          },
          baselineFailures
        );
        console.log("[baseline] 差异已写入 " + diffFile);
      } catch (error) {
        console.error("[baseline] 差异文件写入失败：" + errorText(error));
      }
    } else if (resolveFromCwd(opts.diff) === DIFF_FILE) {
      // 只清默认的 eval/diff.json；用户用 --diff 指定的文件不擅自删除。
      removeStaleDiff(opts.diff);
    }

    // 第二遍：静默回放同一任务集，逐任务结果与五项指标必须逐项一致。
    const rows2 = await runPass(tasks, false, runsFile);
    const fakeCalls2 = KNOWN_ROLES.reduce((sum, role) => sum + stats[role], 0);
    const stable = snapshotPass(rows1) === snapshotPass(rows2);
    check(
      "再跑一次回放：逐任务结果与五项指标逐项一致（输出稳定）",
      stable,
      stable
        ? "successRate " +
            agg1.successRate +
            " · calls " +
            agg1.calls +
            " · durationMs " +
            agg1.durationMs +
            " · retryRate " +
            agg1.retryRate +
            " · userCorrections " +
            agg1.userCorrections
        : "两次回放的逐任务结果存在差异"
    );
    check(
      "第二次回放同样只走假 subagent（调用计数与第一遍相同）",
      fakeCalls2 === fakeCalls1,
      fakeCalls1 + " = " + fakeCalls2
    );
    // 两遍回放共用同一个网络守卫：整个回放过程一次真实网络调用都没有。
    check(
      "回放期间未发起真实模型/网络调用（fetch/http/https/net 计数 0）",
      realApiAttempts.length === 0,
      "拦截记录 " + realApiAttempts.length + " 次"
    );

    // 五项指标：机器可 grep 的 key=value、仓库常用的 “key 数值”、中文名三行，
    // 三行数值同源；elapsedMs 在逐任务行里也有，durationMs 是本次聚合口径。
    console.log(
      "[replay] metrics: successRate=" +
        agg1.successRate +
        " calls=" +
        agg1.calls +
        " durationMs=" +
        agg1.durationMs +
        " retryRate=" +
        agg1.retryRate +
        " userCorrections=" +
        agg1.userCorrections
    );
    console.log(
      "[replay] 指标：successRate " +
        agg1.successRate +
        " · calls " +
        agg1.calls +
        " · durationMs " +
        agg1.durationMs +
        " · retryRate " +
        agg1.retryRate +
        " · userCorrections " +
        agg1.userCorrections
    );
    console.log(
      "[replay] 中文指标：成功率 " +
        agg1.successRate +
        " · 调用数 " +
        agg1.calls +
        " · 时长 " +
        agg1.durationMs +
        "ms · 重试率 " +
        agg1.retryRate +
        " · 用户修正次数 " +
        agg1.userCorrections
    );
    console.log(
      "[replay] 汇总：tasks " +
        agg1.tasks +
        " · done " +
        agg1.done +
        " · partial " +
        agg1.partial +
        " · error " +
        agg1.error +
        " · attemptsTotal " +
        agg1.attemptsTotal +
        " · startedLeaves " +
        agg1.startedLeaves +
        " · warnings " +
        agg1.warnings +
        " · 假 subagent 调用 " +
        fakeCalls1
    );

    if (opts.json) {
      const snapshot = {
        schemaVersion: 1,
        mode: "replay",
        taskSetVersion: versions.length === 1 ? Number(versions[0]) || versions[0] : versions,
        tasks: rows1.map((row) => ({
          id: row.id,
          type: row.type,
          status: row.status,
          calls: row.calls,
          byRole: row.byRole,
          elapsedMs: row.elapsedMs,
          retryRate: Number(fmtRate(row.retryRate)),
          attemptsTotal: row.attemptsTotal,
          leafTotal: row.leafTotal,
          leafDone: row.leafDone,
          userCorrections: row.userCorrections,
          warnings: row.warnings,
        })),
        metrics: {
          successRate: agg1.successRate,
          calls: agg1.calls,
          durationMs: agg1.durationMs,
          retryRate: agg1.retryRate,
          userCorrections: agg1.userCorrections,
        },
      };
      const target = path.resolve(process.cwd(), opts.json);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
    }
  } finally {
    while (restore.length) {
      const fn = restore.pop();
      try {
        fn();
      } catch (error) {
        /* 恢复失败不影响结论 */
      }
    }
    removeTempHome();
  }

  if (failed) {
    console.log("\n" + failed + " 项断言失败");
    return 1;
  }
  console.log("\n全部 " + passed + " 项断言通过");
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error("[replay] 回放失败：" + (error && error.stack ? error.stack : errorText(error)));
  process.exitCode = 1;
}
