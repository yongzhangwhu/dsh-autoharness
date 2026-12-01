// lib/decomposition.mjs — 拆解质量指标（plan coverage / 叶子粒度 / 重规划）、
// 交付物提取 / 单叶子多交付物校验（P1），以及计划质量评分（P3 planQuality）。
//
// 纯函数：不 import 任何 DSH 包，输入是已落库的 state 片段
// （tree / acceptance / leafAttempts / leafCalls / costModel / replans / revisions），
// 输出五个指标。requirementTokens 刻意与 index.js 的规划期 plan gate 保持同一套
// 拉丁词 / 中文二元组规则和同一份停用词集合，保证「覆盖」口径一致。
//
// P1 的 extractDeliverables / validateDecomposition 只读计划树（不原地改结构），
// 调用方传入 planTree 产出的 root、{tree}、{root} 或叶子数组都能用。
// P3 的 computePlanQuality 同样只读：输出 {score, dimensions, gaps}，宿主据此做门禁。

import { extractJsonValue, flattenLeaves, hasExecutableHint, isPlaceholderText } from "./plan-tree.mjs";

// 与 index.js 的 REQ_STOPWORDS 完全一致；两处改动必须同步。
const REQ_STOPWORDS = new Set([
  "实现", "需要", "保持", "全部", "所有", "并且", "以及", "通过", "验收", "完成",
  "成功", "必须", "不要", "不得", "可以", "项目", "任务", "要求", "结果", "使用",
]);

/**
 * 把整体 acceptance 拆成条目：换行 / 中文分号 / 英文分号分隔。
 * 去掉列表前缀（- * • 1. 1) 1、），丢弃少于 2 个字符的碎片。
 */
export function splitAcceptanceItems(acceptance) {
  return String(acceptance || "")
    .split(/\r?\n|[；;]/)
    .map(function (s) {
      return s.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, "").trim();
    })
    .filter(function (s) {
      return s.length >= 2;
    });
}

/**
 * 关键词切分（与 index.js 一致）：
 * - 拉丁词：至少 2 个字符的 [a-z0-9][a-z0-9_./:@-]+；
 * - 中文：连续汉字段长度 <= 6 时整体保留，> 6 时切成二元组；
 * - 去掉停用词，最后去重（保持首次出现顺序）。
 */
