import type { DelayAction } from '@req-freedom/shared';
import { getNetworkThrottleSettings, getTransferDurationMs, sleep } from '@req-freedom/core';

/**
 * 包装 Response 的响应流，按下行带宽逐块交付给页面代码。
 * @param response 原始响应
 * @param rule 命中的网络限速规则
 * @returns 未配置下行带宽时返回原响应，否则返回受限速的响应副本
 */
export function throttleResponse(response: Response, rule: DelayAction | undefined): Response {
  if (!rule || !response.body) {
    return response;
  }
  /** 命中规则实际生效的网络参数。 */
  const settings = getNetworkThrottleSettings(rule);
  if (settings.downloadKbps === 0) {
    return response;
  }
  /** 原始响应流的读取器。 */
  const reader = response.body.getReader();
  /** 用于计算累计下行耗时的开始时间。 */
  const startedAt = performance.now();
  /** 已交付给页面的累计字节数。 */
  let deliveredBytes = 0;
  /** 按带宽节奏向页面交付数据的流。 */
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      /** 从原始网络流读到的下一段数据。 */
      const result = await reader.read();
      if (result.done) {
        controller.close();
        return;
      }
      deliveredBytes += result.value.byteLength;
      /** 以累计字节数计算的目标交付时间。 */
      const targetElapsedMs = getTransferDurationMs(deliveredBytes, settings.downloadKbps);
      /** 当前交付还需等待的时长，负值代表读取本身已消耗足够时间。 */
      const waitMs = Math.max(0, targetElapsedMs - (performance.now() - startedAt));
      await sleep(waitMs);
      controller.enqueue(result.value);
    },
    async cancel(reason) {
      await reader.cancel(reason);
    },
  });
  /** 保留原响应元数据的受限速响应。 */
  const throttledResponse = new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
  // Response 构造器无法接收 url / type / redirected；显式覆盖以保持调用方可观察到的元数据不变。
  Object.defineProperties(throttledResponse, {
    url: { value: response.url },
    type: { value: response.type },
    redirected: { value: response.redirected },
  });
  return throttledResponse;
}
