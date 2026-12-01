// dsh-autoharness — 宿主半：真实执行引擎。
//
// 子代理（ctx.subagents.startActivation）必须在有活 agent 上下文的地方启动 ——
// 即工具的 execute（exec.agent）。所以真实执行走 autoharness_run 工具；
// UI 通过 web 路由 /autoharness/api/state 轮询状态，不直接触发执行。
//
// 状态放在 globalThis 上：即使旧实例的路由没被清掉，新旧实例也共享同一份状态。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  DEFAULT_VERIFY,
  PLAN_PARSE_MAX_ATTEMPTS,
  applyReplanChanges,
  normalizeNode,
  panelPhasesFromTree,
  parseReplanResult,
  planTree,
  refreshTree,
  flattenLeaves,
  buildChildren,
  findNodeById,
  findParentById,
  graftChildren,
  isPlaceholderText,
  parseNodePlanResult,
  recomputeStatuses,
  remainingLeaves,
  repairReplanJsonPrompt,
  minimalReplanPrompt,
  resolvePlannerOutputWithRetry,
  rollup,
  previewIds,
  budgetPendingSummary,
} from "./lib/plan-tree.mjs";

// 占位符判定与计划树同源（lib/plan-tree.mjs），gate / 重拆 / 面板用同一套口径。
export { isPlaceholderText };
// P3：计划质量评分与维度列表（测试 / 面板 / 外部脚本可复用同一套纯函数）。
export { computePlanQuality, PLAN_QUALITY_DIMENSIONS };
// P2：规划入口的交付物拆分校验（多交付物 + 单叶子 → 无效计划）。
import {
  DEFAULT_MIN_DELIVERABLES,
  SINGLE_LEAF_MULTI_DELIVERABLE,
  PLAN_QUALITY_DIMENSIONS,
  computePlanQuality,
  extractDeliverables,
  hasMultiDeliverableText,
  normalizePlanQualityThreshold,
  parseDeliverableList,
  validateDecomposition,
  validateDeliverablePlan,
} from "./lib/decomposition.mjs";
import { instantiate, listTemplates, TemplateError, TEMPLATE_IDS } from "./lib/templates.mjs";

export const name = "dsh-autoharness";
export const inject = ["tools", "webServer", "agents"];

// 工具返回值必须能无损 JSON 化：DSH 会拒绝含 NaN / Infinity / undefined /
// BigInt / 循环引用的工具输出。这里统一清洗，避免 run 已落盘但调用方拿到
// “value is not lossless JSON” 的错误。
export function toLosslessJson(value, seen) {
  if (value === undefined) return null;
  if (value === null) return null;
  var t = typeof value;
  if (t === "number") return Number.isFinite(value) ? value : null;
  if (t === "bigint") return String(value);
  if (t === "string" || t === "boolean") return value;
  if (t === "function" || t === "symbol") return null;
  if (t !== "object") return null;
  var stack = seen || [];
  if (stack.indexOf(value) >= 0) return "[Circular]";
  stack.push(value);
  var out;
  if (Array.isArray(value)) {
    out = value.map(function (v) { return toLosslessJson(v, stack); });
  } else {
    out = {};
    Object.keys(value).forEach(function (k) {
      var v = toLosslessJson(value[k], stack);
      // 可选字段允许缺失，但不允许 null 去撞 schema 的 number/string/boolean 类型。
      if (v !== null) out[k] = v;
    });
  }
  stack.pop();
  return out;
}

var STORE_KEY = "__dsh_autoharness_store__";
var RUNS_FILE = path.join(os.homedir(), ".dsh", "autoharness-runs.json");

// ===================== K2 指标 schema（run.metrics + 终态 JSONL） =====================
// schemaVersion 与 run 落库版本对齐；行内键序固定，便于 diff 与趋势脚本。
// 改字段 / 改顺序必须同步升版本并更新 test/metrics.mjs 的期望。
export var RUN_SCHEMA_VERSION = 2;
export var METRICS_SCHEMA_VERSION = RUN_SCHEMA_VERSION;

// 固定键序常量：metrics.jsonl 每一行的 Object.keys() 必须严格等于它。
// 前 11 个（calls…userCorrections）就是 run.metrics 的键，行内其余是 schema / 标识 / 汇总字段。
export var METRICS_LINE_KEYS = [
  "schemaVersion",
  "runId",
  "template",
  "templateVersion",
  "type",
  "status",
  "calls",
  "byRole",
  "elapsedMs",
  "activeMs",
  "leafTotal",
  "leafDone",
  "leafFail",
  "attemptsTotal",
  "retryRate",
  "resumes",
  "userCorrections",
  "warnings",
  "at",
];

// 终态指标落库路径：默认 ~/.dsh/autoharness-metrics.jsonl。
// AH_METRICS_FILE 只给测试隔离用（与 AH_CONFIG_FILE 同类），生产路径不变。
export var METRICS_FILE =
  process.env.AH_METRICS_FILE && process.env.AH_METRICS_FILE.trim()
    ? process.env.AH_METRICS_FILE.trim()
    : path.join(os.homedir(), ".dsh", "autoharness-metrics.jsonl");

// 工具调用超时：默认 8 小时，可通过插件 config、用户配置文件或环境变量覆盖。
// 阶乘：config.toolTimeoutMs > ~/.dsh/autoharness-config.json > AH_TOOL_TIMEOUT_MS > 默认。
var DEFAULT_TOOL_TIMEOUT_MS = 8 * 60 * 60 * 1000;
var MAX_TOOL_TIMEOUT_MS = 2147483647; // Node 定时器上限
var TIMEOUT_CONFIG_FILE = path.join(os.homedir(), ".dsh", "autoharness-config.json");

function readConfigFile(env) {
  var cfgFile = (env && env.AH_CONFIG_FILE) || TIMEOUT_CONFIG_FILE;
  try {
    var raw = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch (e) {
    return {};
  }
}

export function resolveToolTimeoutMs(config, env) {
  var cfg = readConfigFile(env);
  var v = config && Number(config.toolTimeoutMs);
  if (!Number.isInteger(v) || v <= 0) v = Number(cfg.toolTimeoutMs);
  if (!Number.isInteger(v) || v <= 0) v = Number(env && env.AH_TOOL_TIMEOUT_MS);
  if (!Number.isInteger(v) || v <= 0) v = DEFAULT_TOOL_TIMEOUT_MS;
  return Math.min(v, MAX_TOOL_TIMEOUT_MS);
}

// run 级累计硬上限：跨 resume 累计，不随单次执行预算重置。默认 180，可配置。
export function resolveMaxRunCalls(config, env) {
  var cfg = readConfigFile(env);
  var v = config && Number(config.maxRunCalls);
  if (!Number.isInteger(v) || v <= 0) v = Number(cfg.maxRunCalls);
  if (!Number.isInteger(v) || v <= 0) v = Number(env && env.AH_MAX_RUN_CALLS);
  if (!Number.isInteger(v) || v <= 0) v = 180;
  return Math.max(1, Math.min(v, 100000));
}

// partial 后自动续跑轮数。默认 2；0 = 关闭（与旧行为一致）。
export function resolveAutoResumeMaxRounds(config, env) {
  var cfg = readConfigFile(env);
  var v = config && config.autoResume && Number(config.autoResume.maxRounds);
  if (!Number.isInteger(v) || v < 0) v = config && Number(config.autoResumeMaxRounds);
  if (!Number.isInteger(v) || v < 0) {
    v = cfg.autoResume && Number(cfg.autoResume.maxRounds);
  }
  if (!Number.isInteger(v) || v < 0) v = Number(env && env.AH_AUTO_RESUME_ROUNDS);
  if (!Number.isInteger(v) || v < 0) v = 2;
  return Math.max(0, Math.min(v, 10));
}

// 执行中迭代重规划（P1-B）：每个叶子结束后做 replan checkpoint，评估剩余计划是否仍成立。
// 默认 3 次；0 = 关闭（老行为，用于隔离既有用例）。优先级：
// config.replan.maxReplans > config.maxReplans > 配置文件 > AH_MAX_REPLANS > 默认。
export var DEFAULT_MAX_REPLANS = 3;
export function resolveMaxReplans(config, env) {
  var cfg = readConfigFile(env);
  var v = config && config.replan && Number(config.replan.maxReplans);
  if (!Number.isInteger(v) || v < 0) v = config && Number(config.maxReplans);
  if (!Number.isInteger(v) || v < 0) v = cfg.replan && Number(cfg.replan.maxReplans);
  if (!Number.isInteger(v) || v < 0) v = Number(cfg.maxReplans);
  if (!Number.isInteger(v) || v < 0) v = Number(env && env.AH_MAX_REPLANS);
  if (!Number.isInteger(v) || v < 0) v = DEFAULT_MAX_REPLANS;
  return Math.max(0, Math.min(v, 10));
}

// P3：计划质量阈值（0-1）。默认 0.6；优先级：
// config.planQualityThreshold > config.planQuality.threshold > 配置文件 > AH_PLAN_QUALITY_THRESHOLD > 默认。
// 低于阈值在 maxReplans 预算内触发重拆；重拆后仍低则标质量不足、本轮不执行对应叶子。
export var DEFAULT_PLAN_QUALITY_THRESHOLD = 0.6;
export function resolvePlanQualityThreshold(config, env) {
  var cfg = readConfigFile(env);
  var v = config && Number(config.planQualityThreshold);
  if (!Number.isFinite(v)) v = config && config.planQuality && Number(config.planQuality.threshold);
  if (!Number.isFinite(v)) v = Number(cfg.planQualityThreshold);
  if (!Number.isFinite(v)) v = cfg.planQuality && Number(cfg.planQuality.threshold);
  if (!Number.isFinite(v)) v = Number(env && env.AH_PLAN_QUALITY_THRESHOLD);
  return normalizePlanQualityThreshold(v, DEFAULT_PLAN_QUALITY_THRESHOLD);
}

/**
 * 是否还允许再做一次 replan checkpoint。纯函数，宿主与测试共用同一口径：
 * - maxReplans ≤ 0 → disabled（功能关闭，不改变 run 结果）；
 * - 已用次数 ≥ maxReplans → limit；
 * - 单次执行预算 / run 级硬上限用尽 → budget / run-budget。
 */
export function canReplan(opts) {
  var o = opts && typeof opts === "object" ? opts : {};
  var max = Number(o.maxReplans);
  var used = Number(o.count) || 0;
  if (!Number.isFinite(max) || max <= 0) return { ok: false, reason: "disabled" };
  if (used >= max) return { ok: false, reason: "limit" };
  var maxCalls = Number(o.maxCalls);
  if (Number.isFinite(maxCalls) && maxCalls > 0 && Number(o.budget) >= maxCalls) {
    return { ok: false, reason: "budget" };
  }
  var maxRunCalls = Number(o.maxRunCalls);
  if (Number.isFinite(maxRunCalls) && maxRunCalls > 0 && Number(o.runCalls) >= maxRunCalls) {
    return { ok: false, reason: "run-budget" };
  }
  return { ok: true, reason: null };
}

// 执行租约（H1）：短 TTL + 心跳续租，进程崩溃后最多一个 TTL 就能被接管。
// 默认 120s；config.leaseTtlMs / 配置文件 / AH_LEASE_TTL_MS 可覆盖。
var DEFAULT_LEASE_TTL_MS = 2 * 60 * 1000;
// 旧租约判定上限：window（expiresAt - acquiredAt）超过它就当成旧格式租约。
// 默认 600s；config.leaseMaxTtlMs / AH_LEASE_MAX_TTL_MS 可覆盖。
var DEFAULT_MAX_LEASE_TTL_MS = 10 * 60 * 1000;
// 心跳间隔：默认 30s；config.leaseHeartbeatMs / AH_LEASE_HEARTBEAT_MS 可覆盖。
var DEFAULT_LEASE_HEARTBEAT_MS = 30 * 1000;

export function resolveLeaseTtlMs(config, env) {
  var cfg = readConfigFile(env);
  var v = config && Number(config.leaseTtlMs);
  if (!Number.isInteger(v) || v <= 0) v = Number(cfg.leaseTtlMs);
  if (!Number.isInteger(v) || v <= 0) v = Number(env && env.AH_LEASE_TTL_MS);
  if (!Number.isInteger(v) || v <= 0) v = DEFAULT_LEASE_TTL_MS;
  return Math.max(1000, Math.min(v, MAX_TOOL_TIMEOUT_MS));
}

export function resolveMaxLeaseTtlMs(config, env) {
  var cfg = readConfigFile(env);
  var v = config && Number(config.leaseMaxTtlMs);
  if (!Number.isInteger(v) || v <= 0) v = Number(cfg.leaseMaxTtlMs);
  if (!Number.isInteger(v) || v <= 0) v = Number(env && env.AH_LEASE_MAX_TTL_MS);
  if (!Number.isInteger(v) || v <= 0) v = DEFAULT_MAX_LEASE_TTL_MS;
  return Math.max(1000, Math.min(v, MAX_TOOL_TIMEOUT_MS));
}

export function resolveLeaseHeartbeatMs(config, env) {
  var cfg = readConfigFile(env);
  var v = config && Number(config.leaseHeartbeatMs);
  if (!Number.isInteger(v) || v <= 0) v = Number(cfg.leaseHeartbeatMs);
  if (!Number.isInteger(v) || v <= 0) v = Number(env && env.AH_LEASE_HEARTBEAT_MS);
  if (!Number.isInteger(v) || v <= 0) v = DEFAULT_LEASE_HEARTBEAT_MS;
  return Math.max(1000, Math.min(v, MAX_TOOL_TIMEOUT_MS));
}

// ===================== B3：可配置预算 + B4：自适应每叶成本 =====================
// 预算优先级：插件 config > ~/.dsh/autoharness-config.json > AH_* 环境变量 > 默认。
// 默认值与历史行为一致（calls 90 / depth 5 / planBudget 36 / maxLeaves 27），
// 升级后既有计划与测试期望不变。
export var DEFAULT_BUDGET = { maxCalls: 90, maxDepth: 5 };

function nestedGet(obj, dotted) {
  if (!obj || typeof obj !== "object") return undefined;
  var parts = String(dotted).split(".");
  var cur = obj;
  for (var i = 0; i < parts.length; i++) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = cur[parts[i]];
  }
  return cur;
}

// 从一组来源里按优先级取第一个「正整数」值；无效值忽略、继续往下一级找。
function pickLimit(config, cfg, env, keys, envKeys) {
  var i;
  for (i = 0; i < keys.length; i++) {
    var raw = nestedGet(config, keys[i]);
    var n = Number(raw);
    if (Number.isInteger(n) && n >= 1) return { value: n, source: "config" };
  }
  for (i = 0; i < keys.length; i++) {
    var rawCfg = nestedGet(cfg, keys[i]);
    var nc = Number(rawCfg);
    if (Number.isInteger(nc) && nc >= 1) return { value: nc, source: "file" };
  }
  for (i = 0; i < envKeys.length; i++) {
    var ne = Number(env && env[envKeys[i]]);
    if (Number.isInteger(ne) && ne >= 1) return { value: ne, source: "env" };
  }
  return { value: null, source: "default" };
}

function clampInt(v, min, max, dflt) {
  if (v == null || v === "") return dflt;
  var n = Number(v);
  if (!Number.isInteger(n)) return dflt;
  return Math.max(min, Math.min(n, max));
}

/**
 * 解析当前生效的预算上限，并做钳制：
 * - calls ∈ [20, 600]；depth ∈ [2, 8]；
 * - planBudget 至少 1，且 ≤ 0.5 × calls；
 * - maxLeaves 合理（1 ≤ maxLeaves ≤ 400，默认按剩余预算 / 2 估算）。
 * 每项带 source（config / file / env / default），供工具、路由与面板显示当前生效值。
 */
export function resolveBudgetLimits(config, env) {
  var cfg = readConfigFile(env);
  var callsPick = pickLimit(config, cfg, env, ["maxCalls", "budget.maxCalls"], ["AH_MAX_CALLS"]);
  var depthPick = pickLimit(config, cfg, env, ["maxDepth", "budget.maxDepth"], ["AH_MAX_DEPTH"]);
  var maxCalls = clampInt(callsPick.value, 20, 600, DEFAULT_BUDGET.maxCalls);
  var maxDepth = clampInt(depthPick.value, 2, 8, DEFAULT_BUDGET.maxDepth);

  var planPick = pickLimit(config, cfg, env, ["planBudget", "budget.planBudget"], ["AH_PLAN_BUDGET"]);
  var planDefault = Math.floor(maxCalls * 0.4);
  var planHardCap = Math.max(1, Math.floor(maxCalls * 0.5));
  var planBudget =
    planPick.value == null
      ? planDefault
      : Math.max(1, Math.min(planPick.value, planHardCap));
  // 默认值也要满足「≤ 0.5 × calls」（calls 很小时 40% 天然满足）。
  planBudget = Math.max(1, Math.min(planBudget, planHardCap));

  var leavesPick = pickLimit(config, cfg, env, ["maxLeaves", "budget.maxLeaves"], ["AH_MAX_LEAVES"]);
  var leavesDefault = Math.max(1, Math.floor((maxCalls - planBudget) / 2));
  var maxLeaves = clampInt(leavesPick.value, 1, 400, leavesDefault);

  return {
    maxCalls: maxCalls,
    maxDepth: maxDepth,
    planBudget: planBudget,
    maxLeaves: maxLeaves,
    sources: {
      maxCalls: callsPick.source,
      maxDepth: depthPick.source,
      planBudget: planPick.value == null ? "default" : planPick.source,
      maxLeaves: leavesPick.value == null ? "default" : leavesPick.source,
    },
  };
}

// B4：自适应每叶成本（EWMA）。除数 = clamp(ewmaCallsPerLeaf, 2, 8)，替代固定 2。
// 模型按 run 落库（state.costModel）：每叶结束用实际 calls 更新，除数用于叶子上限公式
// （applyFinalLeafCap / resolveLeafCap）；实测上限写入 run.dynamicLeafCap 供面板展示。
// 不跨 run 复用历史值 —— 否则旧 run 的失败重试会改变新计划的叶子上限，计划就不可复现。
export var EWMA_CALLS_PER_LEAF = 2;
export var COST_EWMA_ALPHA = 0.3;

export function clampCostDivisor(v) {
  var n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return EWMA_CALLS_PER_LEAF;
  return Math.min(8, Math.max(2, Math.round(n * 1000) / 1000));
}

export function createCostModel() {
  return {
    ewmaCallsPerLeaf: EWMA_CALLS_PER_LEAF,
    samples: 0,
    divisor: EWMA_CALLS_PER_LEAF,
    // 除数来源：default-2（新 run 起步）或 ewma(<均值>)/<样本数>。
    divisorSource: "default-2",
  };
}

export function normalizeCostModel(raw) {
  var base = createCostModel();
  if (!raw || typeof raw !== "object") return base;
  var ewma = Number(raw.ewmaCallsPerLeaf);
  var samples = Number(raw.samples);
  var divisor = clampCostDivisor(raw.divisor != null ? raw.divisor : ewma);
  var ewmaOk = Number.isFinite(ewma) && ewma > 0;
  return {
    ewmaCallsPerLeaf: ewmaOk ? Math.round(ewma * 1000) / 1000 : base.ewmaCallsPerLeaf,
    samples: Number.isFinite(samples) && samples >= 0 ? Math.floor(samples) : 0,
    divisor: divisor,
    divisorSource:
      typeof raw.divisorSource === "string" && raw.divisorSource.trim()
        ? raw.divisorSource.trim()
        : divisor === EWMA_CALLS_PER_LEAF
          ? "default-2"
          : "ewma-" + divisor,
  };
}

export function updateCostModel(model, leafCalls) {
  var m = model && typeof model === "object" ? model : createCostModel();
  var n = Number(leafCalls);
  if (!Number.isFinite(n) || n < 0) n = 0;
  var prev = Number(m.ewmaCallsPerLeaf);
  if (!Number.isFinite(prev) || prev <= 0) prev = EWMA_CALLS_PER_LEAF;
  var next = prev * (1 - COST_EWMA_ALPHA) + n * COST_EWMA_ALPHA;
  var ewma = Math.round(next * 1000) / 1000;
  m.ewmaCallsPerLeaf = ewma;
  m.samples = (Number(m.samples) || 0) + 1;
  m.divisor = clampCostDivisor(ewma);
  m.divisorSource = "ewma(" + ewma + ")/" + m.samples;
  return m;
}

// 叶子上限公式（B4）：floor((maxCalls - planCalls) / divisor)，divisor 来自
// clamp(ewmaCallsPerLeaf, 2, 8)。单独导出，便于测试与面板复用同一口径。
export function resolveLeafCap(maxCalls, planCalls, divisor) {
  var calls =
    Number.isFinite(Number(maxCalls)) && Number(maxCalls) > 0
      ? Number(maxCalls)
      : DEFAULT_BUDGET.maxCalls;
  var used = Number.isFinite(Number(planCalls)) && Number(planCalls) >= 0 ? Number(planCalls) : 0;
  return Math.max(1, Math.floor((calls - used) / clampCostDivisor(divisor)));
}

// P3：template / vars 的纯本地展开入口。工具 execute 与面板 /start（含 /start v2）共用这一处：
// - 有 template：复用第 2 项加载器 lib/templates.mjs 的 instantiate（显式参数 > vars 同名字段 >
//   模板默认值），返回展开后的 task / type / acceptance / cwd；
// - 没有 template：原样透传调用方参数，保持旧行为。
// 全程不启动子代理、不写盘、不发网络请求；未知模板抛 TemplateError（消息里列出全部合法 id）。
// 导出给验收脚本直接调用（见 .autoharness-notes/p3-template-params-verify.cjs）。
export function resolveTaskParams(params) {
  var p = params && typeof params === "object" ? params : {};
  var templateId = typeof p.template === "string" ? p.template.trim() : "";
  var varsIn = p.vars && typeof p.vars === "object" && !Array.isArray(p.vars) ? p.vars : {};

  if (!templateId) {
    var acceptanceIn = p.acceptance == null ? "" : p.acceptance;
    return {
      task: p.task == null ? "" : String(p.task),
      type: p.type == null ? "" : String(p.type),
      acceptance: acceptanceIn,
      acceptanceText: Array.isArray(acceptanceIn) ? acceptanceIn.join("\n") : String(acceptanceIn),
      cwd: p.cwd == null ? "" : String(p.cwd),
      template: null,
      vars: varsIn,
    };
  }

  var inst = instantiate(templateId, varsIn, {
    task: p.task,
    type: p.type,
    acceptance: p.acceptance,
    cwd: p.cwd,
  });
  return {
    task: inst.task,
    type: inst.type,
    acceptance: inst.acceptance,
    acceptanceText: inst.acceptance.join("\n"),
    cwd: inst.cwd || "",
    template: { id: inst.id, version: inst.version, name: inst.name },
    vars: inst.vars,
  };
}

function store() {
  if (!globalThis[STORE_KEY]) {
    globalThis[STORE_KEY] = { runs: new Map(), lastRunId: null };
  }
  return globalThis[STORE_KEY];
}

function loadRuns(maxLeaseTtlMs) {
  try {
    var raw = fs.readFileSync(RUNS_FILE, "utf8");
    var arr = JSON.parse(raw);
    var s = store();
    if (Array.isArray(arr)) {
      arr.forEach(function (r) {
        if (r && r.runId) s.runs.set(r.runId, r);
      });
      if (arr.length) s.lastRunId = arr[arr.length - 1].runId;
    }
  } catch (e) {
    /* 无文件或损坏：忽略 */
  }
  markInterrupted(maxLeaseTtlMs);
}

// 插件启动时，磁盘上还停在 planning / executing 的 run 一定是上次进程中断留下的
// （这个进程里还没有任何 run 在跑）。标成 interrupted，面板上就不会一直显示「执行中」。
// 租约只清「旧格式」：window > maxLeaseTtlMs（默认 10 分钟）的老租约（历史版本 TTL
// 默认 8 小时）清成 null；新版短租约（window <= max）保留，避免冷启动误伤。
function markInterrupted(maxLeaseTtlMs) {
  var s = store();
  var changed = 0;
  s.runs.forEach(function (r) {
    if (!r) return;
    var dirty = false;
    if (r.lease && leaseIsLegacy(r.lease, maxLeaseTtlMs)) {
      r.lease = null;
      dirty = true;
    }
    if (r.status === "planning" || r.status === "executing") {
      r.status = "interrupted";
      r.error = r.error || "任务在 DSH 重启前未完成（执行进程已中断）";
      r.interruptedAt = Date.now();
      dirty = true;
    }
    if (dirty) changed++;
  });
  if (changed) {
    try {
      writeRuns();
    } catch (e) {
      /* 落盘失败不影响启动 */
    }
  }
}

