// eval L1 回放门禁的纪律测试。
//
// 验收点（P12）：
//   1) 正常状态下 `node eval/run.mjs --replay` 必须 exit 0——测试真实 spawn 这条
//      命令并断言 status === 0，而不是只读文档；
//   2) 文档（eval/README.md）必须写清如何跑 replay、如何更新 baseline，且明确
//      「正常状态 exit 0」；
//   3) 门禁本身必须会失败：注入 AH_EVAL_CORRUPT_PLANNER 后回放必须非 0，证明
//      exit 0 不是无条件成立。
//
// 回放是确定性的（假 subagents、虚拟时钟、网络守卫、临时 HOME），因此本测试可以
// 直接跑真实入口；三处回放各约 1–2 秒。

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.dirname(TEST_DIR);
const EVAL_DIR = path.join(REPO_ROOT, "eval");
const RUNNER = path.join(EVAL_DIR, "run.mjs");
const README = path.join(EVAL_DIR, "README.md");
const BASELINE = path.join(EVAL_DIR, "baseline.json");
const TASK_DIR = path.join(EVAL_DIR, "tasks");

// 回放自身约 1–2 秒；给慢机器留足余量，同时避免挂死。
const SPAWN_TIMEOUT_MS = 180_000;

function spawnReplay(extraArgs = [], extraEnv = {}) {
  const env = { ...process.env };
  // 故障注入变量绝不能从外部环境泄漏进「正常状态」用例。
  delete env.AH_EVAL_CORRUPT_PLANNER;
  for (const [key, value] of Object.entries(extraEnv)) env[key] = String(value);
  return spawnSync(process.execPath, [RUNNER, "--replay", ...extraArgs], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: SPAWN_TIMEOUT_MS,
    env,
  });
}

function tail(text, lines = 20) {
  return String(text || "")
    .trimEnd()
    .split(/\r?\n/)
    .slice(-lines)
    .join("\n");
}

function assertSpawned(result) {
  assert.equal(
    result.error,
    undefined,
    "spawn 失败：" + (result.error && result.error.message ? result.error.message : String(result.error))
  );
  assert.equal(result.signal, null, "回放被信号中断：" + result.signal);
}

test("回放入口与任务集存在（前置条件）", () => {
  assert.ok(fs.existsSync(RUNNER), "缺少 eval/run.mjs");
  assert.ok(fs.existsSync(README), "缺少 eval/README.md");
  assert.ok(fs.existsSync(BASELINE), "缺少 eval/baseline.json");
  const tasks = fs.readdirSync(TASK_DIR).filter((name) => name.toLowerCase().endsWith(".json"));
  assert.ok(tasks.length >= 10, "eval/tasks 任务数应 ≥ 10，实际 " + tasks.length);
});

test("正常状态：node eval/run.mjs --replay 以退出码 0 结束", () => {
  const result = spawnReplay();
  assertSpawned(result);

  assert.equal(
    result.status,
    0,
    "正常状态回放应 exit 0，实际 " +
      result.status +
      "\n--- stdout 末尾 ---\n" +
      tail(result.stdout) +
      "\n--- stderr ---\n" +
      tail(result.stderr, 10)
  );
  assert.equal(result.stderr, "", "正常状态不应向 stderr 写内容（实际：" + tail(result.stderr, 5) + "）");

  const out = String(result.stdout);
  assert.match(out, /全部 \d+ 项断言通过/, "缺少 “全部 N 项断言通过” 收尾");
  assert.ok(out.includes("PASS  baseline 门禁"), "缺少 baseline 门禁 PASS 行");
  assert.ok(out.includes("PASS  planner 输出契约"), "缺少 planner 输出契约 PASS 行");
  assert.ok(out.includes("PASS  planner prompt 契约完整"), "缺少 planner prompt 契约 PASS 行");
  assert.ok(!out.includes("FAIL  "), "正常回放不应有 FAIL 行");
  assert.match(out, /\[replay\] metrics: successRate=\d/, "缺少机器可读的 metrics 行");

  // 回放结果应来自真的任务集：每个任务都有一行 replay 断言。
  const taskCount = fs.readdirSync(TASK_DIR).filter((name) => name.toLowerCase().endsWith(".json")).length;
  const replayLines = out.split(/\r?\n/).filter((line) => /^PASS {2}replay /.test(line));
  assert.equal(replayLines.length, taskCount, "逐任务 PASS 行数应等于任务数");
});

test("文档：记录 --replay 运行方式、baseline 更新步骤与「正常状态 exit 0」", () => {
  const text = fs.readFileSync(README, "utf8");

  // 如何运行。
  assert.ok(text.includes("--replay"), "README 必须写明 --replay 运行方式");
  assert.ok(text.includes("node eval/run.mjs --replay"), "README 必须给出可执行的 replay 命令");

  // 正常状态 exit 0 说明。
  assert.ok(/exit 0/i.test(text), "README 必须说明正常状态 exit 0");
  assert.ok(/正常状态/.test(text), "README 必须显式写「正常状态」");
  assert.ok(/退出码 0|exit with code 0|exits with code 0/i.test(text), "README 需要解释退出码 0 的含义");

  // baseline 更新步骤：必须是编号步骤，且落到具体文件。
  const marker = "## Update the baseline";
  const index = text.indexOf(marker);
  assert.ok(index >= 0, "README 必须有 “Update the baseline” 一节");
  const section = text.slice(index + marker.length);
  assert.ok(section.includes("baseline.json"), "更新步骤必须指向 eval/baseline.json");
  assert.ok(section.includes("baseline.prev.json"), "更新步骤必须要求保留上一版 baseline.prev.json");
  assert.match(section, /(^|\n)1\. /, "更新步骤必须从编号 1 开始");
  assert.match(section, /(^|\n)2\. /, "更新步骤必须包含编号 2");
  assert.match(section, /(^|\n)3\. /, "更新步骤必须包含编号 3");

  // 门禁语义与故障注入说明。
  assert.ok(text.includes("tolerances"), "README 必须解释 baseline 容差");
  assert.ok(text.includes("AH_EVAL_CORRUPT_PLANNER"), "README 必须记录故障注入变量");
  assert.ok(text.includes("node --test test/eval.mjs"), "README 必须记录本测试的运行方式");
});

test("门禁会失败：AH_EVAL_CORRUPT_PLANNER=invalid-json 时回放非 0 并写出 diff", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ah-eval-gate-"));
  const diff = path.join(tempDir, "diff.json");
  try {
    const result = spawnReplay(["--diff", diff], { AH_EVAL_CORRUPT_PLANNER: "invalid-json" });
    assertSpawned(result);
    assert.notEqual(
      result.status,
      0,
      "注入 planner 故障后回放仍 exit 0，门禁失效\n--- stdout 末尾 ---\n" + tail(result.stdout)
    );
    const out = String(result.stdout) + "\n" + String(result.stderr);
    assert.ok(out.includes("schemaInvalid") || out.includes("planner"), "失败输出应指向 planner 契约");

    assert.ok(fs.existsSync(diff), "门禁失败时应写出 diff 文件");
    const payload = JSON.parse(fs.readFileSync(diff, "utf8"));
    assert.equal(payload.ok, false, "diff.ok 应为 false");
    assert.ok(Array.isArray(payload.failures) && payload.failures.length > 0, "diff 应列出未达标项");
    assert.ok(
      payload.failures.some((failure) => failure.key === "schemaInvalid"),
      "未达标项应包含 schemaInvalid"
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