export function requirementTokens(text) {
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
 * plan coverage：被至少一个叶子 goal / verify / title 命中关键词的 acceptance
 * 条目数 ÷ 条目总数。
 * - acceptance 没有条目 → 1（没有契约可覆盖，视为全覆盖）；
 * - 有条目但没有叶子 → 0（计划什么都没覆盖）。
 */
export function computePlanCoverage(tree, acceptance) {
  var items = splitAcceptanceItems(acceptance);
  if (!items.length) return 1;
  var leaves = flattenLeaves(tree);
  if (!leaves.length) return 0;
  var hay = leaves
    .map(function (leaf) {
      return [leaf && leaf.title, leaf && leaf.goal, leaf && leaf.verify].join(" ");
    })
    .join(" ")
    .toLowerCase();
  var covered = 0;
  items.forEach(function (item) {
    var tokens = requirementTokens(item);
    if (!tokens.length) return;
    var hit = tokens.some(function (token) {
      return hay.indexOf(token) >= 0;
    });
    if (hit) covered++;
  });
  return covered / items.length;
}

// 指标统一四舍五入到 4 位小数；非有限值按 0 处理（不把 NaN 写进 state）。
function round4(value) {
  var n = Number(value);
  if (!Number.isFinite(n)) return 0;
  var rounded = Math.round(n * 1e4) / 1e4;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// 数字或 null：null / undefined / 空串 / 非数字都算「缺失」，让 replanCount 走回退。
function numericOrNull(value) {
  if (value == null || value === "") return null;
  var n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// 顺序即面板 / 报告里的展示顺序。
export const DECOMPOSITION_METRIC_KEYS = [
  "planCoverage",
  "leafGranularity",
  "replanCount",
  "replanEffectiveness",
  "firstPassRate",
];

/**
 * 计算五项拆解质量指标（固定公式，结果四舍五入到 4 位小数）：
 *
 * - planCoverage = 被叶子 goal/verify/title 命中关键词的 acceptance 条目数 / 条目总数；
 * - leafGranularity = 同时有 leafAttempts 与 leafCalls 的叶子，
 *      mean(|leafCalls[id] - ewma| / max(1, ewma))；没有这种叶子时为 0；
 * - replanCount = replans.checksTotal ?? replans.checks ?? revisions.length；
 * - replanEffectiveness = changes 非空的 revision 数 / max(1, replanCount)；
 * - firstPassRate = status=done 且 leafAttempts[id]=1 的叶子数 / leafAttempts 记录的叶子数。
 *
 * @param {object} input
 * @param {object} [input.tree] 计划树（root 节点）
 * @param {string} [input.acceptance] 整体验收
 * @param {object} [input.leafAttempts] leafId -> 尝试次数
 * @param {object} [input.leafCalls] leafId -> 实际调用数
 * @param {object} [input.costModel] { ewmaCallsPerLeaf }
 * @param {object} [input.replans] { checksTotal, checks }
 * @param {Array} [input.revisions] state.revisions
 * @returns {{planCoverage:number, leafGranularity:number, replanCount:number,
 *            replanEffectiveness:number, firstPassRate:number}}
 */
export function computeDecompositionMetrics(input) {
  var o = isRecord(input) ? input : {};
  var attempts = isRecord(o.leafAttempts) ? o.leafAttempts : {};
  var calls = isRecord(o.leafCalls) ? o.leafCalls : {};
  var costModel = isRecord(o.costModel) ? o.costModel : {};
  var replans = isRecord(o.replans) ? o.replans : {};
  var revisions = Array.isArray(o.revisions) ? o.revisions : [];

  // 1) plan coverage
  var planCoverage = computePlanCoverage(o.tree, o.acceptance);

  // 2) leaf granularity：只看 leafAttempts 与 leafCalls 都有记录的叶子。
  var ewmaRaw = numericOrNull(costModel.ewmaCallsPerLeaf);
  var ewma = ewmaRaw === null ? 0 : ewmaRaw;
  var granularityDenominator = Math.max(1, ewma);
  var granularityIds = Object.keys(attempts).filter(function (id) {
    return Object.prototype.hasOwnProperty.call(calls, id);
  });
  var granularitySum = 0;
  granularityIds.forEach(function (id) {
    var callsRaw = Number(calls[id]);
    var actualCalls = Number.isFinite(callsRaw) ? callsRaw : 0;
    granularitySum += Math.abs(actualCalls - ewma) / granularityDenominator;
  });
  var leafGranularity = granularityIds.length ? granularitySum / granularityIds.length : 0;

  // 3) replan count：checksTotal → checks → revisions.length 逐级回退。
  var checksTotal = numericOrNull(replans.checksTotal);
  var checks = numericOrNull(replans.checks);
  var replanCount = checksTotal !== null ? checksTotal : checks !== null ? checks : revisions.length;

  // 4) replan effectiveness
  var revisionsWithChanges = revisions.filter(function (rev) {
    return rev && Array.isArray(rev.changes) && rev.changes.length > 0;
  }).length;
  var replanEffectiveness = revisionsWithChanges / Math.max(1, replanCount);

  // 5) first pass rate：分母是 leafAttempts 里有记录的叶子数，没有记录时为 0。
  var attemptIds = Object.keys(attempts);
  var firstPassRate = 0;
  if (attemptIds.length) {
    var statusById = new Map();
    flattenLeaves(o.tree).forEach(function (leaf) {
      if (leaf && leaf.id != null) statusById.set(String(leaf.id), leaf.status);
    });
    var firstPasses = attemptIds.filter(function (id) {
      var attemptsRaw = Number(attempts[id]);
      return attemptsRaw === 1 && statusById.get(id) === "done";
    }).length;
    firstPassRate = firstPasses / attemptIds.length;
  }

  return {
    planCoverage: round4(planCoverage),
    leafGranularity: round4(leafGranularity),
    replanCount: round4(replanCount),
    replanEffectiveness: round4(replanEffectiveness),
    firstPassRate: round4(firstPassRate),
  };
}

// ===================== P1：交付物提取 + 单叶子多交付物校验 =====================
//
// 问题：planner 把「新建 A、新增 B、更新 C」这类多交付物任务判成一个叶子，
// 执行完发现只做了其中一项。这里从 task / acceptance 抽出交付物条目，
// 再校验计划是否把多交付物拆成了多个叶子。
//
// 口径：
// - 提取分隔符：换行、中文分号（；）、英文分号（;）、编号列表（1. 1) 1、（1）、一、）；
//   整行是标题（以「：」/「:」结尾）不算交付物；
// - 文本里 和 / 以及 / 分别 / 、 连接的是「动作项」时，一段文本也视为多条交付物
//   （每条都以动作动词开头或带文件 / 代码标识才算，避免把「和平」「总和」拆坏）；
// - 判定：交付物 >= minDeliverables（默认 3）或文本明显含多个交付物，
//   而计划全树只有 1 个叶子 → {valid:false, reason:'single-leaf-multi-deliverable'}，
//   并列出没有被任何叶子命中的缺失交付物。

export const SINGLE_LEAF_MULTI_DELIVERABLE = "single-leaf-multi-deliverable";
export const DEFAULT_MIN_DELIVERABLES = 3;

// 列表前缀：- * • · / 1. 1) 1、 / (1) / （1） / 一、 二、 …
const DELIVERABLE_PREFIX_RE =
  /^\s*(?:[-*•·]|\(\d+\)|（\d+）|\d+[.)、]|[一二三四五六七八九十]+[、.)])\s*/;

// 动作动词表：只用于「连接词拆出来的每一段是不是独立动作项」这一件事。
// 单字动词（补 / 写 / 做）放在最后，避免把普通名词误判成动作。
const DELIVERABLE_ACTION_RE =
  /^(?:实现|新增|新建|创建|添加|增加|更新|修改|编写|撰写|重写|重构|删除|移除|修复|支持|导出|导入|生成|提供|设计|接入|迁移|补充|补齐|完善|注册|登录|退出|校验|验证|测试|运行|读取|保存|写入|输出|统计|排序|过滤|渲染|上传|下载|打包|编译|构建|初始化|联调|压测|上线|部署|发布|配置|安装|检查|审计|整理|记录|拆分|合并|改造|补|写|做)/;

function splitConjunctionSegments(text) {
  return String(text == null ? "" : text)
    .split(/(?:以及|分别|和|、)/)
    .map(function (s) {
      return s.trim();
    })
    .filter(Boolean);
}

// 这一段像不像一个独立动作项：以动作动词开头，或带文件 / 代码标识（lib/x.mjs、alpha、A）。
function looksLikeDeliverableAction(segment) {
  var s = String(segment == null ? "" : segment).trim();
  if (s.length < 2) {
    // 单个拉丁字母 / 数字也算一条交付物（「实现 A 和 B」这种写法很常见）
    return /^[a-z0-9]$/i.test(s);
  }
  if (/[a-z0-9]/i.test(s)) return true;
  return DELIVERABLE_ACTION_RE.test(s);
}

// 一段文本里是否有「和 / 以及 / 分别 / 、」连接起来的多个动作项。
export function hasMultiDeliverableText(text) {
  var clauses = String(text == null ? "" : text).split(/\r?\n|[；;。]/);
  return clauses.some(function (clause) {
    var segments = splitConjunctionSegments(clause);
    if (segments.length < 2) return false;
    var actionable = segments.filter(looksLikeDeliverableAction);
    return actionable.length >= 2;
  });
}

/**
 * 把一条原始文本规范成交付物：
 * - 去掉列表前缀、压缩空白；
 * - 去掉末尾句读（。；;，,、；ASCII 句点保留，避免切断 .mjs 这类扩展名）；
 * - 以「：」/「:」结尾的整行是标题，不当交付物（返回 ""）。
 */
function normalizeDeliverableText(value) {
  var s = String(value == null ? "" : value)
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  s = s.replace(DELIVERABLE_PREFIX_RE, "").trim();
  if (!s) return "";
  if (/[：:]$/.test(s)) return "";
  s = s.replace(/[。；;，,、]+$/g, "").trim();
  return s;
}

function pushDeliverable(out, seen, value, allowShort) {
  var item = normalizeDeliverableText(value);
  if (!item) return;
  // 连接词拆出来的动作项允许单字母（「实现 A 和 B」），其余碎片仍要求 >= 2 字符。
  if (item.length < (allowShort ? 1 : 2)) return;
  if (isPlaceholderText(item)) return;
  var key = item.toLowerCase();
  if (seen.has(key)) return;
  seen.add(key);
  out.push(item);
}

/**
 * 从 task / acceptance 提取交付物条目（去重、保序）。
 *
 * 分隔符按约定只认：换行、中文分号、英文分号、编号列表前缀；
 * 连接词（和 / 以及 / 分别 / 、）只在「拆出来每段都是独立动作项」时才拆。
 *
 * @param {string} task 整体任务
 * @param {string} [acceptance] 整体验收
 * @returns {string[]} 交付物条目
 */
export function extractDeliverables(task, acceptance) {
  var out = [];
  var seen = new Set();

  function addText(text) {
    String(text == null ? "" : text)
      .split(/\r?\n|[；;]/)
      .forEach(function (line) {
        var item = normalizeDeliverableText(line);
        if (!item) return;
        var segments = splitConjunctionSegments(item);
        if (segments.length >= 2 && segments.every(looksLikeDeliverableAction)) {
          segments.forEach(function (seg) {
            pushDeliverable(out, seen, seg, true);
          });
          return;
        }
        pushDeliverable(out, seen, item);
      });
  }

  addText(task);
  addText(acceptance);
  return out;
}

// 计划入参归一：支持 planTree 的 root、{tree}、{root}、phases 数组、叶子数组。
function resolvePlanLeaves(plan) {
  var root = plan;
  if (!root) return [];
  if (Array.isArray(root)) return root.filter(Boolean);
  if (typeof root === "object") {
    if (root.tree && typeof root.tree === "object") root = root.tree;
    else if (root.root && typeof root.root === "object") root = root.root;
    else if (Array.isArray(root.phases) && !Array.isArray(root.children)) {
      root = { leaf: false, children: root.phases };
    }
  }
  if (!root || typeof root !== "object") return [];
  if (Array.isArray(root)) return root.filter(Boolean);
  return flattenLeaves(root);
}

function resolveDeliverableList(deliverables, o) {
  var out = [];
  var seen = new Set();
  if (typeof deliverables === "string") {
    // 单个字符串按一条交付物处理（不是源文本；源文本请走 opts.text）。
    pushDeliverable(out, seen, deliverables);
  } else if (Array.isArray(deliverables)) {
    deliverables.forEach(function (item) {
      if (item && typeof item === "object") {
        pushDeliverable(out, seen, item.title || item.goal || item.name || item.text || "");
        return;
      }
      pushDeliverable(out, seen, item);
    });
  }
  if (!out.length) {
    var fromPair = extractDeliverables(o.task, o.acceptance);
    fromPair.forEach(function (item) {
      pushDeliverable(out, seen, item);
    });
  }
  if (!out.length && o.text) {
    extractDeliverables(o.text, "").forEach(function (item) {
      pushDeliverable(out, seen, item);
    });
  }
  return out;
}

// 没有被任何叶子（id / title / goal / verify）命中的交付物。
function missingDeliverablesFor(deliverables, leaves) {
  var hay = leaves
    .map(function (leaf) {
      return [leaf && leaf.id, leaf && leaf.title, leaf && leaf.goal, leaf && leaf.verify].join(" ");
    })
    .join(" ")
    .toLowerCase();
  return deliverables.filter(function (item) {
    var low = String(item).toLowerCase();
    if (hay.indexOf(low) >= 0) return false;
    var tokens = requirementTokens(item);
    if (!tokens.length) return true;
    return !tokens.some(function (token) {
      return hay.indexOf(token) >= 0;
    });
  });
}

function resolveMinDeliverables(value) {
  var n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_MIN_DELIVERABLES;
  return Math.max(2, Math.floor(n));
}

/**
 * 校验计划是否把多交付物任务拆开了。
 *
 * 触发条件（两条任一）：
 * 1. 交付物条数 >= opts.minDeliverables（默认 3）；
 * 2. 源文本（opts.text / opts.task + opts.acceptance）明显含多个交付物：
 *    和 / 以及 / 分别 / 、 连接的动作项，或交付物条目本身带这种连接。
 * 且计划全树只有 1 个叶子 → {valid:false, reason:'single-leaf-multi-deliverable'}。
 *
 * 不修改传入的 plan；叶子数按 flattenLeaves 口径（单个叶子节点也算 1）。
 *
 * @param {object|Array} plan planTree root / {tree} / {root} / 叶子数组
 * @param {string[]|Array<object>} [deliverables] extractDeliverables 的结果（可省略，
 *        省略时按 opts.task / opts.acceptance / opts.text 现场提取）
 * @param {object} [opts]
 * @param {string} [opts.task] 整体任务（deliverables 省略时用于提取 / 连接词判定）
 * @param {string} [opts.acceptance] 整体验收（同上）
 * @param {string} [opts.text] 额外源文本（连接词判定优先用它）
 * @param {number} [opts.minDeliverables=3] 多交付物阈值（下限 2）
 * @returns {{valid:boolean, reason:string, leafCount:number, deliverableCount:number,
 *            multiDeliverableText:boolean, missingDeliverables:string[],
 *            deliverables:string[], message:string}}
 */
export function validateDecomposition(plan, deliverables, opts) {
  var o = isRecord(opts) ? opts : {};
  var list = resolveDeliverableList(deliverables, o);
  var leaves = resolvePlanLeaves(plan);
  var leafCount = leaves.length;
  var minDeliverables = resolveMinDeliverables(o.minDeliverables);

  var sourceText = [o.text, o.task, o.acceptance]
    .filter(function (s) {
      return typeof s === "string" && s.trim();
    })
    .join("\n");
  var multiDeliverableText =
    hasMultiDeliverableText(sourceText) ||
    list.some(function (item) {
      return hasMultiDeliverableText(item);
    });

  var multi = list.length >= minDeliverables || multiDeliverableText;
  var missing = missingDeliverablesFor(list, leaves);

  if (leafCount === 1 && multi) {
    var preview = missing.slice(0, 5).join("；");
    return {
      valid: false,
      reason: SINGLE_LEAF_MULTI_DELIVERABLE,
      leafCount: leafCount,
      deliverableCount: list.length,
      multiDeliverableText: multiDeliverableText,
      missingDeliverables: missing,
      deliverables: list,
      message:
        "计划全树只有 1 个叶子，但检测到 " +
        list.length +
        " 条交付物" +
        (missing.length ? "（缺失：" + preview + (missing.length > 5 ? " 等" : "") + "）" : "") +
        "：多交付物必须拆成至少 2 个可执行叶子",
    };
  }

  return {
    valid: true,
    reason: "",
    leafCount: leafCount,
    deliverableCount: list.length,
    multiDeliverableText: multiDeliverableText,
    missingDeliverables: missing,
    deliverables: list,
    message: "",
  };
}

// ===================== P2：交付物清单解析 + 多子项计划校验 =====================
//
// 规划入口在「多交付物 + 单叶子」时会让 planner 先输出交付物清单（JSON 数组），
// 再要求它拆出 >=2 个可执行子项。这里放这两步的纯解析 / 校验，宿主只负责调用与收口。

// 交付物清单最少条数：少于 2 条说明模型没有真正列出清单，按解析失败重试。
export const MIN_DELIVERABLE_LIST_ITEMS = 2;

function deliverableItemText(item) {
  if (item && typeof item === "object") {
    return item.title || item.goal || item.name || item.text || item.deliverable || "";
  }
  return item;
}

/**
 * 解析 planner 输出的交付物清单（JSON 数组）。
 * 容忍 ```json 围栏、数组前后夹解释，以及 {"deliverables":[...]} 这种包一层的写法；
 * 数组项可以是字符串，也可以是带 title/goal/name/text 的对象。
 *
 * @param {string} text planner 输出
 * @returns {{ok:true, reason:null, detail:"", deliverables:string[], raw:string}
 *          |{ok:false, reason:'parse-error', detail:string, deliverables:string[], raw:string}}
 */
export function parseDeliverableList(text) {
  var raw = String(text == null ? "" : text).trim();
  if (!raw) {
    return { ok: false, reason: "parse-error", detail: "empty-output", deliverables: [], raw: "" };
  }
  var fenced = raw.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenced && fenced[1] && fenced[1].trim()) raw = fenced[1].trim();
  var value = extractJsonValue(raw);
  if (value == null) {
    return { ok: false, reason: "parse-error", detail: "no-json", deliverables: [], raw: raw };
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    var wrapped = ["deliverables", "items", "list", "deliverableList"]
      .map(function (key) {
        return value[key];
      })
      .filter(function (v) {
        return Array.isArray(v);
      })[0];
    if (wrapped) value = wrapped;
  }
  if (!Array.isArray(value)) {
    return { ok: false, reason: "parse-error", detail: "invalid-shape", deliverables: [], raw: raw };
  }
  var out = [];
  var seen = new Set();
  value.forEach(function (item) {
    pushDeliverable(out, seen, deliverableItemText(item), false);
  });
  if (out.length < MIN_DELIVERABLE_LIST_ITEMS) {
    return {
      ok: false,
      reason: "parse-error",
      detail: out.length ? "too-few-items" : "invalid-shape",
      deliverables: out,
      raw: raw,
    };
  }
  return { ok: true, reason: null, detail: "", deliverables: out, raw: raw };
}

