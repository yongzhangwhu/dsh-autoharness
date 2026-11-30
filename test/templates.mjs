// 模板（lib/templates.mjs + index.js 的 template / vars 入口）验收。
//
// 用法：node --test test/templates.mjs
//
// 覆盖四个场景：
//   1. 模板默认值合并：instantiate(id, {}, {}) 与 listTemplates() 的默认 task / acceptance 一致；
//   2. 显式参数覆盖：explicit > vars 同名字段 > 模板默认值，acceptance 整段替换而非拼接；
//   3. 未知模板 400：POST / GET /start 三条 HTTP 入口都返回 400 并列出 6 个合法 id，
//      解析入口 instantiate 抛 TemplateError（code=UNKNOWN_TEMPLATE）；
//   4. 展开后 state.template：run 落库的模板元数据只有 { id, version }，与展开后的 task 分开存。
//
// 全程不启动子代理、不联网：HTTP 路由用 mock webServer 注册，run 状态写进临时 HOME，
// 不碰真实 ~/.dsh/autoharness-runs.json。

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  TEMPLATE_IDS,
  TemplateError,
  instantiate,
  listTemplates,
} from "../lib/templates.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

// index.js 在模块顶层用 os.homedir() 算 RUNS_FILE，必须在 import 之前把 HOME 指到临时目录。
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "ah-templates-test-"));
process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;
fs.mkdirSync(path.join(tempHome, ".dsh"), { recursive: true });

const pluginDir = path.resolve(here, "..");
const mod = await import(pathToFileURL(path.join(pluginDir, "index.js")).href);

// ---------- 用 mock webServer 把 index.js 的路由注册出来 ----------
const routes = new Map();
const tools = [];
const webServer = {
  register(route) {
    if (routes.has(route.path)) throw new Error("duplicate route " + route.path);
    routes.set(route.path, route);
  },
};
const ctx = {
  get(name) {
    if (name === "webServer") return webServer;
    if (name === "tools") return { register: (def) => tools.push(def) };
    // 故意不提供 subagents：execute 在建好 run 状态后立刻返回 unavailable，
    // 这样场景 4 能在不真的跑子代理的前提下检查落库的 state.template。
    return null;
  },
  tools: { register: (def) => tools.push(def) },
  on() {},
  effect(fn) {
    return fn();
  },
};
mod.apply(ctx);

const sharedStore = globalThis["__dsh_autoharness_store__"];
const fakeAgent = { id: "session-templates-test", session: { header: {} } };

function request(method, url, payload) {
  const pathname = url.split("?")[0];
  const route = routes.get(pathname);
  if (!route) throw new Error("route not registered: " + pathname);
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
    if (method === "POST") {
      const listeners = {};
      const req = {
        url,
        method,
        on(ev, cb) {
          listeners[ev] = cb;
        },
      };
      route.handler(req, res);
      if (listeners.data) listeners.data(Buffer.from(JSON.stringify(payload || {})));
      if (listeners.end) listeners.end();
      return;
    }
    route.handler({ url, method, on() {} }, res);
  });
}

async function runWithTemplate(args) {
  const tool = tools.find((t) => t.name === "autoharness_run");
  assert.ok(tool && typeof tool.execute === "function", "autoharness_run 工具应已注册");
  const result = await tool.execute(args, { agent: fakeAgent });
  assert.equal(typeof result.runId, "string", "execute 应返回 runId");
  const run = sharedStore.runs.get(result.runId);
  assert.ok(run, "run 状态应已写入 store：" + result.runId);
  return { result, run };
}

after(() => {
  fs.rmSync(tempHome, { recursive: true, force: true });
});

