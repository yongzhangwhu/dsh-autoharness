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
  normalizeNode,
  panelPhasesFromTree,
  planTree,
  refreshTree,
  flattenLeaves,
  rollup,
  previewIds,
  budgetPendingSummary,
} from "./lib/plan-tree.mjs";

export const name = "dsh-autoharness";
export const inject = ["tools", "webServer", "agents"];

var STORE_KEY = "__dsh_autoharness_store__";
var RUNS_FILE = path.join(os.homedir(), ".dsh", "autoharness-runs.json");

// 工具调用超时：默认 8 小时，可通过插件 config、用户配置文件或环境变量覆盖。
// 阶乘：config.toolTimeoutMs > ~/.dsh/autoharness-config.json > AH_TOOL_TIMEOUT_MS > 默认。
var DEFAULT_TOOL_TIMEOUT_MS = 8 * 60 * 60 * 1000;
var MAX_TOOL_TIMEOUT_MS = 2147483647; // Node 定时器上限
var TIMEOUT_CONFIG_FILE = path.join(os.homedir(), ".dsh", "autoharness-config.json");

export function resolveToolTimeoutMs(config, env) {
  var cfgFile = (env && env.AH_CONFIG_FILE) || TIMEOUT_CONFIG_FILE;
  var v = config && Number(config.toolTimeoutMs);
  if (!Number.isInteger(v) || v <= 0) {
    try {
      var raw = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
      v = Number(raw && raw.toolTimeoutMs);
    } catch (e) {
      v = undefined;
    }
  }
  if (!Number.isInteger(v) || v <= 0) {
    v = Number(env && env.AH_TOOL_TIMEOUT_MS);
  }
  if (!Number.isInteger(v) || v <= 0) v = DEFAULT_TOOL_TIMEOUT_MS;
  return Math.min(v, MAX_TOOL_TIMEOUT_MS);
}

// 预算只在这一处定义：规划最多用 40%，剩下的大致按每个叶子 2 次调用估算。
// MAX_LEAVES 只是规划期粗上限；规划结束后用 applyFinalLeafCap 按实际 planCalls 重算最终上限。
var MAX_CALLS = 90;
var MAX_DEPTH = 5;
var PLAN_BUDGET = Math.floor(MAX_CALLS * 0.4);
var MAX_LEAVES = Math.floor((MAX_CALLS - PLAN_BUDGET) / 2);

function store() {
  if (!globalThis[STORE_KEY]) {
    globalThis[STORE_KEY] = { runs: new Map(), lastRunId: null };
  }
  return globalThis[STORE_KEY];
}

function loadRuns() {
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
  markInterrupted();
}

// 插件启动时，磁盘上还停在 planning / executing 的 run 一定是上次进程中断留下的
// （这个进程里还没有任何 run 在跑）。标成 interrupted，面板上就不会一直显示「执行中」。
function markInterrupted() {
  var s = store();
  var changed = 0;
  s.runs.forEach(function (r) {
    if (!r) return;
    if (r.status === "planning" || r.status === "executing") {
      r.status = "interrupted";
      r.error = r.error || "任务在 DSH 重启前未完成（执行进程已中断）";
      r.interruptedAt = Date.now();
      changed++;
    }
  });
  if (changed) writeRuns();
}

function writeRuns() {
  var s = store();
  var arr = Array.from(s.runs.values()).slice(-50);
  fs.mkdirSync(path.dirname(RUNS_FILE), { recursive: true });
  fs.writeFileSync(RUNS_FILE, JSON.stringify(arr, null, 2), "utf8");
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

// 判定 verifier 结论：优先 VERDICT 行，没写时按末段关键词兜底。
// 退出码只认 verifier 单独声明的 MAIN_EXIT（主验证命令）；不扫全文 —— 负向测试/反例
// 里的「exit 1」表示「本应失败、确实失败了」，不能反过来把 PASS 一票否决。
export function judgeVerdict(vText, type) {
  var text = String(vText == null ? "" : vText);
  var m =
    /VERDICT:\s*(PASS|FAIL)/i.exec(text) ||
    /(?:判定|结论|结果)\s*[:：]?\s*(PASS|FAIL)/i.exec(text);
  var passed;
  if (m) {
    passed = /PASS/i.test(m[1]);
  } else {
    var tail = text.slice(-300);
    if (/(FAIL|不通过|未通过|判定失败)/i.test(tail)) passed = false;
    else if (/(PASS|通过|合格|符合要求)/i.test(tail)) passed = true;
    else passed = false;
  }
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
    return { id: leaf.id, goal: leaf.goal, verify: leaf.verify, status: leaf.status };
  });
}

