import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import {
  CONFIG_EXPORT_SCHEMA_VERSION,
  DnrRuleActionType,
  MigrationWarningCode,
  RuleScopeType,
} from '@req-freedom/shared';
import requestLabConfiguration from '../../../fixtures/request-lab/req-freedom-config.json';
import {
  formatMigrationWarning,
  parseConfigurationExport,
  parseConfigurationExportWithReport,
} from './config-transfer';

/** 将 key 与插值参数拼成可断言文本的测试翻译函数。 */
const translate = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key) as TFunction;

describe('config-transfer 本地化适配层', () => {
  it('将结构化错误与字段标签描述翻译为本地化 Error 消息', () => {
    expect(() => parseConfigurationExport(translate, '{invalid'))
      .toThrow('configTransfer.invalidJson');
    expect(() => parseConfigurationExport(translate, '[]'))
      .toThrow('configTransfer.mustBeObject:{"label":"configTransfer.label.configRoot"}');

    /** 触发统一规则语义校验失败的配置文本。 */
    const invalidRuleConfig = JSON.stringify({
      schemaVersion: CONFIG_EXPORT_SCHEMA_VERSION,
      exportedAt: '2026-08-12T00:00:00.000Z',
      enabled: true,
      groups: [
        {
          id: 'g1',
          name: 'Group',
          enabled: true,
          updatedAt: '2026-08-12T00:00:00.000Z',
          rules: [
            {
              id: 'r-ascii',
              name: 'Non ASCII DNR',
              enabled: true,
              channel: 'dnr',
              dnr: {
                id: 1000,
                action: { type: DnrRuleActionType.Block },
                condition: { urlFilter: '/api/中文' },
              },
            },
          ],
        },
      ],
    });
    expect(() => parseConfigurationExport(translate, invalidRuleConfig)).toThrow(
      'configTransfer.ruleSemanticInvalid:{"ruleId":"r-ascii","reason":"ruleEditor.validation.patternAsciiOnly"}',
    );
  });

  it('parseConfigurationExportWithReport 返回 v4 迁移提醒并经 formatMigrationWarning 本地化', () => {
    /** 触发多动作拆分、window 作用域停用与动态变量提醒的 v4 配置。 */
    const legacyV4Config = JSON.stringify({
      schemaVersion: 4,
      exportedAt: '2026-08-12T00:00:00.000Z',
      enabled: true,
      groups: [
        {
          id: 'g1',
          name: 'Legacy Group',
          enabled: true,
          updatedAt: '2026-08-12T00:00:00.000Z',
          rules: [
            {
              id: 'r-multi',
              name: 'Multi DNR',
              enabled: true,
              channel: 'dnr',
              methods: ['GET'],
              matchType: 'contains',
              pattern: '/api',
              scope: { type: RuleScopeType.Window, targets: [{ id: 1, label: 'W1' }] },
              actions: [
                { type: 'block' },
                {
                  type: 'modify-headers',
                  headers: [{ target: 'request', operation: 'set', header: 'X-Id', value: '{{uuid}}' }],
                },
              ],
            },
          ],
        },
      ],
    });

    /** 解析并迁移后的配置及警告列表。 */
    const report = parseConfigurationExportWithReport(translate, legacyV4Config);
    expect(report.configuration.schemaVersion).toBe(CONFIG_EXPORT_SCHEMA_VERSION);
    expect(report.configuration.groups[0]?.rules).toHaveLength(2);
    expect(report.configuration.groups[0]?.rules.every((rule) => !rule.enabled)).toBe(true);

    /** 提取的全部迁移警告码。 */
    const codes = report.warnings.map((warning) => warning.code);
    expect(codes).toContain(MigrationWarningCode.DnrMultiActionSplit);
    expect(codes).toContain(MigrationWarningCode.DnrScopeWindowOrGroupDisabled);
    expect(codes).toContain(MigrationWarningCode.DnrDynamicVariablesRemoved);

    /** 格式化后的全部本地化文案。 */
    const formatted = report.warnings.map((warning) => formatMigrationWarning(translate, warning));
    expect(formatted.some((line) => line.startsWith('migration.dnrMultiActionSplit:'))).toBe(true);
    expect(
      formatted.some((line) => line.includes('"scopeLabel":"label.ruleScopeType.window"')),
    ).toBe(true);
    expect(formatted.some((line) => line.startsWith('migration.dnrDynamicVariablesRemoved:'))).toBe(
      true,
    );
    expect(
      formatMigrationWarning(translate, {
        code: MigrationWarningCode.DnrDeprecatedDomainsMigrated,
        ruleId: 'r-dep',
      }),
    ).toBe('migration.dnrDeprecatedDomainsMigrated:{"ruleId":"r-dep"}');
    expect(
      formatMigrationWarning(translate, {
        code: MigrationWarningCode.PagePatchMockDelayMigrated,
        ruleId: 'r-delay',
        delayMs: 300,
      }),
    ).toBe('migration.pagePatchMockDelayMigrated:{"ruleId":"r-delay","delayMs":300}');
  });

  it('正常解析并返回 Request Lab 配置 fixture', () => {
    /** 经扩展端适配层解析后的配置。 */
    const parsed = parseConfigurationExport(translate, JSON.stringify(requestLabConfiguration));
    expect(parsed.schemaVersion).toBe(CONFIG_EXPORT_SCHEMA_VERSION);
    expect(parsed.groups).toHaveLength(requestLabConfiguration.groups.length);
  });
});