function writeRuns() {
  var s = store();
  var arr = Array.from(s.runs.values()).slice(-50);
  fs.mkdirSync(path.dirname(RUNS_FILE), { recursive: true });
  // 原子落盘：先写同目录临时文件，再 rename 覆盖。进程在写一半时被杀也不会留下
  // 半个 JSON，下一次启动仍能读到上一份完整状态。
  var tmp = RUNS_FILE + ".tmp-" + process.pid + "-" + randomUUID().slice(0, 8);
  try {
    fs.writeFileSync(tmp, JSON.stringify(arr, null, 2), "utf8");
    fs.renameSync(tmp, RUNS_FILE);
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch (_) {
      /* 临时文件可能没创建成功 */
    }
    throw e;
  }
}

function saveRuns() {
  try {
    var s = store();
    var active = s.lastRunId ? s.runs.get(s.lastRunId) : null;
    if (active) active.updatedAt = Date.now();
    writeRuns();
  } catch (e) {
    /* 落盘失败不影响运行 */
  }
}

function json(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function truncate(s, n) {
  s = String(s == null ? "" : s);
  return s.length > n ? s.slice(0, n) + "…" : s;
}

// 判定 verifier 结论：只认显式的 VERDICT 行。
// - 没有 VERDICT 行 → FAIL（不再用末段关键词兜底：后文里的「通过 / 不通过」不能改判）；
// - 有 VERDICT 以它为准（第一个 VERDICT 行优先）；
// - 另有单独声明的 MAIN_EXIT（主验证命令退出码）只作为结构化硬信号：非 0 → FAIL。
// 退出码不扫全文 —— 负向测试/反例里的「exit 1」表示「本应失败、确实失败了」，
// 不能反过来把 PASS 一票否决。
export function judgeVerdict(vText, type) {
  var text = String(vText == null ? "" : vText);
  var m = /VERDICT\s*[:：]\s*(PASS|FAIL)/i.exec(text);
  if (!m) return false;
  var passed = /PASS/i.test(m[1]);
  if (type === "code") {
    var me = /MAIN_EXIT\s*[:：=]\s*(-?\d+)/i.exec(text);
    if (!me) me = /主命令[^\n]{0,24}?exit\s*code\s*[:：=]?\s*(-?\d+)/i.exec(text);
    if (me && Number(me[1]) !== 0) passed = false;
  }
  return passed;
}

// 异常文本：对象别再落成 "[object Object]"，否则面板上只能看到这一串
function errText(e) {
  if (e == null) return "unknown error";
  if (typeof e === "string") return e;
  if (e instanceof Error) return String(e.message || e);
  if (e && typeof e.message === "string") return e.message;
  try {
    return JSON.stringify(e);
  } catch (_) {
    return String(e);
  }
}

// 子代理返回的 output 可能是字符串，也可能是内容块数组，统一抽成文本。
function extractText(output) {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) {
    return output
      .map(function (b) {
        if (typeof b === "string") return b;
        if (b && typeof b.text === "string") return b.text;
        if (b && typeof b.content === "string") return b.content;
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  if (output && typeof output === "object") {
    if (typeof output.text === "string") return output.text;
    if (typeof output.content === "string") return output.content;
    if (Array.isArray(output.content)) return extractText(output.content);
  }
  return String(output == null ? "" : output);
}

// 六类任务的可插拔 verifier 策略：不同类型的验证方式不同。
var VERIFY_STRATEGY = {
  code: {
    name: "code·执行验证",
    guide:
      "实际运行代码或测试命令，确认验收标准真实通过；检查实现不是硬编码或投机；确认关键文件存在。",
  },
  doc: {
    name: "doc·结构核验",
    guide:
      "检查文档结构完整性（标题/章节/要点齐全）、是否覆盖任务全部要求、有无空洞占位或未完成段落。",
  },
  research: {
    name: "research·来源核验",
    guide:
      "抽查 1-2 个关键来源是否真实存在、关键论断是否有依据即可，不要逐个穷举或大量抓取；不要编造不存在的事实或链接。",
  },
  data: {
    name: "data·数据核验",
    guide:
      "检查数据格式、字段完整性、数值范围、缺失值与异常值；核对统计口径与验收标准一致。",
  },
  design: {
    name: "design·视觉核验",
    guide:
      "对照设计要求检查布局、层级、色彩、间距是否达标；能截图则核对关键元素可见且不重叠。",
  },
  manual: {
    name: "manual·尽力判定",
    guide:
      "该类型没有可执行脚本，请基于已有产物/描述做最佳判断并给出 PASS 或 FAIL；无法确证时给出最可能判定并注明不确定点，不要拒绝判定或要求人工确认。",
  },
};

// 每类任务的显式验证评分表：hard = 硬性项（不通过直接 FAIL），数字 = 权重
var VERIFY_RUBRIC = {
  code: [
    "hard|命令真实执行（把 verify 里的命令实际跑一遍）",
    "hard|exit code 为 0",
    "2|输出满足验收断言",
    "1|实现不是硬编码或投机取巧",
  ],
  doc: [
    "2|结构完整（要求的章节/要点齐全）",
    "2|覆盖任务全部要求",
    "1|无占位符、空洞或未完成段落",
  ],
  research: [
    "2|关键论断有可查来源",
    "2|来源真实存在（抽查 1-2 个即可）",
    "2|无编造事实或链接",
  ],
  data: [
    "2|数据格式正确",
    "1|字段完整",
    "1|数值范围合理",
    "1|无异常缺失值",
  ],
  design: [
    "2|布局符合要求",
    "1|层级/色彩/间距达标",
    "2|关键元素可见且不重叠",
  ],
  manual: [
    "2|有明确可检查的产出（文件/描述）",
    "2|产出与验收标准一致（按最佳判断）",
    "1|不确定点已在理由中标注",
  ],
};

// 递归树 → 面板字段：phases 是 panelPhasesFromTree 生成的视图（顶层叶子阶段
// 只给一个独立 id 的增量，避免同一个 id 渲染两遍），plan 是所有叶子的扁平视图。
function syncPlanState(state) {
  if (!state.tree) return;
  refreshTree(state.tree);
  state.phases = panelPhasesFromTree(state.tree);
  state.plan = flattenLeaves(state.tree).map(function (leaf) {
    return {
      id: leaf.id,
      goal: leaf.goal,
      verify: leaf.verify,
      status: leaf.status,
      // B2 / B5 诊断：面板据此显示「解析失败降级 / 弱契约 / 契约不足未执行」。
      degraded: leaf.degraded || "",
      weakContract: !!leaf.weakContract,
      contractGap: !!leaf.contractGap,
      // P3：计划质量不足标记（本轮不执行的叶子）。
      qualityGap: !!leaf.qualityGap,
    };
  });
}

function addWarning(state, kind, message, extra) {
  state.warnings = state.warnings || [];
  var warning = { kind: kind, message: message, at: Date.now() };
  if (extra) Object.keys(extra).forEach(function (k) { warning[k] = extra[k]; });
  state.warnings.push(warning);
  return warning;
}

// ===================== K2 指标计算 =====================
// run.metrics 只有下面 11 个键（顺序固定），全部来自确定性字段：
// usage 计数 / 时间戳 / 叶子状态 / leafAttempts / resume 与人工事件计数。
// 不引入 LLM 评审，避免「用同一个模型当裁判」。
function buildRunMetrics(state) {
  var usage = normalizeUsage(state.usage);
  var leaves = state.tree ? flattenLeaves(state.tree) : [];
  var leafTotal = leaves.length;
  var leafDone = 0;
  var leafFail = 0;
  leaves.forEach(function (leaf) {
    if (leaf.status === "done") leafDone++;
    else if (leaf.status === "fail") leafFail++;
  });

  // leafAttempts: { leafId: executor 轮次 }，run 级保存，跨 resume 不丢
  // （normalizeNode 只重建树节点，不碰 run 上的这份账本）。
  var attemptsByLeaf =
    state.leafAttempts && typeof state.leafAttempts === "object" ? state.leafAttempts : {};
  var totalAttempts = 0;
  var startedLeaves = 0;
  Object.keys(attemptsByLeaf).forEach(function (leafId) {
    var n = Number(attemptsByLeaf[leafId]);
    if (!Number.isFinite(n) || n <= 0) return;
    totalAttempts += n;
    startedLeaves++;
  });

  // retryRate 的固定口径（与 OPTIMIZATION-ROADMAP §2 一致，只此一处公式）：
  //   retryRate = (Σ attempts - startedLeaves) / startedLeaves
  // Σ attempts = 每个叶子「执行 + 修复」的 executor 轮次总和；
  // startedLeaves = 至少执行过 1 次的叶子数；分母为 0 时取 0。
  // attemptsTotal 落库为「额外尝试次数（= 修复 step 次数）」= Σ attempts - startedLeaves。
  var attemptsTotal = Math.max(0, totalAttempts - startedLeaves);
  var retryRate = startedLeaves > 0 ? (totalAttempts - startedLeaves) / startedLeaves : 0;

  // elapsedMs：累计执行段落（usage.elapsedMs，跨 resume 累加，不含暂停等待）。
  // activeMs：墙钟时长 - 累计暂停时长（与 roadmap 的 durationMs - pausedMs 同口径）。
  var elapsedMs = Math.max(0, Number(usage.elapsedMs) || 0);
  var now = Number(state.finishedAt) || Date.now();
  var durationMs = Math.max(0, now - (Number(state.createdAt) || now));
  var pausedMs = Math.max(0, Number(state.pausedMs) || 0);
  var activeMs = Math.max(0, durationMs - pausedMs);

  return {
    calls: usage.calls,
    byRole: Object.assign({}, usage.byRole),
    elapsedMs: elapsedMs,
    activeMs: activeMs,
    leafTotal: leafTotal,
    leafDone: leafDone,
    leafFail: leafFail,
    attemptsTotal: attemptsTotal,
    retryRate: retryRate,
    resumes: Math.max(0, Number(state.resumes) || 0),
    // userCorrections = 人工发起的 resume 次数 + 人工契约修改次数。
    // 当前没有契约编辑入口，contractEdits 恒为 0（K3 经验库 / 面板契约编辑接入后再累加）。
    userCorrections: Math.max(
      0,
      (Number(state.manualResumes) || 0) + (Number(state.contractEdits) || 0)
    ),
  };
}

// 组装 JSONL 行：严格按 METRICS_LINE_KEYS 的顺序逐键写入（对象键序 = 插入序）。
function metricsLine(state) {
  var m = state.metrics && typeof state.metrics === "object" ? state.metrics : {};
  var out = {};
  METRICS_LINE_KEYS.forEach(function (key) {
    if (key === "schemaVersion") out[key] = METRICS_SCHEMA_VERSION;
    else if (key === "runId") out[key] = state.runId;
    else if (key === "template") out[key] = state.template ? state.template.id : null;
    else if (key === "templateVersion") out[key] = state.template ? state.template.version : null;
    else if (key === "type") out[key] = state.type || null;
    else if (key === "status") out[key] = state.status || null;
    else if (key === "warnings") out[key] = (state.warnings || []).length;
    else if (key === "at") out[key] = new Date().toISOString();
    else out[key] = m[key] == null ? null : m[key];
  });
  return out;
}

// 追加一行 JSONL（append-only）。目录不存在就先建。
// 落库失败不改变 run 结果，只记 metrics-write warning。
function appendMetricsLine(state) {
  var line = metricsLine(state);
  fs.mkdirSync(path.dirname(METRICS_FILE), { recursive: true });
  fs.appendFileSync(METRICS_FILE, JSON.stringify(line) + "\n", "utf8");
  return line;
}

// 终态收尾：写 state.metrics，并给这个 run 追加一行 JSONL。
// metricsLineAt 保证一个 run 只落一行（resume 后再次收尾只更新 state.metrics，
// 不重复追加，所以 metrics.jsonl 行数 = 到达过终态的 run 数）。
function settleRunMetrics(state) {
  state.finishedAt = Date.now();
  state.metrics = buildRunMetrics(state);
  if (state.metricsLineAt) return state.metrics;
  try {
    appendMetricsLine(state);
    state.metricsLineAt = Date.now();
  } catch (e) {
    addWarning(state, "metrics-write", "指标落库失败（不影响 run 结果）：" + errText(e));
  }
  return state.metrics;
}

function isBudgetError(e) {
  return !!e && (e.code === "AH_BUDGET" || /调用预算耗尽/.test(String(e.message || "")));
}

// 暂停区间累计：pauseRequestedAt → resume/继续 的等待时长，
// activeMs = durationMs - pausedMs 用它把「被暂停拖长」的部分扣掉。
function accumulatePausedMs(run, now) {
  var at = Number(run && run.pauseRequestedAt);
  if (!at) return 0;
  var gap = Math.max(0, (now || Date.now()) - at);
  run.pausedMs = (Number(run.pausedMs) || 0) + gap;
  run.pauseRequestedAt = null;
  return gap;
}

// 执行期预算耗尽：已 done / 已 fail 的叶子保持原状，其余（pending/running）标 pending，
// 分支状态重新上卷。绝不把没跑到的叶子丢掉。
function settleAfterBudget(node) {
  if (!node) return;
  var kids = node.children || [];
  if (node.leaf || !kids.length) {
    if (node.status !== "done" && node.status !== "fail") node.status = "pending";
    return;
  }
  kids.forEach(settleAfterBudget);
  node.status = rollup(node);
}

// 规划期超叶子估算上限的叶子：本轮跳过不执行；resume 是新一轮预算，清除标记后重试。
function clearOverCap(node) {
  if (!node) return;
  if (node.overCap) node.overCap = false;
  (node.children || []).forEach(clearOverCap);
}

function overCapPendingLeaves(root) {
  return flattenLeaves(root).filter(function (leaf) {
    return leaf.overCap && leaf.status === "pending";
  });
}

// ===================== 验收契约 / plan gate =====================
// 只看「整体 acceptance 是否被计划覆盖」，不做语义改写。仅在 acceptance 明确有多项
// （换行或分号分隔）时才做覆盖检查，避免把一句话验收误判成契约不足。
var REQ_STOPWORDS = new Set([
  "实现", "需要", "保持", "全部", "所有", "并且", "以及", "通过", "验收", "完成",
  "成功", "必须", "不要", "不得", "可以", "项目", "任务", "要求", "结果", "使用",
]);

function splitAcceptanceItems(acceptance) {
  return String(acceptance || "")
    .split(/\r?\n|[；;]/)
    .map(function (s) {
      return s.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, "").trim();
    })
    .filter(function (s) {
      return s.length >= 2;
    });
}

function requirementTokens(text) {
  var low = String(text || "").toLowerCase();
  var out = [];
  var latin = low.match(/[a-z0-9][a-z0-9_./:@-]{1,}/g) || [];
  latin.forEach(function (t) {
    if (!REQ_STOPWORDS.has(t)) out.push(t);
  });
  var cjkRuns = low.match(/[\u4e00-\u9fff]{2,}/g) || [];
  cjkRuns.forEach(function (run) {
    if (run.length <= 6) {
      if (!REQ_STOPWORDS.has(run)) out.push(run);
      return;
    }
    for (var i = 0; i < run.length - 1; i++) {
      var bg = run.slice(i, i + 2);
      if (!REQ_STOPWORDS.has(bg)) out.push(bg);
    }
  });
  var seen = new Set();
  return out.filter(function (t) {
    if (seen.has(t)) return false;
    seen.add(t);
    return true;
  });
}

/**
 * plan gate：检查计划是否覆盖整体 acceptance。
 * - 叶子 goal/verify 不能是省略号/模板占位符（B5 契约不足）；
 * - planner 输出解析失败降级的叶子（B2）视为契约不足；
 * - acceptance 有多项时，每一项至少有一个叶子的 goal/verify 命中关键词；
 * - 单句 acceptance 只做占位符检查（避免把一句话验收误判成覆盖不足）。
 * 返回 {ok, skipped, gaps, requirements}，由宿主决定「重拆或标契约不足」。
 */
export function gatePlanContract(root, acceptance) {
  var acc = String(acceptance || "").trim();
  var leaves = flattenLeaves(root);
  var gaps = [];
  if (!leaves.length) {
    gaps.push({ type: "no-leaves", message: "计划没有可执行叶子" });
  }
  leaves.forEach(function (leaf) {
    if (isPlaceholderText(leaf.goal)) {
      gaps.push({ type: "placeholder", nodeId: leaf.id, field: "goal", value: leaf.goal });
    }
    if (isPlaceholderText(leaf.verify)) {
      gaps.push({ type: "placeholder", nodeId: leaf.id, field: "verify", value: leaf.verify });
    }
    if (leaf.degraded === "parse-error") {
      gaps.push({ type: "parse-degraded", nodeId: leaf.id, reason: "parse-error" });
    }
  });
  var requirements = splitAcceptanceItems(acc);
  if (!acc) {
    return { ok: gaps.length === 0, skipped: true, gaps: gaps, requirements: [] };
  }
  if (requirements.length >= 2) {
    var hay = leaves
      .map(function (leaf) {
        return [leaf.id, leaf.title, leaf.goal, leaf.verify].join(" ");
      })
      .join(" ")
      .toLowerCase();
    requirements.forEach(function (req) {
      var toks = requirementTokens(req);
      if (!toks.length) return;
      var covered = toks.some(function (t) {
        return hay.indexOf(t) >= 0;
      });
      if (!covered) {
        gaps.push({
          type: "uncovered",
          requirement: req,
          tokens: toks.slice(0, 8),
        });
      }
    });
  }
  return {
    ok: gaps.length === 0,
    skipped: false,
    gaps: gaps,
    requirements: requirements,
  };
}

function retryableLeaves(root) {
  return flattenLeaves(root).filter(function (leaf) {
    return leaf.status === "fail" || leaf.status === "pending";
  });
}

// B5：需要重拆 / 标契约不足的叶子：占位 goal/verify，或 planner 解析失败降级。
export function contractGapLeaves(root) {
  return flattenLeaves(root).filter(function (leaf) {
    return (
      isPlaceholderText(leaf.goal) ||
      isPlaceholderText(leaf.verify) ||
      leaf.degraded === "parse-error"
    );
  });
}

// 租约 window = expiresAt - acquiredAt。字段缺失 / 非数字时返回 Infinity，
// 这样 leaseIsLegacy 会把无法判断的租约当成旧租约（宁可清掉重新拿，也不误信）。
export function leaseWindowMs(lease) {
  if (!lease || typeof lease !== "object") return 0;
  var acquiredAt = Number(lease.acquiredAt);
  var expiresAt = Number(lease.expiresAt);
  if (!Number.isFinite(acquiredAt) || !Number.isFinite(expiresAt)) return Infinity;
  return expiresAt - acquiredAt;
}

// 旧租约：window 超过 maxMs，或 window 非有限数（老格式 / 字段损坏）。
// 新版租约是短 TTL（默认 2 分钟），window 必然 <= maxLeaseTtlMs（默认 10 分钟）。
export function leaseIsLegacy(lease, maxMs) {
  if (!lease || typeof lease !== "object") return false;
  var max = Number(maxMs);
  if (!Number.isFinite(max) || max <= 0) max = DEFAULT_MAX_LEASE_TTL_MS;
  var windowMs = leaseWindowMs(lease);
  return !Number.isFinite(windowMs) || windowMs > max;
}

function positiveMs(v) {
  var n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// 单一租约仲裁：工具 execute、工具 resume、HTTP resume 都走这里。
// 无租约 / 已过期 / 旧租约 / force → 写入新租约并返回 ok:true；
// 活跃且有效的租约 → ok:false，调用方返回 409，不改任何状态。
// 返回 takeover 表示这次是否从别人（或旧版本）手里接管。
export function claimLease(run, owner, opts) {
  var o = opts && typeof opts === "object" ? opts : {};
  if (!run || typeof run !== "object" || !owner) {
    return { ok: false, takeover: false, reason: "invalid", lease: null };
  }
  var maxMs = positiveMs(o.maxMs) || DEFAULT_MAX_LEASE_TTL_MS;
  var ttlMs = positiveMs(o.ttlMs) || DEFAULT_LEASE_TTL_MS;
  // 新租约的 window 不能超过 max，否则下一次冷启动会被当成旧租约清掉。
  if (ttlMs > maxMs) ttlMs = maxMs;
  var now = Date.now();
  var current = run.lease && typeof run.lease === "object" ? run.lease : null;
  var hasOwner = !!(current && current.owner);
  var legacy = !!current && leaseIsLegacy(current, maxMs);
  var expiresAt = current ? Number(current.expiresAt) : NaN;
  var expired = !Number.isFinite(expiresAt) || expiresAt <= now;
  if (hasOwner && !legacy && !expired && !o.force) {
    return { ok: false, takeover: false, reason: "active", lease: current };
  }
  var takeover = hasOwner;
  run.lease = {
    owner: String(owner),
    acquiredAt: now,
    expiresAt: now + ttlMs,
    heartbeatAt: now,
  };
  var reason = !current ? "none" : o.force && !legacy && !expired ? "force" : legacy ? "legacy" : "expired";
  return { ok: true, takeover: takeover, reason: reason, lease: run.lease };
}

// resume 的租约仲裁（不拿租约）：活跃有效 → 拦住；过期 / 旧租约 / force → 清掉旧 lease 放行。
function arbitrateResumeLease(run, opts) {
  var o = opts && typeof opts === "object" ? opts : {};
  var maxMs = positiveMs(o.maxMs) || DEFAULT_MAX_LEASE_TTL_MS;
  var lease = run && run.lease && typeof run.lease === "object" ? run.lease : null;
  if (!lease || !lease.owner) return { blocked: false, cleared: false, lease: null, reason: "none" };
  var legacy = leaseIsLegacy(lease, maxMs);
  var expiresAt = Number(lease.expiresAt);
  var expired = !Number.isFinite(expiresAt) || expiresAt <= Date.now();
  if (!legacy && !expired && !o.force) {
    return { blocked: true, cleared: false, lease: lease, reason: "active" };
  }
  run.lease = null;
  return { blocked: false, cleared: true, lease: null, reason: legacy ? "legacy" : expired ? "expired" : "force" };
}

function releaseLease(run, owner) {
  if (run && run.lease && run.lease.owner === owner) {
    run.lease = null;
    return true;
  }
  return false;
}

function normalizeUsage(raw) {
  var u = raw && typeof raw === "object" ? raw : {};
  var byRole = u.byRole && typeof u.byRole === "object" ? u.byRole : {};
  var calls = Number(u.calls);
  return {
    calls: Number.isFinite(calls) && calls >= 0 ? calls : 0,
    byRole: byRole,
    elapsedMs: Number(u.elapsedMs) >= 0 ? Number(u.elapsedMs) : 0,
    startedAt: Number(u.startedAt) || Date.now(),
    maxRunCalls: Number(u.maxRunCalls) || 0,
  };
}

function usageByRoleText(usage) {
  var parts = [];
  var byRole = (usage && usage.byRole) || {};
  Object.keys(byRole).forEach(function (k) {
    if (byRole[k]) parts.push(k + " " + byRole[k]);
  });
  return parts.join(" · ");
}

// ===================== 工具输出 / 面板共用：指标文本（K2） =====================
// run.metrics 的 11 个键里挑 9 个展示，键名原样保留（calls / byRole /
// elapsedMs / activeMs / leafDone / leafTotal / retryRate / resumes /
// userCorrections），与 metrics.jsonl 对齐，脚本可直接 grep 对账。
// 数值口径：耗时按毫秒原值 + 人类可读后缀，retryRate 保留 3 位小数。
function fmtDurationMs(ms) {
  var n = Math.max(0, Number(ms) || 0);
  if (n < 1000) return n + "ms";
  var totalSec = Math.round(n / 1000);
  if (totalSec < 60) return totalSec + "s";
  var m = Math.floor(totalSec / 60);
  return m + "m" + (totalSec % 60) + "s";
}

function fmtRetryRate(rate) {
  var n = Number(rate);
  if (!Number.isFinite(n) || n < 0) return "0";
  return String(Math.round(n * 1000) / 1000);
}

// 工具输出格式化函数：返回模型的文本。单独导出，测试可直接调用断言
// （不启动任何子代理、不写盘）。
export function renderRunOutput(_args, value) {
  var v = value || {};
  var lines = [];
  lines.push("AutoHarness 运行 " + v.runId + " · " + (v.status || "unknown"));
  if (v.error) lines.push("错误：" + v.error);
  if (v.stack) lines.push("堆栈：\n" + v.stack);
  if (v.usage) {
    var byRole = usageByRoleText(v.usage);
    lines.push(
      "调用 " +
        (v.usage.calls || 0) +
        " / " +
        (v.usage.maxRunCalls || "?") +
        (byRole ? "（" + byRole + "）" : "") +
        (v.acceptancePassed === false ? " · 整体验收未通过" : "")
    );
  }
  // 指标行：终态 / 暂停 / error 都带 state.metrics；旧 run 没有 metrics 时省略。
  // 指标名与 run.metrics / metrics.jsonl 逐字一致，便于脚本 grep 对账。
  if (v.metrics && typeof v.metrics === "object") {
    var m = v.metrics;
    var roleParts = [];
    var mByRole = m.byRole && typeof m.byRole === "object" ? m.byRole : {};
    Object.keys(mByRole).forEach(function (k) {
      if (mByRole[k]) roleParts.push(k + " " + mByRole[k]);
    });
    var elapsedMs = Math.max(0, Number(m.elapsedMs) || 0);
    var activeMs = Math.max(0, Number(m.activeMs) || 0);
    lines.push(
      "指标：calls " +
        (Math.max(0, Number(m.calls) || 0)) +
        " · byRole " +
        (roleParts.length ? roleParts.join(" / ") : "—") +
        " · elapsedMs " +
        elapsedMs +
        "ms（" +
        fmtDurationMs(elapsedMs) +
        "）" +
        " · activeMs " +
        activeMs +
        "ms（" +
        fmtDurationMs(activeMs) +
        "）" +
        " · leafDone " +
        (Math.max(0, Number(m.leafDone) || 0)) +
        "/leafTotal " +
        (Math.max(0, Number(m.leafTotal) || 0)) +
        " · retryRate " +
        fmtRetryRate(m.retryRate) +
        " · resumes " +
        (Math.max(0, Number(m.resumes) || 0)) +
        " · userCorrections " +
        (Math.max(0, Number(m.userCorrections) || 0))
    );
  }
  if (v.warningCount) lines.push("告警：" + v.warningCount + " 条（详见 state.warnings）");
  // P1-B：重规划计数 + 最近原因（与面板 / state.revisions 同源）。
  var revisionCount = Array.isArray(v.revisions)
    ? v.revisions.length
    : Number(v.revisionCount) || 0;
  if (revisionCount || v.replans) {
    var replanLine = "重规划：已重规划 " + revisionCount + " 次";
    if (v.replans && v.replans.checks != null) replanLine += "（检查 " + v.replans.checks + " 次）";
    if (v.replans && v.replans.maxReplans != null) replanLine += " · 上限 " + v.replans.maxReplans;
    var lastReason =
      (Array.isArray(v.revisions) && v.revisions.length
        ? v.revisions[v.revisions.length - 1].reason
        : "") ||
      (v.replans && v.replans.lastReason) ||
      "";
    if (lastReason) replanLine += " · 最近原因：" + lastReason;
    if (v.replanExhausted) replanLine += " · 重规划超限（本轮最多 partial）";
    lines.push(replanLine);
  }
  if (v.planningFailed) {
    lines.push(
      "规划终止：" +
        (v.planningFailed.reason || "parse-error") +
        "（连续 " +
        (v.planningFailed.attempts || PLAN_PARSE_MAX_ATTEMPTS) +
        " 次不可解析，未执行任何叶子）"
    );
  }
  // P3：计划质量分数 + 四维 + 主要缺口（工具输出与 state.planQuality 同源）。
  if (v.planQuality && typeof v.planQuality === "object") {
    var pq = v.planQuality;
    var pqDims = pq.dimensions && typeof pq.dimensions === "object" ? pq.dimensions : {};
    var pqLine =
      "计划质量：" +
      (pq.score != null ? pq.score : "?") +
      " / 阈值 " +
      (pq.threshold != null ? pq.threshold : v.planQualityThreshold != null ? v.planQualityThreshold : "?") +
      "（coverage " +
      (pqDims.coverage != null ? pqDims.coverage : "?") +
      " · granularity " +
      (pqDims.granularity != null ? pqDims.granularity : "?") +
      " · dependency " +
      (pqDims.dependency != null ? pqDims.dependency : "?") +
      " · verifiability " +
      (pqDims.verifiability != null ? pqDims.verifiability : "?") +
      "）";
    if (pq.enforced === false) pqLine += " · 未启用门禁（交付物不足 2 条）";
    if (pq.qualityGap) pqLine += " · 质量不足（本轮未执行低质量叶子）";
    lines.push(pqLine);
    if (Array.isArray(pq.gaps) && pq.gaps.length) {
      lines.push(
        "主要缺口：" +
          pq.gaps
            .slice(0, 3)
            .map(function (gap) {
              return (gap.dimension || "?") + "：" + (gap.detail || gap.type || "");
            })
            .join("；")
      );
    }
  }
  if ((v.phases || []).length) {
    lines.push("阶段：");
    v.phases.forEach(function (p) {
      lines.push("  [" + p.id + "] " + p.title + " → " + p.status);
      (p.increments || []).forEach(function (x) {
        lines.push("    · " + x.id + " " + x.goal + " → " + x.status);
      });
    });
  } else {
    (v.plan || []).forEach(function (p) {
      lines.push("· " + p.id + " " + p.goal);
    });
  }
  (v.steps || []).forEach(function (s) {
    lines.push("[" + s.agent + "] " + s.label + " → " + s.status + (s.detail ? "：" + s.detail : ""));
  });
  // B3 / B4：当前生效预算与成本除数（工具输出与面板同源，便于对账）。
  if (v.budget) {
    var budgetLine =
      "预算：calls " +
      v.budget.maxCalls +
      " · depth " +
      v.budget.maxDepth +
      " · planBudget " +
      v.budget.planBudget +
      " · maxLeaves " +
      v.budget.maxLeaves;
    if (v.finalLeafCap != null) budgetLine += " · 最终上限 " + v.finalLeafCap;
    if (v.dynamicLeafCap != null) budgetLine += " · 实测上限 " + v.dynamicLeafCap;
    if (v.costModel && v.costModel.divisor != null) {
      budgetLine += " · 成本除数 " + v.costModel.divisor + "（" + (v.costModel.divisorSource || "default") + "）";
    }
    lines.push(budgetLine);
  }
  return [{ type: "text", text: lines.join("\n") }];
}

// 面板/列表展示用：把当前叶子的展示 id（面板视图里的 <id>-A1）反查出来。
function displayCurrentId(run) {
  var current = run && run.current;
  if (!current) return null;
  var phases = (run && run.phases) || [];
  for (var i = 0; i < phases.length; i++) {
    var items = phases[i].increments || [];
    for (var j = 0; j < items.length; j++) {
      if (items[j].nodeId === current) return items[j].id;
    }
  }
  return current;
}

// 规划结束后按「剩余调用预算 / 每叶成本除数」算最终叶子上限。
// planTree 传入的 maxLeaves 只是规划期粗上限；最终以这里为准（只放宽/收紧标记，不丢叶子）。
// divisor 来自成本模型（B4）：clamp(ewmaCallsPerLeaf, 2, 8)，新 run 从 2 起步。
function applyFinalLeafCap(root, planCalls, maxCalls, divisor) {
  var d = clampCostDivisor(divisor);
  var cap = resolveLeafCap(maxCalls, planCalls, d);
  var leaves = flattenLeaves(root);
  var over = [];
  leaves.forEach(function (leaf, i) {
    if (i + 1 > cap) {
      if (leaf.status !== "done") {
        leaf.overCap = true;
        leaf.status = "pending";
        over.push(leaf);
      }
    } else if (leaf.overCap) {
      leaf.overCap = false;
    }
  });
  return { cap: cap, divisor: d, over: over };
}

export function apply(ctx, config) {
  // 工具调用超时：默认 8 小时，插件 config / 配置文件 / 环境变量均可覆盖。
  var toolTimeoutMs = resolveToolTimeoutMs(config, process.env);
  // run 级成本硬上限（跨 resume 累计）、自动续跑轮数与执行租约 TTL。
  var maxRunCalls = resolveMaxRunCalls(config, process.env);
  var autoResumeMaxRounds = resolveAutoResumeMaxRounds(config, process.env);
  // P1-B：执行中迭代重规划次数上限（每个叶子结束后做 replan checkpoint）。
  var maxReplans = resolveMaxReplans(config, process.env);
  // P3：计划质量阈值（默认 0.6）；低于阈值在 maxReplans 预算内触发重拆。
  var planQualityThreshold = resolvePlanQualityThreshold(config, process.env);
  var leaseTtlMs = resolveLeaseTtlMs(config, process.env);
  // B3：单次执行预算（calls / depth / 规划预算 / 叶子上限）全部可配置并钳制；
  // 工具、/state、列表路由与面板都从这里取「当前生效值」。
  var budgetLimits = resolveBudgetLimits(config, process.env);
  // max 至少要能容下当前 TTL，否则新租约会被自己的旧租约判定误伤。
  var leaseMaxTtlMs = Math.max(resolveMaxLeaseTtlMs(config, process.env), leaseTtlMs);
  var leaseHeartbeatMs = resolveLeaseHeartbeatMs(config, process.env);
  // 只在冷启动时从磁盘加载并标记中断：热重载时 store 已存在，
  // 不能把还在跑的 run 误标成 interrupted。
  if (!globalThis[STORE_KEY]) loadRuns(leaseMaxTtlMs);

  // 追踪活跃 agent：面板「新建任务」提交时，把一条用户消息注入当前会话，
  // 由 agent 自己调用 autoharness_run（工具必须拿到 exec.agent 才能起子代理）。
  var agentState = { current: null, live: new Map() };
  function topLevel(agent) {
    try {
      var h = agent && agent.session && (agent.session.header || agent.session.meta);
      return !!h && !h.parentSession;
    } catch (e) {
      return false;
    }
  }
  if (typeof ctx.on === "function") {
    ctx.on("agent/created", function (payload) {
      var a = payload && payload.agent;
      if (!a) return;
      agentState.live.set(a.id, a);
      if (topLevel(a) || !agentState.current) agentState.current = a;
    });
    ctx.on("agent/disposed", function (payload) {
      var a = payload && payload.agent;
      if (!a) return;
      agentState.live.delete(a.id);
      if (agentState.current === a) agentState.current = null;
    });
    ctx.on("agent/status", function (payload) {
      var a = payload && payload.agent;
      if (a && payload.status === "running" && (topLevel(a) || !agentState.current)) agentState.current = a;
    });
  }
  // 插件热重载时，会话 agent 已经存在，不会再有 agent/created：从注册表补种
  function registryAgents() {
    try {
      var reg = typeof ctx.get === "function" ? ctx.get("agents") : null;
      if (reg && typeof reg.list === "function") return reg.list();
    } catch (e) {
      /* 注册表不可用则退化为事件追踪 */
    }
    return [];
  }
  function currentAgent() {
    if (agentState.current) return agentState.current;
    var list = registryAgents();
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (a && topLevel(a)) { agentState.current = a; return a; }
    }
    if (list.length) { agentState.current = list[0]; return list[0]; }
    return null;
  }

  var webServer = ctx.get("webServer");
  if (webServer && typeof webServer.register === "function") {
    try {
      webServer.register({
        kind: "exact",
        path: "/autoharness/api/state",
        handler: function (req, res) {
          var s = store();
          var url = new URL(req.url || "/", "http://dsh.internal");
          var runId = url.searchParams.get("run") || s.lastRunId;
          if (!runId) return json(res, 200, { status: "idle" });
          var state = s.runs.get(runId);
          if (!state) return json(res, 404, { error: "run not found" });
          json(res, 200, state);
        },
      });
    } catch (e) {
      /* 已注册（旧实例残留），忽略 */
    }
    function runsHandler(_req, res) {
      var s = store();
      var list = Array.from(s.runs.values())
        .sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); })
        .map(function (x) {
          // 列表页的叶子进度：plan 是叶子扁平视图（syncPlanState 写入），
          // done / fail 按叶子状态算；百分比按已完成叶子算，没有叶子时为 0。
          var leaves = x.plan || [];
          var leafTotal = leaves.length;
          var leafDone = leaves.filter(function (leaf) { return leaf.status === "done"; }).length;
          var leafFail = leaves.filter(function (leaf) { return leaf.status === "fail"; }).length;
          var durationMs = Math.max(0, (x.updatedAt || x.createdAt || 0) - (x.createdAt || 0));
          var usage = x.usage || null;
          return {
            runId: x.runId,
            task: x.task,
            type: x.type,
            status: x.status,
            phase: x.phase,
            createdAt: x.createdAt,
            updatedAt: x.updatedAt || null,
            current: x.current || null,
            currentDisplay: displayCurrentId(x),
            planCount: leafTotal,
            stepCount: (x.steps || []).length,
            warningCount: (x.warnings || []).length,
            leafTotal: leafTotal,
            leafDone: leafDone,
            leafFail: leafFail,
            leafPercent: leafTotal ? Math.round((leafDone / leafTotal) * 100) : 0,
            durationMs: durationMs,
            usage: usage,
            // 终态 run 的指标（run.metrics）；运行中为 null，列表页据此决定是否渲染指标行。
            metrics: x.metrics || null,
            calls: usage ? usage.calls || 0 : 0,
            maxRunCalls: (usage && usage.maxRunCalls) || maxRunCalls,
            // B3 / B4：当前生效预算与成本模型（列表面板显示除数来源）。
            budget: x.budget || null,
            costModel: x.costModel || null,
            finalLeafCap: x.finalLeafCap != null ? x.finalLeafCap : null,
            dynamicLeafCap: x.dynamicLeafCap != null ? x.dynamicLeafCap : null,
            // P1-B：重规划计数与最近原因（列表页显示「已重规划 N 次」）。
            replanCount: (x.revisions || []).length,
            replanChecks: x.replans ? Number(x.replans.checks) || 0 : 0,
            replanMax: x.replans && x.replans.maxReplans != null ? x.replans.maxReplans : maxReplans,
            lastReplanReason:
              (x.revisions && x.revisions.length
                ? x.revisions[x.revisions.length - 1].reason
                : "") ||
              (x.replans && x.replans.lastReason) ||
              null,
            planningFailed: x.planningFailed || null,
          };
        });
      json(res, 200, { runs: list });
    }
    // v1 保留兼容：本进程里可能已被旧实例注册，无法替换
    try {
      webServer.register({ kind: "exact", path: "/autoharness/api/v1/runs", handler: runsHandler });
    } catch (e) {
      /* 已注册，忽略 */
    }
    // v2：effect 注册，插件热重载后能加载新的列表字段
    if (typeof ctx.effect === "function") {
      ctx.effect(function () {
        return webServer.register({ kind: "exact", path: "/autoharness/api/v2/runs", handler: runsHandler });
      });
    } else {
      try {
        webServer.register({ kind: "exact", path: "/autoharness/api/v2/runs", handler: runsHandler });
      } catch (e) {
        /* 已注册，忽略 */
      }
    }
    try {
      webServer.register({
        kind: "exact",
        path: "/autoharness/api/delete",
        handler: function (req, res) {
          if (req.method !== "POST") {
            res.writeHead(405, { Allow: "POST" });
            res.end();
            return;
          }
          var body = "";
          req.on("data", function (c) { body += c; });
          req.on("end", function () {
            try {
              var d = JSON.parse(body || "{}");
              var s = store();
              var ok = s.runs.delete(d.runId);
              if (ok && s.lastRunId === d.runId) {
                var ids = Array.from(s.runs.keys());
                s.lastRunId = ids.length ? ids[ids.length - 1] : null;
              }
              saveRuns();
              json(res, 200, { deleted: ok, runId: d.runId });
            } catch (e) {
              json(res, 400, { error: errText(e) });
            }
          });
        },
      });
    } catch (e) {
      /* 已注册，忽略 */
    }
    function startHandler(req, res) {
      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST" });
        res.end();
        return;
      }
      var body = "";
      req.on("data", function (c) { body += c; });
      req.on("end", function () {
        try {
          var d = JSON.parse(body || "{}");
          // /start 与 /start v2 共用：template / vars 在这里做纯展开，再走原有注入流程。
          // 未知模板 / 缺变量返回 400 并列出全部合法模板 id；其它模板加载错误仍按 500。
          var resolved;
          try {
            resolved = resolveTaskParams(d);
          } catch (e) {
            if (
              e instanceof TemplateError &&
              (e.code === "UNKNOWN_TEMPLATE" || e.code === "MISSING_VARIABLE")
            ) {
              return json(res, 400, { error: e.message, validTemplateIds: TEMPLATE_IDS.slice() });
            }
            throw e;
          }
          var task = String(resolved.task || "").trim();
          if (!task) return json(res, 400, { error: "task 不能为空（也可以传 template 使用模板默认任务）" });
          var list = registryAgents();
          var agent = currentAgent();
          if (d.dryRun) {
            return json(res, 200, {
              ok: true,
              dryRun: true,
              agents: list.length,
              agentId: agent ? agent.id : null,
              task: task,
              type: resolved.type || null,
              acceptance: resolved.acceptanceText || null,
              cwd: resolved.cwd || null,
              template: resolved.template ? resolved.template.id : null,
            });
          }
          if (!agent || typeof agent.followup !== "function") {
            return json(res, 409, { error: "没有活跃会话：请先在对话里发一条消息，再从面板提交", agents: list.length });
          }
          var lines = ["用 AutoHarness 跑这个任务：", task, ""];
          if (resolved.template) lines.push("模板：" + resolved.template.id + "（v" + resolved.template.version + "）");
          if (resolved.type) lines.push("类型：" + resolved.type);
          if (resolved.acceptanceText) lines.push("验收标准：", String(resolved.acceptanceText));
          if (resolved.cwd) lines.push("工作目录：" + resolved.cwd);
          lines.push("", "请直接调用 autoharness_run 工具执行，不要先追问。");
          agent.followup({
            id: randomUUID(),
            role: "user",
            content: [{ type: "text", text: lines.join("\n") }],
            source: { kind: "user" },
          });
          json(res, 200, { submitted: true, agentId: agent.id, at: Date.now(), task: task });
        } catch (e) {
          json(res, 500, { error: errText(e) });
        }
      });
    }
    // v1 保留兼容：本进程里可能已被旧实例注册，无法替换
    // /start 解析 template / vars（startHandler 内纯展开）后进入原有注入流程。
    try {
      webServer.register({ kind: "exact", path: "/autoharness/api/start", handler: startHandler });
    } catch (e) {
      /* 已注册，忽略 */
    }
    // v2：用 ctx.effect 注册，插件卸载时自动注销，热重载后能加载新 handler
    // /start v2 复用 startHandler 的 template / vars 解析，与 v1、工具保持同一份展开结果。
    if (typeof ctx.effect === "function") {
      ctx.effect(function () {
        return webServer.register({ kind: "exact", path: "/autoharness/api/v2/start", handler: startHandler });
      });
    } else {
      try {
        webServer.register({ kind: "exact", path: "/autoharness/api/v2/start", handler: startHandler });
      } catch (e) {
        /* 已注册，忽略 */
      }
    }

    // 暂停 / 继续：都是 POST + {runId}。用 ctx.effect 注册，热重载后能替换 handler。
    function readJsonBody(req, cb) {
      var raw = "";
      req.on("data", function (c) { raw += c; });
      req.on("end", function () {
        try {
          cb(null, JSON.parse(raw || "{}"));
        } catch (e) {
          cb(e);
        }
      });
    }
    function registerEffectRoute(routePath, handler) {
      if (typeof ctx.effect === "function") {
        ctx.effect(function () {
          return webServer.register({ kind: "exact", path: routePath, handler: handler });
        });
        return;
      }
      try {
        webServer.register({ kind: "exact", path: routePath, handler: handler });
      } catch (e) {
        /* 已注册，忽略 */
      }
    }

    // 模板目录 / 实例化入口（纯本地，0 次子代理调用）：
    // - GET 无 template 参数 → 返回 6 个内置模板的裸数组（面板下拉直接用）；
    // - GET ?template=<id> 或 POST {template, vars?, task?, type?, acceptance?, cwd?}
    //   → 走与工具 / /start 同一份 instantiate 展开；
    // - 未知模板 / 缺变量 → 400，body 同时带 validTemplateIds（6 个合法 id）。
    function templateRouteError(res, e) {
      if (
        e instanceof TemplateError &&
        (e.code === "UNKNOWN_TEMPLATE" || e.code === "MISSING_VARIABLE")
      ) {
        var body = {
          error: e.message,
          templateId: e.templateId,
          validTemplateIds: TEMPLATE_IDS.slice(),
        };
        if (Array.isArray(e.missingVariables) && e.missingVariables.length) {
          body.missingVariables = e.missingVariables.slice();
        }
        return json(res, 400, body);
      }
      return json(res, 500, { error: errText(e) });
    }
    function instantiateFromParams(params) {
      var p = params && typeof params === "object" ? params : {};
      var id = typeof p.template === "string" ? p.template.trim() : "";
      if (!id) return null;
      var vars = p.vars;
      if (typeof vars === "string") {
        try {
          vars = JSON.parse(vars);
        } catch (e) {
          return { error: "vars 必须是 JSON 对象或 JSON 字符串" };
        }
      }
      return {
        instance: instantiate(id, vars, {
          task: p.task,
          type: p.type,
          acceptance: p.acceptance,
          cwd: p.cwd,
        }),
      };
    }
    function templatesHandler(req, res) {
      var method = String(req.method || "GET").toUpperCase();
      var url = new URL(req.url || "/", "http://dsh.internal");
      if (method === "GET") {
        var wanted = (url.searchParams.get("template") || "").trim();
        if (!wanted) return json(res, 200, listTemplates());
        var params = {
          template: wanted,
          vars: url.searchParams.get("vars") || undefined,
          task: url.searchParams.get("task") || undefined,
          type: url.searchParams.get("type") || undefined,
          acceptance: url.searchParams.get("acceptance") || undefined,
          cwd: url.searchParams.get("cwd") || undefined,
        };
        try {
          var out = instantiateFromParams(params);
          if (out && out.error) return json(res, 400, { error: out.error, validTemplateIds: TEMPLATE_IDS.slice() });
          return json(res, 200, out.instance);
        } catch (e) {
          return templateRouteError(res, e);
        }
      }
      if (method === "POST") {
        readJsonBody(req, function (err, d) {
          if (err) {
            return json(res, 400, { error: "invalid JSON body", validTemplateIds: TEMPLATE_IDS.slice() });
          }
          var id = d && typeof d.template === "string" ? d.template.trim() : "";
          if (!id) {
            return json(res, 400, { error: "template 不能为空", validTemplateIds: TEMPLATE_IDS.slice() });
          }
          try {
            var out = instantiateFromParams(d);
            if (out && out.error) return json(res, 400, { error: out.error, validTemplateIds: TEMPLATE_IDS.slice() });
            json(res, 200, out.instance);
          } catch (e) {
            templateRouteError(res, e);
          }
        });
        return;
      }
      res.writeHead(405, { Allow: "GET, POST" });
      res.end();
    }
    function pauseHandler(req, res) {
      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST" });
        res.end();
        return;
      }
      readJsonBody(req, function (err, d) {
        if (err) return json(res, 400, { error: "invalid JSON body" });
        var runId = d && typeof d.runId === "string" ? d.runId.trim() : "";
        if (!runId) return json(res, 400, { error: "runId 不能为空" });
        var run = store().runs.get(runId);
        if (!run) return json(res, 404, { error: "run not found" });
        run.pauseRequested = true;
        run.pauseRequestedAt = Date.now();
        run.updatedAt = run.pauseRequestedAt;
        // 没有活动执行循环的 run 不用等叶子边界，直接进入 paused。
        var active =
          run.status === "planning" || run.status === "executing" || run.status === "running";
        if (!active) {
          run.status = "paused";
          run.phase = "paused";
          run.current = null;
        }
        saveRuns();
        json(res, 200, { paused: true, runId: runId, immediate: !active });
      });
    }
    function resumeHandler(req, res) {
      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST" });
        res.end();
        return;
      }
      readJsonBody(req, function (err, body) {
        if (err) return json(res, 400, { error: "invalid JSON body" });
        var runId = body && typeof body.runId === "string" ? body.runId.trim() : "";
        if (!runId) return json(res, 400, { error: "runId 不能为空" });
        var run = store().runs.get(runId);
        if (!run) return json(res, 404, { error: "run not found" });
        // 执行租约：与工具 resume 共用同一仲裁。活跃有效租约 → 409；
        // 过期 / 旧租约 / body.force → 清掉旧 lease 后放行。
        var force = !!(body && body.force);
        var leaseArb = arbitrateResumeLease(run, { maxMs: leaseMaxTtlMs, force: force });
        if (leaseArb.blocked) {
          return json(res, 409, {
            error: "run 正在执行中（lease 未过期），不能重复 resume",
            runId: runId,
            lease: { owner: run.lease.owner, expiresAt: run.lease.expiresAt },
          });
        }
        if (leaseArb.cleared) saveRuns();
        var agent = currentAgent();
        if (!agent || typeof agent.followup !== "function") {
          return json(res, 409, {
            error: "没有活跃会话：请先在对话里发一条消息，再从面板继续",
          });
        }
        // 暂停期间不计入 activeMs：resume 时把 pauseRequestedAt → now 这段累计起来。
        if (run.status === "paused" || run.pauseRequested) accumulatePausedMs(run);
        run.pauseRequested = false;
        run.pauseRequestedAt = null;
        run.resumeRequestedAt = Date.now();
        saveRuns();
        var text =
          "请用 AutoHarness 续跑任务 runId：" +
          runId +
          '。直接调用 autoharness_run 工具并传 resume="' +
          runId +
          '"' +
          (force ? " 和 force=true" : "") +
          (run.cwd ? ' 和 cwd="' + run.cwd + '"' : "") +
          "，从中断处继续，不要先追问。" +
          (run.cwd ? "\n工作目录：" + run.cwd : "");
        agent.followup({
          id: randomUUID(),
          role: "user",
          content: [{ type: "text", text: text }],
          source: { kind: "user" },
        });
        json(res, 200, { submitted: true, runId: runId, agentId: agent.id });
      });
    }
    registerEffectRoute("/autoharness/api/templates", templatesHandler);
    registerEffectRoute("/autoharness/api/pause", pauseHandler);
    registerEffectRoute("/autoharness/api/resume", resumeHandler);
  }

  ctx.tools.register({
    name: "autoharness_run",
    description:
      "用 AutoHarness 真实执行一个任务：planner 递归拆解到每个叶子都能独立执行 + 验证，executor 逐个实现，verifier 独立验证。返回 runId、计划树与每步结果。适合需要多轮迭代、需要验证的复杂任务。可用 template（内置任务模板 id：code-feature / code-test / docs / data-report / research-brief / design-review）+ vars 复用任务与验收的形状；显式 task / type / acceptance / cwd 覆盖模板默认值。",
    parameters: {
      type: "object",
      properties: {
        task: { type: "string", description: "任务描述" },
        type: { type: "string", description: "任务类型：code/doc/research/data/design/manual" },
        acceptance: { type: "string", description: "验收标准，一行一条（可选）" },
        cwd: { type: "string", description: "子代理的工作目录（绝对路径，可选；不填则用当前会话目录）" },
        resume: { type: "string", description: "续跑：已有 runId。会跳过已完成的阶段/增量，从未完成处继续（可选）" },
        template: {
          type: "string",
          description:
            "任务模板 id（可选）：" +
            TEMPLATE_IDS.join(" / ") +
            "。与 vars 一起做纯本地展开，展开结果进入原有执行流程。",
        },
        vars: {
          type: "object",
          description:
            "模板变量（可选）：做 {{name}} 文本替换；同名字段（task / type / acceptance / cwd）也覆盖模板默认值。",
          additionalProperties: true,
        },
        // 强制接管租约：仅当确知上一个执行者已死/需要人工解卡时传 true；
        // 工具 resume 与 /autoharness/api/resume 使用同一仲裁。
        force: { type: "boolean" }
      },
      required: [],
      anyOf: [{ required: ["task"] }, { required: ["resume"] }, { required: ["template"] }],
    },
    timeoutMs: toolTimeoutMs,
    output: {
      schema: {
        type: "object",
        properties: {
          runId: { type: "string" },
          status: { type: "string" },
          phases: { type: "array", items: { type: "object" } },
          plan: { type: "array", items: { type: "object" } },
          steps: { type: "array", items: { type: "object" } },
          warningCount: { type: "number" },
          usage: { type: "object" },
          metrics: { type: "object" },
          budget: { type: "object" },
          costModel: { type: "object" },
          finalLeafCap: { type: "number" },
          dynamicLeafCap: { type: "number" },
          acceptancePassed: { type: "boolean" },
          error: { type: "string" },
          stack: { type: "string" },
          contractGap: { type: "object" },
          deliverableGate: { type: "object" },
          planQuality: { type: "object" },
          planQualityThreshold: { type: "number" },
          planningFailed: { type: "object" },
          replans: { type: "object" },
          revisions: { type: "array", items: { type: "object" } },
          revisionCount: { type: "number" },
          replanExhausted: { type: "boolean" },
        },
        required: ["runId"],
      },
      // P7 工具输出格式化：renderRunOutput 展示 calls / byRole / elapsedMs /
      // activeMs / leafDone / leafTotal / retryRate / resumes / userCorrections，
      // 与面板指标行、run.metrics / metrics.jsonl 同口径。
      render: renderRunOutput,
    },
    async execute(args, exec) {
      try {
        return toLosslessJson(await this.executeImpl(args, exec));
      } catch (e) {
        return toLosslessJson({ runId: "", error: String((e && e.message) || e) });
      }
    },
    async executeImpl(args, exec) {
      var s = store();
      // P3：阈值在本轮开始时重新解析（env 改动无需重新 apply；config / 配置文件优先级不变）。
      var runPlanQualityThreshold = resolvePlanQualityThreshold(config, process.env);
      var resumeId = typeof args.resume === "string" && args.resume.trim() ? args.resume.trim() : null;
      // P3：新 run 先把 template / vars 纯展开成 task / type / acceptance / cwd，再进入原有执行流程；
      // 未知模板抛 TemplateError（消息内含全部合法 id）。resume 沿用已存的任务，不重复展开。
      var resolved = resumeId ? null : resolveTaskParams(args);
      var state;
      if (resumeId) {
        state = s.runs.get(resumeId);
        if (!state) {
          return { runId: resumeId, status: "error", error: "run not found: " + resumeId };
        }
        // 幂等续跑：与 HTTP resume 共用同一仲裁。活跃有效租约 → 409，不改任何状态；
        // 过期 / 旧租约 / force=true → 清掉旧 lease 后放行。
        var forceResume = args.force === true;
        var leaseArb = arbitrateResumeLease(state, { maxMs: leaseMaxTtlMs, force: forceResume });
        if (leaseArb.blocked) {
          return {
            runId: resumeId,
            status: "busy",
            busy: true,
            httpStatus: 409,
            error: "run 正在执行中（lease 未过期），不能重复 resume",
            lease: { owner: state.lease.owner, expiresAt: state.lease.expiresAt },
          };
        }
        if (leaseArb.cleared) saveRuns();
        // 暂停期间不计入 activeMs（HTTP resume 已累计过一次；这里兜住工具直接 resume 的情况）。
        if (state.pauseRequestedAt) accumulatePausedMs(state);
        state.status = "executing";
        state.phase = "executing";
        state.error = null;
        state.pauseRequested = false;
        state.pauseRequestedAt = null;
        s.lastRunId = state.runId;
        state.steps = state.steps || [];
        state.phases = state.phases || [];
        state.plan = state.plan || [];
        state.warnings = state.warnings || [];
        // 指标账本跨 resume 保留：resume 次数、人工修正、暂停时长、每叶子尝试次数。
        state.resumes = Number(state.resumes) || 0;
        state.manualResumes = Number(state.manualResumes) || 0;
        state.contractEdits = Number(state.contractEdits) || 0;
        state.pausedMs = Number(state.pausedMs) || 0;
        state.finishedAt = null;
        state.leafAttempts =
          state.leafAttempts && typeof state.leafAttempts === "object" ? state.leafAttempts : {};
        // 成本账本跨 resume 累计，不重置。
        state.usage = normalizeUsage(state.usage);
        state.usage.maxRunCalls = maxRunCalls;
        // B3：resume 用当前生效预算（配置可能已改），并透出到工具/路由/面板。
        state.budget = {
          maxCalls: budgetLimits.maxCalls,
          maxDepth: budgetLimits.maxDepth,
          planBudget: budgetLimits.planBudget,
          maxLeaves: budgetLimits.maxLeaves,
          sources: budgetLimits.sources,
        };
        // B4：成本模型按 run 落库；resume 沿用上一段的 EWMA（不跨 run 复用）。
        state.costModel = normalizeCostModel(state.costModel);
        state.autoResume = {
          rounds: 0,
          maxRounds: autoResumeMaxRounds,
          totalRounds: (state.autoResume && Number(state.autoResume.totalRounds)) || 0,
        };
        // P1-B：重规划账本跨 resume 保留（revisions 只追加、不清空），但本段 checkpoint
        // 次数重置 —— resume 是新一轮预算，死循环风险由 maxReplans / maxRunCalls 双重约束。
        var prevReplans = state.replans && typeof state.replans === "object" ? state.replans : {};
        state.replans = {
          count: 0,
          checks: 0,
          idleKeeps: 0,
          maxReplans: maxReplans,
          total: Number(prevReplans.total) || 0,
          lastReason: prevReplans.lastReason || "",
          lastAction: prevReplans.lastAction || "",
          at: prevReplans.at || null,
        };
        state.revisions = Array.isArray(state.revisions) ? state.revisions : [];
        state.replanAddedIds = Array.isArray(state.replanAddedIds) ? state.replanAddedIds : [];
        state.leafDigest =
          state.leafDigest && typeof state.leafDigest === "object" ? state.leafDigest : {};
        state.adaptSplits = Number(state.adaptSplits) || 0;
        state.replanExhausted = false;
        // 上次在 planning 中途中断（planTree 还没返回）：半棵树不完整，
        // 丢掉半成品重新规划，避免把未拆完的分支误当叶子执行。
        // P1-A：planner 输出连续不可解析导致的「规划终止」也在这里清掉，resume 重新规划。
        if (state.tree && state.planningComplete === false) {
          state.tree = null;
          state.phases = [];
          state.plan = [];
          state.contractGap = null;
          state.planningFailed = null;
          state.deliverableGate = null;
          state.planQuality = null;
        }
      } else {
        state = {
          runId: "run-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5),
          task: resolved.task,
          type: resolved.type || "code",
          acceptance: resolved.acceptanceText || "",
          status: "planning",
          phase: "planning",
          plan: [],
          phases: [],
          steps: [],
          current: null,
          tree: null,
          planningComplete: false,
          pauseRequested: false,
          pauseRequestedAt: null,
          warnings: [],
          usage: {
            calls: 0,
            byRole: {},
            elapsedMs: 0,
            startedAt: Date.now(),
            maxRunCalls: maxRunCalls,
          },
          autoResume: { rounds: 0, maxRounds: autoResumeMaxRounds, totalRounds: 0 },
          // P1-B：重规划账本（revisions 只追加；replans 是计数/上限/最近原因）。
          replans: {
            count: 0,
            checks: 0,
            idleKeeps: 0,
            maxReplans: maxReplans,
            total: 0,
            lastReason: "",
            lastAction: "",
            at: null,
          },
          revisions: [],
          replanAddedIds: [],
          leafDigest: {},
          adaptSplits: 0,
          replanExhausted: false,
          planningFailed: null,
          // P2：交付物拆分校验账本（检查结果 / 清单 / 重试次数 / 是否已拆成功）。
          deliverableGate: null,
          // P3：计划质量账本（score / dimensions / gaps / 阈值 / 重拆次数 / 是否质量不足）。
          planQuality: null,
          // B3 / B4：生效预算与成本模型随 run 落库，面板据此显示当前值与除数来源。
          budget: {
            maxCalls: budgetLimits.maxCalls,
            maxDepth: budgetLimits.maxDepth,
            planBudget: budgetLimits.planBudget,
            maxLeaves: budgetLimits.maxLeaves,
            sources: budgetLimits.sources,
          },
          costModel: createCostModel(),
          // K2 指标账本（终态时由 settleRunMetrics 汇总成 run.metrics）。
          resumes: 0,
          manualResumes: 0,
          contractEdits: 0,
          pausedMs: 0,
          leafAttempts: {},
          createdAt: Date.now(),
        };
        // 模板元数据随 run 落库，便于按「模板 + 版本」聚合（与展开后的 task/acceptance 分开存）。
        if (resolved.template) state.template = { id: resolved.template.id, version: resolved.template.version };
        s.runs.set(state.runId, state);
        s.lastRunId = state.runId;
      }

      var subagents = ctx.get("subagents");
      var parent = exec.agent;
      if (!subagents || typeof subagents.startActivation !== "function") {
        state.status = "error";
        state.error = "subagents service unavailable";
        return { runId: state.runId, error: state.error };
      }
      if (!parent) {
        state.status = "error";
        state.error = "no agent context (exec.agent missing)";
        return { runId: state.runId, error: state.error };
      }

      // 执行租约：拿不到说明另一个执行者正在跑同一个 run。
      // 与工具 / HTTP 的 resume 仲裁共用同一判定：活跃有效 → 拒绝；过期 / 旧租约 / force → 接管。
      var leaseToken = "exec-" + randomUUID();
      var leaseClaim = claimLease(state, leaseToken, {
        ttlMs: leaseTtlMs,
        maxMs: leaseMaxTtlMs,
        force: forceResume === true,
      });
      if (!leaseClaim.ok) {
        return {
          runId: state.runId,
          status: "busy",
          busy: true,
          httpStatus: 409,
          error: "run 正在执行中（lease 未过期），不能重复执行",
          lease: state.lease ? { owner: state.lease.owner, expiresAt: state.lease.expiresAt } : null,
        };
      }
      var usageSegmentStart = Date.now();
      // 只有真正拿到执行租约的 resume 才计数：并发被 409 挡下的那次不算人工修正。
      if (resumeId) {
        state.resumes = (Number(state.resumes) || 0) + 1;
        state.manualResumes = (Number(state.manualResumes) || 0) + 1;
      }
      var usageClosed = false;
      function closeUsage() {
        if (usageClosed) return;
        usageClosed = true;
        state.usage.elapsedMs =
          (Number(state.usage.elapsedMs) || 0) + Math.max(0, Date.now() - usageSegmentStart);
      }
      function renewLease() {
        if (state.lease && state.lease.owner === leaseToken) {
          var now = Date.now();
          state.lease.expiresAt = now + leaseTtlMs;
          state.lease.heartbeatAt = now;
        }
      }
      // 心跳续租：持有租约期间按 leaseHeartbeatMs 刷新 expiresAt 与 heartbeatAt。
      // 进程崩溃后心跳停止，租约在一个 TTL 内过期，别的执行者可以接管。
      var leaseHeartbeatTimer = setInterval(function () {
        renewLease();
      }, leaseHeartbeatMs);
      if (leaseHeartbeatTimer && typeof leaseHeartbeatTimer.unref === "function") {
        leaseHeartbeatTimer.unref();
      }

      var counter = 0;
      var budget = 0;
      var taskCwd = typeof args.cwd === "string" && args.cwd.trim() ? args.cwd.trim() : (state.cwd || undefined);
      if (taskCwd && !state.cwd) state.cwd = taskCwd;
      async function spawn(role, prompt) {
        if (budget >= budgetLimits.maxCalls) {
          var be = new Error("子代理调用预算耗尽（已跑 " + budget + " 次，约 " + state.steps.length + " 条记录）");
          be.code = "AH_BUDGET";
          throw be;
        }
        if (state.usage.calls >= maxRunCalls) {
          var rbe = new Error("run 累计调用达到硬上限（" + state.usage.calls + " / " + maxRunCalls + "）");
          rbe.code = "AH_BUDGET";
          rbe.ahRunCap = true;
          throw rbe;
        }
        budget++;
        state.usage.calls++;
        state.usage.byRole[role] = (state.usage.byRole[role] || 0) + 1;
        renewLease();
        counter++;
        var act = await subagents.startActivation({
          provider: "spawn",
          label: role,
          name: role + "-" + Date.now().toString(36) + "-" + counter,
          prompt: [{ type: "text", text: String(prompt) }],
          parent: parent,
          signal: exec.signal,
          delivery: "caller",
          cwd: taskCwd,
        });
        var output = await act.result;
        renewLease();
        return output;
      }

      // 暂停只在「叶子边界」生效：runIncrement 开头、executeNode 的每个子节点前后。
      // 正在执行的 executor / verifier 不会被中断，避免把子代理停在半路。
      function checkPaused() {
        if (!state.pauseRequested) return;
        var pe = new Error("已请求暂停（当前叶子完成后停止）");
        pe.code = "AH_PAUSED";
        throw pe;
      }

      // 类型适配提示：planner prompt 与 verifier prompt 共用。
      var verifyGuide = {
        code: "跑命令/测试（node、pytest、npm test 等），断言真实通过；不要凭感觉写『通过』。",
        doc: "检查文档结构（章节齐全）、是否覆盖任务要求、有无占位符。",
        research: "关键论断有可查来源；抽查 1-2 个来源即可，不要穷举。",
        data: "校验格式、字段、数值范围、缺失值。",
        design: "对照要求检查布局、层级、交互元素。",
        manual: "明确列出需要人工确认的要点。",
      };

      // planner prompt：整体任务 + 整体验收原文 + 当前节点 + 已完成产物摘要。
      // 提成外层变量，惰性展开（replan 新增节点 / ADaPT 再拆）在 resume 场景也能复用。
      var plannerPrompt = function (node, depth, info) {
        var summary = buildArtifactSummary(6);
        return [
          "你是 AutoHarness 的递归 planner。判断当前节点是否已经小到可以一次执行 + 验收；能拆就拆，直到每个叶子都能独立执行并验证。",
          "",
          "【整体任务】" + truncate(state.task, 1500),
          "【类型】" + state.type,
          // 整体验收必须原样交给 planner，不能静默截断/改写；否则 plan gate 与最终验收
          // 看的不是同一份契约。
          "【整体验收（原文，不得截断或改写）】" + (state.acceptance || "（未给出，按需求合理推断）"),
          "【类型适配】" + (verifyGuide[state.type] || verifyGuide.code),
          "",
          "【当前节点 " + node.id + "】" + node.title,
          "【目标】" + node.goal,
          "【节点验收】" + (node.verify || "（未给出）"),
          "【当前深度】" + depth + " / " + info.maxDepth + "；规划调用 " + info.planCalls + " / " + info.planBudget,
          "【叶子估算上限】规划期粗上限 " + info.maxLeaves + "。到规划期粗上限停止拆；是否本轮执行由宿主在规划结束后按剩余预算重算（最终上限内的叶子本轮执行，超出的 pending、resume 再跑）。",
          // 惰性规划：执行中再规划（replan / 再拆 / 惰性展开）时把已完成产物带进上下文，
          // 让 planner 基于真实产物判断剩余计划，而不是只看最初的需求。
          "【已完成产物摘要（可能为空）】" + (summary || "（暂无已完成叶子）"),
          "",
          "【拆解规则】",
          "1. 只输出一个 JSON 对象；不要解释、不要 Markdown 代码围栏。",
          "2. 二选一：",
          '   - 已经可以直接执行并验证：{"leaf": true, "goal": "一句话目标", "verify": "可执行的验收方式"}',
          '   - 还需要拆：{"leaf": false, "children": [{"title": "子项标题", "goal": "子项目标", "verify": "子项验收", "leaf": true}, ...]}',
          "3. 子项 leaf:true 表示它已是可执行叶子，不会再拆；leaf:false 表示还需要继续拆。",
          "4. 每个 verify 必须可执行/可核对（命令、断言、文件检查点、证据清单），禁止『完成 XX』『做好 XX』。",
          "5. 按依赖顺序排列；数量按实际需要，不要为凑数硬拆，也不要该拆不拆。",
          "6. 子项合起来要覆盖当前节点的目标，不要重复父节点目标。",
          "7. 叶子合起来必须覆盖【整体验收】的每一项；不能只做其中一部分就宣布整体完成。",
          "8. 不允许用省略号或模板占位符（如 goal/verify 写 \"...\"）作为叶子目标或验收。",
        ].join("\n");
      };

      // ===================== P1-B：迭代重规划 / ADaPT 再拆解 =====================
      // 每个叶子结束后做 replan checkpoint：带原 acceptance + 已完成产物摘要（路径 / 结论）+
      // 失败原因，让 planner 判断剩余计划是否仍成立；必要时增 / 删 / 改 / 重排剩余节点。
      // 已完成（done）节点永不改动；replan 调用计入 usage，受 maxReplans / maxRunCalls 约束。

      function artifactDigest(leafId) {
        var dig = state.leafDigest && state.leafDigest[leafId];
        return dig && typeof dig === "object" ? dig : null;
      }

      // 已完成产物摘要：叶子 id / goal / executor 结论（含路径）/ verifier 判定 + 失败原因。
      function buildArtifactSummary(limit) {
        if (!state.tree) return "";
        var leaves = flattenLeaves(state.tree);
        var lines = [];
        leaves
          .filter(function (leaf) { return leaf.status === "done"; })
          .slice(-8)
          .forEach(function (leaf) {
            var dig = artifactDigest(leaf.id);
            var parts = ["- " + leaf.id + " [done] goal=" + truncate(leaf.goal, 120)];
            if (dig && dig.executor) parts.push("产物/结论：" + truncate(dig.executor, 200));
            if (dig && dig.verifier) parts.push("验证：" + truncate(dig.verifier, 100));
            lines.push(parts.join(" | "));
          });
        leaves
          .filter(function (leaf) { return leaf.status === "fail"; })
          .slice(-4)
          .forEach(function (leaf) {
            var dig = artifactDigest(leaf.id);
            var reason = (dig && (dig.verifier || dig.reflector)) || "连续 3 次验证未通过";
            lines.push(
              "- " + leaf.id + " [fail] goal=" + truncate(leaf.goal, 120) + " | 失败原因：" + truncate(reason, 200)
            );
          });
        var cap = typeof limit === "number" && limit > 0 ? limit : 12;
        return lines.slice(-cap).join("\n");
      }

      // revisions 只追加；panel 显示「已重规划 N 次」与最近原因都用它。
      function pushRevision(rev) {
        state.revisions = Array.isArray(state.revisions) ? state.revisions : [];
        var entry = {
          index: state.revisions.length + 1,
          at: Date.now(),
          triggerLeaf: rev.triggerLeaf || null,
          trigger: rev.trigger || "leaf-end",
          action: rev.action || "update",
          reason: truncate(rev.reason || "", 400),
          changes: Array.isArray(rev.changes) ? rev.changes : [],
        };
        state.revisions.push(entry);
        if (state.replans) {
          state.replans.lastReason = entry.reason;
          state.replans.lastAction = entry.action;
          state.replans.at = entry.at;
          state.replans.total = (Number(state.replans.total) || 0) + 1;
        }
        return entry;
      }

      var NEW_REQUIREMENT_RE =
        /新需求|new\s*requirement|需要新增|额外需求|还要(?:实现|补)|另外(?:还)?需要|发现(?:了)?遗漏/i;

      function detectReplanKind(leaf) {
        var dig = artifactDigest(leaf && leaf.id);
        if (dig && dig.newRequirement) return "new-requirement";
        return "leaf-end";
      }

      function replanPromptFor(triggerLeaf, kind, remaining) {
        var triggerText =
          kind === "leaf-failed"
            ? "叶子 " + triggerLeaf.id + " 执行 / 验证失败（原计划可能过大或不再成立）"
            : kind === "new-requirement"
              ? "执行中发现新需求（剩余计划需要补节点）"
              : "叶子 " + triggerLeaf.id + " 结束（例行检查）";
        var remainingText = remaining
          .slice(0, 24)
          .map(function (leaf) {
            return (
              "- " + leaf.id + " [" + leaf.status + "] goal=" + truncate(leaf.goal, 160) + " | verify=" + truncate(leaf.verify, 160)
            );
          })
          .join("\n");
        return [
          "你是 AutoHarness 的计划修订器（replan checkpoint）。一个叶子刚结束，请判断剩余计划是否仍然成立；不成立就修订。",
          "",
          "【整体任务】" + truncate(state.task, 1200),
          "【类型】" + state.type,
          "【整体验收（原文，不得截断或改写）】" + (state.acceptance || "（未给出，按需求合理推断）"),
          "【触发】" + triggerText,
          "",
          "【已完成产物摘要（路径 / 结论 / 失败原因）】",
          buildArtifactSummary(10) || "（暂无已完成叶子）",
          "",
          "【剩余计划（只能增 / 删 / 改 / 重排这些节点）】",
          remainingText || "（没有剩余节点）",
          "",
          "【输出契约】只输出一个 JSON 对象，不要解释、不要 Markdown 代码围栏：",
          '- 计划仍成立：{"action":"keep","reason":"一句话理由"}',
          '- 需要修订：{"action":"update","reason":"一句话理由","changes":[...]}',
          "",
          "changes 里每项是一个操作：",
          '  {"op":"add","after":"P3","title":"...","goal":"...","verify":"...","leaf":true}',
          '  {"op":"replace","id":"P4","goal":"...","verify":"..."}',
          '  {"op":"remove","id":"P5"}',
          '  {"op":"move","id":"P6","after":"P2"}',
          "",
          "规则：",
          "1. 已完成（done）节点不得修改；只能动剩余节点。",
          "2. goal 要具体；verify 必须可执行 / 可核对（命令、断言、文件路径、检查点）。",
          "3. 不允许省略号或占位符，不要重复已完成叶子的目标。",
          "4. 只有确有必要才改（新增需求、原叶子过大 / 不可执行、验收缺失、顺序错误）；否则 action=keep。",
        ].join("\n");
      }

      // replan 输出解析失败时先按「修复 JSON」重试一次，仍失败保持原计划（不静默当 keep）。
      async function parseReplanText(text, node) {
        return resolvePlannerOutputWithRetry({
          text: text,
          node: node,
          task: state.task,
          spawn: async function (role, prompt) {
            var r = await spawn(role, prompt);
            return extractText(r && r.output);
          },
          retries: 1,
          parse: parseReplanResult,
          // 修复提示要用 replan 自己的 keep / update + changes 契约，不能给 leaf/children 契约。
          retryPromptFor: function (strategy, last) {
            return strategy === "repair-json"
              ? repairReplanJsonPrompt(last.raw, node)
              : minimalReplanPrompt();
          },
          onRetry: function (ev) {
            state.steps.push({
              agent: "planner",
              label: "重规划输出修复重试",
              status: "done",
              detail: "strategy=" + ev.strategy + "（attempt " + ev.attempt + "）",
            });
          },
        });
      }

      async function replanCheckpoint(triggerLeaf, kind) {
        if (!state.tree) return { action: "skip", reason: "no-tree" };
        // 兜底：旧内存 run / 热重载前创建的 run 可能没有重规划账本。
        if (!state.replans || typeof state.replans !== "object") {
          state.replans = {
            count: 0,
            checks: 0,
            idleKeeps: 0,
            maxReplans: maxReplans,
            total: 0,
            lastReason: "",
            lastAction: "",
            at: null,
          };
        }
        if (!Array.isArray(state.revisions)) state.revisions = [];
        if (!Array.isArray(state.replanAddedIds)) state.replanAddedIds = [];
        var remaining = remainingLeaves(state.tree);
        var needed = kind !== "leaf-end";
        // 触发类型单独存成 triggerKind：warning 的 kind 是告警类别，不能被触发类型覆盖。
        var triggerKind = kind;
        // 例行检查需要「还有剩余节点」才有意义；失败 / 新需求触发的检查即使没有剩余节点
        // 也要跑（可能需要在已完成叶子之后补节点）。
        if (!remaining.length && !needed) return { action: "skip", reason: "no-remaining" };
        var gate = canReplan({
          count: state.replans ? state.replans.count : 0,
          maxReplans: state.replans ? state.replans.maxReplans : maxReplans,
          budget: budget,
          maxCalls: budgetLimits.maxCalls,
          runCalls: state.usage.calls,
          maxRunCalls: maxRunCalls,
        });
        if (!gate.ok) {
          if (gate.reason === "disabled") return { action: "disabled" };
          if (needed && !state.replanExhausted) {
            state.replanExhausted = true;
            addWarning(
              state,
              gate.reason === "limit" ? "replan-limit" : "replan-budget",
              gate.reason === "limit"
                ? "重规划次数达到上限 maxReplans=" +
                    (state.replans ? state.replans.maxReplans : maxReplans) +
                    "，剩余计划不再修订；本轮最多 partial"
                : "重规划因调用预算耗尽被跳过，剩余计划不再修订；本轮最多 partial",
              { triggerLeaf: triggerLeaf.id, triggerKind: triggerKind, replans: state.replans ? state.replans.count : 0 }
            );
            state.steps.push({
              agent: "planner",
              label: "重规划超限",
              status: "fail",
              detail:
                "重规划次数 / 预算已达上限（trigger=" +
                triggerLeaf.id +
                "，" +
                gate.reason +
                "）：剩余计划不再修订，run 最多 partial",
            });
            saveRuns();
          }
          return { action: "blocked", reason: gate.reason };
        }
        // 例行检查连续 keep 两次后不再花调用（失败 / 新需求触发的检查照常进行）。
        if (!needed && (Number(state.replans.idleKeeps) || 0) >= 2) {
          return { action: "skip", reason: "idle" };
        }
        state.replans.count = (Number(state.replans.count) || 0) + 1;
        state.replans.checks = (Number(state.replans.checks) || 0) + 1;
        var prompt = replanPromptFor(triggerLeaf, kind, remaining);
        var text = "";
        try {
          var res = await spawn("planner", prompt);
          text = extractText(res && res.output);
        } catch (e) {
          if (isBudgetError(e)) {
            state.replanExhausted = true;
            addWarning(
              state,
              "replan-budget",
              "重规划调用时预算耗尽（" + errText(e) + "）：剩余计划不再修订，本轮最多 partial",
              { triggerLeaf: triggerLeaf.id }
            );
            state.steps.push({
              agent: "planner",
              label: "重规划预算耗尽",
              status: "fail",
              detail: truncate(errText(e), 140),
            });
            saveRuns();
            throw e;
          }
          addWarning(state, "replan-error", "重规划调用失败（保持原计划）：" + errText(e), {
            triggerLeaf: triggerLeaf.id,
            triggerKind: triggerKind,
          });
          state.steps.push({
            agent: "planner",
            label: "重规划失败 " + triggerLeaf.id,
            status: "fail",
            detail: truncate(errText(e), 140),
          });
          saveRuns();
          return { action: "error", reason: "spawn-error" };
        }
        var resolved = await parseReplanText(text, triggerLeaf);
        if (!resolved.ok) {
          addWarning(
            state,
            "replan-parse-error",
            "重规划输出无法解析（reason: parse-error / " +
              (resolved.detail || "unknown") +
              "），保持原计划继续执行",
            { triggerLeaf: triggerLeaf.id, triggerKind: triggerKind, detail: resolved.detail || "" }
          );
          state.steps.push({
            agent: "planner",
            label: "重规划解析失败 " + triggerLeaf.id,
            status: "fail",
            detail: "planner 输出无法解析（reason: parse-error），保持原计划",
          });
          saveRuns();
          return { action: "error", reason: "parse-error" };
        }
        var parsed = resolved.parsed;
        if (parsed.action === "keep") {
          state.replans.idleKeeps = (Number(state.replans.idleKeeps) || 0) + 1;
          // keep 不产生 revision，但「最近原因」也要能看到（面板显示最近一次判断理由）。
          if (parsed.reason) {
            state.replans.lastReason = truncate(parsed.reason, 400);
            state.replans.lastAction = "keep";
            state.replans.at = Date.now();
          }
          state.steps.push({
            agent: "planner",
            label: "重规划检查 " + triggerLeaf.id,
            status: "done",
            detail: "剩余计划仍成立" + (parsed.reason ? "：" + truncate(parsed.reason, 120) : ""),
          });
          saveRuns();
          return { action: "keep" };
        }
        var parentNode = findParentById(state.tree, triggerLeaf.id);
        var applied = applyReplanChanges(state.tree, parsed.changes, {
          defaultParentId: parentNode ? parentNode.id : "root",
        });
        state.replans.idleKeeps = 0;
        if (!applied.applied.length) {
          state.steps.push({
            agent: "planner",
            label: "重规划未采纳 " + triggerLeaf.id,
            status: "done",
            detail:
              "changes 全部不可用（" +
              (applied.skipped[0] ? applied.skipped[0].op + ":" + applied.skipped[0].reason : "empty") +
              "）",
          });
          saveRuns();
          return { action: "noop" };
        }
        // 新增的 leaf:false 节点按惰性规划展开（先规划下一层，再执行）。
        for (var ai = 0; ai < applied.added.length; ai++) {
          var added = applied.added[ai];
          state.replanAddedIds.push(added.id);
          if (!added.leaf) await expandLazyNode(added);
        }
        recomputeStatuses(state.tree);
        pushRevision({
          triggerLeaf: triggerLeaf.id,
          trigger: kind,
          action: "update",
          reason: parsed.reason || "根据 " + triggerLeaf.id + " 的执行结果修订剩余计划",
          changes: applied.applied,
        });
        state.steps.push({
          agent: "planner",
          label: "重规划 " + triggerLeaf.id,
          status: "done",
          detail:
            "修订剩余计划：" +
            applied.applied
              .map(function (x) {
                return x.op + " " + (x.id || (x.after ? "after:" + x.after : ""));
              })
              .join("、") +
            (applied.skipped.length ? "（跳过 " + applied.skipped.length + " 项）" : ""),
        });
        syncPlanState(state);
        saveRuns();
        return { action: "update", applied: applied };
      }

      // 惰性展开：只展开一层（planTree 递归下钻到叶子），planner 输入里有产物摘要。
      async function expandLazyNode(node) {
        if (!node || node.leaf || !state.tree) return node;
        if (budget >= budgetLimits.maxCalls || state.usage.calls >= maxRunCalls) {
          node.leaf = true;
          if (!node.verify) node.verify = DEFAULT_VERIFY;
          return node;
        }
        var depthOfNode = String(node.id || "P1").split(".").length;
        try {
          var sub = await planTree({
            task: node.goal,
            type: state.type,
            acceptance: node.verify || state.acceptance,
            maxDepth: Math.max(1, budgetLimits.maxDepth - depthOfNode),
            planBudget: Math.max(1, Math.min(4, budgetLimits.planBudget)),
            maxLeaves: Math.max(1, Math.min(8, budgetLimits.maxLeaves)),
            spawn: async function (role, prompt) {
              var r = await spawn(role, prompt);
              return extractText(r && r.output);
            },
            promptFor: plannerPrompt,
            onStep: function (ev) {
              subPlannerEvent(ev, "lazy-expand");
            },
          });
          if (sub && sub.planningFailed) {
            // 解析失败：不执行占位节点，标契约不足等 resume / 重规划处理。
            node.leaf = true;
            node.degraded = "parse-error";
            node.contractGap = true;
            if (!node.verify) node.verify = DEFAULT_VERIFY;
            return node;
          }
          if (sub && Array.isArray(sub.children) && sub.children.length) {
            graftChildren(node, sub.children);
          } else {
            node.leaf = true;
            if (!node.verify) node.verify = DEFAULT_VERIFY;
          }
        } catch (e) {
          node.leaf = true;
          if (!node.verify) node.verify = DEFAULT_VERIFY;
          if (isBudgetError(e)) {
            addWarning(state, "lazy-plan-budget", "惰性展开 " + node.id + " 时预算耗尽：按叶子保留，resume 再继续", {
              nodeId: node.id,
            });
          } else {
            addWarning(state, "lazy-plan-error", "惰性展开 " + node.id + " 失败（按叶子保留）：" + errText(e), {
              nodeId: node.id,
            });
            state.steps.push({
              agent: "planner",
              label: "惰性展开失败 " + node.id,
              status: "fail",
              detail: truncate(errText(e), 140),
            });
          }
        }
        return node;
      }

      // 子规划（重拆 / 惰性展开 / 再拆）的事件：只记录，不回写 state.tree。
      function subPlannerEvent(ev, phase) {
        if (!ev || !ev.event) return;
        if (ev.event === "parse-retry") {
          state.steps.push({
            agent: "planner",
            label: "解析修复重试 " + ev.node.id,
            status: "done",
            detail: "strategy=" + ev.strategy + "（attempt " + ev.attempt + "）",
          });
        } else if (ev.event === "parse-repaired") {
          state.steps.push({
            agent: "planner",
            label: "解析修复成功 " + ev.node.id,
            status: "done",
            detail: "strategy=" + ev.strategy + "（第 " + ev.attempts + " 次输出可解析）",
          });
        } else if (ev.event === "parse-error") {
          addWarning(
            state,
            "parse-error",
            "planner 输出无法解析（reason: parse-error / " +
              (ev.detail || "unknown") +
              "），节点 " +
              ev.node.id +
              " 降级；本轮最多 partial",
            { nodeId: ev.node.id, reason: "parse-error", detail: ev.detail || "", phase: phase || "" }
          );
          state.steps.push({
            agent: "planner",
            label: "解析失败 " + ev.node.id,
            status: "fail",
            detail: "reason: parse-error / " + (ev.detail || ""),
          });
        } else if (ev.event === "weak-contract") {
          addWarning(
            state,
            "depth-leaf-weak",
            "深度到限叶子 " + ev.node.id + " 的 goal/verify 缺少可执行/可核对迹象（weakContract）",
            { nodeId: ev.node.id, reason: "depth-leaf-weak", phase: phase || "" }
          );
        } else if (ev.event === "leafcap") {
          addWarning(
            state,
            "leaf-cap",
            "叶子数 " + ev.leafCount + " 超过上限 " + ev.maxLeaves + "，多出的保留 pending",
            { nodeId: ev.node.id, leafCount: ev.leafCount, maxLeaves: ev.maxLeaves, phase: phase || "" }
          );
        }
      }

      // ===================== P2：规划入口的交付物拆分校验 =====================
      // 任务 / 验收里能抽出 >=3 条交付物、planner 却只返回单叶子时，判计划无效：
      //   1) 先让 planner 输出交付物清单（JSON 数组），复用「修复 JSON → 极简提示 → 终止」；
      //   2) 再要求 >=2 个可执行子项，每个子项 verify 覆盖至少一条交付物；
      //   3) 拆分最多重试 2 轮（首次 + 2 次重试 = 3 次调用），全程受 maxCalls / maxRunCalls 约束；
      //   4) 仍是单叶子 → contract-gap，本轮不执行该叶子，run 最多 partial（executor 零调用）。
      var DELIVERABLE_SPLIT_RETRIES = 2;

      function deliverableListPrompt(node, seen) {
        var listed = (seen || []).slice(0, 20);
        return [
          "你是 AutoHarness 的递归 planner。当前计划把一个多交付物任务判成了单个叶子，无法逐一验收。",
          "",
          "【整体任务】" + truncate(state.task, 1500),
          "【类型】" + state.type,
          "【整体验收（原文，不得截断或改写）】" + (state.acceptance || "（未给出，按需求合理推断）"),
          "【会被拆分校验的节点】" + (node && node.id ? node.id : "root") + "：" + truncate(node && node.goal, 300),
          "【初步识别的交付物（可能不完整，以你的清单为准）】" +
            (listed.length
              ? listed
                  .map(function (x, i) {
                    return i + 1 + ". " + x;
                  })
                  .join("、")
              : "（未识别到）"),
          "",
          "【要做的第一件事：输出交付物清单】",
          "把整体任务与整体验收要求交付的产物逐条列成 JSON 数组，一条交付物一项。",
          "",
          "【要求】",
          "1. 只输出一个 JSON 数组，不要解释、不要 Markdown 代码围栏、不要在数组前后写任何文字；",
          '2. 数组形如 ["交付物1", "交付物2", "交付物3"]；每项必须是具体产物 / 文件 / 改动，不能把多条合并成一句；',
          "3. 至少 2 条（通常 3 条以上）；不要写「完成 XX」「做好 XX」这类空泛描述；",
          "4. 不要遗漏整体任务 / 验收里明确要求的任何一项。",
        ].join("\n");
      }

      function repairDeliverableListPrompt(badText) {
        return [
          "你上一次的交付物清单无法被解析为 JSON，请把同一份清单重新输出成合法 JSON 数组。",
          "",
          "【上一次输出（可能被截断）】",
          truncate(badText, 800) || "（空输出）",
          "",
          "【要求】",
          "1. 只输出一个 JSON 数组；不要解释、不要 Markdown 代码围栏、不要在数组前后写任何文字；",
          '2. 数组形如 ["交付物1", "交付物2", "交付物3"]，至少 2 项；',
        ].join("\n");
      }

      function minimalDeliverableListPrompt() {
        return [
          "只输出一个 JSON 数组，不要输出任何其他文字。",
          '例：["交付物1", "交付物2", "交付物3"]',
        ].join("\n");
      }

      function deliverableSplitPrompt(deliverables, problem) {
        var lines = [
          "你是 AutoHarness 的递归 planner。上一次计划把多交付物任务判成了单个叶子，计划无效，必须拆成多个可执行子项。",
          "",
          "【整体任务】" + truncate(state.task, 1500),
          "【类型】" + state.type,
          "【整体验收（原文，不得截断或改写）】" + (state.acceptance || "（未给出，按需求合理推断）"),
          "",
          "【交付物清单（必须逐条覆盖）】",
          deliverables
            .map(function (item, i) {
              return i + 1 + ". " + item;
            })
            .join("\n"),
          "",
          "【要做的第二件事：拆成可执行子项】",
          "要求输出至少 2 个可执行子项（leaf:true），每个子项负责一个交付物。",
          "每个子项的 verify 必须可执行 / 可核对（命令、断言、文件路径、检查点、证据清单），并且至少覆盖上面一条交付物；",
        ];
        if (problem) lines.push("", "【上一次未通过】" + problem);
        lines.push(
          "",
          "【要求】",
          "1. 只输出一个 JSON 对象，不要解释、不要 Markdown 代码围栏；",
          '2. 输出形如：{"leaf": false, "children": [{"title": "...", "goal": "...", "verify": "...", "leaf": true}, ...]}',
          "3. 子项数量 >= 2，按依赖顺序排列；不允许使用省略号或占位符。",
          "4. 子项合起来覆盖交付物清单的全部条目，不要重复父节点目标。"
        );
        return lines.join("\n");
      }

      function markDeliverableContractGap(check, reason) {
        var single = flattenLeaves(state.tree)[0] || null;
        var gaps = [
          {
            type: "single-leaf-multi-deliverable",
            nodeId: single ? single.id : "root",
            reason: reason || SINGLE_LEAF_MULTI_DELIVERABLE,
            deliverableCount: check.deliverableCount,
            missingDeliverables: (check.missingDeliverables || []).slice(0, 10),
          },
        ];
        state.contractGap = {
          gaps: gaps,
          gapCount: gaps.length,
          requirements: splitAcceptanceItems(state.acceptance).length,
          at: Date.now(),
        };
        flattenLeaves(state.tree).forEach(function (item) {
          item.contractGap = true;
          item.overCap = false;
          if (item.status !== "done" && item.status !== "fail") item.status = "pending";
        });
        state.steps.push({
          agent: "planner",
          label: "契约不足",
          status: "fail",
          detail:
            "多交付物任务仍是单叶子：" +
            check.deliverableCount +
            " 条交付物没有被拆成 >=2 个可执行叶子，本轮不执行该叶子，run 最多 partial",
        });
      }

      /**
       * 规划入口校验：多交付物 + 单叶子 → 交付物清单 → 重拆。
       * 返回 {ok:true} 表示计划可用；{ok:false} 表示已标 contract-gap（本轮不执行该叶子）；
       * 解析失败终止规划时直接抛 AH_PLAN_ABORTED（由外层收口 partial）。
       */
      async function enforceDeliverableDecomposition() {
        if (!state.tree) return { ok: true };
        // 单句任务描述只是整体上下文，不单独算一条交付物（否则「任务 + 2 条验收」
        // 会被误判成 3 条交付物）；任务里用编号 / 和 / 、 明确列出多项时才计入。
        var taskItems = extractDeliverables(state.task, "");
        var acceptanceItems = extractDeliverables("", state.acceptance);
        var taskIsContextOnly = taskItems.length === 1 && !hasMultiDeliverableText(state.task);
        var deliverables = (taskIsContextOnly ? [] : taskItems).concat(acceptanceItems);
        var check = validateDecomposition(state.tree, deliverables, {
          task: state.task,
          acceptance: state.acceptance,
          minDeliverables: DEFAULT_MIN_DELIVERABLES,
        });
        if (check.valid) return { ok: true };
        if (check.reason !== SINGLE_LEAF_MULTI_DELIVERABLE) return { ok: true };

        var single = flattenLeaves(state.tree)[0] || null;
        state.deliverableGate = {
          checked: true,
          valid: false,
          reason: check.reason,
          deliverableCount: check.deliverableCount,
          missingDeliverables: (check.missingDeliverables || []).slice(0, 10),
          attempts: 0,
          resolved: false,
          at: Date.now(),
        };
        state.steps.push({
          agent: "planner",
          label: "交付物校验",
          status: "done",
          detail:
            "检测到 " +
            check.deliverableCount +
            " 条交付物但计划只有 1 个叶子：先要求 planner 输出交付物清单，再要求拆成 >=2 个可执行子项",
        });

        // ---- 第一步：交付物清单（JSON 数组），复用解析失败的重试阶梯 ----
        var listText = "";
        try {
          var listRes = await spawn("planner", deliverableListPrompt(single, deliverables));
          listText = extractText(listRes && listRes.output);
        } catch (e) {
          if (isBudgetError(e)) {
            markDeliverableContractGap(check, "budget-exhausted");
            addWarning(state, "contract-deliverables", "交付物清单阶段调用预算耗尽：本轮不执行该叶子，resume 再试", {
              nodeId: single ? single.id : null,
              phase: "deliverable-list",
            });
            return { ok: false };
          }
          listText = "";
        }

        var listResolved;
        try {
          listResolved = await resolvePlannerOutputWithRetry({
            text: listText,
            node: single,
            task: state.task,
            spawn: async function (role, prompt) {
              var r = await spawn(role, prompt);
              return extractText(r && r.output);
            },
            retries: 2,
            parse: parseDeliverableList,
            retryPromptFor: function (strategy, last) {
              return strategy === "repair-json" ? repairDeliverableListPrompt(last && last.raw) : minimalDeliverableListPrompt();
            },
            canRetry: function () {
              return budget < budgetLimits.maxCalls && state.usage.calls < maxRunCalls;
            },
            onRetry: function (ev) {
              state.steps.push({
                agent: "planner",
                label: "交付物清单解析重试",
                status: "done",
                detail:
                  "strategy=" + ev.strategy + "（attempt " + ev.attempt + "），reason: " + (ev.detail || "parse-error"),
              });
            },
          });
        } catch (e) {
          if (!isBudgetError(e)) throw e;
          markDeliverableContractGap(check, "budget-exhausted");
          addWarning(state, "contract-deliverables", "交付物清单解析重试时调用预算耗尽：本轮不执行该叶子，resume 再试", {
            nodeId: single ? single.id : null,
            phase: "deliverable-list",
          });
          return { ok: false };
        }
        if (!listResolved.ok) {
          var attemptsUsed = listResolved.attempts || PLAN_PARSE_MAX_ATTEMPTS;
          state.planningComplete = false;
          state.planningFailed = {
            reason: "parse-error",
            nodeId: single ? single.id : "root",
            detail: (listResolved.parsed && listResolved.parsed.detail) || listResolved.detail || "parse-error",
            attempts: attemptsUsed,
            phase: "deliverable-list",
          };
          addWarning(
            state,
            "parse-error",
            "planner 连续 " +
              attemptsUsed +
              " 次交付物清单输出无法解析（reason: parse-error）：已终止规划；本轮不执行任何叶子，run 最多 partial",
            {
              nodeId: single ? single.id : "root",
              reason: "parse-error",
              phase: "deliverable-list",
              fatal: true,
              attempts: attemptsUsed,
            }
          );
          state.steps.push({
            agent: "planner",
            label: "解析失败终止规划 " + (single ? single.id : "root"),
            status: "fail",
            detail:
              "交付物清单连续 " +
              attemptsUsed +
              " 次无法解析（reason: parse-error）：不执行任何叶子，本轮收口 partial，可 resume 重试",
          });
          syncPlanState(state);
          saveRuns();
          var abortError = new Error(
            "planner 连续 " + attemptsUsed + " 次交付物清单输出无法解析（reason: parse-error）：已终止规划"
          );
          abortError.code = "AH_PLAN_ABORTED";
          throw abortError;
        }
        var listed =
          listResolved.parsed && Array.isArray(listResolved.parsed.deliverables)
            ? listResolved.parsed.deliverables
            : [];
        if (listed.length) {
          var merged = [];
          var seenDeliverable = new Set();
          listed.concat(deliverables).forEach(function (item) {
            var key = String(item).toLowerCase();
            if (!key || seenDeliverable.has(key)) return;
            seenDeliverable.add(key);
            merged.push(item);
          });
          deliverables = merged;
        }
        state.deliverableGate.deliverables = deliverables.slice(0, 20);
        state.deliverableGate.listResolvedAt = Date.now();
        state.steps.push({
          agent: "planner",
          label: "交付物清单",
          status: "done",
          detail: deliverables.length + " 条：" + previewIds(deliverables, 6).text,
        });

        // ---- 第二步：>=2 个可执行子项，每个 verify 覆盖至少一条交付物 ----
        var accepted = null;
        var lastProblem = "";
        var splitAttempts = 0;
        for (var attempt = 0; attempt <= DELIVERABLE_SPLIT_RETRIES; attempt++) {
          if (budget >= budgetLimits.maxCalls || state.usage.calls >= maxRunCalls) {
            lastProblem = "调用预算耗尽，未能完成重拆";
            break;
          }
          splitAttempts++;
          var splitText = "";
          try {
            var splitRes = await spawn("planner", deliverableSplitPrompt(deliverables, lastProblem));
            splitText = extractText(splitRes && splitRes.output);
          } catch (e) {
            if (isBudgetError(e)) {
              state.deliverableGate.attempts = splitAttempts;
              markDeliverableContractGap(check, "budget-exhausted");
              addWarning(state, "contract-deliverables", "交付物拆分阶段调用预算耗尽：本轮不执行该叶子，resume 再试", {
                nodeId: single ? single.id : null,
                phase: "deliverable-split",
              });
              return { ok: false };
            }
            lastProblem = "planner 调用失败：" + truncate(errText(e), 140);
          }
          var splitParsed = parseNodePlanResult(splitText);
          var splitCheck;
          if (!splitParsed.ok) {
            splitCheck = {
              ok: false,
              reason: "parse-error",
              message: "输出无法解析为 JSON（" + splitParsed.detail + "）",
            };
          } else {
            splitCheck = validateDeliverablePlan(splitParsed.plan, deliverables);
          }
          if (splitCheck.ok) {
            accepted = splitParsed.plan;
            break;
          }
          lastProblem = splitCheck.message;
          state.deliverableGate.attempts = splitAttempts;
          state.steps.push({
            agent: "planner",
            label: attempt === 0 ? "交付物拆分未通过" : "交付物拆分重试 " + splitAttempts,
            status: "done",
            detail: truncate(splitCheck.message, 200),
          });
        }

        if (!accepted) {
          state.deliverableGate.attempts = splitAttempts;
          markDeliverableContractGap(check, lastProblem || "still-single-leaf");
          addWarning(
            state,
            "contract-gap",
            "计划契约不足：" +
              check.deliverableCount +
              " 条交付物仍是单叶子（" +
              (lastProblem || "重拆后仍不符合 >=2 个可执行子项") +
              "），本轮不执行该叶子，run 最多 partial",
            {
              gapCount: 1,
              gaps: state.contractGap ? state.contractGap.gaps.slice(0, 5) : [],
              resplitAttempted: true,
              unresolvedLeaves: flattenLeaves(state.tree)
                .map(function (item) {
                  return item.id;
                })
                .slice(0, 10),
            }
          );
          return { ok: false };
        }

        // 旧树只有一个包装叶子（P1）：先清空再按新子项建路径式 id（P1、P2…），
        // 避免重拆后的叶子 id 从 P2 开始、和旧叶子混淆。
        state.tree.children = [];
        state.tree.increments = [];
        var kids = buildChildren(state.tree, accepted.children);
        if (kids.length < 2) {
          markDeliverableContractGap(check, "build-children-failed");
          addWarning(state, "contract-gap", "计划契约不足：交付物拆分后不足 2 个可执行叶子，本轮不执行", {
            gapCount: 1,
            resplitAttempted: true,
          });
          return { ok: false };
        }
        state.tree.leaf = false;
        state.tree.children = kids;
        state.tree.increments = [];
        state.tree.degraded = "";
        state.tree.weakContract = false;
        state.tree.contractGap = false;
        state.deliverableGate.resolved = true;
        state.deliverableGate.attempts = splitAttempts;
        state.deliverableGate.leafCount = kids.length;
        state.deliverableGate.resolvedAt = Date.now();
        state.steps.push({
          agent: "planner",
          label: "交付物拆分成功",
          status: "done",
          detail:
            deliverables.length +
            " 条交付物 → " +
            kids.length +
            " 个可执行叶子（每个 verify 覆盖至少一条交付物）",
        });
        syncPlanState(state);
        saveRuns();
        return { ok: true };
      }

      // 失败叶子 3 次后的 ADaPT：当成子项目再拆一次，子节点执行成功则整节点 done。
      async function adaptSplitLeaf(leaf) {
        if (!state.replans || Number(state.replans.maxReplans) <= 0) return false;
        if (!leaf || leaf.adapted) return false;
        var depth = String(leaf.id || "P1").split(".").length;
        if (depth >= budgetLimits.maxDepth) return false;
        var adaptCap = Math.max(1, Math.min(3, Number(state.replans.maxReplans) || 1));
        if ((Number(state.adaptSplits) || 0) >= adaptCap) return false;
        if (budget >= budgetLimits.maxCalls || state.usage.calls >= maxRunCalls) return false;
        var dig = artifactDigest(leaf.id) || {};
        var prompt = [
          "你是 AutoHarness 的 planner。叶子 " +
            leaf.id +
            " 连续 3 次执行 / 验证未通过，请把它当成一个「子项目」重新拆解（ADaPT）：拆成可独立执行 + 验证的子叶子。",
          "",
          "【整体任务】" + truncate(state.task, 1200),
          "【整体验收（原文，不得截断或改写）】" + (state.acceptance || "（未给出，按需求合理推断）"),
          "【失败叶子 " + leaf.id + "】" + leaf.goal,
          "【它的验收】" + leaf.verify,
          "【失败原因】" + truncate(dig.verifier || dig.reflector || "连续 3 次验证未通过", 300),
          "【已完成产物摘要】",
          buildArtifactSummary(8) || "（暂无）",
          "",
          "【输出契约】只输出一个 JSON 对象，不要解释、不要 Markdown 代码围栏：",
          '{"leaf": false, "children": [{"title": "...", "goal": "...", "verify": "...", "leaf": true}, ...]}',
          "1. 子项合起来要覆盖这个失败叶子的目标与验收。",
          "2. 每个 verify 必须可执行 / 可核对；不允许省略号或占位符。",
          "3. 至少 2 个子项；确实无法再拆时交回 {\"leaf\": true, \"goal\": \"...\", \"verify\": \"...\"}。",
        ].join("\n");
        var text = "";
        try {
          var res = await spawn("planner", prompt);
          text = extractText(res && res.output);
        } catch (e) {
          if (isBudgetError(e)) {
            addWarning(state, "adapt-split-budget", "失败叶子 " + leaf.id + " 再拆解时预算耗尽：保持 fail，resume 再试", {
              nodeId: leaf.id,
            });
            return false;
          }
          addWarning(state, "adapt-split-error", "失败叶子 " + leaf.id + " 再拆解失败：" + errText(e), {
            nodeId: leaf.id,
          });
          state.steps.push({
            agent: "planner",
            label: "再拆解失败 " + leaf.id,
            status: "fail",
            detail: truncate(errText(e), 140),
          });
          return false;
        }
        var resolved;
        try {
          resolved = await resolvePlannerOutputWithRetry({
            text: text,
            node: leaf,
            task: state.task,
            spawn: async function (role, prompt) {
              var r = await spawn(role, prompt);
              return extractText(r && r.output);
            },
            retries: 2,
            onRetry: function (ev) {
              state.steps.push({
                agent: "planner",
                label: "再拆解解析重试 " + leaf.id,
                status: "done",
                detail: "strategy=" + ev.strategy,
              });
            },
          });
        } catch (e) {
          return false;
        }
        if (!resolved.ok) {
          addWarning(
            state,
            "adapt-split-parse-error",
            "失败叶子 " + leaf.id + " 再拆解输出无法解析（reason: parse-error）：保持 fail",
            { nodeId: leaf.id, reason: "parse-error" }
          );
          state.steps.push({
            agent: "planner",
            label: "再拆解解析失败 " + leaf.id,
            status: "fail",
            detail: "planner 输出无法解析（reason: parse-error）",
          });
          return false;
        }
        var plan = resolved.parsed && resolved.parsed.plan;
        if (!plan || plan.leaf !== false || !Array.isArray(plan.children) || plan.children.length < 2) {
          state.steps.push({
            agent: "planner",
            label: "再拆解无子项 " + leaf.id,
            status: "done",
            detail: "planner 未给出可拆子项：保持 fail（不能把失败叶子再拆成 1 个）",
          });
          return false;
        }
        var kids = buildChildren(leaf, plan.children);
        if (!kids.length) return false;
        state.adaptSplits = (Number(state.adaptSplits) || 0) + 1;
        leaf.adapted = true;
        leaf.leaf = false;
        leaf.children = kids;
        leaf.increments = [];
        leaf.degraded = "";
        leaf.weakContract = false;
        leaf.contractGap = false;
        leaf.status = "pending";
        for (var ki = 0; ki < kids.length; ki++) {
          if (kids[ki].leaf) {
            if (!kids[ki].verify) kids[ki].verify = DEFAULT_VERIFY;
            continue;
          }
          await expandLazyNode(kids[ki]);
        }
        pushRevision({
          triggerLeaf: leaf.id,
          trigger: "leaf-failed",
          action: "adapt-split",
          reason:
            "叶子连续 3 次未通过：作为子项目重新拆解（ADaPT）为 " + flattenLeaves(leaf).length + " 个子叶子",
          changes: [
            {
              op: "adapt-split",
              id: leaf.id,
              children: kids.map(function (k) { return k.id; }),
            },
          ],
        });
        state.steps.push({
          agent: "planner",
          label: "失败叶子再拆解 " + leaf.id,
          status: "done",
          detail: "ADaPT：拆成 " + flattenLeaves(leaf).length + " 个可执行子叶子，继续执行",
        });
        syncPlanState(state);
        saveRuns();
        return true;
      }

      // 重规划新增的叶子：如果它们挂在已结束的分支下，本轮不会自然执行，用额外轮补跑。
      function replanAddedPendingLeaves() {
        var ids = state.replanAddedIds || [];
        if (!ids.length) return [];
        var wanted = new Set(ids);
        return flattenLeaves(state.tree).filter(function (leaf) {
          return wanted.has(leaf.id) && leaf.status === "pending" && !leaf.overCap && !leaf.contractGap && !leaf.qualityGap;
        });
      }

      try {
        // ===================== 递归拆解（续跑时已有树则跳过） =====================
        if (!state.tree) {
          var legacyPhases = Array.isArray(state.phases) && state.phases.length;
          if (legacyPhases) {
            // 旧 run：phases[].increments 直接迁移成叶子 children，不再重新规划
            state.tree = normalizeNode({
              task: state.task,
              acceptance: state.acceptance,
              phases: state.phases,
            });
            state.planningComplete = true;
            state.steps.push({
              agent: "planner",
              label: "迁移旧计划",
              status: "done",
              detail:
                "旧格式 " +
                state.phases.length +
                " 个阶段 → " +
                flattenLeaves(state.tree).length +
                " 个叶子",
            });
          } else {
            state.status = "planning";
            state.phase = "planning";
            // 规划事件 → steps / warnings。B2/B5 的降级与弱契约都在这里可见。
            // 重拆时复用同一处理器，但会过滤掉「split」以外会污染主树的半棵树回写。
            function plannerEvent(ev) {
              if (ev.event === "call") {
                state.current = ev.node.id;
              } else if (ev.event === "split") {
                state.steps.push({
                  agent: "planner",
                  label: "拆解 " + ev.node.id,
                  status: "done",
                  detail: ev.count + " 个子节点（深度 " + ev.depth + "）",
                });
                // 规划中途也把半棵树落盘：中断后至少能看到已经拆到哪。
                state.tree = ev.root;
                saveRuns();
              } else if (ev.event === "warning") {
                state.steps.push({
                  agent: "planner",
                  label: "拆解告警 " + ev.node.id,
                  status: "done",
                  detail: "子节点 " + ev.count + " 个（>8），已全部保留",
                });
                addWarning(state, "many-children", "planner 给出 " + ev.count + " 个子节点（>8），按契约全部保留", {
                  nodeId: ev.node.id,
                  count: ev.count,
                });
              } else if (ev.event === "leafcap") {
                state.steps.push({
                  agent: "planner",
                  label: "叶子超限 " + ev.node.id,
                  status: "done",
                  detail: "叶子 " + ev.leafCount + " 个 > 估算上限 " + ev.maxLeaves + "，多出的 " + ev.extra + " 个保留为 pending",
                });
                addWarning(
                  state,
                  "leaf-cap",
                  "规划叶子数 " + ev.leafCount + " 超过执行预算估算上限 " + ev.maxLeaves + "；多出的叶子保留为 pending，不会静默丢弃",
                  { nodeId: ev.node.id, leafCount: ev.leafCount, maxLeaves: ev.maxLeaves, extra: ev.extra }
                );
              } else if (ev.event === "limit") {
                state.steps.push({
                  agent: "planner",
                  label: "到限 " + ev.node.id,
                  status: "done",
                  detail:
                    ev.reason === "max-depth"
                      ? "达到深度上限 " + budgetLimits.maxDepth + "，当前节点作为叶子"
                      : ev.reason === "max-leaves"
                        ? "叶子数达到估算上限 " + budgetLimits.maxLeaves + "，当前节点作为叶子"
                        : "规划预算 " + budgetLimits.planBudget + " 用尽，当前节点作为叶子",
                });
              } else if (ev.event === "parse-retry") {
                // P1-A：解析失败先重试（修复 JSON → 极简提示），每次重试都是一次真实调用。
                state.steps.push({
                  agent: "planner",
                  label: "解析修复重试 " + ev.node.id,
                  status: "done",
                  detail:
                    "planner 输出不可解析（" +
                    (ev.detail || "parse-error") +
                    "），按 " +
                    ev.strategy +
                    " 重试（第 " +
                    ev.attempt +
                    " 次）",
                });
              } else if (ev.event === "parse-repaired") {
                state.steps.push({
                  agent: "planner",
                  label: "解析修复成功 " + ev.node.id,
                  status: "done",
                  detail: "第 " + ev.attempts + " 次输出可解析（strategy=" + ev.strategy + "），继续拆解",
                });
              } else if (ev.event === "parse-error") {
                // P1-A：连续 3 次（初始 + 修复 + 极简）都不可解析 → 终止规划，不再降级执行占位叶子。
                addWarning(
                  state,
                  "parse-error",
                  "planner 连续 " +
                    (ev.attempts || PLAN_PARSE_MAX_ATTEMPTS) +
                    " 次输出无法解析（reason: parse-error / " +
                    (ev.detail || "unknown") +
                    "），节点 " +
                    ev.node.id +
                    " 已终止规划；本轮不执行任何叶子，run 最多 partial",
                  {
                    nodeId: ev.node.id,
                    reason: "parse-error",
                    detail: ev.detail || "",
                    attempts: ev.attempts || PLAN_PARSE_MAX_ATTEMPTS,
                    fatal: !!ev.fatal,
                  }
                );
                state.steps.push({
                  agent: "planner",
                  label: "解析失败终止规划 " + ev.node.id,
                  status: "fail",
                  detail:
                    "planner 连续 " +
                    (ev.attempts || PLAN_PARSE_MAX_ATTEMPTS) +
                    " 次输出无法解析（reason: parse-error）：不执行占位叶子，本轮收口 partial，可 resume 重试",
                });
              } else if (ev.event === "weak-contract") {
                // B5：深度到限被迫当叶子，但 goal/verify 缺少可执行命令或可核对产物迹象。
                addWarning(
                  state,
                  "depth-leaf-weak",
                  "深度到限叶子 " + ev.node.id + " 的 goal/verify 缺少可执行命令或可核对产物迹象（weakContract）",
                  { nodeId: ev.node.id, reason: "depth-leaf-weak", goal: ev.goal, verify: ev.verify }
                );
                state.steps.push({
                  agent: "planner",
                  label: "弱契约 " + ev.node.id,
                  status: "done",
                  detail: "深度到限叶子缺少可执行/可核对验收，已标 weakContract（仍会执行）",
                });
              } else if (ev.event === "wrap") {
                state.steps.push({
                  agent: "planner",
                  label: "回退单阶段",
                  status: "done",
                  detail: "planner 未给出可拆子项，整体作为单个叶子",
                });
              }
            }
            state.tree = await planTree({
              task: state.task,
              type: state.type,
              acceptance: state.acceptance,
              maxDepth: budgetLimits.maxDepth,
              planBudget: budgetLimits.planBudget,
              maxLeaves: budgetLimits.maxLeaves,
              spawn: async function (role, prompt) {
                var res = await spawn(role, prompt);
                return extractText(res && res.output);
              },
              promptFor: plannerPrompt,
              onStep: plannerEvent,
            });
            // P1-A：planner 连续 3 次输出不可解析 → 终止规划。planningComplete 保持 false，
            // 半棵树里即使是带 degraded 的占位叶子也不会被执行；resume 会重新规划。
            if (state.tree && state.tree.planningFailed) {
              state.planningComplete = false;
              state.planningFailed = state.tree.planningFailed;
              syncPlanState(state);
              saveRuns();
              var planAbort = new Error(
                "planner 连续 " +
                  (state.planningFailed.attempts || PLAN_PARSE_MAX_ATTEMPTS) +
                  " 次输出无法解析（reason: parse-error）：已终止规划，本轮不执行任何叶子"
              );
              planAbort.code = "AH_PLAN_ABORTED";
              throw planAbort;
            }
            state.planningComplete = true;
            // 重新规划成功：清掉上一条同类 run 留下的「规划终止」标记。
            state.planningFailed = null;
            // 最终叶子上限按实际规划调用数重算；粗上限只用于规划期停止下钻。
            var finalCap = applyFinalLeafCap(
              state.tree,
              state.tree.planCalls || 0,
              budgetLimits.maxCalls,
              state.costModel ? state.costModel.divisor : EWMA_CALLS_PER_LEAF
            );
            state.finalLeafCap = finalCap.cap;
            state.warnings = (state.warnings || []).filter(function (w) { return w.kind !== "leaf-cap"; });
            state.steps = (state.steps || []).filter(function (s) {
              return !(s.agent === "planner" && /^叶子超限 /.test(String(s.label || "")));
            });
            if (finalCap.over.length) {
              addWarning(
                state,
                "leaf-cap",
                "最终叶子上限 " +
                  finalCap.cap +
                  "（按剩余预算重算）：" +
                  finalCap.over.length +
                  " 个叶子保留 pending，本轮不执行，resume 会继续",
                { maxLeaves: finalCap.cap, overCapLeaves: finalCap.over.length }
              );
              state.steps.push({
                agent: "planner",
                label: "最终叶子上限",
                status: "done",
                detail: finalCap.cap + " 个；超出 " + finalCap.over.length + " 个保留 pending",
              });
            }
            // P2：规划入口（planner 返回后、执行前）接到交付物拆分校验。
            // 多交付物却被判成单叶子时，先让 planner 交交付物清单再重拆；
            // 仍不达标则标 contract-gap，本轮不执行该叶子（executor 零调用）。
            await enforceDeliverableDecomposition();
          }
          syncPlanState(state);
          saveRuns();
        } else {
          // 续跑：规范化（兼容迁移）后按节点状态跳过已完成子树。
          // 新一次 run 有新的执行预算，清掉上一轮的 overCap，让超限叶子重新参与执行。
          state.tree = normalizeNode(state.tree);
          clearOverCap(state.tree);
          state.planningComplete = true;
          syncPlanState(state);
        }
        // plan gate：规划完成后、执行前检查计划是否覆盖整体 acceptance。
        // B5：发现契约不足（占位叶子 / 解析失败降级）时先尝试重拆一次
        // （重新调用 planner，要求给出可执行叶子）；仍不足才标契约不足，
        // 占位叶子本轮不执行，run 最多 partial。
        if (state.tree && !state.contractGap) {
          var gate = gatePlanContract(state.tree, state.acceptance);
          if (!gate.ok) {
            var contractLeaves = contractGapLeaves(state.tree);
            if (contractLeaves.length && !state.contractResplit) {
              state.contractResplit = {
                attempted: 1,
                at: Date.now(),
                leaves: contractLeaves.slice(0, 10).map(function (leaf) { return leaf.id; }),
                resolved: false,
              };
              state.steps.push({
                agent: "planner",
                label: "重拆契约不足叶子",
                status: "done",
                detail:
                  "占位/解析失败叶子 " +
                  contractLeaves.length +
                  " 个：重新调用 planner，要求给出可执行叶子",
              });
              saveRuns();
              await resplitContractLeaves(contractLeaves);
              state.contractResplit.resolved = true;
              syncPlanState(state);
              saveRuns();
              gate = gatePlanContract(state.tree, state.acceptance);
            }
            if (!gate.ok) {
              state.contractGap = {
                gaps: gate.gaps.slice(0, 12),
                gapCount: gate.gaps.length,
                requirements: gate.requirements.length,
                at: Date.now(),
              };
              // 重拆后仍占位 / 仍是解析失败降级的叶子：标 contractGap，本轮不执行
              // （executeNode 直接跳过；解析失败降级的叶子绝不交给 executor）。
              var unresolved = contractGapLeaves(state.tree);
              unresolved.forEach(function (leaf) {
                leaf.contractGap = true;
                if (leaf.status !== "done" && leaf.status !== "fail") leaf.status = "pending";
              });
              var gapText =
                gate.gaps[0] && gate.gaps[0].type === "uncovered"
                  ? "整体验收项未被任何叶子覆盖：" + gate.gaps[0].requirement
                  : gate.gaps[0] && gate.gaps[0].type === "parse-degraded"
                    ? "叶子 " + (gate.gaps[0].nodeId || "?") + " 的 planner 输出连续无法解析（reason: parse-error），已终止规划"
                    : gate.gaps[0]
                      ? "叶子 " + (gate.gaps[0].nodeId || "?") + " 的 " + (gate.gaps[0].field || "验收") + " 是占位符"
                      : "计划与整体验收不一致";
              addWarning(state, "contract-gap", "计划契约不足：" + gapText, {
                gapCount: gate.gaps.length,
                gaps: gate.gaps.slice(0, 5),
                resplitAttempted: !!(state.contractResplit && state.contractResplit.attempted),
                unresolvedLeaves: unresolved.map(function (leaf) { return leaf.id; }).slice(0, 10),
              });
              state.steps.push({
                agent: "planner",
                label: "契约不足",
                status: "fail",
                detail: gapText + "（run 最多只能 partial）",
              });
              if (unresolved.length) {
                state.steps.push({
                  agent: "planner",
                  label: "跳过占位叶子",
                  status: "done",
                  detail:
                    previewIds(unresolved.map(function (leaf) { return leaf.id; }), 10).text +
                    " 本轮不执行（重拆后仍为占位/空泛契约）",
                });
              }
            } else {
              state.contractGap = null;
            }
          } else {
            state.contractGap = null;
          }
        }
        // B5：重拆契约不足的叶子。成功则把子树接回原位置（id 重写成路径式）；
        // 仍占位 / 解析失败就留给 plan gate 标契约不足。重拆失败（planner 抛错、
        // 预算耗尽、输出不可解析）一律按「仍契约不足」处理，绝不让 run 变 error。
        // P1-A：重拆同样走「修复 JSON → 极简提示」重试阶梯（子规划事件只记录、不回写主树）。
        function noteSubPlannerEvent(ev) {
          subPlannerEvent(ev, "contract-resplit");
        }

        // ===================== P3：计划质量门禁 =====================
        // 规划完成后按 computePlanQuality 打分（coverage / granularity / dependency /
        // verifiability 四维加权 0-1）。低于阈值时在 maxReplans 预算内要求 planner 重拆；
        // 重拆后仍低 → 标「质量不足」，本轮不执行对应叶子、run 最多 partial。
        function qualityDimensionsText(dimensions) {
          return PLAN_QUALITY_DIMENSIONS.map(function (key) {
            return key + "=" + dimensions[key];
          }).join(" / ");
        }

        function markPlanQualityGap(quality) {
          var leaves = flattenLeaves(state.tree);
          leaves.forEach(function (leaf) {
            leaf.qualityGap = true;
            leaf.overCap = false;
            if (leaf.status !== "done" && leaf.status !== "fail") leaf.status = "pending";
          });
          state.planQuality = Object.assign({}, state.planQuality || {}, {
            score: quality.score,
            dimensions: quality.dimensions,
            gaps: quality.gaps.slice(0, 12),
            gapCount: quality.gaps.length,
            threshold: quality.threshold,
            passed: false,
            qualityGap: true,
            leaves: leaves.map(function (leaf) { return leaf.id; }).slice(0, 10),
            at: Date.now(),
          });
          var firstGap = quality.gaps[0] || null;
          addWarning(
            state,
            "plan-quality",
            "计划质量不足：score=" +
              quality.score +
              " < 阈值 " +
              quality.threshold +
              "（" +
              (firstGap ? firstGap.dimension : "?") +
              "）：" +
              (firstGap ? firstGap.detail : "计划不满足质量门禁") +
              "；本轮不执行对应叶子，run 最多 partial",
            {
              score: quality.score,
              threshold: quality.threshold,
              dimensions: quality.dimensions,
              gaps: quality.gaps.slice(0, 5),
              resplitAttempts: state.planQuality.resplitAttempts || 0,
              maxReplans: state.planQuality.maxAttempts || 0,
              unresolvedLeaves: state.planQuality.leaves,
            }
          );
          state.steps.push({
            agent: "planner",
            label: "质量不足",
            status: "fail",
            detail:
              "计划质量 score=" +
              quality.score +
              " < 阈值 " +
              quality.threshold +
              "：" +
              (firstGap ? firstGap.detail : "计划不满足质量门禁") +
              "（run 最多只能 partial）",
          });
          if (leaves.length) {
            state.steps.push({
              agent: "planner",
              label: "跳过低质量叶子",
              status: "done",
              detail:
                previewIds(leaves.map(function (leaf) { return leaf.id; }), 10).text +
                " 本轮不执行（质量不足）",
            });
          }
          syncPlanState(state);
          saveRuns();
        }

        // 低分重拆：一次 planner 调用（解析失败再走一次修复阶梯），把 root.children 换成
        // 新的可执行子项；返回 {ok}，失败不破坏原计划（buildChildren 成功后才回写）。
        async function resplitLowQualityPlan(quality) {
          var leafLines = flattenLeaves(state.tree)
            .map(function (leaf) {
              return "- " + leaf.id + "：" + leaf.goal + "（验收：" + leaf.verify + "）";
            })
            .join("\n");
          var gapLines = quality.gaps
            .slice(0, 8)
            .map(function (gap) {
              return "- [" + gap.dimension + "] " + gap.detail;
            })
            .join("\n");
          var prompt = [
            "你是 AutoHarness 的递归 planner。当前计划质量不达标，请按整体任务 / 验收重新拆一次，拆到每个叶子都能一次执行并验证。",
            "",
            "【整体任务】" + truncate(state.task, 1200),
            "【类型】" + state.type,
            "【整体验收（原文，不得截断或改写）】" + (state.acceptance || "（未给出，按需求合理推断）"),
            "",
            "【当前计划（" + quality.leafCount + " 个叶子）】",
            leafLines || "（无）",
            "",
            "【质量缺口（score=" + quality.score + "，阈值 " + quality.threshold + "）】",
            gapLines || "（无）",
            "",
            "【必须做到的】",
            "1. 叶子合起来覆盖全部交付物 / 整体验收的每一项；",
            "2. 每个叶子一次可执行（goal 只做一件事），verify 必须含可执行命令或可核对产物；",
            "3. 按依赖顺序排列；有先后依赖时用「先 / 然后 / 最后」写清顺序；",
            "4. 只输出一个 JSON 对象：",
            '   {"leaf": false, "children": [{"title": "...", "goal": "...", "verify": "...", "leaf": true}, ...]}',
            "5. 子项数量 >= 2；不允许省略号或占位符。",
          ].join("\n");
          var text = "";
          try {
            var res = await spawn("planner", prompt);
            text = extractText(res && res.output);
          } catch (e) {
            if (isBudgetError(e)) return { ok: false, reason: "budget" };
            addWarning(state, "plan-quality", "计划质量重拆失败：" + errText(e) + "（保持原计划）", {
              score: quality.score,
            });
            return { ok: false, reason: "spawn-error" };
          }
          var parsed = parseNodePlanResult(text);
          if (!parsed.ok && budget < budgetLimits.maxCalls && state.usage.calls < maxRunCalls) {
            var resolved = await resolvePlannerOutputWithRetry({
              text: text,
              node: state.tree,
              task: state.task,
              spawn: async function (role, retryPrompt) {
                var r = await spawn(role, retryPrompt);
                return extractText(r && r.output);
              },
              retries: 1,
              onRetry: function (ev) {
                state.steps.push({
                  agent: "planner",
                  label: "质量重拆解析重试",
                  status: "done",
                  detail: "strategy=" + ev.strategy + "（attempt " + ev.attempt + "），reason: " + (ev.detail || "parse-error"),
                });
              },
            });
            if (resolved.ok) parsed = resolved.parsed;
          }
          if (!parsed.ok) {
            state.steps.push({
              agent: "planner",
              label: "质量重拆失败",
              status: "fail",
              detail: "planner 输出无法解析（reason: parse-error）",
            });
            return { ok: false, reason: "parse-error" };
          }
          var children =
            parsed.plan && parsed.plan.leaf !== true && Array.isArray(parsed.plan.children)
              ? parsed.plan.children
              : [];
          if (children.length < 2) {
            state.steps.push({
              agent: "planner",
              label: "质量重拆未拆开",
              status: "fail",
              detail: "planner 仍返回单叶子或不足 2 个可执行子项",
            });
            return { ok: false, reason: "still-coarse" };
          }
          // 只接受「可执行子项」；leaf:false 的子项没有展开，不能直接当叶子交给 executor。
          var notExecutable = children.filter(function (spec) {
            return spec && typeof spec === "object" && spec.leaf === false;
          }).length;
          if (notExecutable) {
            state.steps.push({
              agent: "planner",
              label: "质量重拆未拆开",
              status: "fail",
              detail: "重拆结果里有 " + notExecutable + " 个子项仍是 leaf:false（未拆到可执行叶子）",
            });
            return { ok: false, reason: "not-executable" };
          }
          var parent = { id: (state.tree && state.tree.id) || "root", children: [] };
          var kids = buildChildren(parent, children);
          if (kids.length < 2) {
            state.steps.push({
              agent: "planner",
              label: "质量重拆未拆开",
              status: "fail",
              detail: "重拆结果没有形成可执行子项",
            });
            return { ok: false, reason: "build-failed" };
          }
          var before = flattenLeaves(state.tree).length;
          state.tree.children = kids;
          state.tree.increments = [];
          state.tree.leaf = false;
          state.tree.degraded = "";
          state.tree.weakContract = false;
          state.tree.contractGap = false;
          state.tree.qualityGap = false;
          state.tree.status = "pending";
          state.tree.children.forEach(function walk(node) {
            node.qualityGap = false;
            node.contractGap = false;
            node.overCap = false;
            if (node.status !== "done" && node.status !== "fail") node.status = "pending";
            (node.children || []).forEach(walk);
          });
          state.planQuality = Object.assign({}, state.planQuality || {}, {
            leafCount: flattenLeaves(state.tree).length,
          });
          state.steps.push({
            agent: "planner",
            label: "质量重拆成功",
            status: "done",
            detail: "按质量缺口重拆：" + before + " 个叶子 → " + flattenLeaves(state.tree).length + " 个可执行叶子",
          });
          syncPlanState(state);
          saveRuns();
          return { ok: true };
        }

        async function enforcePlanQuality() {
          var quality = computePlanQuality(state.tree, {
            task: state.task,
            acceptance: state.acceptance,
            threshold: runPlanQualityThreshold,
          });
          // 门禁范围：至少 2 条交付物才判定拆解质量。单交付物任务没有「拆分」可谈，
          // 不因为验收描述偏文字化就把整个 run 挡在执行前（质量分仍落库，供面板查看）。
          var enforceable = quality.deliverables.length >= 2;
          state.planQuality = {
            score: quality.score,
            dimensions: quality.dimensions,
            gaps: quality.gaps.slice(0, 12),
            gapCount: quality.gaps.length,
            weights: quality.weights,
            threshold: quality.threshold,
            passed: quality.passed,
            enforced: enforceable,
            qualityGap: false,
            resplitAttempts: 0,
            maxAttempts: Number(maxReplans) || 0,
            leafCount: quality.leafCount,
            at: Date.now(),
          };
          // 新一次评估：先清掉上一轮留下的 qualityGap 标记（resume 后重新判定）。
          flattenLeaves(state.tree).forEach(function (leaf) {
            leaf.qualityGap = false;
          });
          state.steps.push({
            agent: "planner",
            label: "计划质量 " + quality.score,
            status: quality.passed ? "done" : "fail",
            detail:
              "score=" +
              quality.score +
              "（阈值 " +
              quality.threshold +
              "）· " +
              qualityDimensionsText(quality.dimensions) +
              (enforceable ? "" : " · 交付物不足 2 条，本轮不做质量门禁"),
          });
          if (quality.passed || !enforceable) {
            syncPlanState(state);
            saveRuns();
            return { ok: true, quality: quality };
          }
          while (state.planQuality.resplitAttempts < state.planQuality.maxAttempts) {
            if (budget >= budgetLimits.maxCalls || state.usage.calls >= maxRunCalls) {
              addWarning(
                state,
                "plan-quality",
                "计划质量重拆前调用预算已用尽：质量不足保持，本轮不执行低质量叶子",
                { score: quality.score, threshold: quality.threshold }
              );
              break;
            }
            state.planQuality.resplitAttempts++;
            state.steps.push({
              agent: "planner",
              label: "质量重拆",
              status: "done",
              detail:
                "score=" +
                quality.score +
                " < 阈值 " +
                quality.threshold +
                "：第 " +
                state.planQuality.resplitAttempts +
                " / " +
                state.planQuality.maxAttempts +
                " 次（受 maxReplans 约束）",
            });
            saveRuns();
            var resplit = await resplitLowQualityPlan(quality);
            if (!resplit.ok) continue;
            quality = computePlanQuality(state.tree, {
              task: state.task,
              acceptance: state.acceptance,
              threshold: runPlanQualityThreshold,
            });
            Object.assign(state.planQuality, {
              score: quality.score,
              dimensions: quality.dimensions,
              gaps: quality.gaps.slice(0, 12),
              gapCount: quality.gaps.length,
              threshold: quality.threshold,
              passed: quality.passed,
              leafCount: quality.leafCount,
              at: Date.now(),
            });
            state.steps.push({
              agent: "planner",
              label: "重拆后质量 " + quality.score,
              status: quality.passed ? "done" : "fail",
              detail:
                "score=" + quality.score + "（阈值 " + quality.threshold + "）· " + qualityDimensionsText(quality.dimensions),
            });
            if (quality.passed) break;
          }
          if (!quality.passed) {
            markPlanQualityGap(quality);
            return { ok: false, quality: quality };
          }
          syncPlanState(state);
          saveRuns();
          return { ok: true, quality: quality };
        }

        // P3 门禁调用点：契约不足时不再重复评估（先修契约），质量不足按同样的方式收口。
        if (state.tree && !state.contractGap) {
          await enforcePlanQuality();
        }

        async function resplitContractLeaves(leaves) {
          var limit = Math.min(leaves.length, 5);
          for (var ri = 0; ri < limit; ri++) {
            var snapshot = leaves[ri];
            var leaf = findNodeById(state.tree, snapshot.id);
            if (!leaf || !leaf.leaf) continue;
            if (budget >= budgetLimits.maxCalls || state.usage.calls >= maxRunCalls) {
              addWarning(state, "contract-resplit", "重拆前调用预算已用尽：" + leaf.id + " 保持契约不足", {
                nodeId: leaf.id,
                phase: "contract-resplit",
              });
              break;
            }
            var rePrompt = [
              "你是 AutoHarness 的递归 planner。上一次计划在这个位置给出了不可执行的叶子（占位或输出无法解析），请重新拆一次。",
              "",
              "【整体任务】" + truncate(state.task, 1200),
              "【类型】" + state.type,
              "【整体验收（原文，不得截断或改写）】" + (state.acceptance || "（未给出，按需求合理推断）"),
              "【需要重拆的叶子 " + leaf.id + "】" + leaf.goal,
              "【它的验收】" + (leaf.verify || "（未给出）"),
              "【上一次的问题】" +
                (leaf.degraded === "parse-error"
                  ? "planner 输出无法解析（parse-error）"
                  : "goal/verify 是占位符或空泛描述"),
              "",
              "【必须做到的】",
              "1. 请给出可执行叶子：goal 是具体的产物/改动；verify 必须含可执行命令或可核对产物（命令、断言、文件路径、检查点、证据清单）。",
              "2. 只输出一个 JSON 对象，二选一：",
              '   - 一次可完成：{"leaf": true, "goal": "...", "verify": "..."}',
              '   - 仍需拆：{"leaf": false, "children": [{"title": "...", "goal": "...", "verify": "...", "leaf": true}, ...]}',
              '3. 不允许使用省略号或占位符（"..."、"完成 XX"、"做好 XX"）。',
              "4. 子项合起来要覆盖这个叶子的目标与验收，不要重复父节点目标。",
            ].join("\n");
            var text;
            try {
              var reRes = await spawn("planner", rePrompt);
              text = extractText(reRes && reRes.output);
            } catch (e) {
              if (isBudgetError(e)) {
                addWarning(state, "contract-resplit", "重拆 " + leaf.id + " 时调用预算耗尽；按契约不足处理", {
                  nodeId: leaf.id,
                  phase: "contract-resplit",
                });
                break;
              }
              addWarning(state, "contract-resplit", "重拆 " + leaf.id + " 失败：" + errText(e) + "；按契约不足处理", {
                nodeId: leaf.id,
                phase: "contract-resplit",
              });
              state.steps.push({
                agent: "planner",
                label: "重拆失败 " + leaf.id,
                status: "fail",
                detail: truncate(errText(e), 140),
              });
              continue;
            }
            var reParsed = parseNodePlanResult(text);
            if (!reParsed.ok) {
              // P1-A：重拆输出不可解析时先走修复阶梯（修复 JSON → 极简提示），仍失败才算契约不足。
              if (budget < budgetLimits.maxCalls && state.usage.calls < maxRunCalls) {
                var reResolved = await resolvePlannerOutputWithRetry({
                  text: text,
                  node: leaf,
                  task: state.task,
                  spawn: async function (role, prompt) {
                    var rr = await spawn(role, prompt);
                    return extractText(rr && rr.output);
                  },
                  retries: 2,
                  onRetry: function (ev) {
                    noteSubPlannerEvent({
                      event: "parse-retry",
                      node: leaf,
                      strategy: ev.strategy,
                      attempt: ev.attempt,
                    });
                  },
                });
                if (reResolved.ok) {
                  reParsed = reResolved.parsed;
                }
              }
            }
            if (!reParsed.ok) {
              addWarning(
                state,
                "contract-resplit",
                "重拆 " + leaf.id + " 的输出仍无法解析（parse-error）；按契约不足处理",
                { nodeId: leaf.id, reason: "parse-error", phase: "contract-resplit" }
              );
              state.steps.push({
                agent: "planner",
                label: "重拆失败 " + leaf.id,
                status: "fail",
                detail: "planner 输出仍无法解析（reason: parse-error）",
              });
              continue;
            }
            if (reParsed.plan.leaf === true) {
              var nextGoal = reParsed.plan.goal || "";
              var nextVerify = reParsed.plan.verify || "";
              if (!nextGoal || isPlaceholderText(nextGoal) || isPlaceholderText(nextVerify)) {
                addWarning(state, "contract-resplit", "重拆 " + leaf.id + " 仍返回占位叶子；按契约不足处理", {
                  nodeId: leaf.id,
                  goal: nextGoal,
                  verify: nextVerify,
                  phase: "contract-resplit",
                });
                state.steps.push({
                  agent: "planner",
                  label: "重拆仍占位 " + leaf.id,
                  status: "fail",
                  detail: "重拆后的 goal/verify 仍是占位符",
                });
                continue;
              }
              leaf.goal = nextGoal;
              leaf.title = nextGoal;
              leaf.verify = nextVerify;
              leaf.degraded = "";
              leaf.weakContract = false;
              state.steps.push({
                agent: "planner",
                label: "重拆成功 " + leaf.id,
                status: "done",
                detail: "更新叶子契约（仍是单个可执行叶子）",
              });
              continue;
            }
            if (!Array.isArray(reParsed.plan.children) || !reParsed.plan.children.length) {
              state.steps.push({
                agent: "planner",
                label: "重拆失败 " + leaf.id,
                status: "fail",
                detail: "planner 没有给出可拆子项",
              });
              continue;
            }
            // 重拆返回的是子项清单：先按路径 id 建子节点；其中仍标 leaf:false 的
            // 再递归展开一次（预算不足时把它当叶子保留，不丢内容）。
            async function expandReSplitChildren(target, specs) {
              var kids = buildChildren(target, specs);
              target.leaf = false;
              target.children = kids;
              target.increments = [];
              for (var ki = 0; ki < kids.length; ki++) {
                var kid = kids[ki];
                if (kid.leaf) {
                  if (!kid.verify) kid.verify = DEFAULT_VERIFY;
                  continue;
                }
                if (budget >= budgetLimits.maxCalls || state.usage.calls >= maxRunCalls) {
                  kid.leaf = true;
                  if (!kid.verify) kid.verify = DEFAULT_VERIFY;
                  continue;
                }
                var sub = await planTree({
                  task: kid.goal,
                  type: state.type,
                  acceptance: kid.verify,
                  maxDepth: Math.max(
                    1,
                    budgetLimits.maxDepth - String(kid.id || "P1").split(".").length
                  ),
                  planBudget: Math.max(
                    1,
                    Math.min(8, budgetLimits.planBudget - (state.tree.planCalls || 0))
                  ),
                  maxLeaves: Math.min(10, budgetLimits.maxLeaves),
                  spawn: async function (role, prompt) {
                    var r = await spawn(role, prompt);
                    return extractText(r && r.output);
                  },
                  promptFor: plannerPrompt,
                  onStep: noteSubPlannerEvent,
                });
                if (sub && Array.isArray(sub.children) && sub.children.length) {
                  graftChildren(kid, sub.children);
                } else {
                  kid.leaf = true;
                  if (!kid.verify) kid.verify = DEFAULT_VERIFY;
                }
              }
              return kids;
            }

            var directKids = await expandReSplitChildren(leaf, reParsed.plan.children);
            if (!directKids.length) continue;
            graftChildren(leaf, directKids);
            leaf.status = "pending";
            state.steps.push({
              agent: "planner",
              label: "重拆成功 " + leaf.id,
              status: "done",
              detail: "重拆为 " + flattenLeaves(leaf).length + " 个可执行叶子（路径 id 已重写）",
            });
            syncPlanState(state);
            saveRuns();
          }
          state.current = null;
        }

        state.phases = panelPhasesFromTree(state.tree);
        state.phase = "executing";
        state.status = "executing";
        state.current = null;
        saveRuns();

        // ===================== 叶子闭环（executor → verifier → reflector） =====================
        var maxAttempts = 3;
        async function runIncrement(leaf) {
          checkPaused();
          var attempts = 0;
          var passed = false;
          var feedback = "";
          // P1-B：叶子执行摘要（executor 产物/结论 + verifier 判定 + 是否发现新需求），
          // 给 replan checkpoint / 惰性规划当上下文。
          var lastExecutorText = "";
          var lastVerifierText = "";
          // B4：记录这个叶子实际消耗的子代理调用数，结束时更新 EWMA 成本模型。
          var leafCallsBefore = budget;
          leaf.status = "running";
          while (!passed && attempts < maxAttempts) {
            attempts++;
            var ePrompt =
              attempts === 1
                ? "你是 AutoHarness 的 executor。完成这个叶子节点：" + leaf.id + " —— " + leaf.goal + "。验收：" + leaf.verify + "。完成后用一句话说明你做了什么。"
                : "你是 AutoHarness 的 executor。这个叶子节点上次验证失败，诊断建议：" + feedback + "。请修复叶子节点 " + leaf.id + "（" + leaf.goal + "），验收：" + leaf.verify + "。完成后说明你改了什么。";
            var eRes = await spawn("executor", ePrompt);
            lastExecutorText = extractText(eRes && eRes.output);
            // K2：executor 真正启动成功才记一轮尝试（预算在 spawn 前耗尽时不虚增 attempts）。
            // 兜底：旧 run（热重载前创建）可能没有 leafAttempts 账本。
            if (!state.leafAttempts || typeof state.leafAttempts !== "object") state.leafAttempts = {};
            state.leafAttempts[leaf.id] = (Number(state.leafAttempts[leaf.id]) || 0) + 1;
            state.steps.push({ agent: "executor", label: (attempts === 1 ? "执行 " : "修复 ") + leaf.id, status: "done", detail: truncate(lastExecutorText, 140) });

            var vs = VERIFY_STRATEGY[state.type] || VERIFY_STRATEGY.code;
            var rubric = VERIFY_RUBRIC[state.type] || VERIFY_RUBRIC.code;
            var rubricText = rubric
              .map(function (r) {
                var i = r.indexOf("|");
                var w = r.slice(0, i);
                var item = r.slice(i + 1);
                return "- " + item + "（" + (w === "hard" ? "硬性" : "权重" + w) + "）";
              })
              .join("\n");
            var vPrompt = [
              "你是 AutoHarness 的 verifier。当前验证策略：" + vs.name + "。",
              vs.guide,
              "叶子节点 " + leaf.id + " 的验收标准：" + leaf.verify,
              state.acceptance ? "【整体验收（与 planner 同一份原文，不得截断或改写）】" + state.acceptance : "",
              "",
              "【评分表】（逐项判定；硬性项不通过直接 FAIL）",
              rubricText,
              "",
              "【要求】",
              "1. 必须实际执行/检查，不要凭感觉；code 类型必须真实运行命令并写明 exit code。",
              "2. 回答必须以 VERDICT: PASS 或 VERDICT: FAIL 开头（第一行就是它，不要写任何其他内容在前面）。",
              "3. 没有 VERDICT 行一律按 FAIL 处理；后文里的『通过 / 不通过』不能改变 VERDICT。",
              "4. 第二行起逐项写：- <项>：[通过/不通过] <简短证据>。",
              "5. 不要请求人工确认；无法确证时给出最可能判定并注明不确定点。",
              "6. 判定口径：只依据「验收标准」是否满足来判定；次要建议、风格、命名等写进理由里，但不要因此改判 FAIL。",
            ];
            if (state.type === "code") {
              vPrompt.push(
                "7. 另起一行写 `MAIN_EXIT: <主验证命令的退出码>`（0 = 成功）。负向测试/反例（删文件、改坏配置等「本应失败」的检查）的退出码只写进理由并标注「反例/预期失败」，不要写进 MAIN_EXIT，也不要因为反例返回 1 就改判 FAIL。"
              );
            }
            var vRes = await spawn("verifier", vPrompt.join("\n"));
            var vText = extractText(vRes && vRes.output);
            lastVerifierText = vText;
            passed = judgeVerdict(vText, state.type);
            var verdict = passed ? "PASS" : "FAIL";
            state.steps.push({
              agent: "verifier",
              label: "验证 " + leaf.id,
              status: passed ? "done" : "fail",
              verdict: verdict,
              detail:
                "VERDICT: " +
                verdict +
                "，" +
                truncate(vText.replace(/^\s*VERDICT:\s*(?:PASS|FAIL)[^\n]*\n?/i, ""), 140),
            });

            if (!passed && attempts < maxAttempts) {
              feedback = vText;
              var rRes = await spawn("reflector", "你是 AutoHarness 的 reflector。叶子节点 " + leaf.id + " 验证失败：" + vText + "。分析根因并给出具体、可执行的修复建议（一两句话）。");
              feedback = extractText(rRes && rRes.output);
              state.steps.push({ agent: "reflector", label: "反思 " + leaf.id, status: "done", detail: truncate(feedback, 140) });
            }
          }
          leaf.status = passed ? "done" : "fail";
          if (!passed) {
            state.steps.push({ agent: "verifier", label: "放弃 " + leaf.id, status: "fail", detail: maxAttempts + " 次尝试未通过" });
          }
          // P1-B：落库叶子摘要 —— replan checkpoint 用 executor 的产物/结论、verifier 的
          // 判定与失败原因判断剩余计划是否仍成立；命中「新需求」时触发新增叶子。
          state.leafDigest = state.leafDigest && typeof state.leafDigest === "object" ? state.leafDigest : {};
          var verdictText = String(lastVerifierText || "").replace(/^\s*VERDICT\s*[:：]\s*(?:PASS|FAIL)[^\n]*\n?/i, "");
          state.leafDigest[leaf.id] = {
            status: leaf.status,
            executor: truncate(lastExecutorText, 400),
            verifier: (passed ? "PASS" : "FAIL") + "｜" + truncate(verdictText || lastVerifierText, 300),
            reflector: truncate(feedback, 300),
            newRequirement: NEW_REQUIREMENT_RE.test(
              String(lastExecutorText) + "\n" + String(lastVerifierText) + "\n" + String(feedback)
            ),
            at: Date.now(),
          };
          // B4：每叶结束按实际 calls 更新 EWMA；除数 = clamp(ewma, 2, 8)，
          // 落库 costModel（含样本数与除数来源），并重算「按实测成本还能跑多少叶子」
          // 写入 dynamicLeafCap 供面板展示。注意：不中途取消已排队的 pending 叶子 ——
          // 单次执行预算内的叶子仍按规划顺序执行，避免把已经计划好的工作丢掉。
          var leafCalls = Math.max(0, budget - leafCallsBefore);
          var prevDivisor = state.costModel ? state.costModel.divisor : EWMA_CALLS_PER_LEAF;
          state.costModel = updateCostModel(state.costModel || createCostModel(), leafCalls);
          state.dynamicLeafCap = resolveLeafCap(
            budgetLimits.maxCalls,
            state.tree.planCalls || 0,
            state.costModel.divisor
          );
          if (state.costModel.divisor !== prevDivisor) {
            state.costModel.divisorChangedAt = Date.now();
          }
          saveRuns();
          return passed;
        }

        // ===================== 递归执行：只跑叶子，分支聚合，失败不阻塞兄弟 =====================
        async function executeNode(node) {
          checkPaused();
          if (!node) return false;
          if (node.status === "done") return true;
          if (node.leaf) {
            // P1-A：planner 输出解析失败降级的叶子绝不交给 executor（旧 run / 旧计划的兜底）。
            // 标成契约不足后本轮跳过，run 最多 partial；resume 会重新规划或重拆。
            if (node.degraded === "parse-error") {
              node.contractGap = true;
              if (node.status !== "done" && node.status !== "fail") node.status = "pending";
              if (!state.parseSkipShown) {
                state.parseSkipShown = true;
                addWarning(
                  state,
                  "parse-error-skipped",
                  "planner 输出解析失败降级的叶子本轮不执行（禁止把 parse-error 叶子交给 executor）",
                  { leaves: [node.id] }
                );
                state.steps.push({
                  agent: "planner",
                  label: "跳过 parse-error 叶子",
                  status: "done",
                  detail: node.id + " 是解析失败降级的占位叶子：不执行，run 最多 partial",
                });
              }
              syncPlanState(state);
              saveRuns();
              return false;
            }
            // B5：重拆后仍是占位的叶子本轮不执行（run 最多 partial），resume 时若
            // 契约已被修好（contractGap 清除）才继续跑。
            if (node.contractGap) {
              if (!state.contractSkippedShown) {
                state.contractSkippedShown = true;
                addWarning(state, "contract-gap-skipped", "契约不足的叶子本轮不执行：占位/空泛契约无法验收", {
                  leaves: flattenLeaves(state.tree)
                    .filter(function (leaf) { return leaf.contractGap; })
                    .map(function (leaf) { return leaf.id; })
                    .slice(0, 10),
                });
              }
              return false;
            }
            // P3：计划质量不足的叶子本轮同样不执行（run 最多 partial）；
            // resume 后重新评分，质量达标才清掉标记继续跑。
            if (node.qualityGap) {
              if (!state.qualitySkippedShown) {
                state.qualitySkippedShown = true;
                addWarning(state, "plan-quality-skipped", "计划质量不足的叶子本轮不执行：低质量计划不交给 executor", {
                  leaves: flattenLeaves(state.tree)
                    .filter(function (leaf) { return leaf.qualityGap; })
                    .map(function (leaf) { return leaf.id; })
                    .slice(0, 10),
                });
              }
              return false;
            }
            // 规划期超叶子估算上限的叶子本轮不执行；resume 清掉 overCap 后再跑。
            if (node.overCap && node.status === "pending") return false;
            state.current = node.id;
            var ok = await runIncrement(node);
            // P1-B ADaPT：失败叶子 3 次后当成子项目再拆一次；子叶子全部通过才算 done。
            if (!ok) {
              var adapted = await adaptSplitLeaf(node);
              if (adapted) ok = await executeNode(node);
            }
            syncPlanState(state);
            saveRuns();
            // P1-B replan checkpoint：每个叶子结束后评估剩余计划（失败 / 新需求 / 例行检查）。
            try {
              await replanCheckpoint(node, ok ? detectReplanKind(node) : "leaf-failed");
            } catch (e) {
              // 预算错误交给 executeRound 统一收口（pending + partial）；其它错误不阻塞兄弟分支。
              if (isBudgetError(e)) throw e;
              addWarning(state, "replan-error", "重规划检查异常（保持原计划）：" + errText(e), {
                triggerLeaf: node.id,
              });
            }
            syncPlanState(state);
            saveRuns();
            return ok;
          }
          node.status = "running";
          var kids = node.children || [];
          for (var ci = 0; ci < kids.length; ci++) {
            checkPaused();
            await executeNode(kids[ci]);
            // 暂停请求可能在子节点执行期间到达；子节点本身已完成，兄弟节点不再开始。
            checkPaused();
            syncPlanState(state);
          }
          node.status = rollup(node);
          syncPlanState(state);
          saveRuns();
          return node.status === "done";
        }

        // 每一轮执行都重新从树上跑未完成叶子；done 子树直接跳过。
        async function executeRound() {
          var exhausted = false;
          try {
            await executeNode(state.tree);
          } catch (e) {
            if (!isBudgetError(e)) throw e;
            // 执行期预算耗尽不是 run error：没跑到的叶子标 pending，run 按 partial 收尾。
            exhausted = true;
            settleAfterBudget(state.tree);
            // overCap 叶子本轮本来就不执行，不能算进「预算耗尽欠下的 pending」。
            var budgetPending = budgetPendingSummary(state.tree);
            var hardCap = !!(e && e.ahRunCap);
            addWarning(
              state,
              "execution-budget",
              (hardCap
                ? "run 累计调用达到硬上限（" + state.usage.calls + " / " + maxRunCalls + "）："
                : "子代理调用预算耗尽（" + budget + " / " + budgetLimits.maxCalls + "）：") +
                budgetPending.pending +
                " 个叶子保留为 pending" +
                (budgetPending.overCap ? "（另有 " + budgetPending.overCap + " 个超限叶子 pending，见 leaf-cap-skipped）" : "") +
                "，可 resume 继续",
              {
                totalCalls: budget,
                maxCalls: budgetLimits.maxCalls,
                runCalls: state.usage.calls,
                maxRunCalls: maxRunCalls,
                hardCap: hardCap,
                pendingLeaves: budgetPending.pending,
                overCapLeaves: budgetPending.overCap,
              }
            );
            state.steps.push({
              agent: "executor",
              label: hardCap ? "run 调用硬上限" : "执行预算耗尽",
              status: "fail",
              detail: hardCap
                ? "run 累计 " + state.usage.calls + " / " + maxRunCalls + " 次；剩余叶子标 pending，可 resume 继续"
                : "已跑 " + budget + " / " + budgetLimits.maxCalls + " 次；剩余叶子标 pending，可 resume 继续",
            });
          }
          syncPlanState(state);
          return exhausted;
        }

        // run 级整体验收：叶子全结束后，用同一份原始 acceptance 再判一次整体，
        // 防止「每个叶子都过、但整体只完成了一部分」被标成 done。
        async function runAcceptance() {
          var acceptance = String(state.acceptance || "").trim();
          if (!acceptance) return { passed: true, skipped: true, reason: "no-acceptance" };
          if (budget >= budgetLimits.maxCalls || state.usage.calls >= maxRunCalls) {
            addWarning(state, "run-acceptance-skipped", "调用预算已耗尽，未能执行 run 级整体验收；本轮最多 partial", {
              runCalls: state.usage.calls,
              maxRunCalls: maxRunCalls,
            });
            state.steps.push({
              agent: "verifier",
              label: "整体验收",
              status: "fail",
              detail: "调用预算耗尽，未能执行整体验收（run 最多 partial）",
            });
            return { passed: false, skipped: true, reason: "budget" };
          }
          var leaves = flattenLeaves(state.tree);
          var leafLines = leaves
            .map(function (leaf) {
              return "- " + leaf.id + " [" + leaf.status + "] goal=" + leaf.goal + " | verify=" + leaf.verify;
            })
            .join("\n");
          var evidenceLines = (state.steps || [])
            .slice(-60)
            .map(function (step) {
              return "- " + step.agent + "/" + step.label + " (" + step.status + ")" + (step.detail ? "：" + truncate(step.detail, 240) : "");
            })
            .join("\n");
          var prompt = [
            "你是 AutoHarness 的 run 级验收 verifier。所有叶子已经结束，请对照【整体验收】判断整个 run 是否真正达标。",
            "【整体验收（原文，与 planner/leaf verifier 同一份，不得截断或改写）】",
            acceptance,
            "",
            "【计划契约缺口】" + (state.contractGap ? "有：" + JSON.stringify(state.contractGap.gaps || []).slice(0, 800) : "无"),
            "【叶子结果】",
            leafLines || "（没有叶子）",
            "【执行证据摘要】",
            evidenceLines || "（没有执行记录）",
            "",
            "【要求】",
            "1. 必须逐项核对整体验收；只满足部分项 → FAIL。",
            "2. 回答第一行必须是 VERDICT: PASS 或 VERDICT: FAIL；没有 VERDICT 行按 FAIL。",
            "3. 第二行起写 - <验收项>：[通过/不通过] <可核对证据>。",
            "4. 不要因为叶子自称完成就放过；以可核对产物/命令/证据为准。",
          ].join("\n");
          var text = "";
          try {
            var res = await spawn("run-verifier", prompt);
            text = extractText(res && res.output);
          } catch (e) {
            if (!isBudgetError(e)) throw e;
            addWarning(state, "run-acceptance-skipped", "整体验收调用时预算耗尽；本轮最多 partial", {
              runCalls: state.usage.calls,
              maxRunCalls: maxRunCalls,
            });
            state.steps.push({
              agent: "verifier",
              label: "整体验收",
              status: "fail",
              detail: "整体验收调用时预算耗尽（run 最多 partial）",
            });
            return { passed: false, skipped: true, reason: "budget" };
          }
          var passed = judgeVerdict(text, state.type);
          state.steps.push({
            agent: "verifier",
            label: "整体验收",
            status: passed ? "done" : "fail",
            verdict: passed ? "PASS" : "FAIL",
            detail:
              "VERDICT: " +
              (passed ? "PASS" : "FAIL") +
              "｜" +
              truncate(text.replace(/^\s*VERDICT\s*[:：]\s*(?:PASS|FAIL)[^\n]*\n?/i, ""), 180),
          });
          if (!passed) {
            addWarning(state, "run-acceptance", "整体验收未通过：叶子完成不等于整体 acceptance 达标", {
              leaves: leaves.length,
              doneLeaves: leaves.filter(function (leaf) { return leaf.status === "done"; }).length,
            });
          }
          return { passed: passed, skipped: false, text: truncate(text, 600) };
        }

        // 首轮执行 + K5 有界自动续跑：partial 后重试 fail/pending 叶子，最多 N 轮。
        var budgetExhausted = await executeRound();
        var autoRounds = 0;
        while (
          !budgetExhausted &&
          autoRounds < autoResumeMaxRounds &&
          state.tree.status !== "done"
        ) {
          var retry = retryableLeaves(state.tree);
          if (!retry.length || budget >= budgetLimits.maxCalls || state.usage.calls >= maxRunCalls) break;
          autoRounds++;
          clearOverCap(state.tree);
          state.autoResume = {
            rounds: autoRounds,
            maxRounds: autoResumeMaxRounds,
            totalRounds: ((state.autoResume && state.autoResume.totalRounds) || 0) + 1,
          };
          state.steps.push({
            agent: "auto-resume",
            label: "自动续跑 第" + autoRounds + "轮",
            status: "done",
            detail:
              "重试 " +
              retry.length +
              " 个失败/pending 叶子（上限 " +
              autoResumeMaxRounds +
              " 轮；run 调用 " +
              state.usage.calls +
              " / " +
              maxRunCalls +
              "）",
          });
          saveRuns();
          budgetExhausted = await executeRound();
        }
        state.autoResume = {
          rounds: autoRounds,
          maxRounds: autoResumeMaxRounds,
          totalRounds: ((state.autoResume && state.autoResume.totalRounds) || 0),
        };

        // P1-B：重规划新增的叶子若挂在已结束的分支下，本轮不会自然执行 —— 用额外轮补跑。
        // 轮数受 maxReplans 与调用预算双重约束，不会死循环；预算耗尽即停止并 partial。
        var replanRounds = 0;
        while (
          !budgetExhausted &&
          Number(state.replans.maxReplans) > 0 &&
          replanRounds < Math.max(1, Number(state.replans.maxReplans) || 1) &&
          !state.replanExhausted
        ) {
          var fresh = replanAddedPendingLeaves();
          if (!fresh.length) break;
          if (budget >= budgetLimits.maxCalls || state.usage.calls >= maxRunCalls) break;
          replanRounds++;
          state.steps.push({
            agent: "planner",
            label: "执行重规划新增叶子",
            status: "done",
            detail: fresh.length + " 个新增叶子（第 " + replanRounds + " 轮，重规划后继续）",
          });
          saveRuns();
          budgetExhausted = await executeRound();
        }

        var acceptanceResult = await runAcceptance();
        state.acceptanceResult = acceptanceResult;
        state.acceptancePassed = acceptanceResult.passed;
        syncPlanState(state);
        var skippedOverCap = overCapPendingLeaves(state.tree);
        if (skippedOverCap.length) {
          var skippedIds = skippedOverCap.map(function (leaf) { return leaf.id; });
          var skippedPreview = previewIds(skippedIds, 10);
          addWarning(
            state,
            "leaf-cap-skipped",
            "本轮执行跳过 " + skippedOverCap.length + " 个超过叶子估算上限的叶子；它们保持 pending，resume 会重新给预算再执行",
            { skippedCount: skippedOverCap.length, skippedLeaves: skippedPreview.shown }
          );
          state.steps.push({
            agent: "planner",
            label: "跳过超限叶子",
            status: "done",
            detail: skippedPreview.text + "；保持 pending，resume 后执行",
          });
        }
        state.current = null;
        state.phase = "done";
        // P1-B：重规划超限（需要的修订被 maxReplans / 预算挡住）时本轮最多 partial。
        var fullyDone =
          state.tree.status === "done" &&
          !state.contractGap &&
          !(state.planQuality && state.planQuality.qualityGap) &&
          !state.replanExhausted &&
          acceptanceResult.passed !== false &&
          !budgetExhausted;
        state.status = fullyDone ? "done" : "partial";
        // 结算本段耗时后再算指标，保证 elapsedMs 与 usage.elapsedMs 一致；
        // 终态 run 追加一行到 ~/.dsh/autoharness-metrics.jsonl（每个 run 一行）。
        closeUsage();
        settleRunMetrics(state);
        saveRuns();
        return {
          runId: state.runId,
          status: state.status,
          phases: state.phases,
          plan: state.plan,
          steps: state.steps,
          warningCount: (state.warnings || []).length,
          usage: state.usage,
          metrics: state.metrics,
          budget: state.budget,
          costModel: state.costModel,
          finalLeafCap: state.finalLeafCap,
          dynamicLeafCap: state.dynamicLeafCap,
          acceptancePassed: acceptanceResult.passed,
          autoResume: state.autoResume,
          contractGap: state.contractGap || null,
          // P2：交付物拆分校验结果（检查 / 清单 / 重试次数 / 是否已拆成功）。
          deliverableGate: state.deliverableGate || null,
          // P3：计划质量（score / dimensions / gaps / 阈值 / 重拆次数 / 是否质量不足）。
          planQuality: state.planQuality || null,
          planQualityThreshold: runPlanQualityThreshold,
          replans: state.replans,
          revisions: state.revisions || [],
          revisionCount: (state.revisions || []).length,
          replanExhausted: !!state.replanExhausted,
          planningFailed: state.planningFailed || null,
        };
      } catch (e) {
        // P1-A：planner 连续输出无法解析 → 规划被终止。这不是 run error：
        // 不执行任何叶子（executor 零调用），run 收口 partial，可 resume 重试。
        if (e && e.code === "AH_PLAN_ABORTED") {
          settleAfterBudget(state.tree);
          state.status = "partial";
          state.phase = "done";
          state.current = null;
          state.error = null;
          state.stack = null;
          syncPlanState(state);
          state.steps.push({
            agent: "planner",
            label: "规划终止",
            status: "fail",
            detail: "planner 输出连续无法解析（reason: parse-error）：不执行占位叶子，本轮收口 partial，可直接 resume 重新规划",
          });
          closeUsage();
          settleRunMetrics(state);
          saveRuns();
          return {
            runId: state.runId,
            status: "partial",
            phases: state.phases,
            plan: state.plan,
            steps: state.steps,
            warningCount: (state.warnings || []).length,
            usage: state.usage,
            metrics: state.metrics,
            budget: state.budget,
            costModel: state.costModel,
            acceptancePassed: false,
            contractGap: state.contractGap || null,
            deliverableGate: state.deliverableGate || null,
            planQuality: state.planQuality || null,
            planQualityThreshold: runPlanQualityThreshold,
            planningFailed: state.planningFailed || null,
            replans: state.replans,
            revisions: state.revisions || [],
            revisionCount: (state.revisions || []).length,
            error: null,
          };
        }
        // 暂停不是错误：把未完成的节点退回 pending（保留 done / fail），run 记 paused，
        // 返回正常结构，resume 从断点继续。必须在预算 / error 分支之前处理。
        if (e && e.code === "AH_PAUSED") {
          settleAfterBudget(state.tree);
          state.status = "paused";
          state.phase = "paused";
          state.current = null;
          state.pauseRequested = false;
          state.error = null;
          state.stack = null;
          state.steps.push({
            agent: "executor",
            label: "暂停",
            status: "done",
            detail: "暂停请求已在叶子边界生效：未完成的叶子保持 pending，继续时从中断处执行",
          });
          syncPlanState(state);
          // 暂停不是终态：只更新 state.metrics 的实时值，不追加 JSONL 行。
          closeUsage();
          state.metrics = buildRunMetrics(state);
          saveRuns();
          return {
            runId: state.runId,
            status: "paused",
            phases: state.phases,
            plan: state.plan,
            steps: state.steps,
            warningCount: (state.warnings || []).length,
            metrics: state.metrics,
          };
        }
        state.status = "error";
        state.error = errText(e);
        state.stack = String((e && e.stack) || "").split("\n").slice(0, 8).join("\n");
        // error 也是终态：落一行指标（否则成功率统计只会留下成功 / partial 的 run）。
        closeUsage();
        settleRunMetrics(state);
        saveRuns();
        return {
          runId: state.runId,
          status: "error",
          error: state.error,
          stack: state.stack,
          metrics: state.metrics,
        };
      } finally {
        // 无论正常结束、暂停还是异常：停掉心跳、结算本段耗时、释放租约（幂等），再落盘一次。
        clearInterval(leaseHeartbeatTimer);
        closeUsage();
        releaseLease(state, leaseToken);
        saveRuns();
      }
    },
  });

  // 主 agent 的系统提示词：告诉模型 AutoHarness 是什么、递归拆解契约、何时用
  var systemPrompt = ctx.get("systemPrompt");
  if (systemPrompt && typeof systemPrompt.section === "function") {
    try {
      systemPrompt.section({
        name: "dsh-autoharness/guide",
        order: 130,
        text: [
          "AutoHarness（autoharness 插件）：当用户给出「需要多步实现 + 需要客观验收」的复杂任务（包括大型项目）时，可用 autoharness_run 工具执行。",
          "采用递归拆解：任务 → planner 逐层判断「这个节点是否已经小到可以一次执行 + 验证」。能拆就返回子节点继续拆，不能拆就返回叶子；直到每个叶子都能独立执行并闭环验证。",
          "拆解契约（每次 planner 只返回二选一）：",
          '{"leaf": true, "goal": "一句话目标", "verify": "可执行的验收方式"}',
          '{"leaf": false, "children": [{"title": "...", "goal": "...", "verify": "...", "leaf": true}, ...]}',
          "- 子项 leaf:true：直接成为叶子，不会再调用 planner；",
          "- 子项 leaf:false：继续递归拆；",
          "- verify 必须是可执行/可核对的验收方式（命令、断言、文件检查点、证据清单），不是空泛的『完成 XX』。",
          "叶子判定：一次执行能完成，且 verify 能用命令/断言/文件检查点核对，就是叶子；否则继续拆。",
          "执行闭环：叶子按数组顺序串行 → executor 实现 → verifier 独立验证（code 跑测试/doc 查结构/research 查来源/data 校验格式/design 查视觉/manual 尽力判定）→ 失败 reflector 反思并修复重试（最多 3 次）。失败分支不阻塞兄弟分支；子节点状态上卷到父节点（全 done → done，部分完成 → partial，全失败 → fail）。",
          "判定口径：verifier 必须首行写 VERDICT: PASS 或 VERDICT: FAIL；没有 VERDICT 行一律 FAIL，后文里的『通过/不通过』不能改判。code 类型另有 MAIN_EXIT 硬信号，非 0 → FAIL。",
          "验收契约：planner 与 verifier 使用同一份完整 acceptance，不截断不改写；规划完成后 plan gate 检查叶子是否覆盖整体验收，不覆盖标『契约不足』；所有叶子结束后再跑一次 run 级整体验收，不达标 run=partial，绝不因叶子全 done 就直接 done。",
          "状态口径：节点有 done / partial / fail / pending；run 级只有 done / partial（全失败或预算耗尽也是 partial），不会把整轮 run 标成 fail；预算耗尽时剩余叶子保留为 pending 并记 warning。",
          "上下文最小化：planner 每次只看整体任务 + 当前节点；executor/verifier 只看叶子目标与验收（verifier 另带整体 acceptance 原文），不传整棵计划树。",
          "成本：run.usage 记录 calls / byRole / elapsedMs，跨 resume 累计不重置；单次执行预算可配置（config.maxCalls / maxDepth / planBudget / maxLeaves > 配置文件 > AH_MAX_CALLS 等环境变量，calls 钳制在 20-600、depth 在 2-8），run 累计硬上限 maxRunCalls（默认 180，可配置），超限停止并 run=partial + warning。工具输出、/state 与面板都显示当前生效预算。",
          "续跑：run 带执行租约 lease {owner, expiresAt}，同一 run 并发 resume 只有一个能执行，另一个得到 409；落盘先写临时文件再 rename，进程中断不会留下半个 JSON。partial 后自动 resume 失败/pending 叶子，最多 autoResume.maxRounds 轮（默认 2，设 0 关闭），受 maxRunCalls 约束，不重跑 done。",
          "预算：单次执行总子代理调用默认 90 次、最大深度默认 5 层；规划最多用 40%，规划期粗上限默认约 27 个叶子。规划结束后按实际调用数与每叶成本除数重算最终上限：除数 = clamp(ewmaCallsPerLeaf, 2, 8)，每叶结束按实际 calls 更新 EWMA 并落库 costModel（含样本数与除数来源）；实测成本升高时执行中动态收紧上限，多出的叶子保持 pending。planner 给多少子项就收多少，不截断（>8 个或叶子超上限都会记 warning）。",
          "契约：planner 输出无法解析时不静默当叶子 —— 先按「修复 JSON」重试一次，仍失败再用极简提示（只要求输出 JSON 数组/对象）重试一次；三次都失败就终止规划，不执行任何占位叶子（executor 零调用），run 收口 partial/error，可 resume 重新规划。executeNode 也拒绝执行带 degraded=parse-error 的叶子。深度到限被迫当叶子且 goal/verify 缺少可执行命令或可核对产物迹象时标 weakContract 并记 warning。plan gate 发现占位叶子（goal/verify 为 \"...\"、空、纯占位词）时先重拆一次（要求给出可执行叶子）；仍占位则标契约不足、本轮不执行这些占位叶子，run 最多 partial。",
          "计划质量门禁（planQuality）：规划完成后按 coverage（交付物被叶子覆盖比例）/ granularity（叶子一次可执行）/ dependency（顺序依赖清楚）/ verifiability（verify 可执行）四维各 0-1 加权成 0-1 总分（阈值默认 0.6，config.planQualityThreshold / 配置文件 / AH_PLAN_QUALITY_THRESHOLD 可覆盖）。低于阈值在 maxReplans 预算内触发重拆；重拆后仍低则标『质量不足』、本轮不执行对应叶子、run 最多 partial。state.planQuality 与工具输出带 score / dimensions / gaps。",
          "迭代重规划（replan checkpoint）：每个叶子结束后带原 acceptance + 已完成产物摘要（路径/结论）+ 失败原因评估剩余计划是否仍成立，必要时增/删/改/重排剩余节点（已完成 done 节点不动）；新增的 leaf:false 节点按惰性规划展开（先规划下一层再执行）。state.revisions 记录每次修订（reason/at/changes/triggerLeaf），面板显示「已重规划 N 次」与最近原因。失败叶子 3 次后若深度/预算允许，把它当子项目再拆（ADaPT）执行子叶子，仍失败才标 fail。maxReplans 默认 3（config.replan.maxReplans / AH_MAX_REPLANS，0 = 关闭），replan 调用计入 usage 并受 maxRunCalls 约束；需要的修订被上限挡住时停止修订、run 最多 partial，不死循环。",
          "支持 cwd 指定子代理工作目录（用于改造外部项目）；支持 resume 传已有 runId 续跑，跳过已完成子树，旧格式 run 会自动迁移后继续。",
          "何时用：任务复杂、可递归拆解、需要客观验收（跑测试、查产出）。何时不用：一句话能答完的、纯聊天、不需要验证的。",
        ].join("\n"),
      });
    } catch (e) {
      /* 忽略 */
    }
  }
}
