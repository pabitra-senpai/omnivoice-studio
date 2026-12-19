import { describe, expect, it } from 'vitest'
import { buildBatchSample, parseBatchJsonl } from './batch'
import { MAX_BATCH_ITEMS } from './constants'
import type { PromptMeta } from './types'

const prompt: PromptMeta = {
  id: 'vp_demo',
  name: 'Demo Voice',
  language: 'en',
  ref_text: 'Reference line.',
  duration: 5,
  created_at: 1_700_000_000,
  mock: false,
  source: 'upload',
}

describe('parseBatchJsonl', () => {
  it('parses valid rows, skips blank lines and defaults mode to auto', () => {
    const raw = [
      '{"id":"a","text":"  Hello there  "}',
      '',
      '   ',
      '{"id":"b","text":"Designed line","mode":"design","instruct":"male, whisper","num_step":16}',
      '{"id":"c","text":"Cloned line","mode":"clone","prompt_id":"vp_demo","language":"bn"}',
    ].join('\r\n')
    const result = parseBatchJsonl(raw)
    expect(result.errors).toEqual([])
    expect(result.items).toHaveLength(3)
    expect(result.items[0]).toMatchObject({ id: 'a', text: 'Hello there', mode: 'auto' })
    expect(result.items[1]).toMatchObject({ id: 'b', mode: 'design', instruct: 'male, whisper', num_step: 16 })
    expect(result.items[2]).toMatchObject({ id: 'c', mode: 'clone', prompt_id: 'vp_demo', language: 'bn' })
  })

  it('reports precise 1-based line errors without dropping valid rows', () => {
    const raw = [
      '{"text":"Fine"}',
      '{bad json',
      '[]',
      '{"text":"   "}',
      '{"text":"x","mode":"karaoke"}',
      '{"text":"x","mode":"design"}',
      '{"text":"x","mode":"clone"}',
      '{"text":"x","id":42}',
    ].join('\n')
    const result = parseBatchJsonl(raw)
    expect(result.items).toHaveLength(1)
    expect(result.errors).toEqual([
      { line: 2, message: 'Not valid JSON.' },
      { line: 3, message: 'Each line must be a JSON object.' },
      { line: 4, message: 'Missing a non-empty "text" field.' },
      { line: 5, message: '"mode" must be "auto", "design" or "clone".' },
      { line: 6, message: 'Design rows need an "instruct" description.' },
      { line: 7, message: 'Clone rows need a saved "prompt_id".' },
      { line: 8, message: '"id" must be a string when provided.' },
    ])
  })

  it('rejects null and array JSON values', () => {
    const result = parseBatchJsonl('null\n"text"\n[1]')
    expect(result.items).toEqual([])
    expect(result.errors).toHaveLength(3)
    expect(result.errors.every((error) => error.message === 'Each line must be a JSON object.')).toBe(true)
  })

  it('asks for at least one row when everything is blank', () => {
    const result = parseBatchJsonl('\n  \n')
    expect(result.items).toEqual([])
    expect(result.errors).toEqual([{ line: 0, message: 'Add at least one JSONL row.' }])
  })

  it('reports a batch-level error when over the row limit', () => {
    const raw = Array.from({ length: MAX_BATCH_ITEMS + 1 }, (_, index) =>
      JSON.stringify({ text: `Line ${index + 1}` }),
    ).join('\n')
    const result = parseBatchJsonl(raw)
    expect(result.items).toHaveLength(MAX_BATCH_ITEMS + 1)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].line).toBe(0)
    expect(result.errors[0].message).toContain(`limit is ${MAX_BATCH_ITEMS}`)
  })

  it('handles an empty raw string', () => {
    expect(parseBatchJsonl('').errors).toHaveLength(1)
  })
})

describe('buildBatchSample', () => {
  it('builds a clean sample when no prompt exists', () => {
    const raw = buildBatchSample()
    const parsed = parseBatchJsonl(raw)
    expect(parsed.errors).toEqual([])
    expect(parsed.items.map((item) => item.mode)).toEqual(['auto', 'design', 'design', 'auto'])
    expect(parsed.items[0].id).toBe('welcome')
    expect(raw).toContain('নমস্কার')
  })

  it('adds a cloned row using a saved prompt and honours the mock id label', () => {
    const raw = buildBatchSample(prompt, true)
    const parsed = parseBatchJsonl(raw)
    expect(parsed.errors).toEqual([])
    expect(parsed.items).toHaveLength(4)
    expect(parsed.items.some((item) => item.mode === 'clone' && item.prompt_id === 'vp_demo')).toBe(true)
    expect(parsed.items[0].id).toBe('mock_welcome')
  })
})
