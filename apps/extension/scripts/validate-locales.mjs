import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 扩展根目录绝对路径。 */
const extensionDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** 应用文案 JSON 所在目录。 */
const localeDirectory = path.join(extensionDirectory, 'locales');
/** Chrome 扩展 manifest `_locales` 所在目录。 */
const manifestLocaleDirectory = path.join(extensionDirectory, 'public', '_locales');
/** 单源语言元数据配置文件路径。 */
const localeMetadataPath = path.join(extensionDirectory, 'utils', 'locale-metadata.json');

/**
 * 将嵌套翻译对象展开为以点分隔的 key-value Map。
 * @param {unknown} value 当前节点
 * @param {string[]} segments 当前 key 路径
 * @param {Map<string, string>} result 收集结果
 * @returns {Map<string, string>} 展开后的翻译项
 */
function flattenMessages(value, segments = [], result = new Map()) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`Locale node "${segments.join('.')}" must be an object.`);
  }
  for (const [key, child] of Object.entries(value)) {
    /** 当前子节点对应的路径片段。 */
    const childSegments = [...segments, key];
    if (typeof child === 'string') {
      result.set(childSegments.join('.'), child);
      continue;
    }
    flattenMessages(child, childSegments, result);
  }
  return result;
}

/**
 * 提取并排序字符串中的 i18next 插值变量。
 * @param {string} message 翻译文案
 * @returns {string[]} 插值变量列表
 */
function getInterpolationTokens(message) {
  return [...message.matchAll(/\{\{\s*([^},\s]+)[^}]*\}\}/g)]
    .map((match) => match[1])
    .sort();
}

/**
 * 提取并排序字符串中的 HTML 开始/结束标签，避免翻译破坏富文本结构。
 * @param {string} message 翻译文案
 * @returns {string[]} HTML 标签列表
 */
function getHtmlTags(message) {
  return [...message.matchAll(/<\/?([a-z][\w-]*)\b[^>]*>/gi)]
    .map((match) => (match[0].startsWith('</') ? `/${match[1]}` : match[1]))
    .sort();
}

/**
 * 读取 JSON 文件并返回解析结果。
 * @param {string} filePath JSON 文件路径
 * @returns {Promise<unknown>} JSON 内容
 */
async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

/** 校验失败信息列表。 */
const errors = [];
/** 从共享元数据文件加载的语言清单。 */
const localeMetadata = await readJson(localeMetadataPath);
if (!Array.isArray(localeMetadata) || localeMetadata.length === 0) {
  throw new TypeError('locale-metadata.json must be a non-empty array.');
}

/** 应用语言代码与 Chrome 扩展 `_locales` 目录名的映射。 */
const LOCALE_DIRECTORY_NAMES = {};
for (const entry of localeMetadata) {
  if (
    !entry ||
    typeof entry !== 'object' ||
    typeof entry.code !== 'string' ||
    entry.code.trim() === '' ||
    typeof entry.displayName !== 'string' ||
    entry.displayName.trim() === '' ||
    typeof entry.manifestDir !== 'string' ||
    entry.manifestDir.trim() === ''
  ) {
    errors.push(`Invalid locale metadata entry: ${JSON.stringify(entry)}`);
    continue;
  }
  if (entry.code in LOCALE_DIRECTORY_NAMES) {
    errors.push(`Duplicate locale code in locale-metadata.json: "${entry.code}"`);
    continue;
  }
  LOCALE_DIRECTORY_NAMES[entry.code] = entry.manifestDir;
}

/** 英文基准文案展平映射。 */
const referenceMessages = flattenMessages(await readJson(path.join(localeDirectory, 'en.json')));
/** 基准文案键列表。 */
const expectedKeys = [...referenceMessages.keys()].sort();

for (const locale of Object.keys(LOCALE_DIRECTORY_NAMES)) {
  /** 当前语言展平后的文案映射。 */
  const messages = flattenMessages(await readJson(path.join(localeDirectory, `${locale}.json`)));
  /** 当前语言的全部键。 */
  const keys = [...messages.keys()].sort();
  /** 缺失的翻译键。 */
  const missingKeys = expectedKeys.filter((key) => !messages.has(key));
  /** 多余的翻译键。 */
  const extraKeys = keys.filter((key) => !referenceMessages.has(key));
  if (missingKeys.length > 0) errors.push(`${locale}: missing keys: ${missingKeys.join(', ')}`);
  if (extraKeys.length > 0) errors.push(`${locale}: extra keys: ${extraKeys.join(', ')}`);

  for (const key of expectedKeys) {
    /** 英文基准文案。 */
    const reference = referenceMessages.get(key);
    /** 当前语言文案。 */
    const message = messages.get(key);
    if (typeof message !== 'string' || message.trim() === '') {
      errors.push(`${locale}: "${key}" must be a non-empty string`);
      continue;
    }
    /** 基准插值变量列表。 */
    const expectedTokens = getInterpolationTokens(reference);
    /** 当前语言插值变量列表。 */
    const actualTokens = getInterpolationTokens(message);
    if (expectedTokens.join() !== actualTokens.join()) {
      errors.push(`${locale}: "${key}" interpolation tokens differ (${actualTokens.join(', ')})`);
    }
    /** 基准 HTML 标签列表。 */
    const expectedTags = getHtmlTags(reference);
    /** 当前语言 HTML 标签列表。 */
    const actualTags = getHtmlTags(message);
    if (expectedTags.join() !== actualTags.join()) {
      errors.push(`${locale}: "${key}" HTML tags differ (${actualTags.join(', ')})`);
    }
  }
}

/** locales 目录中实际存在的语言文件列表。 */
const localeFiles = (await readdir(localeDirectory))
  .filter((fileName) => fileName.endsWith('.json'))
  .map((fileName) => fileName.slice(0, -'.json'.length))
  .sort();
/** 元数据中注册的语言代码列表。 */
const registeredLocales = Object.keys(LOCALE_DIRECTORY_NAMES).sort();
if (localeFiles.join() !== registeredLocales.join()) {
  errors.push(`Locale files and registered locales differ (${localeFiles.join(', ')})`);
}

/** 英文基准 manifest 文案。 */
const referenceManifestMessages = await readJson(
  path.join(manifestLocaleDirectory, LOCALE_DIRECTORY_NAMES.en, 'messages.json'),
);
/** 基准 manifest 文案键列表。 */
const expectedManifestKeys = Object.keys(referenceManifestMessages).sort();
for (const [locale, directoryName] of Object.entries(LOCALE_DIRECTORY_NAMES)) {
  /** 当前语言的 manifest 文案。 */
  const messages = await readJson(path.join(manifestLocaleDirectory, directoryName, 'messages.json'));
  /** 当前语言 manifest 文案键列表。 */
  const keys = Object.keys(messages).sort();
  if (keys.join() !== expectedManifestKeys.join()) {
    errors.push(`${locale}: manifest message keys differ (${keys.join(', ')})`);
  }
  for (const key of expectedManifestKeys) {
    if (typeof messages[key]?.message !== 'string' || messages[key].message.trim() === '') {
      errors.push(`${locale}: manifest message "${key}" must be a non-empty string`);
    }
  }
}

if (errors.length > 0) {
  console.error(errors.map((error) => `- ${error}`).join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Validated ${registeredLocales.length} application and manifest locales.`);
}
