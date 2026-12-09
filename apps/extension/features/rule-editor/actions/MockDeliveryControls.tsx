import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  MockBodyType,
  MockResponseAction,
  PagePatchAction,
  SseEvent,
} from '@req-freedom/shared';
import {
  DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE,
  DEFAULT_MOCK_STATUS,
  DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE,
  HTTP_STATUS_MAX,
  HTTP_STATUS_MIN,
  isValidHttpStatusCode,
  MockResponseDelivery,
  MockResponseMode,
  RuleActionType,
  SseEndBehavior,
  SseSendMode,
} from '@req-freedom/shared';
import { InfoHint } from '@/components/ui/info-hint';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useLabels } from '@/lib/labels';
import type { ValidationError } from '@/lib/rule-validation';
import { getExactFieldError } from '../dnr/dnr-error-paths';
import { SchemaFieldKey } from '../shared/SchemaNode';

/** 跨 Mock 判别变体切换时缓存的非激活字段草稿，避免切来切去丢失已填内容。 */
export interface MockVariantDraftCache {
  /** 最近一次缓冲模式的生成方式（`static` / `dynamic`）。 */
  bufferedMode: MockResponseMode;
  /** 最近一次动态模式的 `passthrough` 开关。 */
  passthrough: boolean;
  /** 最近一次短路响应状态码。 */
  statusCode: number;
  /** 最近一次短路响应状态说明。 */
  statusText: string;
  /** 最近一次静态响应体类型。 */
  bodyType: MockBodyType;
  /** 最近一次静态响应体文本。 */
  body: string;
  /** 最近一次动态函数代码。 */
  functionCode: string;
  /** 最近一次 SSE 发送方式。 */
  sseSendMode: SseSendMode;
  /** 最近一次 SSE 结束行为。 */
  sseEndBehavior: SseEndBehavior;
  /** 最近一次 SSE 事件序列。 */
  sseEvents: SseEvent[];
}

/** `MockDeliveryControls` 组件属性。 */
interface MockDeliveryControlsProps {
  /** 当前返回值 Mock 动作配置。 */
  action: MockResponseAction;
  /** 非激活变体字段缓存快照。 */
  variantCache: MockVariantDraftCache;
  /** 动作在规则 JSON 中的精确路径（如 `pagePatch.actions[0]`）。 */
  actionPath?: string;
  /** 是否展示高级字段（`statusText`）。 */
  showAdvancedFields: boolean;
  /** 当前校验错误。 */
  error?: ValidationError | null;
  /** 注册滚动定位锚点的工厂。 */
  registerField?: (key: string) => (element: HTMLElement | null) => void;
  /** 动作变更回调。 */
  onChange: (action: PagePatchAction) => void;
}

/**
 * 切换「基于真实响应」时同步替换仍是预填示例的函数代码；用户已改过代码时原样保留。
 * @param functionCode 当前的动态函数代码
 * @param passthrough 切换后是否为「基于真实响应」
 * @returns 应写入规则的函数代码
 */
function swapDefaultMockFunctionCode(functionCode: string, passthrough: boolean): string {
  if (passthrough && functionCode === DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE) {
    return DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE;
  }
  if (!passthrough && functionCode === DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE) {
    return DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE;
  }
  return functionCode;
}

/**
 * 构造公共可选 `responseHeaders` 切片。
 * @param action 当前 Mock 动作
 * @returns 含或不含 `responseHeaders` 的浅对象
 */
function pickResponseHeaders(
  action: MockResponseAction,
): Pick<MockResponseAction, 'responseHeaders'> {
  return action.responseHeaders !== undefined ? { responseHeaders: action.responseHeaders } : {};
}

/**
 * 根据缓存与目标模式构造严格判别的非 SSE `MockResponseAction`。
 * @param action 当前 Mock 动作（保留 `responseHeaders`）
 * @param cache 变体字段缓存
 * @param mode 目标生成方式
 * @param passthrough 目标 `passthrough` 标记（仅动态模式有效）
 * @returns 严格符合 v6 判别联合的缓冲 Mock 动作
 */