// ---------- 场景 1：模板默认值合并 ----------
test("模板默认值合并：instantiate(id, {}, {}) 与默认值一致，vars 只覆盖命中的占位符", async () => {
  const all = listTemplates();
  assert.equal(all.length, TEMPLATE_IDS.length, "应加载全部 6 个内置模板");
  assert.deepEqual(all.map((t) => t.id), TEMPLATE_IDS);

  for (const tpl of all) {
    const inst = instantiate(tpl.id, {}, {});
    assert.equal(inst.id, tpl.id, tpl.id + " 的 id 应保持模板 id");
    assert.equal(inst.version, tpl.version, tpl.id + " 的 version 应保持模板 version");
    assert.equal(inst.name, tpl.name, tpl.id + " 的 name 应保持模板默认值");
    assert.equal(inst.type, tpl.type, tpl.id + " 的 type 应保持模板默认值");
    assert.equal(inst.task, tpl.task, tpl.id + " 的 task 应等于默认展开结果");
    assert.deepEqual(inst.acceptance, tpl.acceptance, tpl.id + " 的 acceptance 应等于默认展开结果");
    assert.deepEqual(inst.vars, tpl.vars, tpl.id + " 的 vars 应是模板默认变量表");
    assert.equal(inst.suggestedMaxCalls, tpl.suggestedMaxCalls);
    // 模板默认 vars 里的 cwd 会并入实例（内置模板都是 "."）；没有 cwd 变量时为空串。
    assert.equal(inst.cwd, String(inst.vars.cwd == null ? "" : inst.vars.cwd));
  }

  // 只传部分 vars：命中的占位符被替换，其余仍用模板默认值。
  const docsDefault = instantiate("docs", {}, {});
  const docs = instantiate("docs", {
    title: "发布说明",
    sectionCount: 3,
    outputPath: "docs/RELEASE.md",
  });
  assert.ok(docs.task.includes("发布说明"), "task 应展开传入的 title");
  assert.ok(!docs.task.includes("文档标题（请替换）"), "默认 title 应被 vars 覆盖");
  assert.ok(docs.task.includes("背景、方案、用法、限制"), "未传入的 outline 应保持模板默认值");
  assert.ok(docs.acceptance[0].includes("docs/RELEASE.md"), "acceptance 应展开 outputPath");
  assert.ok(docs.acceptance[1].includes("3"), "acceptance 应展开 sectionCount");
  assert.notEqual(docs.task, docsDefault.task);
  assert.deepEqual(docs.acceptance.slice(2), docsDefault.acceptance.slice(2), "未命中占位符的行保持不变");

  // null / undefined 不覆盖模板默认值。
  const nulled = instantiate("docs", { title: null, outline: undefined });
  assert.equal(nulled.task, docsDefault.task, "null/undefined 的 vars 不应清掉默认值");

  // HTTP 解析入口给同一份默认展开结果（GET /templates?template=docs）。
  const get = await request("GET", "/autoharness/api/templates?template=docs");
  assert.equal(get.status, 200, get.body);
  const httpDocs = JSON.parse(get.body);
  assert.equal(httpDocs.task, docsDefault.task, "HTTP 实例化应与本地 instantiate 一致");
  assert.deepEqual(httpDocs.acceptance, docsDefault.acceptance);
});

// ---------- 场景 2：显式参数覆盖 ----------
test("显式参数覆盖：explicit 覆盖 vars 同名字段与模板默认值，acceptance 整段替换", () => {
  const def = instantiate("code-feature", {}, {});

  // vars 同名字段覆盖模板默认值。
  const fromVars = instantiate("code-feature", { task: "来自 vars 的任务" });
  assert.equal(fromVars.task, "来自 vars 的任务", "vars 同名字段应覆盖模板默认 task");

  const inst = instantiate(
    "code-feature",
    {
      feature: "加离线缓存",
      mainCommand: "pnpm test",
      task: "来自 vars 的任务",
      acceptance: "V-1\nV-2",
    },
    {
      task: "显式覆盖的任务",
      acceptance: "E-1\nE-2",
      type: "doc",
      description: "显式描述",
      cwd: "C:\\tmp\\ah-proj",
    }
  );

  // override 优先级：explicit > vars 同名字段 > 模板默认值。
  assert.equal(inst.task, "显式覆盖的任务", "explicit.task 应压过 vars.task 与模板默认 task");
  assert.deepEqual(inst.acceptance, ["E-1", "E-2"], "explicit.acceptance 应按行拆成数组");
  assert.equal(inst.type, "doc", "explicit.type 应覆盖模板默认 code");
  assert.equal(inst.description, "显式描述");
  assert.equal(inst.cwd, "C:\\tmp\\ah-proj", "explicit.cwd 应覆盖模板默认空 cwd");

  // 覆盖是整段替换，不与模板默认值拼接（override 断言）。
  assert.notEqual(inst.task, def.task);
  assert.ok(
    !inst.acceptance.some((line) => def.acceptance.includes(line)),
    "explicit.acceptance 不应混入模板默认验收行"
  );
  assert.equal(inst.acceptance.length, 2);

  // 未被 explicit 覆盖的字段仍按 vars 展开：模板默认 feature / mainCommand 被 vars 替换。
  const onlyVars = instantiate("code-feature", {
    feature: "加离线缓存",
    mainCommand: "pnpm test",
  });
  assert.ok(onlyVars.task.includes("加离线缓存"), "task 应展开 vars.feature");
  assert.ok(!onlyVars.task.includes("完成具体功能改动"), "模板默认 feature 应被覆盖");
  assert.equal(
    onlyVars.acceptance[0],
    "主命令 pnpm test 退出码为 0（输出 MAIN_EXIT: 0）",
    "acceptance 应展开 vars.mainCommand，而不是模板默认的 npm test"
  );
  assert.ok(!onlyVars.acceptance[0].startsWith("主命令 npm test"), "模板默认 mainCommand 应被覆盖");

  // explicit 的 acceptance 传数组时原样使用（整段替换，不做拼接）。
  const arrayAcceptance = instantiate("code-test", {}, { acceptance: ["A", "B", "C"] });
  assert.deepEqual(arrayAcceptance.acceptance, ["A", "B", "C"]);
});

