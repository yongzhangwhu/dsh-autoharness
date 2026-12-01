// P8 验收：run.metrics 的指标口径必须能从真实 run 的 steps / 落库文件复算出来。
//
// 断言分三层：
//   1) attemptsTotal 语义：run.metrics.attemptsTotal === 名称为「修复 <leafId>」的
//      executor step 次数，也 === Σ每次叶子尝试次数 - 至少执行过一次的叶子数；
//   2) retryRate 公式：run.metrics.retryRate === (Σ attempts - startedLeaves) / startedLeaves
//      （与 index.js buildRunMetrics 的固定口径一致；分母 0 时取 0）；
//   3) metrics.jsonl 行数：运行前先记录文件初始行数，跑 N 个终态 run 后行数增量 === N，
//      每个终态 run 恰好一行，行内 attemptsTotal / retryRate / status 与 run.metrics 一致。
//
// 用假的 subagents 驱动 autoharness_run（不调真实模型）：
//   run A：两个叶子，P1 先 FAIL 再 PASS（1 次修复）→ done，attemptsTotal 1 / retryRate 0.5
//   run B：一个叶子一次 PASS（0 次修复）→ done，attemptsTotal 0 / retryRate 0
//   run C：一个叶子连续 FAIL（2 次修复，达到 3 次尝试上限）→ partial，attemptsTotal 2 / retryRate 2
//
// 用法：node test/metrics.mjs 或 node --test test/metrics.mjs
// 退出码 0 = 全部断言通过。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");

// 端到端段会跑真实执行引擎：HOME / 指标落库路径都重定向到临时目录，
// 不污染真实 ~/.dsh/autoharness-runs.json 与 metrics.jsonl。
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-metrics-"));
fs.mkdirSync(path.join(tempHome, ".dsh"), { recursive: true });
process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;
// AH_METRICS_FILE 在模块加载时读取，必须在 import index.js 之前设置。
const metricsFile = path.join(tempHome, "autoharness-metrics.jsonl");
process.env.AH_METRICS_FILE = metricsFile;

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
function eq(name, got, want) {
  check(name, Object.is(got, want), "want=" + JSON.stringify(want) + " got=" + JSON.stringify(got));
}
function approx(got, want, eps) {
  return (
    typeof got === "number" &&
    Number.isFinite(got) &&
    Math.abs(got - want) <= (eps == null ? 1e-12 : eps)
  );
}
function countLines(file) {
  try {
    const raw = fs.readFileSync(file, "utf8");
    if (!raw) return 0;
    return raw.split(/\r?\n/).filter((line) => line.trim().length > 0).length;
  } catch (e) {
    return 0;
  }
}

// ---------- 假 DSH 环境：planner / executor / verifier / reflector 全部脚本化 ----------
let plannerQueue = [];
// leafId -> 该叶子逐次 verifier 判定；用完后默认 PASS。
let verdictQueue = new Map();
let verifyCalls = [];
// 当前场景内的 verifier FAIL 次数（由 scenario() 重置，用于场景内自检）。
let failVerifierCalls = 0;
// 跨场景累计 FAIL 次数：scenario() 不重置，用于证明 A(1) + C(3) 的 FAIL→重试路径真的走过。
let cumulativeFailVerifierCalls = 0;

function leafIdOf(text) {
  const m = /叶子节点[：:\s]*([A-Za-z0-9._\-]+)/.exec(String(text || ""));
  return m ? m[1] : "?";
}

