import type {
  DnrNativeRule,
  DnrRule,
  DocumentPagePatchRule,
  RequestPagePatchRule,
} from '@req-freedom/shared';
import {
  DnrRuleActionType,
  HeaderOperation,
  RuleExecutionChannel,
} from '@req-freedom/shared';

/**
 * 常用规则模板的归类。
 *
 * 仅用于模板库 UI 的分区展示，不参与规则的执行语义。UI 展示文案见 `RULE_TEMPLATE_CATEGORY_LABELS`。
 */
export enum RuleTemplateCategory {
  /** 跨域（CORS）相关。 */
  Cors = 'cors',
  /** 缓存控制相关。 */
  Cache = 'cache',
  /** 协议 / 重定向相关。 */
  Protocol = 'protocol',
  /** User-Agent 切换相关。 */
  UserAgent = 'user-agent',
}

/** DNR 规则模板草稿：省略运行时 `id`、`name` 与实例化时自动分配的 `dnr.id`。 */
interface DnrRuleTemplateDraft extends Omit<DnrRule, 'id' | 'name' | 'dnr'> {
  /** 不含数字 `id` 的原生 DNR 规则配置。 */
  dnr: Omit<DnrNativeRule, 'id'>;
}

/** 页面补丁规则模板草稿：省略运行时 `id` 与 `name`（显式分布以保留 `target` 判别联合）。 */
type PagePatchRuleTemplateDraft =
  | Omit<RequestPagePatchRule, 'id' | 'name'>
  | Omit<DocumentPagePatchRule, 'id' | 'name'>;

/** 规则模板承载的通道区分草稿（使用显式判别联合，避免 `Omit<Union>` 坍塌）。 */
type RuleTemplateDraft = DnrRuleTemplateDraft | PagePatchRuleTemplateDraft;

/**
 * 一条开箱即用的常用规则模板。
 *
 * 使用时由 `instantiateRuleTemplate` 补齐 UUID `id`、翻译后的名称，并为 DNR 模板动态分配全局唯一 `dnr.id`。
 */
export interface RuleTemplate {
  /** 模板稳定标识，用于 UI key 与去重（与规则运行时 id 无关）。 */
  id: string;
  /** 模板归类，仅用于模板库分区展示。 */
  category: RuleTemplateCategory;
  /** 模板展示名对应的 i18n key（写入规则前需用当前语言翻译成普通字符串）。 */
  nameKey: string;
  /** 用途与典型场景说明对应的 i18n key。 */
  descriptionKey: string;
  /** 生成的规则草稿（不含运行时 id / name / dnr.id）。 */
  rule: RuleTemplateDraft;
}

/**
 * 内置常用规则模板清单（模板库据此分区展示，一键生成规则草稿）。
 *
 * 说明：
 * - `cors-allow-all` 面向子资源 / 接口请求，沿用 DNR 省略资源类型（默认排除 `main_frame`）；
 * - `disable-cache`、`force-https`、`mobile-ua-*` 需要同时覆盖顶层文档导航，显式声明
 *   `excludedResourceTypes: []` 以匹配全部 15 种资源类型（含 `main_frame`）；
 * - `force-https` 采用原生 `upgradeScheme` 动作，避免占用正则规则配额。
 */
export const RULE_TEMPLATES: readonly RuleTemplate[] = [
  {
    id: 'cors-allow-all',
    category: RuleTemplateCategory.Cors,
    nameKey: 'template.corsAllowAll.name',
    descriptionKey: 'template.corsAllowAll.description',
    rule: {
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        action: {
          type: DnrRuleActionType.ModifyHeaders,
          responseHeaders: [
            // DNR 无法读取请求 Origin 回显，故采用 `*`；不叠加 Allow-Credentials 避免被浏览器拒绝。
            {
              header: 'Access-Control-Allow-Origin',
              operation: HeaderOperation.Set,
              value: '*',
            },
            {
              header: 'Access-Control-Allow-Methods',
              operation: HeaderOperation.Set,
              value: 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD',
            },
            {
              header: 'Access-Control-Allow-Headers',
              operation: HeaderOperation.Set,
              value: '*',
            },
          ],
        },
        condition: {
          urlFilter: 'https://api.example.com/*',
        },
      },
    },
  },
  {
    id: 'disable-cache',
    category: RuleTemplateCategory.Cache,
    nameKey: 'template.disableCache.name',
    descriptionKey: 'template.disableCache.description',
    rule: {
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        action: {
          type: DnrRuleActionType.ModifyHeaders,
          requestHeaders: [
            {
              header: 'Cache-Control',
              operation: HeaderOperation.Set,
              value: 'no-cache, no-store, must-revalidate',
            },
            {
              header: 'Pragma',
              operation: HeaderOperation.Set,
              value: 'no-cache',
            },
          ],
          responseHeaders: [
            {
              header: 'Cache-Control',
              operation: HeaderOperation.Set,
              value: 'no-store, no-cache, must-revalidate, max-age=0',
            },
          ],
        },
        condition: {
          urlFilter: 'https://api.example.com/*',
          // 显式空排除数组以同时覆盖 main_frame 文档与全部子资源请求。
          excludedResourceTypes: [],
        },
      },
    },
  },
  {
    id: 'force-https',
    category: RuleTemplateCategory.Protocol,
    nameKey: 'template.forceHttps.name',
    descriptionKey: 'template.forceHttps.description',
    rule: {
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        action: {
          type: DnrRuleActionType.UpgradeScheme,
        },
        condition: {
          urlFilter: '|http://',
          // 显式空排除数组确保顶层页面 HTTP 导航也能升级为 HTTPS。
          excludedResourceTypes: [],
        },
      },
    },
  },
  {
    id: 'mobile-ua-ios',
    category: RuleTemplateCategory.UserAgent,
    nameKey: 'template.mobileUaIos.name',
    descriptionKey: 'template.mobileUaIos.description',
    rule: {
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        action: {
          type: DnrRuleActionType.ModifyHeaders,
          requestHeaders: [
            {
              header: 'User-Agent',
              operation: HeaderOperation.Set,
              value:
                'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
            },
          ],
        },
        condition: {
          urlFilter: 'https://www.example.com/*',
          // 显式空排除数组使首次页面导航（main_frame）即携带移动端 UA。
          excludedResourceTypes: [],
        },
      },
    },
  },
  {
    id: 'mobile-ua-android',
    category: RuleTemplateCategory.UserAgent,
    nameKey: 'template.mobileUaAndroid.name',
    descriptionKey: 'template.mobileUaAndroid.description',
    rule: {
      enabled: true,
      channel: RuleExecutionChannel.Dnr,
      dnr: {
        action: {
          type: DnrRuleActionType.ModifyHeaders,
          requestHeaders: [
            {
              header: 'User-Agent',
              operation: HeaderOperation.Set,
              value:
                'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
            },
          ],
        },
        condition: {
          urlFilter: 'https://www.example.com/*',
          // 显式空排除数组使首次页面导航（main_frame）即携带移动端 UA。
          excludedResourceTypes: [],
        },
      },
    },
  },
];
