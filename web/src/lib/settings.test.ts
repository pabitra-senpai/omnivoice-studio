import { describe, expect, it } from 'vitest'
import { DEFAULT_GENERATION_SETTINGS, SEED_UI_MAX } from './constants'
import { mergeSettings } from './settings'

describe('mergeSettings', () => {
  it('returns a full default copy for non-objects', () => {
    for (const input of [null, undefined, 42, 'x', [], true]) {
      expect(mergeSettings(input)).toEqual(DEFAULT_GENERATION_SETTINGS)
    }
    const merged = mergeSettings(null)
    expect(merged).not.toBe(DEFAULT_GENERATION_SETTINGS)
  })

  it('keeps valid values and clamps every numeric range', () => {
    const merged = mergeSettings({
      num_step: 999.7,
      guidance_scale: -4,
      t_shift: 5,
      layer_penalty_factor: 44,
      position_temperature: 0,
      class_temperature: 9,
      audio_chunk_duration: 0.2,
      audio_chunk_threshold: 9999,
      pad_duration: -0.5,
      fade_duration: 3,
    })
    expect(merged.num_step).toBe(128)
    expect(merged.guidance_scale).toBe(0)
    expect(merged.t_shift).toBe(1)
    expect(merged.layer_penalty_factor).toBe(20)
    expect(merged.position_temperature).toBe(0.1)
    expect(merged.class_temperature).toBe(2)
    expect(merged.audio_chunk_duration).toBe(2)
    expect(merged.audio_chunk_threshold).toBe(600)
    expect(merged.pad_duration).toBe(0)
    expect(merged.fade_duration).toBe(2)
  })

  it('rounds integer settings and optional numeric fields', () => {
    const merged = mergeSettings({
      num_step: 16.6,
      speed: 5,
      duration: 0.01,
      seed: 12.4,
    })
    expect(merged.num_step).toBe(17)
    expect(merged.speed).toBe(2)
    expect(merged.duration).toBe(0.5)
    expect(merged.seed).toBe(12)
  })

  it('treats non-finite or mistyped values as defaults', () => {
    const merged = mergeSettings({
      num_step: '32',
      guidance_scale: Number.NaN,
      t_shift: Number.POSITIVE_INFINITY,
      denoise: 'yes',
      normalize_text: 1,
      preprocess_prompt: false,
      postprocess_output: false,
      speed: 'fast',
      duration: Number.NaN,
      seed: null,
    })
    expect(merged.num_step).toBe(32)
    expect(merged.guidance_scale).toBe(2.0)
    expect(merged.t_shift).toBe(0.1)
    expect(merged.denoise).toBe(true)
    expect(merged.normalize_text).toBe(false)
    expect(merged.preprocess_prompt).toBe(false)
    expect(merged.postprocess_output).toBe(false)
    expect(merged.speed).toBeNull()
    expect(merged.duration).toBeNull()
    expect(merged.seed).toBeNull()
  })

  it('clamps optional seed to the UI-safe integer range', () => {
    expect(mergeSettings({ seed: -5 }).seed).toBe(0)
    expect(mergeSettings({ seed: SEED_UI_MAX + 1000 }).seed).toBe(SEED_UI_MAX)
    expect(mergeSettings({ seed: 123456789 }).seed).toBe(123456789)
  })
})
