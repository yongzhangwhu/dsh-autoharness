// lib/decomposition.mjs — 拆解质量指标（plan coverage / 叶子粒度 / 重规划）。
//
// 纯函数：不 import 任何 DSH 包，输入是已落库的 state 片段
// （tree / acceptance / leafAttempts / leafCalls / costModel / replans / revisions），
// 输出五个指标。requirementTokens 刻意与 index.js 的规划期 plan gate 保持同一套
// 拉丁词 / 中文二元组规则和同一份停用词集合，保证「覆盖」口径一致。

import { flattenLeaves } from "./plan-tree.mjs";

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
