import { describe, expect, it } from 'vitest'
import { MAX_TEXT_CHARS } from './constants'
import { parseHistoryPayload } from './history'

describe('parseHistoryPayload', () => {
  const valid = {
    id: 'take_1',
    createdAt: 1_700_000_000_000,
    mode: 'design',
    text: 'Hello world',
    instruct: 'female, young adult',
    promptId: null,
    promptName: '',
    language: 'en',
    languageName: 'English',
    format: 'mp3',
    seconds: 2.4,
    mock: false,
    progressive: false,
    settings: { num_step: 16, guidance_scale: 1.5, seed: 7 },
  }

  it('accepts both a raw array and an exported wrapper object', () => {
    const fromArray = parseHistoryPayload([valid])
    const fromWrapper = parseHistoryPayload({ format: 'omnivoice-studio-takes', version: 1, items: [valid] })
    expect(fromArray).toHaveLength(1)
    expect(fromWrapper).toHaveLength(1)
    expect(fromArray[0].text).toBe('Hello world')
    expect(fromWrapper[0].mode).toBe('design')
    expect(fromWrapper[0].settings.num_step).toBe(16)
    expect(fromWrapper[0].settings.denoise).toBe(true)
    expect(fromArray[0].createdAt).toBe(1_700_000_000_000)
    expect(fromArray[0].seconds).toBe(2.4)
    expect(fromArray[0].format).toBe('mp3')
    expect(fromArray[0].progressive).toBe(false)
  })

  it('rejects payloads without a usable array', () => {
    expect(() => parseHistoryPayload(null)).toThrow(/JSON array/)
    expect(() => parseHistoryPayload('text')).toThrow(/JSON array/)
    expect(() => parseHistoryPayload({ items: 'nope' })).toThrow(/JSON array/)
    expect(() => parseHistoryPayload([])).toThrow(/No valid takes/)
    expect(() => parseHistoryPayload([{ mode: 'auto' }])).toThrow(/No valid takes/)
  })

  it('skips entries with missing modes or text without failing the batch', () => {
    const records = parseHistoryPayload([
      null,
      'text',
      { mode: 'unknown', text: 'nope' },
      { mode: 'auto', text: '   ' },
      { mode: 'auto', text: 'Kept one' },
    ])
    expect(records).toHaveLength(1)
    expect(records[0].text).toBe('Kept one')
    expect(records[0].mode).toBe('auto')
  })

  it('normalizes defaults for optional fields', () => {
    const [record] = parseHistoryPayload([{ mode: 'auto', text: 'Minimal take' }])
    expect(record.id).toMatch(/^take_/)
    expect(record.createdAt).toBeGreaterThan(0)
    expect(record.format).toBe('wav')
    expect(record.seconds).toBe(0)
    expect(record.progressive).toBe(true)
    expect(record.mock).toBe(false)
    expect(record.promptId).toBeNull()
    expect(record.instruct).toBe('')
    expect(record.language).toBe('')
    expect(record.languageName).toBe('')
    expect(record.promptName).toBe('')
    expect(record.settings.num_step).toBe(32)
  })

  it('caps text, keeps safe formats and defaults bad numbers', () => {
    const [record] = parseHistoryPayload([
      {
        mode: 'clone',
        text: 'a'.repeat(MAX_TEXT_CHARS + 200),
        format: 'exe',
        seconds: -3,
        createdAt: 'yesterday',
        progressive: 'no',
        mock: 1,
        instruct: 'i'.repeat(700),
        promptId: 42,
        settings: { guidance_scale: -100 },
      },
    ])
    expect(record.text).toHaveLength(MAX_TEXT_CHARS)
    expect(record.format).toBe('wav')
    expect(record.seconds).toBe(0)
    expect(record.createdAt).toBeGreaterThan(0)
    expect(record.progressive).toBe(true)
    expect(record.mock).toBe(false)
    expect(record.instruct).toHaveLength(500)
    expect(record.promptId).toBeNull()
    expect(record.settings.guidance_scale).toBe(0)
  })

  it('deduplicates repeated ids so React keys stay unique', () => {
    const records = parseHistoryPayload([
      { id: 'same', mode: 'auto', text: 'First' },
      { id: 'same', mode: 'auto', text: 'Second' },
    ])
    expect(records).toHaveLength(2)
    expect(records[0].id).toBe('same')
    expect(records[1].id).not.toBe('same')
  })
})
