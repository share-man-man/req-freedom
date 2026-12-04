import { useState } from 'react';
import { CheckCircle2, FlaskConical, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { matchUrl } from '@req-freedom/core';
import type { Rule } from '@req-freedom/shared';
import { MatchType, RuleExecutionChannel } from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useDismissiblePopover } from '@/lib/hooks/use-dismissible-popover';
import { toDnrCondition } from '@/runtime/dnr/dnr';
import { matchDnrCondition } from '@/runtime/dnr/dnr-match';
import { describeEffect, getActionGroups } from './describe-action';

/** 一次规则命中测试的结果。 */
interface TestResult {
  /** 测试的 URL 是否命中该规则。 */
  matched: boolean;
  /** 命中后各动作的效果预览（未命中时为空）。 */
  effect: string;
}

/** MatchTester 组件属性。 */
interface MatchTesterProps {
  /** 当前规则草稿，用于命中判断与效果预览。 */
  draft: Rule;
}

/**
 * 按规则所在通道判断测试 URL 是否命中。
 *
 * 两条通道的匹配语义并不相同，必须分别求值：DNR 通道由网络层执行编译后的 condition
 * （子串匹配、大小写不敏感、`*` 与 `^` 有特殊含义），页面补丁通道走 `core.matchUrl`
 * （通配模式首尾锚定、大小写敏感）。用单一匹配器预览会对通配规则给出与实际相反的答案。
 * @param rule 规则草稿
 * @param url 待测试的 URL
 * @returns 该通道下是否命中
 */
function matchRuleUrl(rule: Rule, url: string): boolean {
  return rule.channel === RuleExecutionChannel.Dnr
    ? matchDnrCondition(toDnrCondition(rule), { url })
    : matchUrl(url, rule.matchType, rule.pattern);
}

/**
 * 根据 pattern 猜一个默认测试 URL 预填到测试框，并补全协议头。
 *
 * 只有正则匹配才需要剥离元字符（此时 . * 等是语法而非字面量）；
 * 包含 / 相等 / 通配下这些字符是字面量，必须原样保留，否则预填 URL 反而不命中。
 * @param pattern 规则的匹配模式
 * @param matchType 匹配方式
 * @returns 供测试输入框预填的 URL
 */
function guessTestUrl(pattern: string, matchType: MatchType): string {
  /** 处理元字符后的裸串。 */
  let bare = pattern;
  if (matchType === MatchType.Regex) {
    // 正则：去掉转义符与常见元字符，还原成一个可能命中的普通 URL
    bare = pattern.replace(/\\/g, '').replace(/[.^$(|)?+[\]{}]/g, '').replace(/\*/g, '');
  } else if (matchType === MatchType.Wildcard) {
    // 通配：仅 * 是通配符，去掉即可（* 匹配任意长度，空串也命中）
    bare = pattern.replace(/\*/g, '');
  }
  return /^https?:\/\//.test(bare) ? bare : `https://${bare.replace(/^\/+/, '')}`;
}

/**
 * 命中测试：匹配内容右侧的「测试」按钮，点开后弹出气泡，气泡内输入测试路径并执行命中判断。
 * @param props 命中测试参数
 */
export function MatchTester({ draft }: MatchTesterProps) {
  const { t } = useTranslation();
  /** 气泡展开状态、容器引用与切换方法（内置外部点击与捕获阶段 Esc 收起）。 */
  const { open, triggerRef, toggle } = useDismissiblePopover();
  /** 测试输入的 URL（首次按当前匹配模式预填）。 */
  const [testUrl, setTestUrl] = useState(() => guessTestUrl(draft.pattern, draft.matchType));
  /** 最近一次测试结果；null 表示尚未测试。 */
  const [result, setResult] = useState<TestResult | null>(null);

  /** 用当前草稿对测试 URL 做命中判断并生成效果预览。 */
  const handleTest = (): void => {
    /** 测试 URL 是否命中草稿的匹配条件（按草稿所在通道的语义判定）。 */
    const matched = matchRuleUrl(draft, testUrl);
    setResult({ matched, effect: matched ? describeEffect(t, draft) : '' });
  };

  /** 当前判定采用的通道名称，复用工作台页签标题，避免为此单独引入文案。 */
  const channelTitle =
    getActionGroups(t).find((group) => group.channel === draft.channel)?.title ?? '';

  return (
    <div ref={triggerRef} className="relative shrink-0">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={t('ruleEditor.matchTester.trigger')}
        title={t('ruleEditor.matchTester.trigger')}
        onClick={toggle}
      >
        <FlaskConical className="size-4" />
      </Button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-80 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-md">
          {/* 标明判定采用的通道语义：同一模式在两条通道下的命中范围并不相同 */}
          <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{t('ruleEditor.matchTester.trigger')}</span>
            <span className="rounded bg-muted px-1.5 py-0.5 font-medium">{channelTitle}</span>
          </div>
          <div className="flex items-center gap-2">
            <Input
              autoFocus
              className="h-8 flex-1 font-mono text-xs"
              placeholder={t('ruleEditor.matchTester.placeholder')}
              value={testUrl}
              onChange={(event) => setTestUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  handleTest();
                }
              }}
            />
            <Button type="button" size="sm" className="shrink-0" onClick={handleTest}>
              {t('ruleEditor.matchTester.test')}
            </Button>
          </div>
          {result && (
            <div
              className={`mt-2 flex items-start gap-1.5 text-xs leading-relaxed ${
                result.matched ? 'text-success' : 'text-muted-foreground'
              }`}
            >
              {result.matched ? (
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 size-3.5 shrink-0" />
              )}
              <span className="min-w-0 break-all">
                {result.matched ? (
                  <>
                    <strong className="font-medium text-foreground">
                      {t('ruleEditor.matchTester.matched')}
                    </strong>
                    {t('ruleEditor.matchTester.matchedEffect', { effect: result.effect })}
                  </>
                ) : (
                  t('ruleEditor.matchTester.notMatched')
                )}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
