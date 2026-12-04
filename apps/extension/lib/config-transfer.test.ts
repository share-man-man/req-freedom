import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { CONFIG_EXPORT_SCHEMA_VERSION } from '@req-freedom/shared';
import requestLabConfiguration from '../../../fixtures/request-lab/req-freedom-config.json';
import { parseConfigurationExport } from './config-transfer';

/** 将 key 与插值参数拼成可断言文本的测试翻译函数。 */
const translate = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key) as TFunction;

describe('config-transfer 本地化适配层', () => {
  it('将结构化错误与字段标签描述翻译为本地化 Error 消息', () => {
    expect(() => parseConfigurationExport(translate, '{invalid'))
      .toThrow('configTransfer.invalidJson');
    expect(() => parseConfigurationExport(translate, '[]'))
      .toThrow('configTransfer.mustBeObject:{"label":"configTransfer.label.configRoot"}');
  });

  it('正常解析并返回 Request Lab 配置 fixture', () => {
    /** 经扩展端适配层解析后的配置。 */
    const parsed = parseConfigurationExport(translate, JSON.stringify(requestLabConfiguration));
    expect(parsed.schemaVersion).toBe(CONFIG_EXPORT_SCHEMA_VERSION);
    expect(parsed.groups).toHaveLength(requestLabConfiguration.groups.length);
  });
});
