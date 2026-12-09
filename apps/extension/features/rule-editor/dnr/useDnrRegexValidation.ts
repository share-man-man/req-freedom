import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import type { DnrNativeRule } from '@req-freedom/shared';
import { DNR_MIN_RULE_ID, DnrRuleActionType, isAsciiString } from '@req-freedom/shared';
import { validateDnrRegexAsync } from '@/lib/rule-validation';

/** DNR 正则输入异步校验去抖时长（毫秒）。 */
const REGEX_VALIDATION_DEBOUNCE_MS = 400;

/** 异步正则预校验状态。 */
type DnrRegexCheckStatus = 'idle' | 'checking' | 'valid' | 'invalid';

/** `useDnrRegexValidation` Hook 返回值。 */
interface UseDnrRegexValidationResult {
  /** 当前正则预校验状态。 */
  status: DnrRegexCheckStatus;
  /** 浏览器拒绝该正则时的本地化错误文案；合法或未检查时为 `null`。 */
  issue: string | null;
  /** 输入或大小写/替换配置变更时调用，启用去抖预校验。 */
  onChange: () => void;
  /** 输入框失焦时调用，立即触发预校验。 */
  onBlur: () => void;
}

/**
 * DNR `condition.regexFilter` 即时异步校验：400ms 防抖 + 失焦立即检查，
 * 调用 `validateDnrRegexAsync`（动态透传 `isUrlFilterCaseSensitive` 与 `requireCapturing`）。
 * @param t 当前语言下的翻译函数
 * @param dnr 当前原生 DNR 规则草稿
 * @returns 校验状态、错误文案及输入/失焦触发器
 */
export function useDnrRegexValidation(
  t: TFunction,
  dnr: DnrNativeRule,
): UseDnrRegexValidationResult {
  /** 去除首尾空白后的正则文本；未启用 `regexFilter` 时为空串。 */
  const trimmedRegex = (dnr.condition.regexFilter ?? '').trim();
  /** 是否处于 `regexFilter` 模式。 */
  const isRegexMode = dnr.condition.regexFilter !== undefined;
  /** 是否区分大小写（Chrome 118+ 默认 `false`）。 */
  const isCaseSensitive = dnr.condition.isUrlFilterCaseSensitive === true;
  /** `redirect.regexSubstitution` 启用时要求浏览器检查捕获组支持。 */
  const hasRegexSubstitution =
    dnr.action.type === DnrRuleActionType.Redirect &&
    dnr.action.redirect.regexSubstitution !== undefined;
  /** 是否允许发起浏览器 `isRegexSupported` 检查（空串、非 ASCII 或基础语法错误跳过）。 */
  const canQueryBrowser = isRegexMode && trimmedRegex.length > 0 && isAsciiString(trimmedRegex);
  /** 初始非空时直接开启检查，空字段待用户输入或失焦后触发。 */
  const [touched, setTouched] = useState(() => trimmedRegex.length > 0);
  /** 失焦时需立即触发检查的输入键。 */
  const [immediateKey, setImmediateKey] = useState<string | null>(null);
  /** 最近一次异步校验状态与结果。 */
  const [state, setState] = useState<{
    key: string;
    status: DnrRegexCheckStatus;
    issue: string | null;
  } | null>(null);
  /** 影响 `isRegexSupported` 结果的组合键。 */
  const key = JSON.stringify([trimmedRegex, isCaseSensitive, hasRegexSubstitution]);

  useEffect(() => {
    if (!touched || !canQueryBrowser) {
      return;
    }
    /** 过期/卸载取消标志，防止慢请求覆盖最新输入。 */
    let cancelled = false;
    /** 执行一次浏览器 `isRegexSupported` 检查。 */
    const runCheck = (): void => {
      /** 仅由 3 个原始依赖值构造的最小 DNR 规则对象，确保 `useEffect` 依赖完整。 */
      const probeRule: DnrNativeRule = {
        id: DNR_MIN_RULE_ID,
        action: hasRegexSubstitution
          ? { type: DnrRuleActionType.Redirect, redirect: { regexSubstitution: '' } }
          : { type: DnrRuleActionType.Block },
        condition: {
          regexFilter: trimmedRegex,
          isUrlFilterCaseSensitive: isCaseSensitive,
        },
      };
      setState({ key, status: 'checking', issue: null });
      void validateDnrRegexAsync(t, probeRule).then((validation) => {
        if (!cancelled) {
          setState({
            key,
            status: validation ? 'invalid' : 'valid',
            issue: validation?.message ?? null,
          });
        }
      });
    };
    /** 输入期间的去抖定时器；失焦时直接执行。 */
    const timer =
      immediateKey === key ? undefined : setTimeout(runCheck, REGEX_VALIDATION_DEBOUNCE_MS);
    if (immediateKey === key) {
      runCheck();
    }
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, trimmedRegex, isCaseSensitive, hasRegexSubstitution, touched, canQueryBrowser, immediateKey, t]);

  /** 标记已编辑并恢复去抖模式。 */
  const onChange = (): void => {
    setTouched(true);
    setImmediateKey(null);
  };

  /** 标记已编辑并在当前输入键上立即执行检查。 */
  const onBlur = (): void => {
    setTouched(true);
    setImmediateKey(key);
  };

  if (!canQueryBrowser || state?.key !== key) {
    return { status: 'idle', issue: null, onChange, onBlur };
  }

  return { status: state.status, issue: state.issue, onChange, onBlur };
}