function addWarning(state, kind, message, extra) {
  state.warnings = state.warnings || [];
  var warning = { kind: kind, message: message, at: Date.now() };
  if (extra) Object.keys(extra).forEach(function (k) { warning[k] = extra[k]; });
  state.warnings.push(warning);
  return warning;
}

function isBudgetError(e) {
  return !!e && (e.code === "AH_BUDGET" || /调用预算耗尽/.test(String(e.message || "")));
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

// 规划结束后按「剩余调用预算 / 每叶子约 2 次」算最终叶子上限。
// planTree 传入的 maxLeaves 只是规划期粗上限；最终以这里为准（只放宽/收紧标记，不丢叶子）。
function applyFinalLeafCap(root, planCalls) {
  var cap = Math.max(1, Math.floor((MAX_CALLS - planCalls) / 2));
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
  return { cap: cap, over: over };
}

export function apply(ctx, config) {
  // 工具调用超时：默认 8 小时，插件 config / 配置文件 / 环境变量均可覆盖。
  var toolTimeoutMs = resolveToolTimeoutMs(config, process.env);
  // 只在冷启动时从磁盘加载并标记中断：热重载时 store 已存在，
  // 不能把还在跑的 run 误标成 interrupted。
  if (!globalThis[STORE_KEY]) loadRuns();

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
          var task = String(d.task || "").trim();
          if (!task) return json(res, 400, { error: "task 不能为空" });
          var list = registryAgents();
          var agent = currentAgent();
          if (d.dryRun) return json(res, 200, { ok: true, dryRun: true, agents: list.length, agentId: agent ? agent.id : null });
          if (!agent || typeof agent.followup !== "function") {
            return json(res, 409, { error: "没有活跃会话：请先在对话里发一条消息，再从面板提交", agents: list.length });
          }
          var lines = ["用 AutoHarness 跑这个任务：", task, ""];
          if (d.type) lines.push("类型：" + d.type);
          if (d.acceptance) lines.push("验收标准：", String(d.acceptance));
          if (d.cwd) lines.push("工作目录：" + d.cwd);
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
    try {
      webServer.register({ kind: "exact", path: "/autoharness/api/start", handler: startHandler });
    } catch (e) {
      /* 已注册，忽略 */
    }
    // v2：用 ctx.effect 注册，插件卸载时自动注销，热重载后能加载新 handler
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
      readJsonBody(req, function (err, d) {
        if (err) return json(res, 400, { error: "invalid JSON body" });
        var runId = d && typeof d.runId === "string" ? d.runId.trim() : "";
        if (!runId) return json(res, 400, { error: "runId 不能为空" });
        var run = store().runs.get(runId);
        if (!run) return json(res, 404, { error: "run not found" });
        var agent = currentAgent();
        if (!agent || typeof agent.followup !== "function") {
          return json(res, 409, {
            error: "没有活跃会话：请先在对话里发一条消息，再从面板继续",
          });
        }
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
    registerEffectRoute("/autoharness/api/pause", pauseHandler);
    registerEffectRoute("/autoharness/api/resume", resumeHandler);
  }

  ctx.tools.register({
    name: "autoharness_run",
    description:
      "用 AutoHarness 真实执行一个任务：planner 递归拆解到每个叶子都能独立执行 + 验证，executor 逐个实现，verifier 独立验证。返回 runId、计划树与每步结果。适合需要多轮迭代、需要验证的复杂任务。",
    parameters: {
      type: "object",
      properties: {
        task: { type: "string", description: "任务描述" },
        type: { type: "string", description: "任务类型：code/doc/research/data/design/manual" },
        acceptance: { type: "string", description: "验收标准，一行一条（可选）" },
        cwd: { type: "string", description: "子代理的工作目录（绝对路径，可选；不填则用当前会话目录）" },
        resume: { type: "string", description: "续跑：已有 runId。会跳过已完成的阶段/增量，从未完成处继续（可选）" },
      },
      required: [],
      anyOf: [{ required: ["task"] }, { required: ["resume"] }],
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
          error: { type: "string" },
          stack: { type: "string" },
        },
        required: ["runId"],
      },
      render: function (_args, value) {
        var v = value || {};
        var lines = [];
        lines.push("AutoHarness 运行 " + v.runId + " · " + (v.status || "unknown"));
        if (v.error) lines.push("错误：" + v.error);
        if (v.stack) lines.push("堆栈：\n" + v.stack);
        if (v.warningCount) lines.push("告警：" + v.warningCount + " 条（详见 state.warnings）");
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
        return [{ type: "text", text: lines.join("\n") }];
      },
    },
    async execute(args, exec) {
      var s = store();
      var resumeId = typeof args.resume === "string" && args.resume.trim() ? args.resume.trim() : null;
      var state;
      if (resumeId) {
        state = s.runs.get(resumeId);
        if (!state) {
          return { runId: resumeId, status: "error", error: "run not found: " + resumeId };
        }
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
        // 上次在 planning 中途中断（planTree 还没返回）：半棵树不完整，
        // 丢掉半成品重新规划，避免把未拆完的分支误当叶子执行。
        if (state.tree && state.planningComplete === false) {
          state.tree = null;
          state.phases = [];
          state.plan = [];
        }
      } else {
        state = {
          runId: "run-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5),
          task: args.task,
          type: args.type || "code",
          acceptance: args.acceptance || "",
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
          createdAt: Date.now(),
        };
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

      var counter = 0;
      var budget = 0;
      var taskCwd = typeof args.cwd === "string" && args.cwd.trim() ? args.cwd.trim() : (state.cwd || undefined);
      if (taskCwd && !state.cwd) state.cwd = taskCwd;
      async function spawn(role, prompt) {
        if (budget >= MAX_CALLS) {
          var be = new Error("子代理调用预算耗尽（已跑 " + budget + " 次，约 " + state.steps.length + " 条记录）");
          be.code = "AH_BUDGET";
          throw be;
        }
        budget++;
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
        return await act.result;
      }

      // 暂停只在「叶子边界」生效：runIncrement 开头、executeNode 的每个子节点前后。
      // 正在执行的 executor / verifier 不会被中断，避免把子代理停在半路。
      function checkPaused() {
        if (!state.pauseRequested) return;
        var pe = new Error("已请求暂停（当前叶子完成后停止）");
        pe.code = "AH_PAUSED";
        throw pe;
      }

      try {
        var verifyGuide = {
          code: "跑命令/测试（node、pytest、npm test 等），断言真实通过；不要凭感觉写『通过』。",
          doc: "检查文档结构（章节齐全）、是否覆盖任务要求、有无占位符。",
          research: "关键论断有可查来源；抽查 1-2 个来源即可，不要穷举。",
          data: "校验格式、字段、数值范围、缺失值。",
          design: "对照要求检查布局、层级、交互元素。",
          manual: "明确列出需要人工确认的要点。",
        };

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
            var plannerPrompt = function (node, depth, info) {
              return [
                "你是 AutoHarness 的递归 planner。判断当前节点是否已经小到可以一次执行 + 验收；能拆就拆，直到每个叶子都能独立执行并验证。",
                "",
                "【整体任务】" + truncate(state.task, 1500),
                "【类型】" + state.type,
                "【整体验收】" + truncate(state.acceptance || "（未给出，按需求合理推断）", 600),
                "【类型适配】" + (verifyGuide[state.type] || verifyGuide.code),
                "",
                "【当前节点 " + node.id + "】" + node.title,
                "【目标】" + node.goal,
                "【节点验收】" + (node.verify || "（未给出）"),
                "【当前深度】" + depth + " / " + info.maxDepth + "；规划调用 " + info.planCalls + " / " + info.planBudget,
                "【叶子估算上限】规划期粗上限 " + info.maxLeaves + "。到规划期粗上限停止拆；是否本轮执行由宿主在规划结束后按剩余预算重算（最终上限内的叶子本轮执行，超出的 pending、resume 再跑）。",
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
              ].join("\n");
            };
            state.tree = await planTree({
              task: state.task,
              type: state.type,
              acceptance: state.acceptance,
              maxDepth: MAX_DEPTH,
              planBudget: PLAN_BUDGET,
              maxLeaves: MAX_LEAVES,
              spawn: async function (role, prompt) {
                var res = await spawn(role, prompt);
                return extractText(res && res.output);
              },
              promptFor: plannerPrompt,
              onStep: function (ev) {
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
                        ? "达到深度上限 " + MAX_DEPTH + "，当前节点作为叶子"
                        : ev.reason === "max-leaves"
                          ? "叶子数达到估算上限 " + MAX_LEAVES + "，当前节点作为叶子"
                          : "规划预算 " + PLAN_BUDGET + " 用尽，当前节点作为叶子",
                  });
                } else if (ev.event === "wrap") {
                  state.steps.push({
                    agent: "planner",
                    label: "回退单阶段",
                    status: "done",
                    detail: "planner 未给出可拆子项，整体作为单个叶子",
                  });
                }
              },
            });
            state.planningComplete = true;
            // 最终叶子上限按实际规划调用数重算；粗上限只用于规划期停止下钻。
            var finalCap = applyFinalLeafCap(state.tree, state.tree.planCalls || 0);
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
          leaf.status = "running";
          while (!passed && attempts < maxAttempts) {
            attempts++;
            var ePrompt =
              attempts === 1
                ? "你是 AutoHarness 的 executor。完成这个叶子节点：" + leaf.id + " —— " + leaf.goal + "。验收：" + leaf.verify + "。完成后用一句话说明你做了什么。"
                : "你是 AutoHarness 的 executor。这个叶子节点上次验证失败，诊断建议：" + feedback + "。请修复叶子节点 " + leaf.id + "（" + leaf.goal + "），验收：" + leaf.verify + "。完成后说明你改了什么。";
            var eRes = await spawn("executor", ePrompt);
            state.steps.push({ agent: "executor", label: (attempts === 1 ? "执行 " : "修复 ") + leaf.id, status: "done", detail: truncate(extractText(eRes && eRes.output), 140) });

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
              "",
              "【评分表】（逐项判定；硬性项不通过直接 FAIL）",
              rubricText,
              "",
              "【要求】",
              "1. 必须实际执行/检查，不要凭感觉；code 类型必须真实运行命令并写明 exit code。",
              "2. 回答必须以 VERDICT: PASS 或 VERDICT: FAIL 开头（第一行就是它，不要写任何其他内容在前面）。",
              "3. 第二行起逐项写：- <项>：[通过/不通过] <简短证据>。",
              "4. 不要请求人工确认；无法确证时给出最可能判定并注明不确定点。",
              "5. 判定口径：只依据「验收标准」是否满足来判定；次要建议、风格、命名等写进理由里，但不要因此改判 FAIL。",
            ];
            if (state.type === "code") {
              vPrompt.push(
                "6. 另起一行写 `MAIN_EXIT: <主验证命令的退出码>`（0 = 成功）。负向测试/反例（删文件、改坏配置等「本应失败」的检查）的退出码只写进理由并标注「反例/预期失败」，不要写进 MAIN_EXIT，也不要因为反例返回 1 就改判 FAIL。"
              );
            }
            var vRes = await spawn("verifier", vPrompt.join("\n"));
            var vText = extractText(vRes && vRes.output);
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
                "｜" +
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
          saveRuns();
          return passed;
        }

        // ===================== 递归执行：只跑叶子，分支聚合，失败不阻塞兄弟 =====================
        async function executeNode(node) {
          checkPaused();
          if (!node) return false;
          if (node.status === "done") return true;
          if (node.leaf) {
            // 规划期超叶子估算上限的叶子本轮不执行；resume 清掉 overCap 后再跑。
            if (node.overCap && node.status === "pending") return false;
            state.current = node.id;
            var ok = await runIncrement(node);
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

        var budgetExhausted = false;
        try {
          await executeNode(state.tree);
        } catch (e) {
          if (!isBudgetError(e)) throw e;
          // 执行期预算耗尽不是 run error：没跑到的叶子标 pending，run 按 partial 收尾。
          budgetExhausted = true;
          settleAfterBudget(state.tree);
          // overCap 叶子本轮本来就不执行，不能算进「预算耗尽欠下的 pending」。
          var budgetPending = budgetPendingSummary(state.tree);
          addWarning(
            state,
            "execution-budget",
            "子代理调用预算耗尽（" +
              budget + " / " + MAX_CALLS + "）：" +
              budgetPending.pending +
              " 个叶子保留为 pending" +
              (budgetPending.overCap ? "（另有 " + budgetPending.overCap + " 个超限叶子 pending，见 leaf-cap-skipped）" : "") +
              "，可 resume 继续",
            { totalCalls: budget, maxCalls: MAX_CALLS, pendingLeaves: budgetPending.pending, overCapLeaves: budgetPending.overCap }
          );
          state.steps.push({
            agent: "executor",
            label: "执行预算耗尽",
            status: "fail",
            detail: "已跑 " + budget + " / " + MAX_CALLS + " 次；剩余叶子标 pending，可 resume 继续",
          });
        }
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
        state.status = state.tree.status === "done" ? "done" : "partial";
        if (budgetExhausted) state.status = "partial";
        saveRuns();
        return {
          runId: state.runId,
          status: state.status,
          phases: state.phases,
          plan: state.plan,
          steps: state.steps,
          warningCount: (state.warnings || []).length,
        };
      } catch (e) {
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
          saveRuns();
          return {
            runId: state.runId,
            status: "paused",
            phases: state.phases,
            plan: state.plan,
            steps: state.steps,
            warningCount: (state.warnings || []).length,
          };
        }
        state.status = "error";
        state.error = errText(e);
        state.stack = String((e && e.stack) || "").split("\n").slice(0, 8).join("\n");
        saveRuns();
        return { runId: state.runId, status: "error", error: state.error, stack: state.stack };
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
          "状态口径：节点有 done / partial / fail / pending；run 级只有 done / partial（全失败或预算耗尽也是 partial），不会把整轮 run 标成 fail；预算耗尽时剩余叶子保留为 pending 并记 warning。",
          "上下文最小化：planner 每次只看整体任务 + 当前节点；executor/verifier 只看叶子目标与验收，不传整棵计划树。",
          "预算：总子代理调用 90 次，最大深度 5 层；规划最多用 40%（36 次），规划期粗上限约 27 个叶子。规划结束后按实际调用数重算最终上限 max(1, floor((90-规划调用数)/2))（planCalls ≥ 1 时最高 44；45 仅是 planCalls=0 的理论值），所以规划只花 1 次时 28 叶可以一轮跑完。到限时把当前节点当作叶子继续规划，不丢内容；planner 给多少子项就收多少，不截断（>8 个或叶子超最终上限都会记 warning）。超过最终上限的叶子标 overCap/ pending，本轮不执行，run 结束为 partial；resume 会重置预算、清除 overCap 后继续执行它们。",
          "支持 cwd 指定子代理工作目录（用于改造外部项目）；支持 resume 传已有 runId 续跑，跳过已完成子树，旧格式 run 会自动迁移后继续。",
          "何时用：任务复杂、可递归拆解、需要客观验收（跑测试、查产出）。何时不用：一句话能答完的、纯聊天、不需要验证的。",
        ].join("\n"),
      });
    } catch (e) {
      /* 忽略 */
    }
  }
}