// 一段文本（子项 title / goal / verify）是否覆盖某条交付物：
// 先看直接包含，再按 requirementTokens 做关键词命中（与 plan coverage 同一套口径）。
export function deliverableCoveredBy(text, deliverable) {
  var hay = String(text == null ? "" : text).toLowerCase();
  var low = String(deliverable == null ? "" : deliverable).toLowerCase();
  if (!low) return true;
  if (hay.indexOf(low) >= 0) return true;
  var tokens = requirementTokens(deliverable);
  if (!tokens.length) return true;
  return tokens.some(function (token) {
    return hay.indexOf(token) >= 0;
  });
}

function resolvePlannerPlan(plan) {
  if (!plan || typeof plan !== "object") return null;
  if (Array.isArray(plan)) return { leaf: false, children: plan };
  if (plan.tree && typeof plan.tree === "object") return plan.tree;
  if (plan.root && typeof plan.root === "object") return plan.root;
  return plan;
}

/**
 * 校验 planner 重拆出来的计划是否满足「>=2 个可执行子项，每个子项 verify 非空且
 * 至少覆盖一条交付物」。只读，不修改入参。
 *
 * @param {object} plan parseNodePlanResult 的 plan / planTree root / {tree} / {root}
 * @param {string[]} [deliverables] 交付物清单（省略时按 opts.task / opts.acceptance 提取）
 * @param {object} [opts] {task, acceptance, text}
 * @returns {{ok:boolean, reason:string, message:string, leafCount:number,
 *            deliverableCount:number, children:Array, missingDeliverables:string[]}}
 */
