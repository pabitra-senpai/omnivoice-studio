import rawLanguages from './languages.generated.json'
import type { Language } from './types'

export const LANGUAGES = rawLanguages as Language[]

const languageByCode = new Map<string, Language>()
for (const item of LANGUAGES) {
  languageByCode.set(item.code, item)
}

export interface LanguageOption {
  value: string
  label: string
  meta?: string
  description?: string
}

export function languageName(code: string | null | undefined): string {
  if (!code) return 'Language-agnostic'
  return languageByCode.get(code)?.name ?? code
}

export function isKnownLanguage(code: string): boolean {
  return languageByCode.has(code)
}

/** Options for the searchable language select (646 official languages + agnostic). */
export const LANGUAGE_SELECT_OPTIONS: LanguageOption[] = [
  {
    value: '',
    label: 'Language-agnostic',
    meta: 'auto',
    description: 'Let the model detect the language from the script',
  },
  ...LANGUAGES.map((language) => ({
    value: language.code,
    label: language.name,
    meta: language.code,
    description: language.iso ? `ISO ${language.iso}` : undefined,
  })),
]

export function languageLabelWithCode(code: string | null | undefined): string {
  if (!code) return 'Language-agnostic'
  const found = languageByCode.get(code)
  return found ? `${found.name} (${found.code})` : code
}
