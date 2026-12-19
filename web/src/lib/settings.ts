import { DEFAULT_GENERATION_SETTINGS, SEED_UI_MAX } from './constants'
import type { GenerationSettings } from './types'
import { clamp } from './utils'

type MutableSettings = { -readonly [K in keyof GenerationSettings]: GenerationSettings[K] }

/** Merge unknown stored/imported settings with OmniVoice defaults, clamped to UI ranges. */
export function mergeSettings(raw: unknown): GenerationSettings {
  const out: MutableSettings = { ...DEFAULT_GENERATION_SETTINGS }
  if (!raw || typeof raw !== 'object') return out
  const value = raw as Record<string, unknown>

  const number = (key: keyof GenerationSettings, min: number, max: number, integer = false): number => {
    const candidate = value[key]
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
      return DEFAULT_GENERATION_SETTINGS[key] as number
    }
    const clamped = clamp(candidate, min, max)
    return integer ? Math.round(clamped) : clamped
  }
  const boolean = (key: keyof GenerationSettings): boolean => {
    const candidate = value[key]
    return typeof candidate === 'boolean' ? candidate : (DEFAULT_GENERATION_SETTINGS[key] as boolean)
  }
  const optional = (key: 'speed' | 'duration' | 'seed', min: number, max: number, integer = false): number | null => {
    const candidate = value[key]
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) return null
    const clamped = clamp(candidate, min, max)
    return integer ? Math.round(clamped) : clamped
  }

  out.normalize_text = boolean('normalize_text')
  out.num_step = number('num_step', 4, 128, true)
  out.guidance_scale = number('guidance_scale', 0, 10)
  out.t_shift = number('t_shift', 0.01, 1)
  out.layer_penalty_factor = number('layer_penalty_factor', 0, 20)
  out.position_temperature = number('position_temperature', 0.1, 20)
  out.class_temperature = number('class_temperature', 0, 2)
  out.denoise = boolean('denoise')
  out.preprocess_prompt = boolean('preprocess_prompt')
  out.postprocess_output = boolean('postprocess_output')
  out.audio_chunk_duration = number('audio_chunk_duration', 2, 120)
  out.audio_chunk_threshold = number('audio_chunk_threshold', 1, 600)
  out.pad_duration = number('pad_duration', 0, 2)
  out.fade_duration = number('fade_duration', 0, 2)
  out.speed = optional('speed', 0.5, 2)
  out.duration = optional('duration', 0.5, 300)
  out.seed = optional('seed', 0, SEED_UI_MAX, true)
  return out
}