export function validateDeliverablePlan(plan, deliverables, opts) {
  var o = isRecord(opts) ? opts : {};
  var list = resolveDeliverableList(deliverables, o);
  var value = resolvePlannerPlan(plan);
  var children = value && !value.leaf && Array.isArray(value.children) ? value.children : [];
  var leafCount = children.length;

  if (leafCount < 2) {
    return {
      ok: false,
      reason: "not-split",
      message: "计划仍是单叶子或可执行子项不足 2 个（需要 >=2 个可执行子项）",
      leafCount: leafCount,
      deliverableCount: list.length,
      children: [],
      missingDeliverables: list.slice(),
    };
  }

  var rows = [];
  var missing = [];
  children.forEach(function (child, index) {
    var spec = child && typeof child === "object" ? child : { goal: String(child == null ? "" : child) };
    var title = String(spec.title == null ? "" : spec.title).trim();
    var goal = String(spec.goal == null ? "" : spec.goal).trim();
    var verify = String(spec.verify == null ? "" : spec.verify).trim();
    var problems = [];
    if (!goal && !title) problems.push("goal-missing");
    if (!verify || isPlaceholderText(verify)) problems.push("verify-missing");
    if (spec.leaf === false) problems.push("not-executable");
    // 覆盖率按 verify 判定（这次重拆的硬要求就是「每个子项 verify 至少覆盖一个交付物」）；
    // goal/title 只作为提示信息保留，不能替代 verify。
    var covered = list.filter(function (item) {
      return deliverableCoveredBy(verify, item);
    });
    if (list.length && !covered.length) problems.push("no-deliverable");
    rows.push({
      index: index + 1,
      title: title,
      goal: goal,
      verify: verify,
      coveredDeliverables: covered,
      problems: problems,
    });
  });

  list.forEach(function (item) {
    var hit = rows.some(function (row) {
      return row.coveredDeliverables.indexOf(item) >= 0;
    });
    if (!hit) missing.push(item);
  });

  var bad = rows.filter(function (row) {
    return row.problems.length > 0;
  });
  if (bad.length) {
    return {
      ok: false,
      reason: "bad-children",
      message:
        "子项不满足契约（需 >=2 个可执行子项、verify 非空且覆盖交付物）：" +
        bad
          .map(function (row) {
            return "#" + row.index + "[" + row.problems.join(",") + "]";
          })
          .join("；"),
      leafCount: leafCount,
      deliverableCount: list.length,
      children: rows,
      missingDeliverables: missing,
    };
  }

  return {
    ok: true,
    reason: "",
    message: "",
    leafCount: leafCount,
    deliverableCount: list.length,
    children: rows,
    missingDeliverables: missing,
  };
}

