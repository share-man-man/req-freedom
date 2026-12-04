import { createConfigurationExport, getConfigurationExportFileName } from '@req-freedom/core';
import type { RuleGroup } from '@req-freedom/shared';

/**
 * 将当前全部规则分组与全局开关打包为带 schema 版本的 JSON 文件并触发浏览器下载。
 * @param groups 当前规则分组列表
 * @param enabled 当前全局开关状态
 */
export function exportConfigurationToFile(groups: RuleGroup[], enabled: boolean): void {
  /** 要写入下载文件的完整配置快照。 */
  const configuration = createConfigurationExport(groups, enabled);
  /** 可供浏览器下载的 JSON 文件内容。 */
  const blob = new Blob([JSON.stringify(configuration, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  /** 当前下载文件的临时 URL。 */
  const downloadUrl = URL.createObjectURL(blob);
  /** 仅用于触发浏览器下载的临时链接元素。 */
  const downloadLink = document.createElement('a');
  downloadLink.href = downloadUrl;
  downloadLink.download = getConfigurationExportFileName(configuration.exportedAt);
  downloadLink.click();
  window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 0);
}
