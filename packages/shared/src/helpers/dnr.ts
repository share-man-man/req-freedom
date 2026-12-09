import { DNR_PORT_MAX, DNR_PORT_MIN } from '../constants/dnr';
import { RuleExecutionChannel } from '../enums/rule';
import type { DnrRuleCondition } from '../types/dnr';
import type { DnrRule, PagePatchRule, Rule } from '../types/rule';
import { isAsciiString } from './headers';

/** 域名最大总长度（RFC 1035）。 */
const MAX_DOMAIN_LENGTH = 253;

/** 单个域名标签的合法 ASCII 模式（1–63 位字母/数字/连字符，首尾不得为连字符）。 */
const DOMAIN_LABEL_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/** 纯正整数端口字符串模式（禁止前导零、正负号与空白）。 */
const PORT_DIGITS_PATTERN = /^[1-9][0-9]{0,4}$/;

/** 域名中禁止出现的分隔符、通配符与空白字符模式。 */
const DOMAIN_FORBIDDEN_CHARS_PATTERN = /[\s*:/?#\\]/;

/**
 * 判断业务规则是否为网络层（DNR）规则。
 * @param rule 待判断的统一规则
 * @returns 属于 DNR 规则时返回 true
 */
export function isDnrRule(rule: Rule): rule is DnrRule {
  return rule.channel === RuleExecutionChannel.Dnr;
}

/**
 * 判断业务规则是否为页面补丁（PagePatch）规则。
 * @param rule 待判断的统一规则
 * @returns 属于页面补丁规则时返回 true
 */
export function isPagePatchRule(rule: Rule): rule is PagePatchRule {
  return rule.channel === RuleExecutionChannel.PagePatch;
}

/**
 * 判断字符串是否为合法的 Chrome DNR ASCII / punycode 域名（含 IPv4 / localhost）。
 *
 * 显式拒绝空串、非 ASCII、首尾 `.`、连续 `..`、通配符 `*`、协议、端口、路径与空白。
 * @param domain 待校验域名（调用方应先决定是否 trim）
 * @returns 符合 Chrome DNR 域名规范时返回 true
 */
export function isValidDnrDomain(domain: string): boolean {
  if (
    !domain ||
    domain.length > MAX_DOMAIN_LENGTH ||
    !isAsciiString(domain) ||
    DOMAIN_FORBIDDEN_CHARS_PATTERN.test(domain) ||
    domain.startsWith('.') ||
    domain.endsWith('.') ||
    domain.includes('..')
  ) {
    return false;
  }
  /** 按点拆分的各层级域名标签。 */
  const labels = domain.split('.');
  if (!labels.every((label) => DOMAIN_LABEL_PATTERN.test(label))) {
    return false;
  }
  // 全部由数字组成时按 IPv4 四段 0..255 校验，避免放行如 999.999.999.999 的非法地址。
  if (labels.every((label) => /^[0-9]+$/.test(label))) {
    return labels.length === 4 && labels.every((label) => Number(label) <= 255);
  }
  return true;
}

/**
 * 判断字符串是否为合法的 `URLTransform.host`（支持 ASCII/punycode 域名、IPv4 与方括号 IPv6）。
 * @param host 待校验主机名
 * @returns 主机名合法时返回 true
 */
export function isValidDnrTransformHost(host: string): boolean {
  if (isValidDnrDomain(host)) {
    return true;
  }
  if (!host.startsWith('[') || !host.endsWith(']') || !isAsciiString(host) || /\s/.test(host)) {
    return false;
  }
  try {
    /** 借助标准 URL 解析器验证方括号 IPv6 字面量合法性。 */
    const parsed = new URL(`http://${host}/`);
    return parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']');
  } catch {
    return false;
  }
}

/**
 * 判断字符串是否为合法的 `URLTransform.port`（`""` 表示清空，非空须为 `1`–`65535` 纯数字）。
 * @param port 待校验端口字符串
 * @returns 合法时返回 true
 */
export function isValidDnrTransformPort(port: string): boolean {
  if (port === '') {
    return true;
  }
  if (!PORT_DIGITS_PATTERN.test(port)) {
    return false;
  }
  /** 解析后的数字端口号。 */
  const value = Number(port);
  return value >= DNR_PORT_MIN && value <= DNR_PORT_MAX;
}

/**
 * 判断 DNR 条件是否包含需要在响应头阶段（`onHeadersReceived`）评估的字段。
 * @param condition DNR 规则条件
 * @returns 配置了非空 `responseHeaders` 或 `excludedResponseHeaders` 时返回 true
 */
export function hasResponseHeaderCondition(condition: DnrRuleCondition): boolean {
  return (
    (condition.responseHeaders !== undefined && condition.responseHeaders.length > 0) ||
    (condition.excludedResponseHeaders !== undefined && condition.excludedResponseHeaders.length > 0)
  );
}
