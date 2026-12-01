import { app } from 'electron'

import { application } from '@application'
import type { LanguageVarious } from '@shared/data/preference/preferenceTypes'
import { defaultLanguage } from '@shared/utils/languages'

type Catalog = Record<string, string>

// `require` rather than `import`: the bundler wraps each catalog in a lazy factory, so only the
// languages `t()` actually resolves are materialized instead of all fourteen at boot.
const catalogs: Record<string, () => Catalog> = {
  'en-US': () => require('./locales/en-us.json'),
  'zh-CN': () => require('./locales/zh-cn.json'),
  'zh-TW': () => require('./locales/zh-tw.json'),
  'ja-JP': () => require('./locales/ja-jp.json'),
  'ru-RU': () => require('./locales/ru-ru.json'),
  'de-DE': () => require('./locales/de-de.json'),
  'el-GR': () => require('./locales/el-gr.json'),
  'es-ES': () => require('./locales/es-es.json'),
  'fr-FR': () => require('./locales/fr-fr.json'),
  'pt-PT': () => require('./locales/pt-pt.json'),
  'ro-RO': () => require('./locales/ro-ro.json'),
  'th-TH': () => require('./locales/th-th.json'),
  'vi-VN': () => require('./locales/vi-vn.json'),
  'tr-TR': () => require('./locales/tr-tr.json')
}

/** Every language main carries a catalog for — the source of truth other modules should key off of. */
export const SUPPORTED_LANGUAGES = Object.keys(catalogs) as LanguageVarious[]

export const resolveSystemLanguage = (locale: string): LanguageVarious => {
  const normalizedLocale = locale.toLowerCase()
  const exactMatch = SUPPORTED_LANGUAGES.find((supported) => supported.toLowerCase() === normalizedLocale)
  if (exactMatch) return exactMatch

  const language = normalizedLocale.split('-')[0]
  if (language === 'zh') {
    try {
      return new Intl.Locale(locale).maximize().script === 'Hant' ? 'zh-TW' : 'zh-CN'
    } catch {
      return 'zh-CN'
    }
  }
  return SUPPORTED_LANGUAGES.find((supported) => supported.toLowerCase().split('-')[0] === language) ?? defaultLanguage
}

export const getAppLanguage = (): LanguageVarious => {
  const language = application.get('PreferenceService').get('app.language')
  const appLocale = app.getLocale()

  if (language) {
    return language
  }

  return resolveSystemLanguage(appLocale)
}

/**
 * Get translation by key (e.g., 'dialog.save_file')
 * This is a simplified version for main process, similar to i18next's t() function.
 *
 * Catalogs are flat, so the dotted key is looked up literally — there is no path walk.
 *
 * Resolution order: `language` (defaults to the current app language), then the
 * en-US catalog, then the key itself. Supports i18next-style `{{var}}`
 * interpolation: pass `params` and any `{{name}}` placeholder in the resolved
 * string is replaced with `params.name`. Placeholders without a matching param
 * are left intact.
 *
 * The optional `language` override lets a caller resolve a string in a language
 * other than the app's current one — e.g. the API gateway's OpenAPI docs render
 * one translation per requested language, independent of `app.language`.
 */
export const t = (key: string, params?: Record<string, string | number>, language?: LanguageVarious): string => {
  const resolve = (translation: Record<string, string>): string | undefined => {
    const result = translation[key]
    return typeof result === 'string' && !result.startsWith('[to be translated]') ? result : undefined
  }

  const value = resolve(catalogs[language ?? getAppLanguage()]()) ?? resolve(catalogs[defaultLanguage]())
  if (value === undefined) {
    return key
  }
  if (!params) {
    return value
  }
  return value.replace(/\{\{\s*(\w+)\s*\}\}/g, (match: string, name: string) =>
    name in params ? String(params[name]) : match
  )
}
