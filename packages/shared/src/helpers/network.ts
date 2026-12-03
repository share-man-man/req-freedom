import { BITS_PER_BYTE } from '../constants/rules';

/**
 * 将内部使用的千比特每秒转换为用户可见的千字节每秒。
 * @param kbps 千比特每秒（Kbps）
 * @returns 千字节每秒（kB/s）
 */
export function kilobitsPerSecondToKilobytesPerSecond(kbps: number): number {
  return kbps / BITS_PER_BYTE;
}

/**
 * 将用户输入的千字节每秒转换为内部使用的千比特每秒。
 * @param kilobytesPerSecond 千字节每秒（kB/s）
 * @returns 千比特每秒（Kbps）
 */
export function kilobytesPerSecondToKilobitsPerSecond(kilobytesPerSecond: number): number {
  return kilobytesPerSecond * BITS_PER_BYTE;
}
