// lib/templates.mjs — AutoHarness 任务模板：加载 + 纯本地实例化。
//
// 模板只固定「任务与验收的形状」，不写死执行策略；templates/<id>.json 是唯一数据源。
// instantiate 是纯本地展开：显式参数覆盖模板默认值，vars 做 {{name}} 文本替换并可用于
// 覆盖同名字段；全程不启动子代理、不调用工具、不发网络请求。
//
// 对外契约：
//   listTemplates() ->
//     [{ id, version, name, description, type, task, acceptance[], vars, suggestedMaxCalls }]
//   instantiate(templateId, vars?, explicit?) ->
//     { id, version, name, description, type, task, acceptance[], cwd, vars, suggestedMaxCalls }
//
// 合并优先级：explicit > vars（同名字段）> 模板默认值。
// - taskTemplate / acceptanceTemplate 里的 {{name}} 由 vars 展开；内置模板在加载时校验
//   「用默认 vars 展开 == task / acceptance」，避免两份默认值漂移；
// - acceptance 显式给出时整段替换（字符串按行拆分），不做拼接；
// - 未知模板抛 TemplateError，message 同时包含传入 id 与全部合法 id。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const TEMPLATES_DIR = path.resolve(HERE, "..", "templates");

export const TEMPLATE_IDS = Object.freeze([
  "code-feature",
  "code-test",
  "docs",
  "data-report",
  "research-brief",
  "design-review",
]);

const TEXT_FIELDS = ["id", "name", "description", "task", "type"];
const OVERRIDE_FIELDS = ["task", "type", "acceptance", "name", "description", "cwd"];
const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

var cache = null;

export class TemplateError extends Error {
  constructor(message, details) {
    super(message);
    this.name = "TemplateError";
    var d = details || {};
    this.code = d.code || "TEMPLATE_ERROR";
    if (d.templateId !== undefined) this.templateId = d.templateId;
    if (d.validIds !== undefined) this.validIds = d.validIds;
    if (d.missingVariables !== undefined) this.missingVariables = d.missingVariables;
  }
}

function isPlainObject(v) {
  return v != null && typeof v === "object" && !Array.isArray(v);
}

function hasOwn(obj, key) {
  return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
}

function hasValue(obj, key) {
  return hasOwn(obj, key) && obj[key] !== undefined && obj[key] !== null;
}

function str(v) {
  if (v == null) return "";
  return typeof v === "string" ? v.trim() : String(v).trim();
}

function placeholdersIn(text, out) {
  PLACEHOLDER_RE.lastIndex = 0;
  var m;
  while ((m = PLACEHOLDER_RE.exec(String(text)))) {
    if (out.indexOf(m[1]) === -1) out.push(m[1]);
  }
  return out;
}

function expandText(text, values, missing) {
  return String(text).replace(PLACEHOLDER_RE, function (whole, name) {
    if (hasValue(values, name)) return String(values[name]);
    if (missing.indexOf(name) === -1) missing.push(name);
    return whole;
  });
}

function normalizeAcceptance(value) {
  if (Array.isArray(value)) {
    var out = [];
    for (var i = 0; i < value.length; i++) {
      var s = str(value[i]);
      if (s) out.push(s);
    }
    return out;
  }
  if (typeof value === "string") {
    return value
      .split(/\r?\n/)
      .map(str)
      .filter(Boolean);
  }
  var one = str(value);
  return one ? [one] : [];
}

function invalidTemplate(file, problems) {
  var list = Array.isArray(problems) ? problems : [String(problems)];
  return new TemplateError('Invalid template file "' + file + '":\n- ' + list.join("\n- "), {
    code: "INVALID_TEMPLATE",
  });
}

