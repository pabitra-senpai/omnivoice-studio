import { describe, expect, it } from 'vitest'
import { DEFAULT_DESIGN_SELECTIONS, DEFAULT_GENERATION_SETTINGS, MAX_TEXT_CHARS } from './constants'
import { createDefaultDraft, isTTSMode, mergeDraft } from './draft'

describe('draft helpers', () => {
  it('recognises valid modes only', () => {
    expect(isTTSMode('auto')).toBe(true)
    expect(isTTSMode('design')).toBe(true)
    expect(isTTSMode('clone')).toBe(true)
    expect(isTTSMode('other')).toBe(false)
    expect(isTTSMode(null)).toBe(false)
  })

  it('creates a complete default draft with progressive streaming on', () => {
    const draft = createDefaultDraft()
    expect(draft.mode).toBe('design')
    expect(draft.language).toBe('en')
    expect(draft.progressive).toBe(true)
    expect(draft.responseFormat).toBe('wav')
    expect(draft.designSelections).toEqual(DEFAULT_DESIGN_SELECTIONS)
    expect(draft.settings).toEqual(DEFAULT_GENERATION_SETTINGS)
    expect(draft.settings).not.toBe(DEFAULT_GENERATION_SETTINGS)
  })

  it('never throws on corrupt stored values', () => {
    for (const raw of [null, undefined, 'str', 7, []]) {
      expect(mergeDraft(raw)).toEqual(createDefaultDraft())
    }
  })

  it('restores valid fields and truncates over-long text', () => {
    const merged = mergeDraft({
      mode: 'clone',
      text: 'x'.repeat(MAX_TEXT_CHARS + 50),
      language: 'bn',
      clonePromptId: 'p_123',
      cloneInstruct: 'warm',
      designSelections: { gender: 'male', accent: '   ', invalid: 4 },
      designExtra: 'softly',
      progressive: false,
      responseFormat: 'mp3',
      settings: { num_step: 16, guidance_scale: 1.5, seed: 42, speed: 1.2 },
    })
    expect(merged.mode).toBe('clone')
    expect(merged.text).toHaveLength(MAX_TEXT_CHARS)
    expect(merged.language).toBe('bn')
    expect(merged.clonePromptId).toBe('p_123')
    expect(merged.cloneInstruct).toBe('warm')
    expect(merged.designSelections).toEqual({ gender: 'male' })
    expect(merged.designExtra).toBe('softly')
    expect(merged.progressive).toBe(false)
    expect(merged.responseFormat).toBe('mp3')
    expect(merged.settings.num_step).toBe(16)
    expect(merged.settings.guidance_scale).toBe(1.5)
    expect(merged.settings.seed).toBe(42)
    expect(merged.settings.speed).toBe(1.2)
    // Untouched settings still merge to OmniVoice defaults.
    expect(merged.settings.denoise).toBe(true)
    expect(merged.settings.postprocess_output).toBe(true)
  })

  it('keeps an explicitly empty design selection map', () => {
    const merged = mergeDraft({ designSelections: {} })
    expect(merged.designSelections).toEqual({})
  })

  it('falls back field-by-field when individual values have the wrong type', () => {
    const merged = mergeDraft({
      mode: 'nope',
      text: 123,
      language: null,
      clonePromptId: 9,
      cloneInstruct: ['x'],
      designSelections: ['male'],
      designExtra: null,
      progressive: 'yes',
      responseFormat: 5,
      settings: 'bad',
    })
    expect(merged).toEqual(createDefaultDraft())
  })
})