const subagents = {
  async startActivation(opts) {
    const role = opts.label;
    const text = (opts.prompt && opts.prompt[0] && opts.prompt[0].text) || "";
    if (role === "planner") {
      const out = plannerQueue.shift();
      if (out == null) throw new Error("unexpected planner call");
      return { result: Promise.resolve({ output: out }) };
    }
    if (role === "executor") {
      return { result: Promise.resolve({ output: "完成 " + leafIdOf(text) }) };
    }
    if (role === "verifier") {
      const id = leafIdOf(text);
      verifyCalls.push(id);
      const queue = verdictQueue.get(id) || [];
      const verdict = queue.length ? queue.shift() : "PASS";
      if (verdict === "FAIL") {
        failVerifierCalls++;
        cumulativeFailVerifierCalls++;
      }
      return {
        result: Promise.resolve({
          output: "VERDICT: " + verdict + "\n- 逐项检查\nMAIN_EXIT: 0",
        }),
      };
    }
    if (role === "reflector") {
      return { result: Promise.resolve({ output: "建议针对失败项修复后重试" }) };
    }
    if (role === "run-verifier") {
      return { result: Promise.resolve({ output: "VERDICT: PASS" }) };
    }
    throw new Error("unknown role: " + role);
  },
};

let tool = null;
const ctx = {
  get(name) {
    if (name === "subagents") return subagents;
    return null;
  },
  tools: {
    register(def) {
      if (def && def.name === "autoharness_run") tool = def;
    },
  },
  on() {},
};
// 关闭 K5 自动续跑：本用例只观察一轮执行内的重试，避免 fail 叶子被续跑放大期望值。
mod.apply(ctx, { autoResume: { maxRounds: 0 }, replan: { maxReplans: 0 } });
check("注册了 autoharness_run 工具", !!tool);

const fakeAgent = { id: "fake-agent-p8", session: { header: {} } };
async function run(args) {
  return tool.execute(args, { agent: fakeAgent, signal: undefined });
}

function scenario(plannerOutputs, verdicts) {
  plannerQueue = plannerOutputs.slice();
  verdictQueue = new Map(
    Object.keys(verdicts || {}).map(function (id) {
      return [id, verdicts[id].slice()];
    })
  );
  verifyCalls = [];
  failVerifierCalls = 0;
}

// 从 run.steps 复算：每个叶子的 executor 尝试次数（「执行 X」/「修复 X」）。
function executorAttempts(steps) {
  const perLeaf = new Map();
  let total = 0;
  (steps || []).forEach(function (s) {
    if (!s || s.agent !== "executor") return;
    const m = /^(执行|修复) (.+)$/.exec(String(s.label || ""));
    if (!m) return;
    total++;
    perLeaf.set(m[2], (perLeaf.get(m[2]) || 0) + 1);
  });
  return { total: total, perLeaf: perLeaf, started: perLeaf.size };
}

// 「修复」= 同一叶子的第 2 次及以后 executor 尝试。
function fixSteps(steps) {
  return (steps || []).filter(function (s) {
    return s && s.agent === "executor" && String(s.label || "").indexOf("修复 ") === 0;
  });
}

const TERMINAL = { done: true, partial: true, error: true };

function assertRunMetrics(label, r, expected) {
  check(label + ": run 到达终态", !!TERMINAL[r.status], "status=" + r.status);
  const m = r.metrics || {};
  const fixes = fixSteps(r.steps);
  const att = executorAttempts(r.steps);

  // 断言 1：attemptsTotal === 名称为「修复」的 step 次数。
  eq(label + ": attemptsTotal 等于名称为『修复』的 step 次数", m.attemptsTotal, fixes.length);
  // 同一口径的另一种算法：Σ attempts - startedLeaves。
  eq(label + ": attemptsTotal 等于 Σattempts-startedLeaves", m.attemptsTotal, att.total - att.started);

  // 断言 2：retryRate 按代码公式计算。
  const wantRate = att.started > 0 ? (att.total - att.started) / att.started : 0;
  check(
    label + ": retryRate 按公式 (Σattempts-startedLeaves)/startedLeaves 计算",
    approx(m.retryRate, wantRate),
    "want=" + wantRate + " got=" + m.retryRate
  );

  // 期望值（脚本化的场景必须精确命中，防止断言只是「代码自证代码」）。
  eq(label + ": attemptsTotal 期望值", m.attemptsTotal, expected.attemptsTotal);
  check(
    label + ": retryRate 期望值",
    approx(m.retryRate, expected.retryRate),
    "want=" + expected.retryRate + " got=" + m.retryRate
  );
  eq(label + ": 『修复』step 次数期望值", fixes.length, expected.fixSteps);
  eq(
    label + ": leafTotal/leafDone 期望值",
    m.leafTotal + "/" + m.leafDone,
    expected.leafTotal + "/" + expected.leafDone
  );

  // 每个叶子的修复次数必须恰好等于 尝试次数 - 1。
  let perLeafOk = true;
  att.perLeaf.forEach(function (n, id) {
    const nFix = fixes.filter(function (s) {
      return s.label === "修复 " + id;
    }).length;
    if (nFix !== n - 1) perLeafOk = false;
  });
  check(label + ": 每个叶子的『修复』次数 = 尝试次数-1", perLeafOk);

  return { metrics: m, fixes: fixes, att: att };
}

