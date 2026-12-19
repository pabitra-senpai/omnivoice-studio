import { describe, expect, it } from 'vitest'
import {
  LANGUAGES,
  LANGUAGE_SELECT_OPTIONS,
  isKnownLanguage,
  languageLabelWithCode,
  languageName,
} from './languages'

describe('language table', () => {
  it('contains the full official roster with unique codes', () => {
    expect(LANGUAGES).toHaveLength(646)
    expect(new Set(LANGUAGES.map((language) => language.code)).size).toBe(646)
    expect(LANGUAGES.every((language) => language.code.length > 0 && language.name.length > 0)).toBe(true)
  })

  it('resolves names and labels for common and low-resource languages', () => {
    expect(languageName('en')).toBe('English')
    expect(languageName('bn')).toBe('Bengali')
    expect(languageName('zh')).toBe('Chinese')
    expect(languageName('ta')).toBe('Tamil')
    expect(languageName('')).toBe('Language-agnostic')
    expect(languageName(null)).toBe('Language-agnostic')
    expect(languageName('xx-unknown')).toBe('xx-unknown')
  })

  it('checks known codes and formats labels', () => {
    expect(isKnownLanguage('en')).toBe(true)
    expect(isKnownLanguage('bn')).toBe(true)
    expect(isKnownLanguage('')).toBe(false)
    expect(isKnownLanguage('zzz')).toBe(false)
    expect(languageLabelWithCode('en')).toBe('English (en)')
    expect(languageLabelWithCode('')).toBe('Language-agnostic')
    expect(languageLabelWithCode('zzz')).toBe('zzz')
  })

  it('prepends the agnostic option to select options', () => {
    expect(LANGUAGE_SELECT_OPTIONS).toHaveLength(647)
    expect(LANGUAGE_SELECT_OPTIONS[0]).toMatchObject({ value: '', label: 'Language-agnostic' })
    expect(LANGUAGE_SELECT_OPTIONS[1]).toMatchObject({ value: 'en', label: 'English', meta: 'en' })
    const bengali = LANGUAGE_SELECT_OPTIONS.find((option) => option.value === 'bn')
    expect(bengali?.label).toBe('Bengali')
  })
})