// ===================== P3：计划质量评分（planQuality） =====================
//
// 四个维度各 0-1，按 PLAN_QUALITY_WEIGHTS 加权成 0-1 总分：
// - coverage      交付物被叶子覆盖的比例（没有可提取的交付物时回退到 acceptance 条目覆盖）；
// - granularity   叶子能否一次执行：认领多条交付物、或 goal 里并列多个动作 → 不算原子；
// - dependency    顺序 / 依赖是否清楚：显式 deps 必须指向更早的叶子；没有显式 deps 时，
//                 交付物认领不能重叠、叶子顺序要与交付物顺序单调；
// - verifiability 每个叶子的 verify 是否有可执行命令 / 可核对产物（hasExecutableHint）。
//
// 宿主（index.js）在规划完成后按阈值判定：低于阈值在 maxReplans 预算内触发重拆；
// 重拆后仍低则标「质量不足」，本轮不执行对应叶子、run 最多 partial。

export const PLAN_QUALITY_DIMENSIONS = ["coverage", "granularity", "dependency", "verifiability"];

// 覆盖最要紧（0.4），粒度与依赖次之，可验证性兜底（0.15）。权重合计 1。
export const PLAN_QUALITY_WEIGHTS = {
  coverage: 0.4,
  granularity: 0.25,
  dependency: 0.2,
  verifiability: 0.15,
};

