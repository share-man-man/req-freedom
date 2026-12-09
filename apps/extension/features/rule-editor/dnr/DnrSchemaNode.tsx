import {
  SchemaFieldKey,
  SchemaObjectContainer,
  type SchemaObjectContainerProps,
} from '../shared/SchemaNode';

/** 渲染等宽真实 DNR JSON 字段键名徽片。 */
export const DnrFieldKey = SchemaFieldKey;

/** `DnrObjectContainer` 组件属性。 */
type DnrObjectContainerProps = Omit<SchemaObjectContainerProps, 'dataNamespace'>;

/**
 * 与 `chrome.declarativeNetRequest.Rule` 实际对象 / 数组层级严格 1:1 对应的嵌套容器。
 * @param props 层级深度、真实字段键名、标题、错误态与子字段
 * @returns 带 `data-dnr-*` 标注的层级化对象容器元素
 */
export function DnrObjectContainer(props: DnrObjectContainerProps) {
  return <SchemaObjectContainer {...props} dataNamespace="dnr" />;
}
