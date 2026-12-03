/**
 * 判断未知值是否为普通键值对对象（排除 null 与数组）。
 * @param value 待判断值
 * @returns 是否可安全按键读取
 */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
