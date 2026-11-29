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

export const name = "dsh-autoharness";
export const inject = ["tools", "webServer", "agents"];

var STORE_KEY = "__dsh_autoharness_store__";
var RUNS_FILE = path.join(os.homedir(), ".dsh", "autoharness-runs.json");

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

// 从 planner 输出里尽量抽出 JSON 数组，抽不出就退化成单增量。
function parsePlan(output, fallbackTask, acceptance) {
  var text = String(output == null ? "" : output);
  var start = text.indexOf("[");
  var end = text.lastIndexOf("]");
  if (start >= 0 && end > start) {
    try {
      var arr = JSON.parse(text.slice(start, end + 1));
      if (Array.isArray(arr) && arr.length) {
        return arr.slice(0, 4).map(function (x, i) {
          return {
            id: String((x && x.id) || "I" + (i + 1)),
            goal: String((x && (x.goal || x.title)) || "增量 " + (i + 1)),
            verify: String((x && (x.verify || x.accept)) || "完成并简述"),
          };
        });
      }
    } catch (e) {
      /* 落到 fallback */
    }
  }
  return [{ id: "I1", goal: fallbackTask || "完成整个任务", verify: acceptance || "完成任务并简述结果" }];
}

// 通用解析：阶段和增量都返回 [{id, title, goal, verify}]，不做数量截断（由调用方截断）
function parsePlanList(output, fallbackGoal) {
  var text = String(output == null ? "" : output);
  var start = text.indexOf("[");
  var end = text.lastIndexOf("]");
  if (start >= 0 && end > start) {
    try {
      var arr = JSON.parse(text.slice(start, end + 1));
      if (Array.isArray(arr) && arr.length) {
        return arr.map(function (x, i) {
          return {
            id: String((x && x.id) || "I" + (i + 1)),
            title: String((x && (x.title || x.goal)) || "阶段 " + (i + 1)),
            goal: String((x && (x.goal || x.title)) || "增量 " + (i + 1)),
            verify: String((x && (x.verify || x.accept)) || "完成并简述"),
          };
        });
      }
    } catch (e) {
      /* 落到 fallback */
    }
  }
  return [
    {
      id: "I1",
      title: fallbackGoal || "完成整个任务",
      goal: fallbackGoal || "完成整个任务",
      verify: "完成任务并简述结果",
    },
  ];
}