// ---------- 先记录 metrics.jsonl 初始行数 ----------
const initialLines = countLines(metricsFile);
check(
  "metrics.jsonl 初始行数已记录",
  initialLines === 0,
  "initial=" + initialLines + " file=" + metricsFile
);
eq(
  "metrics.jsonl 路径使用 AH_METRICS_FILE 测试隔离",
  path.resolve(mod.METRICS_FILE),
  path.resolve(metricsFile)
);

// ---------- run A：两个叶子，P1 一次修复后通过 → done ----------
scenario(
  [
    JSON.stringify({
      leaf: false,
      children: [
        { title: "A1", goal: "完成 A1", verify: "A1 检查点存在", leaf: true },
        { title: "A2", goal: "完成 A2", verify: "A2 检查点存在", leaf: true },
      ],
    }),
  ],
  { P1: ["FAIL", "PASS"] }
);
const runA = await run({ task: "指标场景 A：一次修复后通过", type: "code" });
const a = assertRunMetrics("场景A", runA, {
  attemptsTotal: 1,
  retryRate: 0.5,
  fixSteps: 1,
  leafTotal: 2,
  leafDone: 2,
});
eq("场景A: status done", runA.status, "done");
eq("场景A: P1 执行 2 次（执行 + 修复）", a.att.perLeaf.get("P1"), 2);
eq("场景A: P2 只执行 1 次", a.att.perLeaf.get("P2"), 1);
eq("场景A: 验证调用覆盖两个叶子", verifyCalls.slice().sort().join(","), "P1,P1,P2");

// ---------- run B：一个叶子一次通过 → done，零重试 ----------
scenario([JSON.stringify({ leaf: true, goal: "完成 B1", verify: "B1 检查点存在" })], {});
const runB = await run({ task: "指标场景 B：一次通过", type: "code" });
const b = assertRunMetrics("场景B", runB, {
  attemptsTotal: 0,
  retryRate: 0,
  fixSteps: 0,
  leafTotal: 1,
  leafDone: 1,
});
eq("场景B: status done", runB.status, "done");
eq("场景B: 没有『修复』step", b.fixes.length, 0);
eq("场景B: 分母为 0 时 retryRate 为 0", runB.metrics.retryRate, 0);

// ---------- run C：一个叶子连续失败（3 次尝试上限）→ partial ----------
scenario([JSON.stringify({ leaf: true, goal: "完成 C1", verify: "C1 检查点存在" })], {
  P1: ["FAIL", "FAIL", "FAIL"],
});
const runC = await run({ task: "指标场景 C：始终失败", type: "code" });
const c = assertRunMetrics("场景C", runC, {
  attemptsTotal: 2,
  retryRate: 2,
  fixSteps: 2,
  leafTotal: 1,
  leafDone: 0,
});
eq("场景C: status partial（叶子 fail 上卷）", runC.status, "partial");
eq("场景C: 执行 3 次（1 执行 + 2 修复）", c.att.perLeaf.get("P1"), 3);
eq("场景C: 本场景 verifier FAIL 3 次", failVerifierCalls, 3);