// 校验并冻结一个模板。内置模板的 task / acceptance 是「默认展开结果」，
// taskTemplate / acceptanceTemplate 是带 {{vars}} 的形式；两者必须一致。
function normalizeTemplate(raw, file) {
  if (!isPlainObject(raw)) throw invalidTemplate(file, ["顶层必须是 JSON 对象"]);

  var problems = [];

  var text = {};
  for (var i = 0; i < TEXT_FIELDS.length; i++) {
    var key = TEXT_FIELDS[i];
    text[key] = str(raw[key]);
    if (!text[key]) problems.push("缺少非空 " + key);
  }

  var acceptance = normalizeAcceptance(raw.acceptance);
  if (!acceptance.length) problems.push("acceptance 必须是非空字符串数组（或非空多行字符串）");

  var vars = {};
  if (raw.vars !== undefined) {
    if (!isPlainObject(raw.vars)) problems.push("vars 必须是对象");
    else vars = Object.assign({}, raw.vars);
  }

  var version = raw.version === undefined ? 1 : raw.version;
  if (!Number.isInteger(version) || version < 1) problems.push("version 必须是正整数");

  var suggestedMaxCalls = raw.suggestedMaxCalls;
  if (
    suggestedMaxCalls !== undefined &&
    (!Number.isInteger(suggestedMaxCalls) || suggestedMaxCalls < 1)
  ) {
    problems.push("suggestedMaxCalls 必须是正整数");
  }

  var taskTemplate = raw.taskTemplate === undefined ? "" : str(raw.taskTemplate);
  var acceptanceTemplate =
    raw.acceptanceTemplate === undefined ? [] : normalizeAcceptance(raw.acceptanceTemplate);
  if (raw.acceptanceTemplate !== undefined && !acceptanceTemplate.length) {
    problems.push("acceptanceTemplate 必须是非空字符串数组（或非空多行字符串）");
  }

  // 所有占位符都必须能在 vars 默认值里找到：保证 instantiate(id, {}, {}) 不会缺变量。
  var taskSource = taskTemplate || text.task;
  var acceptanceSource = acceptanceTemplate.length ? acceptanceTemplate : acceptance;
  var names = [];
  placeholdersIn(taskSource, names);
  for (var a = 0; a < acceptanceSource.length; a++) placeholdersIn(acceptanceSource[a], names);
  for (var n = 0; n < names.length; n++) {
    if (!hasValue(vars, names[n])) problems.push("占位符 {{" + names[n] + "}} 在 vars 里没有默认值");
  }

  if (problems.length) throw invalidTemplate(file, problems);

  // 默认展开必须与写死的 task / acceptance 一致，防止两份默认值漂移；
  // 这条同时保证 instantiate(id, {}, {}) 的 task / acceptance 恒等于 listTemplates() 的默认值。
  var missing = [];
  var expandedTask = expandText(taskSource, vars, missing);
  if (expandedTask !== text.task) {
    problems.push(
      "taskTemplate 用默认 vars 展开后与 task 不一致\n  展开：" + expandedTask + "\n  task：" + text.task
    );
  }
  var expandedAcceptance = acceptanceSource.map(function (line) {
    return expandText(line, vars, missing);
  });
  if (JSON.stringify(expandedAcceptance) !== JSON.stringify(acceptance)) {
    problems.push(
      "acceptanceTemplate 用默认 vars 展开后与 acceptance 不一致\n  展开：" +
        JSON.stringify(expandedAcceptance) +
        "\n  acceptance：" +
        JSON.stringify(acceptance)
    );
  }
  if (missing.length) problems.push("占位符缺少默认值：" + missing.join(", "));

  if (problems.length) throw invalidTemplate(file, problems);

  return Object.freeze({
    id: text.id,
    version: version,
    name: text.name,
    description: text.description,
    type: text.type,
    task: text.task,
    taskTemplate: taskTemplate,
    acceptance: Object.freeze(acceptance.slice()),
    acceptanceTemplate: Object.freeze(acceptanceTemplate.slice()),
    vars: Object.freeze(vars),
    suggestedMaxCalls: suggestedMaxCalls,
  });
}

/**
 * 从 templates/ 读取并缓存全部内置模板。首次调用读盘，之后返回同一份冻结缓存。
 * 任何缺失 / 重复 / 非法 / 文件名与 id 不一致都会抛 TemplateError。
 */
export function loadTemplates() {
  if (cache) return cache;

  var files;
  try {
    files = fs
      .readdirSync(TEMPLATES_DIR)
      .filter(function (name) {
        return /\.json$/i.test(name);
      })
      .sort();
  } catch (e) {
    throw new TemplateError('无法读取模板目录 "' + TEMPLATES_DIR + '"：' + e.message, {
      code: "TEMPLATES_DIR_UNREADABLE",
    });
  }

  var byId = new Map();
  for (var i = 0; i < files.length; i++) {
    var file = files[i];
    var raw;
    try {
      raw = JSON.parse(fs.readFileSync(path.join(TEMPLATES_DIR, file), "utf8"));
    } catch (e) {
      throw new TemplateError('无法解析模板文件 "' + file + '"：' + e.message, {
        code: "TEMPLATE_PARSE_ERROR",
      });
    }

    var tpl = normalizeTemplate(raw, file);
    if (TEMPLATE_IDS.indexOf(tpl.id) === -1) {
      throw new TemplateError(
        '模板 "' + tpl.id + '" 不在内置 id 列表内：' + TEMPLATE_IDS.join(", "),
        { code: "UNKNOWN_TEMPLATE_ID", templateId: tpl.id, validIds: TEMPLATE_IDS.slice() }
      );
    }
    if (file !== tpl.id + ".json") {
      throw invalidTemplate(file, ['文件名必须是 "' + tpl.id + '.json"（与 id 一致）']);
    }
    if (byId.has(tpl.id)) throw invalidTemplate(file, ['id "' + tpl.id + '" 重复']);
    byId.set(tpl.id, tpl);
  }

  var missing = TEMPLATE_IDS.filter(function (id) {
    return !byId.has(id);
  });
  if (missing.length) {
    throw new TemplateError(
      "缺少内置模板：" + missing.join(", ") + "（目录：" + TEMPLATES_DIR + "）",
      { code: "TEMPLATE_MISSING", validIds: TEMPLATE_IDS.slice() }
    );
  }

  cache = Object.freeze(
    TEMPLATE_IDS.map(function (id) {
      return byId.get(id);
    })
  );
  return cache;
}