function buildBufferedMockAction(
  action: MockResponseAction,
  cache: MockVariantDraftCache,
  mode: MockResponseMode,
  passthrough: boolean,
): MockResponseAction {
  /** 附加响应头切片。 */
  const headers = pickResponseHeaders(action);
  /** 合法或保留的状态码。 */
  const statusCode = isValidHttpStatusCode(cache.statusCode)
    ? cache.statusCode
    : DEFAULT_MOCK_STATUS;
  /** 非空状态说明切片。 */
  const statusText = cache.statusText.length > 0 ? { statusText: cache.statusText } : {};
  if (mode === MockResponseMode.Static) {
    return {
      type: RuleActionType.MockResponse,
      delivery: MockResponseDelivery.Buffered,
      mode: MockResponseMode.Static,
      statusCode,
      ...statusText,
      bodyType: cache.bodyType,
      body: cache.body,
      ...headers,
    };
  }
  /** 动态模式代码（空值时补齐对应签名示例）。 */
  const functionCode = cache.functionCode.trim()
    ? swapDefaultMockFunctionCode(cache.functionCode, passthrough)
    : passthrough
      ? DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE
      : DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE;
  if (passthrough) {
    return {
      type: RuleActionType.MockResponse,
      delivery: MockResponseDelivery.Buffered,
      mode: MockResponseMode.Dynamic,
      passthrough: true,
      functionCode,
      ...headers,
    };
  }
  return {
    type: RuleActionType.MockResponse,
    delivery: MockResponseDelivery.Buffered,
    mode: MockResponseMode.Dynamic,
    statusCode,
    ...statusText,
    functionCode,
    ...headers,
  };
}

/**
 * 构造严格判别的 SSE `MockResponseAction`（手动模式自动将 `loop` 收敛为 `close`）。
 * @param action 当前 Mock 动作（保留 `responseHeaders`）
 * @param sseSendMode 目标发送方式
 * @param sseEndBehavior 目标结束行为
 * @param sseEvents 事件序列
 * @returns 严格符合 v6 判别联合的 SSE Mock 动作
 */
function buildSseMockAction(
  action: MockResponseAction,
  sseSendMode: SseSendMode,
  sseEndBehavior: SseEndBehavior,
  sseEvents: SseEvent[],
): MockResponseAction {
  /** 附加响应头切片。 */
  const headers = pickResponseHeaders(action);
  /** 确保至少包含一条事件草稿。 */
  const events = sseEvents.length > 0 ? sseEvents : [{ data: '{"message":"hello"}' }];
  if (sseSendMode === SseSendMode.Manual) {
    return {
      type: RuleActionType.MockResponse,
      delivery: MockResponseDelivery.Sse,
      sseSendMode: SseSendMode.Manual,
      sseEvents: events,
      sseEndBehavior:
        sseEndBehavior === SseEndBehavior.KeepOpen ? SseEndBehavior.KeepOpen : SseEndBehavior.Close,
      ...headers,
    };
  }
  return {
    type: RuleActionType.MockResponse,
    delivery: MockResponseDelivery.Sse,
    sseSendMode: SseSendMode.Auto,
    sseEvents: events,
    sseEndBehavior,
    ...headers,
  };
}

/**
 * 返回值 Mock 的顶部控制区：展示真实 JSON 字段键名并严格输出对应判别变体。
 * @param props Mock 动作、缓存槽位、字段路径、高级展开态、校验错误与变更回调
 * @returns 交付方式与模式控制区元素
 */
