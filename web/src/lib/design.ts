import type { DesignCategory, DesignOptions } from './types'

export const NONVERBAL_TAGS: string[] = [
  '[laughter]',
  '[sigh]',
  '[confirmation-en]',
  '[question-en]',
  '[question-ah]',
  '[question-oh]',
  '[question-ei]',
  '[question-yi]',
  '[surprise-ah]',
  '[surprise-oh]',
  '[surprise-wa]',
  '[surprise-yo]',
  '[dissatisfaction-hnn]',
]

/** Mirrors backend/config.py so the builder works offline and before /design-options loads. */
export const DEFAULT_DESIGN_CATEGORIES: DesignCategory[] = [
  {
    key: 'gender',
    label: 'Gender',
    hint: 'Speaker gender',
    options: [
      { value: 'male', label: 'Male', zh: '男' },
      { value: 'female', label: 'Female', zh: '女' },
    ],
  },
  {
    key: 'age',
    label: 'Age',
    hint: 'Perceived age',
    options: [
      { value: 'child', label: 'Child', zh: '儿童' },
      { value: 'teenager', label: 'Teenager', zh: '少年' },
      { value: 'young adult', label: 'Young adult', zh: '青年' },
      { value: 'middle-aged', label: 'Middle-aged', zh: '中年' },
      { value: 'elderly', label: 'Elderly', zh: '老年' },
    ],
  },
  {
    key: 'pitch',
    label: 'Pitch',
    hint: 'Voice register',
    options: [
      { value: 'very low pitch', label: 'Very low', zh: '极低音' },
      { value: 'low pitch', label: 'Low', zh: '低音' },
      { value: 'moderate pitch', label: 'Moderate', zh: '中音' },
      { value: 'high pitch', label: 'High', zh: '高音' },
      { value: 'very high pitch', label: 'Very high', zh: '极高音' },
    ],
  },
  {
    key: 'style',
    label: 'Delivery',
    hint: 'Vocal texture',
    options: [{ value: 'whisper', label: 'Whisper', zh: '耳语' }],
  },
  {
    key: 'accent',
    label: 'English accent',
    hint: 'Applies to English speech',
    options: [
      { value: 'american accent', label: 'American', zh: '美式口音' },
      { value: 'british accent', label: 'British', zh: '英式口音' },
      { value: 'australian accent', label: 'Australian', zh: '澳式口音' },
      { value: 'canadian accent', label: 'Canadian', zh: '加拿大口音' },
      { value: 'indian accent', label: 'Indian', zh: '印度口音' },
      { value: 'chinese accent', label: 'Chinese', zh: '中国口音' },
      { value: 'korean accent', label: 'Korean', zh: '韩国口音' },
      { value: 'japanese accent', label: 'Japanese', zh: '日本口音' },
      { value: 'portuguese accent', label: 'Portuguese', zh: '葡萄牙口音' },
      { value: 'russian accent', label: 'Russian', zh: '俄罗斯口音' },
    ],
  },
  {
    key: 'dialect',
    label: 'Chinese dialect',
    hint: 'Applies to Chinese speech',
    options: [
      { value: '河南话', label: 'Henan dialect', zh: '河南话' },
      { value: '陕西话', label: 'Shaanxi dialect', zh: '陕西话' },
      { value: '四川话', label: 'Sichuan dialect', zh: '四川话' },
      { value: '贵州话', label: 'Guizhou dialect', zh: '贵州话' },
      { value: '云南话', label: 'Yunnan dialect', zh: '云南话' },
      { value: '桂林话', label: 'Guilin dialect', zh: '桂林话' },
      { value: '济南话', label: 'Jinan dialect', zh: '济南话' },
      { value: '石家庄话', label: 'Shijiazhuang dialect', zh: '石家庄话' },
      { value: '甘肃话', label: 'Gansu dialect', zh: '甘肃话' },
      { value: '宁夏话', label: 'Ningxia dialect', zh: '宁夏话' },
      { value: '青岛话', label: 'Qingdao dialect', zh: '青岛话' },
      { value: '东北话', label: 'Northeastern Mandarin', zh: '东北话' },
    ],
  },
]

export const DESIGN_PRESETS: Array<{
  id: string
  label: string
  description: string
  selections: Record<string, string>
}> = [
  {
    id: 'signal-host',
    label: 'Signal host',
    description: 'Bright British female host',
    selections: { gender: 'female', age: 'young adult', pitch: 'moderate pitch', accent: 'british accent' },
  },
  {
    id: 'night-radio',
    label: 'Night radio',
    description: 'Low, unhurried American male',
    selections: { gender: 'male', age: 'middle-aged', pitch: 'low pitch', accent: 'american accent' },
  },
  {
    id: 'bedtime-whisper',
    label: 'Bedtime whisper',
    description: 'Soft whispered storyteller',
    selections: { gender: 'female', age: 'young adult', style: 'whisper' },
  },
  {
    id: 'chengdu-teller',
    label: 'Chengdu teller',
    description: 'Middle-aged Sichuan dialect',
    selections: { gender: 'male', age: 'middle-aged', dialect: '四川话' },
  },
  {
    id: 'curious-kid',
    label: 'Curious kid',
    description: 'High, playful child voice',
    selections: { gender: 'female', age: 'child', pitch: 'high pitch', accent: 'american accent' },
  },
]

export function designCategories(options: DesignOptions | null | undefined): DesignCategory[] {
  if (options && Array.isArray(options.categories) && options.categories.length > 0) {
    return options.categories
  }
  return DEFAULT_DESIGN_CATEGORIES
}

export function nonverbalTags(options: DesignOptions | null | undefined): string[] {
  if (options && Array.isArray(options.nonverbal_tags) && options.nonverbal_tags.length > 0) {
    return options.nonverbal_tags
  }
  return NONVERBAL_TAGS
}

/** Attributes must follow category order and combine freely across categories. */
export function composeInstruct(
  selections: Record<string, string>,
  extra = '',
  categories: DesignCategory[] = DEFAULT_DESIGN_CATEGORIES,
): string {
  const parts: string[] = []
  const seen = new Set<string>()
  const push = (raw: string) => {
    const value = raw.trim()
    if (!value) return
    const key = value.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    parts.push(value)
  }
  for (const category of categories) {
    const selected = selections[category.key]
    if (selected) push(selected)
  }
  // Unknown keys from a future backend are still kept, in insertion order.
  const known = new Set(categories.map((category) => category.key))
  for (const [key, value] of Object.entries(selections)) {
    if (!known.has(key) && value) push(value)
  }
  push(extra)
  return parts.join(', ')
}