export const DEFAULT_PLAN_QUALITY_THRESHOLD = 0.6;

// 阈值容错：非数字回退，钳制到 [0, 1]。
export function normalizePlanQualityThreshold(value, fallback) {
  var n = Number(value);
  if (!Number.isFinite(n)) n = Number(fallback);
  if (!Number.isFinite(n)) n = DEFAULT_PLAN_QUALITY_THRESHOLD;
  return Math.max(0, Math.min(1, n));
}

function qualityUnit(value) {
  var n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n > 1 ? 1 : n;
}

// 「认领」匹配里不算数的泛化动作词：它们出现在很多交付物里，拿它当命中会让
// 「新建 beta.mjs」误认领「新建 alpha.mjs」。优先用文件名 / 英文词 / 具体名词。
const QUALITY_GENERIC_TOKENS = new Set([
  "新建",
  "实现",
  "新增",
  "创建",
  "添加",
  "增加",
  "更新",
  "修改",
  "编写",
  "撰写",
  "重写",
  "补充",
  "完善",
  "生成",
  "提供",
  "设计",
  "测试",
  "验收",
  "完成",
  "运行",
  "执行",
  "支持",
  "文件",
  "脚本",
  "项目",
  "任务",
  "模块",
  "功能",
]);

// 叶子文本是否认领某条交付物：
// 1) 整条交付物原文出现在叶子文本里 → 强命中；
// 2) 否则要求「具体 token」全部命中：有拉丁 / 文件名 token 时只认这些
//    （避免「新建」这种泛化动作词或一个共享词把别的交付物也认领了），
//    纯中文交付物才退回具体中文 token 全命中；
// 3) 一条交付物全是泛化动作词 → 无法认领（不凭泛化词虚增覆盖）。
function qualityCoveredBy(hay, deliverable) {
  var text = String(hay == null ? "" : hay).toLowerCase();
  var low = String(deliverable == null ? "" : deliverable).toLowerCase();
  if (!low) return true;
  if (text.indexOf(low) >= 0) return true;
  var tokens = requirementTokens(deliverable);
  if (!tokens.length) return true;
  var specific = tokens.filter(function (token) {
    return !QUALITY_GENERIC_TOKENS.has(token);
  });
  if (!specific.length) return false;
  var latin = specific.filter(function (token) {
    return /[a-z0-9]/.test(token);
  });
  var required = latin.length ? latin : specific;
  return required.every(function (token) {
    return text.indexOf(token) >= 0;
  });
}

// 叶子的可认领文本：id / goal / verify / title 都算；但单叶子计划里
// root 的 title 就是整体任务原文（planTree 的默认值），拿它当「已认领」会把
// 覆盖虚高到 1，所以 title 与 task 完全相同时排除。
function qualityLeafText(leaf, taskText) {
  var parts = [leaf && leaf.id, leaf && leaf.goal, leaf && leaf.verify];
  var title = String((leaf && leaf.title) || "").trim();
  if (title && title !== taskText) parts.push(title);
  return parts.join(" ");
}

function qualityLeafCovers(leaf, deliverable, taskText) {
  return qualityCoveredBy(qualityLeafText(leaf, taskText), deliverable);
}