function cloneTemplate(t) {
  return {
    id: t.id,
    version: t.version,
    name: t.name,
    description: t.description,
    type: t.type,
    task: t.task,
    taskTemplate: t.taskTemplate,
    acceptance: t.acceptance.slice(),
    acceptanceTemplate: t.acceptanceTemplate.slice(),
    vars: Object.assign({}, t.vars),
    suggestedMaxCalls: t.suggestedMaxCalls,
  };
}

/** 返回 6 个内置模板的副本（按 TEMPLATE_IDS 顺序），调用方改不坏缓存。 */
export function listTemplates() {
  return loadTemplates().map(cloneTemplate);
}

export function isTemplateId(templateId) {
  return TEMPLATE_IDS.indexOf(str(templateId)) !== -1;
}

export function reloadTemplates() {
  cache = null;
  return loadTemplates();
}

function unknownTemplateError(templateId) {
  var label = String(templateId);
  return new TemplateError(
    'Unknown template "' + label + '". Valid template ids: ' + TEMPLATE_IDS.join(", ") + ".",
    { code: "UNKNOWN_TEMPLATE", templateId: label, validIds: TEMPLATE_IDS.slice() }
  );
}

/** 取单个模板（只读）；未知 id 抛 TemplateError。 */
export function getTemplate(templateId) {
  var id = str(templateId);
  var all = loadTemplates();
  for (var i = 0; i < all.length; i++) {
    if (all[i].id === id) return all[i];
  }
  throw unknownTemplateError(templateId);
}

/**
 * 纯本地实例化：模板默认值 ← vars 同名字段 ← explicit 字段。
 * vars 同时是 {{name}} 的取值表；taskTemplate / acceptanceTemplate 用合并后的 vars 展开。
 * 返回全新对象与数组，不修改模板、vars、explicit，也不触发任何子代理调用。
 */
export function instantiate(templateId, vars, explicitParams) {
  var tpl = getTemplate(templateId);
  var varsIn = isPlainObject(vars) ? vars : {};
  var explicitIn = isPlainObject(explicitParams) ? explicitParams : {};

  // 变量表：模板默认值 ← 调用方 vars（null / undefined 不覆盖默认）。
  var values = Object.assign({}, tpl.vars);
  for (var k in varsIn) {
    if (!hasOwn(varsIn, k)) continue;
    if (varsIn[k] === undefined || varsIn[k] === null) continue;
    values[k] = varsIn[k];
  }

  // 覆盖字段：vars 同名字段 < explicit。
  var overrides = {};
  for (var i = 0; i < OVERRIDE_FIELDS.length; i++) {
    var field = OVERRIDE_FIELDS[i];
    if (hasValue(varsIn, field)) overrides[field] = varsIn[field];
    if (hasValue(explicitIn, field)) overrides[field] = explicitIn[field];
  }

  var missing = [];
  var result = {
    id: tpl.id,
    version: tpl.version,
    name: tpl.name,
    description: tpl.description,
    type: tpl.type,
    task: tpl.task,
    acceptance: tpl.acceptance.slice(),
    cwd: hasValue(values, "cwd") ? String(values.cwd) : "",
    vars: Object.assign({}, values),
    suggestedMaxCalls: tpl.suggestedMaxCalls,
  };

  // 未被覆盖的字段才展开；显式覆盖的字段按字面值使用。
  if (!hasOwn(overrides, "name")) result.name = expandText(tpl.name, values, missing);
  if (!hasOwn(overrides, "description")) result.description = expandText(tpl.description, values, missing);
  if (!hasOwn(overrides, "type")) result.type = expandText(tpl.type, values, missing);
  if (!hasOwn(overrides, "task")) {
    result.task = expandText(tpl.taskTemplate || tpl.task, values, missing);
  }
  if (!hasOwn(overrides, "acceptance")) {
    var acceptanceSource = tpl.acceptanceTemplate.length ? tpl.acceptanceTemplate : tpl.acceptance;
    result.acceptance = acceptanceSource.map(function (line) {
      return expandText(line, values, missing);
    });
  }

  if (hasOwn(overrides, "name")) result.name = str(overrides.name);
  if (hasOwn(overrides, "description")) result.description = str(overrides.description);
  if (hasOwn(overrides, "type")) result.type = str(overrides.type);
  if (hasOwn(overrides, "task")) result.task = str(overrides.task);
  if (hasOwn(overrides, "acceptance")) result.acceptance = normalizeAcceptance(overrides.acceptance);
  if (hasOwn(overrides, "cwd")) result.cwd = str(overrides.cwd);

  if (missing.length) {
    throw new TemplateError(
      'Template "' +
        tpl.id +
        '" is missing variable(s): ' +
        missing.join(", ") +
        ". Pass them via vars or add defaults to the template.",
      { code: "MISSING_VARIABLE", templateId: tpl.id, missingVariables: missing.slice() }
    );
  }
  return result;
}
