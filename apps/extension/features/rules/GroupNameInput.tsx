import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';

/** GroupNameInput 组件属性。 */
interface GroupNameInputProps {
  /** 当前分组名称。 */
  value: string;
  /** 提交新名称的回调（失焦或回车时触发）。 */
  onCommit: (name: string) => void;
}

/**
 * 分组名称的就地编辑输入框：本地维护草稿，失焦或回车时才提交，避免逐字写 storage 触发重复同步。
 * @param props 当前名称与提交回调
 */
export function GroupNameInput({ value, onCommit }: GroupNameInputProps) {
  /** 国际化翻译函数。 */
  const { t } = useTranslation();
  /** 分组名称输入框 DOM ID。 */
  const inputId = `${useId()}-group-name`;
  /** 输入框内的草稿文本。 */
  const [text, setText] = useState(value);

  // 外部名称变化时（如撤销）同步回草稿
  useEffect(() => setText(value), [value]);

  /**
   * 提交草稿：非空且有变化才回调，否则回退到原名称。
   */
  const commit = (): void => {
    /** 去除首尾空白后的名称。 */
    const trimmed = text.trim();
    if (trimmed && trimmed !== value) {
      onCommit(trimmed);
    } else {
      setText(value);
    }
  };

  return (
    <Input
      id={inputId}
      name="group-name"
      aria-label={t('app.groupNamePlaceholder')}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.currentTarget.blur();
        }
      }}
      className="h-8 flex-1 border-transparent bg-transparent px-2 font-medium shadow-none hover:border-border focus-visible:border-ring"
      placeholder={t('app.groupNamePlaceholder')}
    />
  );
}
