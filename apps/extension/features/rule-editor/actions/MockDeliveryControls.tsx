import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { MockResponseAction, PagePatchAction } from '@req-freedom/shared';
import {
  DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE,
  DEFAULT_MOCK_RESPONSE_DELIVERY,
  DEFAULT_MOCK_STATUS,
  DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE,
  HTTP_STATUS_MAX,
  HTTP_STATUS_MIN,
  isValidHttpStatusCode,
  MockResponseDelivery,
  MockResponseMode,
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

/** `MockDeliveryControls` 组件属性。 */
interface MockDeliveryControlsProps {
  /** 当前返回值 Mock 动作配置。 */
  action: MockResponseAction;
  /** 动作变更回调。 */
  onChange: (action: PagePatchAction) => void;
}

/**
 * 切换「基于真实响应」时同步替换仍是预填示例的函数代码。
 *
 * 两种模式的示例函数签名不同（`(req)` 与 `(req, res)`），保持预填示例与开关一致能少一次手改；
 * 用户已改过代码时原样保留，绝不覆盖用户输入。
 * @param functionCode 当前的动态函数代码
 * @param passthrough 切换后是否为「基于真实响应」
 * @returns 应写入规则的函数代码
 */
function swapDefaultMockFunctionCode(
  functionCode: string | undefined,
  passthrough: boolean,
): string | undefined {
  if (passthrough && functionCode === DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE) {
    return DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE;
  }
  if (!passthrough && functionCode === DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE) {
    return DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE;
  }
  return functionCode;
}

/**
 * 返回值 Mock 的顶部控制区：交付方式（普通响应 / SSE）、SSE 发送与结束策略、响应生成方式、状态码及真实响应开关。
 * @param props Mock 动作与变更回调
 * @returns 交付方式与模式控制区元素
 */
export function MockDeliveryControls({ action, onChange }: MockDeliveryControlsProps) {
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
  /** 基于真实响应开关 DOM ID。 */
  const passthroughId = `${fieldIdPrefix}-passthrough`;
  /** 当前是否为静态响应体模式。 */
  const isStatic = action.mode === MockResponseMode.Static;
  /** 是否已开启「基于真实响应」：状态码沿用真实响应，自定义响应头会叠加到真实响应头上。 */
  const isPassthrough = action.passthrough === true;
  /** 当前响应是否以 SSE 事件流方式交付。 */
  const isSse = action.delivery === MockResponseDelivery.Sse;
  /** SSE 事件的发送方式；缺省自动发送以兼容已有规则。 */
  const sseSendMode = action.sseSendMode ?? SseSendMode.Auto;
  /** SSE 事件发送完毕后的行为。 */
  const sseEndBehavior = action.sseEndBehavior ?? SseEndBehavior.Close;

  /**
   * 切换响应体生成方式。
   * @param value 目标模式
   */
  const changeMode = (value: string): void => {
    /** 切换后的响应体生成方式。 */
    const mode = value as MockResponseMode;
    // 切回静态模式时必须清掉 passthrough：静态模式没有 res 入参，残留该字段会让导入校验直接判失败。
    if (mode === MockResponseMode.Static) {
      onChange({ ...action, mode, passthrough: undefined });
      return;
    }
    // 首次切到动态模式时补上预填示例：functionCode 是可选字段，导入或手写的静态 Mock 规则通常只带 body。
    onChange({
      ...action,
      mode,
      functionCode: action.functionCode?.trim()
        ? action.functionCode
        : isPassthrough
          ? DEFAULT_PASSTHROUGH_MOCK_FUNCTION_CODE
          : DEFAULT_DYNAMIC_MOCK_FUNCTION_CODE,
    });
  };

  /**
   * 切换 Mock 的响应交付方式。
   * @param value 目标交付方式
   */
  const changeDelivery = (value: string): void => {
    /** 切换后的交付方式。 */
    const delivery = value as MockResponseDelivery;
    if (delivery === MockResponseDelivery.Sse) {
      // SSE 使用静态事件序列并固定 200；同时清除真实响应包装，避免产生无法流式处理的组合。
      onChange({
        ...action,
        delivery,
        mode: MockResponseMode.Static,
        statusCode: DEFAULT_MOCK_STATUS,
        passthrough: undefined,
        sseSendMode: action.sseSendMode ?? SseSendMode.Auto,
        sseEndBehavior: action.sseEndBehavior ?? SseEndBehavior.Close,
        sseEvents: action.sseEvents?.length
          ? action.sseEvents
          : [{ data: '{"message":"hello"}' }],
      });
      return;
    }
    onChange({
      ...action,
      delivery,
      sseEvents: undefined,
      sseSendMode: undefined,
      sseEndBehavior: undefined,
    });
  };

  /**
   * 切换 SSE 事件的发送方式。
   * @param value 目标发送方式
   */
  const changeSseSendMode = (value: string): void => {
    /** 切换后的发送方式。 */
    const nextSendMode = value as SseSendMode;
    // 手动模式第一版不支持循环；进入手动模式时把已有循环配置收敛为正常关闭。
    onChange({
      ...action,
      sseSendMode: nextSendMode,
      sseEndBehavior:
        nextSendMode === SseSendMode.Manual && sseEndBehavior === SseEndBehavior.Loop
          ? SseEndBehavior.Close
          : sseEndBehavior,
    });
  };

  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground" htmlFor={deliveryId}>
            {t('ruleEditor.mockActionEditor.deliveryLabel')}
          </Label>
          <Select
            value={action.delivery ?? DEFAULT_MOCK_RESPONSE_DELIVERY}
            onValueChange={changeDelivery}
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
            <Label className="text-xs text-muted-foreground" htmlFor={sseSendModeId}>
              {t('ruleEditor.mockActionEditor.sseSendModeLabel')}
            </Label>
            <Select value={sseSendMode} onValueChange={changeSseSendMode}>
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
            <Label className="text-xs text-muted-foreground" htmlFor={sseEndBehaviorId}>
              {t('ruleEditor.mockActionEditor.sseEndBehaviorLabel')}
            </Label>
            <Select
              value={sseEndBehavior}
              onValueChange={(value) =>
                onChange({ ...action, sseEndBehavior: value as SseEndBehavior })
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
                {sseSendMode === SseSendMode.Auto && (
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
            <Label className="text-xs text-muted-foreground" htmlFor={modeId}>
              {t('ruleEditor.mockActionEditor.modeLabel')}
            </Label>
            <Select value={action.mode} onValueChange={changeMode}>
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
        {/* 基于真实响应时状态码来自服务端；SSE 固定 200，均隐藏输入框避免产生无效配置。 */}
        {!isPassthrough && !isSse && (
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground" htmlFor={statusCodeId}>
              {t('ruleEditor.mockActionEditor.statusCodeLabel')}
            </Label>
            <Input
              id={statusCodeId}
              type="number"
              min={HTTP_STATUS_MIN}
              max={HTTP_STATUS_MAX}
              step={1}
              value={action.statusCode}
              onChange={(event) => onChange({ ...action, statusCode: Number(event.target.value) })}
            />
          </div>
        )}
      </div>
      {/* 「基于真实响应」只在动态模式可用：静态模式发一次真实请求再整体丢弃没有意义。 */}
      {!isSse && !isStatic && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/40 px-3 py-2">
          <Label className="flex items-center gap-1.5 text-xs font-medium" htmlFor={passthroughId}>
            {t('ruleEditor.mockActionEditor.passthroughLabel')}
            {/* 开关语义一句话说不完，收进 info 图标的悬停气泡，避免长文案把这一行撑高。 */}
            <InfoHint>{t('ruleEditor.mockActionEditor.passthroughHint')}</InfoHint>
          </Label>
          <Switch
            id={passthroughId}
            checked={isPassthrough}
            onCheckedChange={(checked) =>
              onChange({
                ...action,
                passthrough: checked ? true : undefined,
                // 开启后状态码输入框会隐藏；若此前输入了非法状态码则回退默认值，避免隐藏字段阻断保存。
                statusCode:
                  checked && !isValidHttpStatusCode(action.statusCode)
                    ? DEFAULT_MOCK_STATUS
                    : action.statusCode,
                functionCode: swapDefaultMockFunctionCode(action.functionCode, checked),
              })
            }
          />
        </div>
      )}
    </>
  );
}
