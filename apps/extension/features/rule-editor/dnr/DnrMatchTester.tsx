import { useEffect, useId, useMemo, useState } from 'react';
import { CheckCircle2, FlaskConical, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { matchDnrCondition } from '@req-freedom/core';
import type { DnrNativeRule } from '@req-freedom/shared';
import {
  DNR_ALL_REQUEST_METHODS,
  DNR_ALL_RESOURCE_TYPES,
  DnrRequestMethod,
  DnrResourceType,
} from '@req-freedom/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useDismissiblePopover } from '@/lib/hooks/use-dismissible-popover';

/** 下拉中「跳过该维度」的哨兵值。 */
const SKIP_DIMENSION = '__skip__';

/** 缺省占位主机名，用于为仅含路径或片段的过滤规则补全完整测试 URL。 */
const DEFAULT_TEST_HOST = 'example.com';

/** `DnrMatchTester` 组件属性。 */
interface DnrMatchTesterProps {
  /** 当前归一化后的原生 DNR 规则（直接交由 `@req-freedom/core` 的 `matchDnrCondition` 求值）。 */
  dnr: DnrNativeRule;
}

/**
 * 按 `urlFilter` 或 `regexFilter` 生成一个便于起步的测试 URL。
 * @param dnr 当前原生 DNR 规则
 * @returns 预填到测试输入框的 URL
 */
export function guessDnrTestUrl(dnr: DnrNativeRule): string {
  /** 若配置了请求域名，优先取首个域名作为占位主机。 */
  const firstDomain = dnr.condition.requestDomains?.[0];
  /** 用于拼接相对路径或片段的占位主机名。 */
  const fallbackHost = firstDomain ?? DEFAULT_TEST_HOST;
  /** 当前 URL 过滤表达式（去除首尾空白）。 */
  const raw = (dnr.condition.regexFilter ?? dnr.condition.urlFilter ?? '').trim();
  if (!raw) {
    return firstDomain ? `https://${fallbackHost}/api/example` : `https://${fallbackHost}/api`;
  }
  /** 是否显式使用 `urlFilter` 的 `||` 域名锚点。 */
  const isDomainAnchored = dnr.condition.regexFilter === undefined && raw.startsWith('||');
  /** 剥离常见锚定符与元字符后的裸串。 */
  let bare = raw;
  if (dnr.condition.regexFilter !== undefined) {
    // 关键步骤：先暂存转义点号 `\.`，避免剥离正则元字符 `.` 时破坏域名与扩展名。
    bare = bare
      .replace(/\\\./g, '\u0000')
      .replace(/\\/g, '')
      .replace(/[.^$(|)?+[\]{}*]/g, '')
      .replace(/\u0000/g, '.');
  } else {
    bare = bare
      .replace(/^\|\|?/, '')
      .replace(/\|$/, '')
      .replace(/\^/g, '/')
      .replace(/\*/g, '');
  }
  if (/^https?:\/\//i.test(bare)) {
    return bare;
  }
  if (/^\/\/[^/]/.test(bare)) {
    return `https:${bare}`;
  }
  if (!bare) {
    return `https://${fallbackHost}/api`;
  }
  if (bare.startsWith('/')) {
    /** 规整前导斜杠后的路径，避免以 `/` 开头的规则被误拼为 `https://assets/...`。 */
    const normalizedPath = `/${bare.replace(/^\/+/, '')}`;
    return `https://${fallbackHost}${normalizedPath}`;
  }
  if (bare.startsWith('?') || bare.startsWith('#')) {
    return `https://${fallbackHost}/${bare}`;
  }
  /** 首个分隔符之前的片段，用于判断是否已包含主机名。 */
  const firstSegment = bare.split(/[/?#]/, 1)[0] ?? '';
  /** 带 `||` 锚点或形如域名、`host:port`、`localhost` 时直接作为主机使用。 */
  const looksLikeHost =
    isDomainAnchored ||
    firstSegment.includes('.') ||
    firstSegment.includes(':') ||
    firstSegment.toLowerCase() === 'localhost';
  return looksLikeHost ? `https://${bare}` : `https://${fallbackHost}/${bare}`;
}

/**
 * DNR 原生条件命中测试气泡：直接复用 `@req-freedom/core` 的 `matchDnrCondition`（零依赖 `runtime/dnr/`），
 * 支持同时指定 URL、请求方法与资源类型（便于验证 `main_frame` 默认排除语义）。
 * @param props 当前原生 DNR 规则
 * @returns 命中测试触发按钮与弹出气泡元素
 */
export function DnrMatchTester({ dnr }: DnrMatchTesterProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 测试 URL 输入框 DOM ID。 */
  const testUrlInputId = `${useId()}-test-url`;
  /** 气泡展开态与容器引用（支持外部点击与捕获阶段 Esc 收起）。 */
  const { open, triggerRef, toggle } = useDismissiblePopover();
  /** 根据当前条件推导的默认测试 URL。 */
  const suggestedUrl = useMemo(() => guessDnrTestUrl(dnr), [dnr]);
  /** 待测试的完整请求 URL。 */
  const [testUrl, setTestUrl] = useState(suggestedUrl);
  /** 用户是否已手动改写测试 URL（未改写时随规则条件同步更新建议值）。 */
  const [hasCustomUrl, setHasCustomUrl] = useState(false);
  /** 待测试的请求方法（默认 GET）。 */
  const [method, setMethod] = useState<string>(DnrRequestMethod.Get);
  /** 待测试的资源类型（默认 `xmlhttprequest`，可切 `main_frame` 验证默认排除）。 */
  const [resourceType, setResourceType] = useState<string>(DnrResourceType.XmlHttpRequest);
  /** 最近一次测试结果；`null` 表示尚未测试。 */
  const [matched, setMatched] = useState<boolean | null>(null);
  /** 匹配条件序列化快照，仅在条件真实变化时清空过期的命中结果。 */
  const conditionKey = useMemo(() => JSON.stringify(dnr.condition), [dnr.condition]);

  useEffect(() => {
    setMatched(null);
  }, [conditionKey]);

  useEffect(() => {
    if (!hasCustomUrl) {
      setTestUrl(suggestedUrl);
    }
  }, [hasCustomUrl, suggestedUrl]);

  /** 执行原生 DNR 条件命中测试。 */
  const handleTest = (): void => {
    /** 命中判定结果。 */
    const isMatched = matchDnrCondition(dnr.condition, {
      url: testUrl,
      ...(method !== SKIP_DIMENSION ? { method } : {}),
      ...(resourceType !== SKIP_DIMENSION
        ? { resourceType: resourceType as DnrResourceType }
        : {}),
    });
    setMatched(isMatched);
  };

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
        <div className="absolute right-0 top-full z-50 mt-2 w-96 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-md">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{t('ruleEditor.matchTester.trigger')}</span>
            <span className="rounded bg-muted px-1.5 py-0.5 font-medium">
              {t('ruleEditor.dnr.channelTitle')}
            </span>
          </div>
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Input
                id={testUrlInputId}
                name="dnr-test-url"
                autoFocus
                className="h-8 flex-1 font-mono text-xs"
                aria-label={t('ruleEditor.matchTester.placeholder')}
                placeholder={t('ruleEditor.matchTester.placeholder')}
                value={testUrl}
                onChange={(event) => {
                  setTestUrl(event.target.value);
                  setHasCustomUrl(true);
                  setMatched(null);
                }}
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
            <div className="grid grid-cols-2 gap-2">
              <Select
                value={method}
                onValueChange={(next) => {
                  setMethod(next);
                  setMatched(null);
                }}
              >
                <SelectTrigger className="h-7 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SKIP_DIMENSION}>
                    {t('ruleEditor.dnr.tester.anyMethod')}
                  </SelectItem>
                  {DNR_ALL_REQUEST_METHODS.map((item) => (
                    <SelectItem key={item} value={item}>
                      {item.toUpperCase()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={resourceType}
                onValueChange={(next) => {
                  setResourceType(next);
                  setMatched(null);
                }}
              >
                <SelectTrigger className="h-7 font-mono text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SKIP_DIMENSION}>
                    {t('ruleEditor.dnr.tester.anyResourceType')}
                  </SelectItem>
                  {DNR_ALL_RESOURCE_TYPES.map((item) => (
                    <SelectItem key={item} value={item} className="font-mono text-xs">
                      {item}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {matched !== null && (
            <div
              className={`mt-2.5 flex items-start gap-1.5 text-xs leading-relaxed ${
                matched ? 'text-success' : 'text-muted-foreground'
              }`}
            >
              {matched ? (
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 size-3.5 shrink-0" />
              )}
              <span className="min-w-0 break-all">
                {matched ? (
                  <>
                    <strong className="font-medium text-foreground">
                      {t('ruleEditor.matchTester.matched')}
                    </strong>
                    {t('ruleEditor.matchTester.matchedEffect', {
                      effect: t(`ruleEditor.dnr.actionType.${dnr.action.type}`),
                    })}
                  </>
                ) : (
                  t('ruleEditor.matchTester.notMatched')
                )}
              </span>
            </div>
          )}
          <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
            {t('ruleEditor.dnr.tester.scopeNote')}
          </p>
        </div>
      )}
    </div>
  );
}