export function apply(ctx) {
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
    try {
      webServer.register({
        kind: "exact",
        path: "/autoharness/api/v1/runs",
        handler: function (_req, res) {
          var s = store();
          var list = Array.from(s.runs.values())
            .sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); })
            .map(function (x) {
              return {
                runId: x.runId,
                task: x.task,
                type: x.type,
                status: x.status,
                phase: x.phase,
                createdAt: x.createdAt,
                updatedAt: x.updatedAt || null,
                current: x.current || null,
                planCount: (x.plan || []).length,
                stepCount: (x.steps || []).length,
              };
            });
          json(res, 200, { runs: list });
        },
      });
    } catch (e) {
      /* 已注册，忽略 */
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
  }

  ctx.tools.register({
    name: "autoharness_run",
    description:
      "用 AutoHarness 真实执行一个任务：planner 把任务拆成可验证增量，executor 逐个实现，verifier 独立验证。返回 runId、计划与每步结果。适合需要多轮迭代、需要验证的复杂任务。",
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
    timeoutMs: 3600000,
    output: {
      schema: {
        type: "object",
        properties: {
          runId: { type: "string" },
          status: { type: "string" },
          phases: { type: "array", items: { type: "object" } },
          plan: { type: "array", items: { type: "object" } },
          steps: { type: "array", items: { type: "object" } },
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
        s.lastRunId = state.runId;
        state.steps = state.steps || [];
        state.phases = state.phases || [];
        state.plan = state.plan || [];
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
      var MAX_CALLS = 90;
      var taskCwd = typeof args.cwd === "string" && args.cwd.trim() ? args.cwd.trim() : undefined;
      async function spawn(role, prompt) {
        if (budget >= MAX_CALLS) {
          throw new Error("子代理调用预算耗尽（已跑 " + budget + " 次，约 " + state.steps.length + " 条记录）");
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

      try {
        var verifyGuide = {
          code: "跑命令/测试（node、pytest、npm test 等），断言真实通过；不要凭感觉写『通过』。",
          doc: "检查文档结构（章节齐全）、是否覆盖任务要求、有无占位符。",
          research: "关键论断有可查来源；抽查 1-2 个来源即可，不要穷举。",
          data: "校验格式、字段、数值范围、缺失值。",
          design: "对照要求检查布局、层级、交互元素。",
          manual: "明确列出需要人工确认的要点。",
        };

        // ===================== L0：需求 → 阶段（续跑时已有则跳过） =====================
        if (!state.phases.length) {
          var phasePrompt = [
            "你是 AutoHarness 的项目层 planner。把这个需求拆成 2-5 个阶段，每个阶段是一个可独立验收的子项目。",
            "",
            "【拆解原则】",
            "1. 每个阶段有明确的产物边界，阶段之间按依赖排序。",
            "2. 每个阶段给出可执行的验收方式，禁止『完成 XX』。",
            "3. 阶段数不超过 5 个。",
            "",
            "【需求】" + state.task,
            "【类型】" + state.type,
            "【验收】" + (state.acceptance || "（未给出，按需求合理推断）"),
            "",
            '只输出 JSON 数组，每个元素：{ "id": "P1", "title": "阶段标题", "goal": "这一阶段达成什么", "verify": "这一阶段怎么验收" }',
          ].join("\n");
          var pRes = await spawn("planner", phasePrompt);
          var phaseArr = parsePlanList(extractText(pRes && pRes.output), state.task);
          state.phases = phaseArr.slice(0, 5).map(function (p, i) {
            return {
              id: p.id || "P" + (i + 1),
              title: p.title || p.goal,
              goal: p.goal,
              verify: p.verify,
              status: "pending",
              increments: [],
            };
          });
          state.steps.push({ agent: "planner", label: "拆解项目阶段", status: "done", detail: state.phases.length + " 个阶段" });
          saveRuns();
        }
        state.phase = "executing";
        state.status = "executing";

        // ===================== 增量闭环（每个阶段内复用） =====================
        var maxAttempts = 3;
        async function runIncrement(inc) {
          var attempts = 0;
          var passed = false;
          var feedback = "";
          while (!passed && attempts < maxAttempts) {
            attempts++;
            var ePrompt =
              attempts === 1
                ? "你是 AutoHarness 的 executor。完成这个增量：" + inc.id + " —— " + inc.goal + "。验收：" + inc.verify + "。完成后用一句话说明你做了什么。"
                : "你是 AutoHarness 的 executor。这个增量上次验证失败，诊断建议：" + feedback + "。请修复增量 " + inc.id + "（" + inc.goal + "），验收：" + inc.verify + "。完成后说明你改了什么。";
            var eRes = await spawn("executor", ePrompt);
            state.steps.push({ agent: "executor", label: (attempts === 1 ? "执行 " : "修复 ") + inc.id, status: "done", detail: truncate(extractText(eRes && eRes.output), 140) });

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
              "增量 " + inc.id + " 的验收标准：" + inc.verify,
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
              label: "验证 " + inc.id,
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
              var rRes = await spawn("reflector", "你是 AutoHarness 的 reflector。增量 " + inc.id + " 验证失败：" + vText + "。分析根因并给出具体、可执行的修复建议（一两句话）。");
              feedback = extractText(rRes && rRes.output);
              state.steps.push({ agent: "reflector", label: "反思 " + inc.id, status: "done", detail: truncate(feedback, 140) });
            }
          }
          inc.status = passed ? "done" : "fail";
          if (!passed) {
            state.steps.push({ agent: "verifier", label: "放弃 " + inc.id, status: "fail", detail: maxAttempts + " 次尝试未通过" });
          }
          saveRuns();
          return passed;
        }

        // ===================== 逐阶段执行（跳过已完成，支持续跑） =====================
        for (var pi = 0; pi < state.phases.length; pi++) {
          var ph = state.phases[pi];
          if (ph.status === "done") continue;
          ph.status = "planning";
          state.current = ph.id;

          if (!ph.increments || !ph.increments.length) {
            var incPrompt = [
              "你是 AutoHarness 的阶段层 planner。把这个阶段拆成 2-4 个可验证增量。",
              "",
              "【阶段】" + ph.title + " —— " + ph.goal,
              "【阶段验收】" + ph.verify,
              "【整体类型】" + state.type,
              "【类型适配】" + (verifyGuide[state.type] || verifyGuide.code),
              "",
              '只输出 JSON 数组，每个元素：{ "id": "A1", "goal": "一句话目标", "verify": "可执行的验收方式" }',
            ].join("\n");
            var iRes = await spawn("planner", incPrompt);
            var incArr = parsePlanList(extractText(iRes && iRes.output), ph.goal);
            ph.increments = incArr.slice(0, 4).map(function (x, j) {
              return { id: ph.id + "-" + (x.id || "A" + (j + 1)), goal: x.goal, verify: x.verify, status: "pending" };
            });
            state.steps.push({ agent: "planner", label: "拆解 " + ph.id, status: "done", detail: ph.increments.length + " 个增量" });
          }
          ph.status = "executing";

          var phaseOk = 0;
          for (var ii = 0; ii < ph.increments.length; ii++) {
            var incX = ph.increments[ii];
            if (incX.status === "done") {
              phaseOk++;
              continue;
            }
            state.current = incX.id;
            var okInc = await runIncrement(incX);
            if (okInc) phaseOk++;
          }
          ph.status = phaseOk === ph.increments.length ? "done" : phaseOk > 0 ? "partial" : "fail";
          saveRuns();
        }

        // 重建扁平 plan（从阶段汇总，续跑不重复）
        state.plan = [];
        state.phases.forEach(function (p) {
          (p.increments || []).forEach(function (x) {
            state.plan.push({ id: x.id, goal: x.goal, verify: x.verify, status: x.status });
          });
        });

        state.current = null;
        state.phase = "done";
        state.status = state.phases.every(function (p) { return p.status === "done"; }) ? "done" : "partial";
        saveRuns();
        return {
          runId: state.runId,
          status: state.status,
          phases: state.phases,
          plan: state.plan,
          steps: state.steps,
        };
      } catch (e) {
        state.status = "error";
        state.error = errText(e);
        state.stack = String((e && e.stack) || "").split("\n").slice(0, 8).join("\n");
        saveRuns();
        return { runId: state.runId, error: state.error, stack: state.stack };
      }
    },
  });

  // 主 agent 的系统提示词：告诉模型 AutoHarness 是什么、增量格式、何时用
  var systemPrompt = ctx.get("systemPrompt");
  if (systemPrompt && typeof systemPrompt.section === "function") {
    try {
      systemPrompt.section({
        name: "dsh-autoharness/guide",
        order: 130,
        text: [
          "AutoHarness（autoharness 插件）：当用户给出「需要多步实现 + 需要客观验收」的复杂任务（包括大型项目）时，可用 autoharness_run 工具执行。",
          "采用两层拆解：需求 → 2-5 个阶段（每个阶段是一个可独立验收的子项目）→ 每个阶段 2-4 个可验证增量 → 每个增量跑完整闭环。",
          "增量格式：[{id, goal, verify}]",
          "- id：A1、A2… 递增，按依赖顺序；",
          "- goal：一句话目标；",
          "- verify：具体可执行的验收方式（命令/断言/检查点），不是空泛的『完成 XX』。",
          "执行链路：planner 拆阶段 → 逐阶段：planner 拆增量 → executor 实现 → verifier 独立验证（code 跑测试/doc 查结构/research 查来源/data 校验格式/design 查视觉/manual 尽力判定）→ 失败时 reflector 反思并修复重试（最多 3 次）。全程无人工闸门，自动跑完；不确定处由 verifier 给出最可能判定并注明。",
          "支持 cwd 指定子代理工作目录（用于改造外部项目）；支持 resume 传已有 runId 续跑未完成的阶段和增量（超时/中断后接着跑）。",
          "何时用：任务复杂、可拆解、需要客观验收（跑测试、查产出）。何时不用：一句话能答完的、纯聊天、不需要验证的。",
        ].join("\n"),
      });
    } catch (e) {
      /* 忽略 */
    }
  }
}
