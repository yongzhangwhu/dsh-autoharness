#!/usr/bin/env node
/**
 * Validate the regression task set in eval/tasks/*.json.
 *
 * Contract (see docs/OPTIMIZATION-ROADMAP.md, K4):
 *   - at least 10 task files;
 *   - every task has non-empty id / task / type / acceptance;
 *   - every task declares an expected-result field (`expect` or `expected`);
 *   - ids are globally unique;
 *   - the set covers code, doc, data and research, at least one each.
 *
 * Exit code 0 = task set is valid, 1 = at least one contract violation.
 * No dependencies, no network: safe for CI and for `node eval/verify-tasks.mjs`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TASKS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "tasks");
const REQUIRED_TYPES = ["code", "doc", "data", "research"];
const REQUIRED_FIELDS = ["id", "task", "type", "acceptance"];
const MIN_TASKS = 10;

function fail(message) {
  errors.push(message);
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function acceptanceIsValid(value) {
  if (nonEmptyString(value)) return true;
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every((item) => nonEmptyString(item));
}

function expectedResultIsPresent(task) {
  for (const key of ["expect", "expected"]) {
    if (!Object.prototype.hasOwnProperty.call(task, key)) continue;
    const value = task[key];
    if (nonEmptyString(value)) return true;
    if (value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length > 0) {
      return true;
    }
    if (Array.isArray(value) && value.length > 0) return true;
  }
  return false;
}

const errors = [];

let files = [];
try {
  files = fs
    .readdirSync(TASKS_DIR)
    .filter((name) => name.toLowerCase().endsWith(".json"))
    .sort();
} catch (err) {
  console.error(`[verify-tasks] cannot read ${TASKS_DIR}: ${err.message}`);
  process.exit(1);
}

if (files.length < MIN_TASKS) {
  fail(`expected at least ${MIN_TASKS} task files in eval/tasks/, found ${files.length}`);
}

const seenIds = new Map();
const byType = new Map(REQUIRED_TYPES.map((type) => [type, 0]));

for (const file of files) {
  const fullPath = path.join(TASKS_DIR, file);
  let task;
  try {
    const raw = fs.readFileSync(fullPath, "utf8").replace(/^\uFEFF/, "");
    task = JSON.parse(raw);
  } catch (err) {
    fail(`${file}: not valid JSON (${err.message})`);
    continue;
  }

  if (!task || typeof task !== "object" || Array.isArray(task)) {
    fail(`${file}: top-level value must be a JSON object`);
    continue;
  }

  for (const field of REQUIRED_FIELDS) {
    const value = task[field];
    const ok = field === "acceptance" ? acceptanceIsValid(value) : nonEmptyString(value);
    if (!ok) fail(`${file}: field "${field}" must be a non-empty ${field === "acceptance" ? "string or string array" : "string"}`);
  }

  if (!expectedResultIsPresent(task)) {
    fail(`${file}: missing non-empty "expect" / "expected" result field`);
  }

  const id = nonEmptyString(task.id) ? task.id.trim() : "";
  if (id) {
    if (seenIds.has(id)) {
      fail(`${file}: duplicate id "${id}" (also used by ${seenIds.get(id)})`);
    } else {
      seenIds.set(id, file);
    }
  }

  const type = nonEmptyString(task.type) ? task.type.trim() : "";
  if (type) {
    if (!byType.has(type)) {
      fail(`${file}: unknown type "${type}" (expected one of ${REQUIRED_TYPES.join(", ")})`);
    } else {
      byType.set(type, byType.get(type) + 1);
    }
  }
}

for (const type of REQUIRED_TYPES) {
  if (byType.get(type) === 0) fail(`type coverage: no task of type "${type}"`);
}

const summary = {
  tasks: files.length,
  byType: Object.fromEntries(byType),
  ids: seenIds.size,
};

if (errors.length > 0) {
  console.error("[verify-tasks] FAIL");
  console.error(JSON.stringify(summary, null, 2));
  for (const message of errors) console.error(`  - ${message}`);
  process.exit(1);
}

console.log("[verify-tasks] PASS");
console.log(JSON.stringify(summary, null, 2));
console.log(`[verify-tasks] validated ${files.length} tasks in ${TASKS_DIR}`);
process.exit(0);
