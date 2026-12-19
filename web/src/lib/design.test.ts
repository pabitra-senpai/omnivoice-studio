import { describe, expect, it } from 'vitest'
import {
  NONVERBAL_TAGS,
  composeInstruct,
  designCategories,
  nonverbalTags,
} from './design'
import type { DesignOptions } from './types'

describe('design helpers', () => {
  it('falls back to the full default attribute set offline', () => {
    const categories = designCategories(null)
    expect(categories.map((category) => category.key)).toEqual([
      'gender',
      'age',
      'pitch',
      'style',
      'accent',
      'dialect',
    ])
    const counts = Object.fromEntries(categories.map((category) => [category.key, category.options.length]))
    expect(counts).toEqual({ gender: 2, age: 5, pitch: 5, style: 1, accent: 10, dialect: 12 })
    expect(NONVERBAL_TAGS).toHaveLength(13)
    expect(NONVERBAL_TAGS).toContain('[laughter]')
    expect(NONVERBAL_TAGS).toContain('[dissatisfaction-hnn]')
  })

  it('prefers server-provided categories and tags when present', () => {
    const options: DesignOptions = {
      categories: [
        {
          key: 'gender',
          label: 'Gender',
          hint: 'h',
          options: [{ value: 'androgynous', label: 'Androgynous' }],
        },
      ],
      nonverbal_tags: ['[custom-tag]'],
      defaults: {},
    }
    expect(designCategories(options)).toHaveLength(1)
    expect(designCategories(options)[0].options[0].value).toBe('androgynous')
    expect(nonverbalTags(options)).toEqual(['[custom-tag]'])
    expect(designCategories({ ...options, categories: [] })).toHaveLength(6)
    expect(nonverbalTags({ ...options, nonverbal_tags: [] })).toHaveLength(13)
    expect(nonverbalTags(undefined)).toBe(NONVERBAL_TAGS)
  })

  it('composes instructions in category order with deduplication', () => {
    const composed = composeInstruct(
      {
        accent: 'british accent',
        gender: 'female',
        age: 'young adult',
        pitch: 'moderate pitch',
      },
      'warm and close-mic',
    )
    expect(composed).toBe('female, young adult, moderate pitch, british accent, warm and close-mic')
  })

  it('ignores empty selections and case-insensitive duplicates', () => {
    expect(
      composeInstruct({
        gender: 'female',
        age: '   ',
        pitch: 'Female',
        unknown: 'soft',
      }),
    ).toBe('female, soft')
    expect(composeInstruct({})).toBe('')
  })

  it('appends unknown future keys after known categories', () => {
    const composed = composeInstruct(
      { gender: 'male', custom_future: 'laid-back', style: 'whisper' },
      '',
    )
    expect(composed).toBe('male, whisper, laid-back')
  })

  it('keeps every accent and dialect option inside the instruction budget', () => {
    const categories = designCategories(null)
    for (const category of categories) {
      for (const option of category.options) {
        expect(option.value.trim().length).toBeGreaterThan(0)
        expect(composeInstruct({ [category.key]: option.value }).length).toBeLessThanOrEqual(500)
      }
    }
  })
})
