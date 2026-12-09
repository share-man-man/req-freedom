import { useId, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** FileDropZone 组件属性。 */
interface FileDropZoneProps {
  /** 允许选择的文件类型（透传给原生 `<input accept>`）。 */
  accept: string;
  /** 拖放区中心图标。 */
  icon: ReactNode;
  /** 未选中文件时的主标题文案。 */
  title: string;
  /** 副标题说明文案。 */
  hint: string;
  /** 最近选中或拖入的文件名；非空时替代 title 显示。 */
  fileName?: string;
  /** 选中或拖入首个文件时的回调。 */
  onFileSelect: (file: File) => void;
  /** 附加到拖放按钮的样式类。 */
  className?: string;
}

/**
 * 文件拖放与点击选择区：封装隐藏 `<input type="file">` 与拖放高亮状态。
 * @param props 文件类型限制、文案、图标与选择回调
 */
export function FileDropZone({
  accept,
  icon,
  title,
  hint,
  fileName,
  onFileSelect,
  className,
}: FileDropZoneProps) {
  /** 隐藏文件输入框 DOM ID。 */
  const fileInputId = `${useId()}-file`;
  /** 隐藏的文件输入元素引用。 */
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** 拖拽中的文件是否正悬停在区域上方。 */
  const [dragging, setDragging] = useState(false);

  /**
   * 处理通过系统文件选择器选中的文件，并清空 input 以允许重复选同一文件。
   * @param event 文件输入变更事件
   */
  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    /** 本次选中的首个文件。 */
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      onFileSelect(file);
    }
  };

  /**
   * 处理拖拽放入的文件。
   * @param event 拖放事件
   */
  const handleDrop = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault();
    setDragging(false);
    /** 拖入的首个文件。 */
    const file = event.dataTransfer.files[0];
    if (file) {
      onFileSelect(file);
    }
  };

  return (
    <>
      <input
        id={fileInputId}
        ref={fileInputRef}
        type="file"
        aria-label={title}
        accept={accept}
        className="hidden"
        onChange={handleFileChange}
      />
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={cn(
          'flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 py-7 text-center transition-colors outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring/30',
          dragging
            ? 'border-primary bg-primary/10'
            : 'border-border bg-muted/20 hover:border-primary/60 hover:bg-primary/5',
          className,
        )}
      >
        {icon}
        <span className="text-sm font-medium">{fileName || title}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </button>
    </>
  );
}