// 一次可执行：最多认领一条交付物，且 goal 不是「和 / 以及 / 、」并列的多个动作。
function isAtomicLeaf(leaf, deliverables, taskText) {
  if (!leaf) return false;
  if (deliverables.length) {
    var covered = deliverables.filter(function (item) {
      return qualityLeafCovers(leaf, item, taskText);
    }).length;
    if (covered > 1) return false;
  }
  return !hasMultiDeliverableText(leaf.goal);
}

// 计划质量用的交付物清单：显式 deliverables 优先；否则优先把整体 acceptance 的
// 每一条当作一条交付物（与 plan gate 同一口径，稳定、不会被任务描述里的并列词
// 拆成一堆碎片）；没有 acceptance 时才从任务里提取，且单句任务只算上下文。
function qualityDeliverables(o) {
  var out = [];
  var seen = new Set();
  function push(value) {
    var item = String(value == null ? "" : value).trim();
    if (!item) return;
    var key = item.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  }
  if (typeof o.deliverables === "string") {
    push(o.deliverables);
  } else if (Array.isArray(o.deliverables)) {
    o.deliverables.forEach(function (item) {
      if (item && typeof item === "object") push(item.title || item.goal || item.name || item.text || "");
      else push(item);
    });
  }
  if (!out.length) {
    var acceptanceText = String(o.acceptance == null ? "" : o.acceptance).trim();
    if (acceptanceText) {
      splitAcceptanceItems(acceptanceText).forEach(push);
    } else {
      var taskItems = extractDeliverables(o.task, "");
      var taskIsContextOnly = taskItems.length === 1 && !hasMultiDeliverableText(o.task);
      (taskIsContextOnly ? [] : taskItems).forEach(push);
    }
  }
  return out;
}

/**
 * 计算计划质量（0-1 总分 + 四个维度 + 主要缺口）。纯函数，不改入参。
 *
 * @param {object|Array} plan planTree 的 root / {tree} / {root} / 叶子数组
 * @param {object} [opts]
 * @param {string} [opts.task] 整体任务
 * @param {string} [opts.acceptance] 整体验收
 * @param {string[]} [opts.deliverables] 显式交付物清单（省略时从 task/acceptance 提取）
 * @param {number} [opts.threshold] 阈值（默认 0.6），用于返回 passed
 * @returns {{score:number, dimensions:object, gaps:Array, gapCount:number,
 *            threshold:number, passed:boolean, weights:object,
 *            deliverables:string[], leafCount:number}}
 */