export function MockDeliveryControls({
  action,
  variantCache,
  actionPath,
  showAdvancedFields,
  error = null,
  registerField,
  onChange,
}: MockDeliveryControlsProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 各枚举展示名映射。 */
  const labels = useLabels();
  /** 控件 DOM ID 前缀，避免批量嵌入多实例时出现重复 ID。 */
  const fieldIdPrefix = useId();
  /** 交付方式选择器 DOM ID。 */
  const deliveryId = `${fieldIdPrefix}-delivery`;
  /** SSE 发送方式选择器 DOM ID。 */
  const sseSendModeId = `${fieldIdPrefix}-sse-send-mode`;
  /** SSE 结束行为选择器 DOM ID。 */
  const sseEndBehaviorId = `${fieldIdPrefix}-sse-end-behavior`;
  /** 响应生成方式选择器 DOM ID。 */
  const modeId = `${fieldIdPrefix}-mode`;
  /** 状态码输入框 DOM ID。 */
  const statusCodeId = `${fieldIdPrefix}-status-code`;
  /** 状态说明输入框 DOM ID。 */
  const statusTextId = `${fieldIdPrefix}-status-text`;
  /** 基于真实响应开关 DOM ID。 */
  const passthroughId = `${fieldIdPrefix}-passthrough`;
  /** 当前是否为 SSE 交付变体。 */
  const isSse = action.delivery === MockResponseDelivery.Sse;
  /** 当前是否为静态缓冲变体。 */
  const isStatic = !isSse && action.mode === MockResponseMode.Static;
  /** 当前是否为基于真实响应的动态缓冲变体。 */
  const isPassthrough = !isSse && action.mode === MockResponseMode.Dynamic && action.passthrough === true;
  /** 状态码字段精确路径。 */
  const statusCodePath = actionPath ? `${actionPath}.statusCode` : undefined;
  /** 状态说明字段精确路径。 */
  const statusTextPath = actionPath ? `${actionPath}.statusText` : undefined;
  /** 状态码字段错误文案。 */
  const statusCodeError = statusCodePath ? getExactFieldError(error, statusCodePath) : undefined;
  /** 状态说明字段错误文案。 */
  const statusTextError = statusTextPath ? getExactFieldError(error, statusTextPath) : undefined;

  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1">
            <Label className="text-xs text-muted-foreground" htmlFor={deliveryId}>
              {t('ruleEditor.mockActionEditor.deliveryLabel')}
            </Label>
            <SchemaFieldKey name="delivery" className="text-[10px]" />
          </div>
          <Select
            value={action.delivery}
            onValueChange={(value) => {
              /** 目标响应交付方式。 */
              const delivery = value as MockResponseDelivery;
              if (delivery === MockResponseDelivery.Sse) {
                onChange(
                  buildSseMockAction(
                    action,
                    variantCache.sseSendMode,
                    variantCache.sseEndBehavior,
                    variantCache.sseEvents,
                  ),
                );
                return;
              }
              onChange(
                buildBufferedMockAction(
                  action,
                  variantCache,
                  variantCache.bufferedMode,
                  variantCache.passthrough,
                ),
              );
            }}
          >
            <SelectTrigger id={deliveryId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={MockResponseDelivery.Buffered}>
                {t('ruleEditor.mockActionEditor.deliveryBuffered')}
              </SelectItem>
              <SelectItem value={MockResponseDelivery.Sse}>
                {t('ruleEditor.mockActionEditor.deliverySse')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        {isSse && (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1">
              <Label className="text-xs text-muted-foreground" htmlFor={sseSendModeId}>
                {t('ruleEditor.mockActionEditor.sseSendModeLabel')}
              </Label>
              <SchemaFieldKey name="sseSendMode" className="text-[10px]" />
            </div>
            <Select
              value={action.sseSendMode}
              onValueChange={(value) =>
                onChange(
                  buildSseMockAction(
                    action,
                    value as SseSendMode,
                    action.sseEndBehavior,
                    action.sseEvents,
                  ),
                )
              }
            >
              <SelectTrigger id={sseSendModeId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SseSendMode.Auto}>
                  {t('ruleEditor.mockActionEditor.sseSendAuto')}
                </SelectItem>
                <SelectItem value={SseSendMode.Manual}>
                  {t('ruleEditor.mockActionEditor.sseSendManual')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
        {isSse && (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1">
              <Label className="text-xs text-muted-foreground" htmlFor={sseEndBehaviorId}>
                {t('ruleEditor.mockActionEditor.sseEndBehaviorLabel')}
              </Label>
              <SchemaFieldKey name="sseEndBehavior" className="text-[10px]" />
            </div>
            <Select
              value={action.sseEndBehavior}
              onValueChange={(value) =>
                onChange(
                  buildSseMockAction(
                    action,
                    action.sseSendMode,
                    value as SseEndBehavior,
                    action.sseEvents,
                  ),
                )
              }
            >
              <SelectTrigger id={sseEndBehaviorId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SseEndBehavior.Close}>
                  {t('ruleEditor.mockActionEditor.sseEndClose')}
                </SelectItem>
                <SelectItem value={SseEndBehavior.KeepOpen}>
                  {t('ruleEditor.mockActionEditor.sseEndKeepOpen')}
                </SelectItem>
                {action.sseSendMode === SseSendMode.Auto && (
                  <SelectItem value={SseEndBehavior.Loop}>
                    {t('ruleEditor.mockActionEditor.sseEndLoop')}
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>
        )}
        {!isSse && (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1">
              <Label className="text-xs text-muted-foreground" htmlFor={modeId}>
                {t('ruleEditor.mockActionEditor.modeLabel')}
              </Label>
              <SchemaFieldKey name="mode" className="text-[10px]" />
            </div>
            <Select
              value={action.mode}
              onValueChange={(value) => {
                /** 目标响应体生成方式。 */
                const mode = value as MockResponseMode;
                onChange(
                  buildBufferedMockAction(
                    action,
                    variantCache,
                    mode,
                    mode === MockResponseMode.Dynamic ? variantCache.passthrough : false,
                  ),
                );
              }}
            >
              <SelectTrigger id={modeId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.values(MockResponseMode).map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {labels.MOCK_RESPONSE_MODE_LABELS[mode]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {/* 基于真实响应时状态码来自服务端；SSE 固定 200，对应判别变体均不含 statusCode。 */}
        {action.delivery === MockResponseDelivery.Buffered &&
          !(action.mode === MockResponseMode.Dynamic && action.passthrough === true) && (
          <div
            ref={statusCodePath && registerField ? registerField(statusCodePath) : undefined}
            className="space-y-1"
          >
            <div className="flex flex-wrap items-center gap-1">
              <Label
                className={`text-xs ${statusCodeError ? 'text-destructive' : 'text-muted-foreground'}`}
                htmlFor={statusCodeId}
              >
                {t('ruleEditor.mockActionEditor.statusCodeLabel')}
              </Label>
              <SchemaFieldKey name="statusCode" className="text-[10px]" />
            </div>
            <Input
              id={statusCodeId}
              type="number"
              min={HTTP_STATUS_MIN}
              max={HTTP_STATUS_MAX}
              step={1}
              aria-invalid={Boolean(statusCodeError) || undefined}
              value={action.statusCode}
              onChange={(event) => onChange({ ...action, statusCode: Number(event.target.value) })}
            />
            {statusCodeError && <p className="text-xs text-destructive">{statusCodeError}</p>}
          </div>
        )}
      </div>
      {/* 高级字段 statusText：仅短路缓冲变体支持，开启高级配置或存在校验错误时展开。 */}
      {action.delivery === MockResponseDelivery.Buffered &&
        !(action.mode === MockResponseMode.Dynamic && action.passthrough === true) &&
        (showAdvancedFields || Boolean(statusTextError)) && (
        <div
          ref={statusTextPath && registerField ? registerField(statusTextPath) : undefined}
          className="space-y-1"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <Label
              className={`text-xs ${statusTextError ? 'text-destructive' : 'text-muted-foreground'}`}
              htmlFor={statusTextId}
            >
              {t('ruleEditor.mockActionEditor.statusTextLabel')}
            </Label>
            <SchemaFieldKey name="statusText" className="text-[10px]" />
            <span className="text-[11px] text-muted-foreground">{t('ruleEditor.optional')}</span>
          </div>
          <Input
            id={statusTextId}
            className="font-mono text-xs"
            aria-invalid={Boolean(statusTextError) || undefined}
            placeholder={t('ruleEditor.mockActionEditor.statusTextPlaceholder')}
            value={action.statusText ?? ''}
            onChange={(event) => {
              /** 原始状态说明文本（空串时从对象省略）。 */
              const nextStatusText = event.target.value;
              const { statusText: _omitted, ...rest } = action;
              onChange(nextStatusText.length > 0 ? { ...rest, statusText: nextStatusText } : rest);
            }}
          />
          {statusTextError && <p className="text-xs text-destructive">{statusTextError}</p>}
        </div>
      )}
      {/* 「基于真实响应」只在动态模式可用：静态与 SSE 变体均不含 passthrough 字段。 */}
      {!isSse && !isStatic && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/40 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Label className="flex items-center gap-1.5 text-xs font-medium" htmlFor={passthroughId}>
              {t('ruleEditor.mockActionEditor.passthroughLabel')}
            </Label>
            <InfoHint>{t('ruleEditor.mockActionEditor.passthroughHint')}</InfoHint>
            <SchemaFieldKey name="passthrough" className="text-[10px]" />
          </div>
          <Switch
            id={passthroughId}
            checked={isPassthrough}
            onCheckedChange={(checked) =>
              onChange(
                buildBufferedMockAction(action, variantCache, MockResponseMode.Dynamic, checked),
              )
            }
          />
        </div>
      )}
    </>
  );
}
