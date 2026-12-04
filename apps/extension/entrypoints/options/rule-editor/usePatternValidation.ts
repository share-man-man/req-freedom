import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import { ruleRequiresRegexCapturing } from '@req-freedom/core';
import type { Rule } from '@req-freedom/shared';
import { validateRulePattern } from '@/utils/rule-validation';

/** 匹配内容输入的校验去抖时长（毫秒），避免连续输入时频繁报错。 */
const PATTERN_VALIDATION_DEBOUNCE_MS = 400;

/** 匹配内容即时校验 Hook 的返回值。 */
interface UsePatternValidationResult {
  /** 当前匹配内容的校验错误提示；无错误或尚未匹配当前输入时为 null。 */
  issue: string | null;
  /** 匹配模式或内容变更时调用，启用去抖校验。 */
  onChange: () => void;
  /** 输入框失焦时调用，立即触发校验。 */
  onBlur: () => void;
}

/**
 * 输入停顿后检查匹配内容，失焦时立即检查；过期的异步结果不会覆盖当前输入。
 * @param t 当前语言下的翻译函数
 * @param draft 当前规则草稿
 * @returns 当前错误、输入变更通知和失焦时的立即校验入口
 */
export function usePatternValidation(t: TFunction, draft: Rule): UsePatternValidationResult {
  /** 初始空字段不报错，用户输入或离开字段后才开始校验。 */
  const [touched, setTouched] = useState(() => draft.pattern.trim().length > 0);
  /** 最近一次校验的输入标识及结果。 */
  const [result, setResult] = useState<{ key: string; issue: string | null } | null>(null);
  /** 失焦时需要立即检查的输入标识。 */
  const [immediateKey, setImmediateKey] = useState<string | null>(null);
  /** 重定向目标引用捕获组时，需要同步重新检查浏览器的捕获支持。 */
  const requireCapturing = ruleRequiresRegexCapturing(draft);
  /** 影响匹配内容校验的字段标识，避免动作正文等无关变化重复触发检查。 */
  const key = JSON.stringify([
    draft.pattern.trim(),
    draft.matchType,
    draft.channel,
    requireCapturing,
  ]);

  useEffect(() => {
    if (!touched) {
      return;
    }
    /** 输入变化或组件卸载后，丢弃未完成的校验。 */
    let cancelled = false;
    /** 对当前输入执行校验，并且只接收仍有效的结果。 */
    const check = (): void => {
      void validateRulePattern(t, draft).then((validation) => {
        if (!cancelled) {
          setResult({ key, issue: validation?.message ?? null });
        }
      });
    };
    /** 输入期间的去抖任务；失焦时直接运行校验。 */
    const timer =
      immediateKey === key ? undefined : setTimeout(check, PATTERN_VALIDATION_DEBOUNCE_MS);
    if (immediateKey === key) {
      check();
    }
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, touched, immediateKey, t]);

  /** 输入后清除失焦标记，让新输入继续使用去抖校验。 */
  const onChange = (): void => {
    setTouched(true);
    setImmediateKey(null);
  };

  /** 离开字段时立即检查当前输入，不等待去抖计时结束。 */
  const onBlur = (): void => {
    setTouched(true);
    setImmediateKey(key);
  };

  return { issue: result?.key === key ? result.issue : null, onChange, onBlur };
}