export function computePlanQuality(plan, opts) {
  var o = isRecord(opts) ? opts : {};
  var leaves = resolvePlanLeaves(plan);
  var deliverables = qualityDeliverables(o);
  var taskText = String(o.task == null ? "" : o.task).trim();
  var gaps = [];

  // ---- coverage ----
  var coverage = 1;
  if (deliverables.length) {
    var coveredCount = 0;
    deliverables.forEach(function (item) {
      var hit = leaves.some(function (leaf) {
        return qualityLeafCovers(leaf, item, taskText);
      });
      if (hit) coveredCount++;
      else
        gaps.push({
          dimension: "coverage",
          type: "uncovered-deliverable",
          deliverable: item,
          detail: "没有叶子认领交付物：" + item,
        });
    });
    coverage = leaves.length ? coveredCount / deliverables.length : 0;
  } else {
    var items = splitAcceptanceItems(o.acceptance);
    if (items.length) {
      var hay = leaves
        .map(function (leaf) {
          return qualityLeafText(leaf, taskText);
        })
        .join(" ")
        .toLowerCase();
      var hitItems = 0;
      items.forEach(function (item) {
        var tokens = requirementTokens(item);
        var hit = !tokens.length || tokens.some(function (token) {
          return hay.indexOf(token) >= 0;
        });
        if (hit) hitItems++;
        else
          gaps.push({
            dimension: "coverage",
            type: "uncovered-requirement",
            requirement: item,
            detail: "整体验收项没有被任何叶子覆盖：" + item,
          });
      });
      coverage = leaves.length ? hitItems / items.length : 0;
    }
  }

  // ---- granularity ----
  var granularity = 0;
  if (leaves.length) {
    var atomicCount = 0;
    leaves.forEach(function (leaf) {
      if (isAtomicLeaf(leaf, deliverables, taskText)) {
        atomicCount++;
        return;
      }
      var claimed = deliverables.filter(function (item) {
        return qualityLeafCovers(leaf, item, taskText);
      }).length;
      gaps.push({
        dimension: "granularity",
        type: "coarse-leaf",
        nodeId: leaf.id,
        coveredDeliverables: claimed,
        detail:
          "叶子 " +
          leaf.id +
          " 一次执行不完：认领 " +
          claimed +
          " 条交付物" +
          (hasMultiDeliverableText(leaf.goal) ? "，goal 里并列了多个动作" : ""),
      });
    });
    granularity = atomicCount / leaves.length;
  }

  // ---- dependency ----
  var dependency = 0;
  if (leaves.length === 1) {
    // 只有一个叶子：不存在叶子之间的顺序问题。
    dependency = 1;
  } else if (leaves.length > 1) {
    var orderIndex = new Map();
    leaves.forEach(function (leaf, index) {
      orderIndex.set(String(leaf.id), index);
    });
    var explicit = [];
    leaves.forEach(function (leaf, index) {
      (Array.isArray(leaf.deps) ? leaf.deps : []).forEach(function (dep) {
        explicit.push({ leaf: leaf, dep: dep, index: index });
      });
    });
    if (explicit.length) {
      var broken = explicit.filter(function (row) {
        var depIndex = orderIndex.has(String(row.dep)) ? orderIndex.get(String(row.dep)) : -1;
        return depIndex < 0 || depIndex >= row.index;
      });
      if (broken.length) {
        dependency = 1 - broken.length / explicit.length;
        broken.slice(0, 5).forEach(function (row) {
          gaps.push({
            dimension: "dependency",
            type: "dependency-broken",
            nodeId: row.leaf.id,
            dep: row.dep,
            detail: "叶子 " + row.leaf.id + " 依赖 " + row.dep + "，但它不存在或不排在前面的位置",
          });
        });
      } else {
        dependency = 1;
      }
    } else if (deliverables.length) {
      var claims = new Map();
      var lastIndex = -1;
      var monotonic = true;
      leaves.forEach(function (leaf) {
        var first = -1;
        deliverables.forEach(function (item, index) {
          if (!qualityLeafCovers(leaf, item, taskText)) return;
          claims.set(index, (claims.get(index) || 0) + 1);
          if (first < 0) first = index;
        });
        if (first >= 0) {
          if (first < lastIndex) monotonic = false;
          lastIndex = first;
        }
      });
      var overlaps = 0;
      claims.forEach(function (count) {
        if (count > 1) overlaps++;
      });
      var missing = deliverables.filter(function (_item, index) {
        return !claims.has(index);
      });
      if (overlaps) {
        dependency = 0.5;
        gaps.push({
          dimension: "dependency",
          type: "dependency-overlap",
          detail: overlaps + " 条交付物被多个叶子同时认领，执行顺序无法从交付物推断",
        });
      } else if (!claims.size) {
        dependency = 0.6;
        gaps.push({
          dimension: "dependency",
          type: "dependency-unclear",
          detail: "没有叶子认领交付物，叶子之间的顺序 / 依赖无法核对",
        });
      } else {
        dependency = missing.length ? (monotonic ? 0.8 : 0.6) : monotonic ? 1 : 0.6;
        if (missing.length) {
          gaps.push({
            dimension: "dependency",
            type: "dependency-incomplete",
            detail: missing.length + " 条交付物没有对应叶子，剩余叶子的执行顺序无法核对",
          });
        }
        if (!monotonic) {
          gaps.push({
            dimension: "dependency",
            type: "dependency-order",
            detail: "叶子对交付物的认领顺序与交付物顺序不一致",
          });
        }
      }
    } else {
      var orderHay = leaves
        .map(function (leaf) {
          return [leaf.title, leaf.goal].join(" ");
        })
        .join(" ");
      var hasOrderHint = /(?:先|然后|随后|接着|最后|之后|再|then|after|before|first|next|finally|depends)/i.test(
        orderHay
      );
      dependency = hasOrderHint ? 1 : 0.8;
      if (!hasOrderHint) {
        gaps.push({
          dimension: "dependency",
          type: "dependency-unclear",
          detail: "叶子之间没有显式依赖，也没有顺序线索（先/然后/最后…）",
        });
      }
    }
  }

  // ---- verifiability ----
  var verifiability = 0;
  if (leaves.length) {
    var verifiable = 0;
    leaves.forEach(function (leaf) {
      if (!isPlaceholderText(leaf.verify) && hasExecutableHint(leaf.verify)) {
        verifiable++;
        return;
      }
      gaps.push({
        dimension: "verifiability",
        type: "weak-verify",
        nodeId: leaf.id,
        verify: leaf.verify || "",
        detail: "叶子 " + leaf.id + " 的 verify 没有可执行命令 / 可核对产物",
      });
    });
    verifiability = verifiable / leaves.length;
  }

  var dimensions = {
    coverage: round4(qualityUnit(coverage)),
    granularity: round4(qualityUnit(granularity)),
    dependency: round4(qualityUnit(dependency)),
    verifiability: round4(qualityUnit(verifiability)),
  };
  var score = round4(
    dimensions.coverage * PLAN_QUALITY_WEIGHTS.coverage +
      dimensions.granularity * PLAN_QUALITY_WEIGHTS.granularity +
      dimensions.dependency * PLAN_QUALITY_WEIGHTS.dependency +
      dimensions.verifiability * PLAN_QUALITY_WEIGHTS.verifiability
  );
  var threshold = normalizePlanQualityThreshold(o.threshold, DEFAULT_PLAN_QUALITY_THRESHOLD);
  return {
    score: score,
    dimensions: dimensions,
    gaps: gaps,
    gapCount: gaps.length,
    threshold: threshold,
    passed: score >= threshold,
    weights: PLAN_QUALITY_WEIGHTS,
    deliverables: deliverables.slice(0, 20),
    leafCount: leaves.length,
  };
}
