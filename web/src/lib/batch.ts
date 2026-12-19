import { MAX_BATCH_ITEMS } from './constants'
import type { BatchItem, PromptMeta } from './types'

export interface BatchParseError {
  line: number
  message: string
}

export interface BatchParseResult {
  items: BatchItem[]
  errors: BatchParseError[]
}

/**
 * Parse JSONL for POST /tts/batch.
 * Empty lines are skipped; every reported error carries its 1-based line number.
 */
export function parseBatchJsonl(raw: string): BatchParseResult {
  const items: BatchItem[] = []
  const errors: BatchParseError[] = []
  const lines = (raw || '').split(/\r?\n/)

  lines.forEach((line, index) => {
    const lineNumber = index + 1
    const trimmed = line.trim()
    if (!trimmed) return
    let value: unknown
    try {
      value = JSON.parse(trimmed)
    } catch {
      errors.push({ line: lineNumber, message: 'Not valid JSON.' })
      return
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      errors.push({ line: lineNumber, message: 'Each line must be a JSON object.' })
      return
    }
    const row = value as Record<string, unknown>
    if (typeof row.text !== 'string' || !row.text.trim()) {
      errors.push({ line: lineNumber, message: 'Missing a non-empty "text" field.' })
      return
    }
    const mode = row.mode === undefined ? 'auto' : row.mode
    if (mode !== 'auto' && mode !== 'design' && mode !== 'clone') {
      errors.push({ line: lineNumber, message: '"mode" must be "auto", "design" or "clone".' })
      return
    }
    if (mode === 'design' && !(typeof row.instruct === 'string' && row.instruct.trim())) {
      errors.push({ line: lineNumber, message: 'Design rows need an "instruct" description.' })
      return
    }
    if (mode === 'clone' && !(typeof row.prompt_id === 'string' && row.prompt_id.trim())) {
      errors.push({ line: lineNumber, message: 'Clone rows need a saved "prompt_id".' })
      return
    }
    if (row.id !== undefined && typeof row.id !== 'string') {
      errors.push({ line: lineNumber, message: '"id" must be a string when provided.' })
      return
    }
    items.push({ ...row, text: row.text.trim(), mode } as BatchItem)
  })

  if (items.length > MAX_BATCH_ITEMS) {
    errors.push({
      line: 0,
      message: `This batch has ${items.length} rows; the limit is ${MAX_BATCH_ITEMS} per request. Split it into smaller runs.`,
    })
  }
  if (items.length === 0 && errors.length === 0) {
    errors.push({ line: 0, message: 'Add at least one JSONL row.' })
  }
  return { items, errors }
}

/** Editable starting point that always parses cleanly. */
export function buildBatchSample(prompt?: PromptMeta, mock = false): string {
  const rows: BatchItem[] = [
    {
      id: 'welcome',
      text: 'Welcome to OmniVoice Studio. One model, every voice.',
      mode: 'auto',
      language: 'en',
    },
    {
      id: 'designed_host',
      text: 'You are listening to a designed voice, shaped entirely by attributes.',
      mode: 'design',
      instruct: 'female, young adult, british accent',
      language: 'en',
      num_step: 24,
    },
  ]
  if (prompt) {
    rows.push({
      id: 'cloned_line',
      text: 'This line borrows the timbre of my saved reference clip.',
      mode: 'clone',
      prompt_id: prompt.id,
      language: prompt.language || 'en',
    })
  } else {
    rows.push({
      id: 'whispered_line',
      text: '[sigh] Keep this one soft, like a secret.',
      mode: 'design',
      instruct: 'male, young adult, whisper',
      language: 'en',
    })
  }
  rows.push({
    id: 'bengali_line',
    text: 'নমস্কার! এটি ওমনিভয়েস স্টুডিও, এক মডেল, সব কণ্ঠ।',
    mode: 'auto',
    language: 'bn',
  })
  if (mock) {
    rows[0].id = 'mock_welcome'
  }
  return rows.map((row) => JSON.stringify(row)).join('\n')
}