// ---------- 场景 3：未知模板 400 ----------
test("未知模板返回 400：HTTP 路由拒绝并列出 6 个合法 id，解析入口抛 TemplateError", async () => {
  const expectedIds = ["code-feature", "code-test", "docs", "data-report", "research-brief", "design-review"];
  assert.deepEqual(TEMPLATE_IDS, expectedIds);

  const post = await request("POST", "/autoharness/api/templates", { template: "does-not-exist" });
  assert.equal(post.status, 400, "POST /templates 未知模板应返回 400，实际：" + post.status + " " + post.body);
  const postBody = JSON.parse(post.body);
  assert.ok(postBody.error.includes("does-not-exist"), "错误信息应包含传入的未知 id");
  assert.deepEqual(postBody.validTemplateIds, expectedIds, "400 body 应列出全部合法 id");
  for (const id of expectedIds) assert.ok(postBody.error.includes(id), "错误信息应列出 " + id);

  const get = await request("GET", "/autoharness/api/templates?template=does-not-exist");
  assert.equal(get.status, 400, "GET /templates?template=未知 应返回 400");
  assert.deepEqual(JSON.parse(get.body).validTemplateIds, expectedIds);

  const start = await request("POST", "/autoharness/api/start", { template: "does-not-exist" });
  assert.equal(start.status, 400, "/start 未知模板应返回 400");
  assert.deepEqual(JSON.parse(start.body).validTemplateIds, expectedIds);

  // 解析入口：直接抛 TemplateError（UNKNOWN_TEMPLATE），message 内含全部合法 id。
  assert.throws(
    () => instantiate("does-not-exist"),
    (e) => {
      assert.ok(e instanceof TemplateError, "应抛 TemplateError");
      assert.equal(e.code, "UNKNOWN_TEMPLATE");
      assert.equal(e.templateId, "does-not-exist");
      assert.deepEqual(e.validIds, expectedIds);
      for (const id of expectedIds) assert.ok(e.message.includes(id), "message 应列出 " + id);
      return true;
    }
  );

  // 已知模板仍返回 200，说明 400 只针对未知 id。
  const known = await request("POST", "/autoharness/api/templates", { template: "docs" });
  assert.equal(known.status, 200);
  assert.equal(JSON.parse(known.body).id, "docs");
});

// ---------- 场景 4：展开后 state.template = { id, version } ----------
test("展开后 state.template 记录 { id, version }：与展开后的 task 分开落库", async () => {
  const docsDefault = instantiate("docs", {}, {});

  const { run } = await runWithTemplate({ template: "docs" });
  assert.deepEqual(run.template, { id: "docs", version: 1 }, "state.template 应等于 { id, version }");
  assert.deepEqual(Object.keys(run.template).sort(), ["id", "version"], "state.template 只存元数据");
  assert.equal(run.task, docsDefault.task, "state.task 应是展开后的默认任务");
  assert.equal(run.type, "doc", "state.type 应来自模板默认值");
  assert.ok(run.acceptance.includes(docsDefault.acceptance[0]), "state.acceptance 应是展开后的验收");

  // vars 参与展开，但版本元数据不随 vars 变。
  const { run: varsRun } = await runWithTemplate({
    template: "code-feature",
    vars: { feature: "给缓存加 TTL" },
  });
  assert.deepEqual(varsRun.template, { id: "code-feature", version: 1 });
  assert.ok(varsRun.task.includes("给缓存加 TTL"), "state.task 应包含 vars 展开结果");

  // 显式 task 覆盖模板后，state.template 仍保留来源模板的 id/version。
  const { run: overriddenRun } = await runWithTemplate({
    template: "code-feature",
    task: "用模板但换成显式任务",
  });
  assert.deepEqual(overriddenRun.template, { id: "code-feature", version: 1 });
  assert.equal(overriddenRun.task, "用模板但换成显式任务");

  // 不带 template 的 run 不写 state.template。
  const { run: plainRun } = await runWithTemplate({ task: "普通任务，不用模板" });
  assert.equal("template" in plainRun, false, "没传 template 时 state 不应出现 template 字段");
});