// 确保测试真的走过 FAIL → 重试路径，否则上面的断言可能因为「全部一次通过」而空转。
// 注意 scenario() 每次都会把场景内计数器归零，所以这里用跨场景累计值核对总数：
// 场景 A 的 P1 1 次 FAIL + 场景 C 的 P1 3 次 FAIL = 4 次（场景 B 无 FAIL）。
eq(
  "测试确实触发了 verifier FAIL 的重试路径（跨场景累计 4 次）",
  cumulativeFailVerifierCalls,
  4
);

// ---------- 断言 3：metrics.jsonl 行数与终态 run 数一致 ----------
const terminalRuns = [
  { label: "场景A", run: runA },
  { label: "场景B", run: runB },
  { label: "场景C", run: runC },
];
const N = terminalRuns.length;
const afterLines = countLines(metricsFile);
eq("metrics.jsonl 行数增量 === 终态 run 数 N", afterLines - initialLines, N);
eq("metrics.jsonl 行数与终态 run 数一致", afterLines, N);

const rawLines = fs
  .readFileSync(metricsFile, "utf8")
  .split(/\r?\n/)
  .filter(function (line) {
    return line.trim().length > 0;
  });
let allJson = true;
let parsed = [];
try {
  parsed = rawLines.map(function (line) {
    return JSON.parse(line);
  });
} catch (e) {
  allJson = false;
}
check("metrics.jsonl 每行都是合法 JSON", allJson, "lines=" + rawLines.length);

const runIdSet = new Set(
  terminalRuns.map(function (x) {
    return x.run.runId;
  })
);
eq("metrics.jsonl 行数等于终态 run 数（去重后）", parsed.length, runIdSet.size);
eq(
  "metrics.jsonl 每个 runId 恰好出现一次",
  parsed.filter(function (line) {
    return runIdSet.has(line.runId);
  }).length,
  N
);
eq(
  "metrics.jsonl 没有非本轮终态 run 的多余行",
  parsed.filter(function (line) {
    return !runIdSet.has(line.runId);
  }).length,
  0
);

terminalRuns.forEach(function (item) {
  const label = item.label;
  const r = item.run;
  const line = parsed.filter(function (x) {
    return x.runId === r.runId;
  })[0];
  check(label + ": metrics.jsonl 有该终态 run 的行", !!line, "runId=" + r.runId);
  if (!line) return;
  eq(label + ": metrics.jsonl status 与终态一致", line.status, r.status);
  eq(
    label + ": metrics.jsonl attemptsTotal 与 run.metrics 一致",
    line.attemptsTotal,
    r.metrics.attemptsTotal
  );
  check(
    label + ": metrics.jsonl retryRate 与 run.metrics 一致",
    approx(line.retryRate, r.metrics.retryRate),
    "line=" + line.retryRate + " run=" + r.metrics.retryRate
  );
  eq(
    label + ": metrics.jsonl attemptsTotal 等于『修复』step 次数",
    line.attemptsTotal,
    fixSteps(r.steps).length
  );
  eq(
    label + ": metrics.jsonl 行键序与 METRICS_LINE_KEYS 一致",
    JSON.stringify(Object.keys(line)),
    JSON.stringify(mod.METRICS_LINE_KEYS)
  );
  eq(
    label + ": metrics.jsonl schemaVersion 与导出常量一致",
    line.schemaVersion,
    mod.METRICS_SCHEMA_VERSION
  );
});

// 三个场景的行内 attemptsTotal / retryRate 合计口径互相独立、可对账。
const lineByRunId = new Map(
  parsed.map(function (line) {
    return [line.runId, line];
  })
);
eq(
  "metrics.jsonl attemptsTotal 合计 = 1 + 0 + 2",
  [runA, runB, runC].reduce(function (sum, r) {
    const line = lineByRunId.get(r.runId);
    return sum + (line ? line.attemptsTotal : -1000);
  }, 0),
  3
);

fs.rmSync(tempHome, { recursive: true, force: true });
console.log("\nP8 指标口径：PASS " + passed + " / FAIL " + failed);
process.exitCode = failed > 0 ? 1 : 0;
