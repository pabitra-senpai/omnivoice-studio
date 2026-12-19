import { MAX_TEXT_CHARS } from './constants'
import { mergeSettings } from './settings'
import type { TakeRecord, TTSMode } from './types'
import { uid } from './utils'

const VALID_FORMATS = new Set(['wav', 'pcm', 'mp3', 'flac', 'ogg'])

function isMode(value: unknown): value is TTSMode {
  return value === 'auto' || value === 'design' || value === 'clone'
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

/**
 * Validate and normalize an exported history payload (array, or {items: array}).
 * Throws a readable Error when the payload is structurally unusable.
 */
export function parseHistoryPayload(raw: unknown): TakeRecord[] {
  let rows: unknown
  if (Array.isArray(raw)) {
    rows = raw
  } else if (raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items)) {
    rows = (raw as { items: unknown[] }).items
  } else {
    throw new Error('Expected a JSON array of takes (or an object with an "items" array).')
  }

  const list = rows as unknown[]
  const records: TakeRecord[] = []
  const usedIds = new Set<string>()
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    if (!isMode(row.mode) || typeof row.text !== 'string' || !row.text.trim()) continue
    let id = typeof row.id === 'string' && row.id ? row.id.slice(0, 80) : uid('take')
    while (usedIds.has(id)) id = uid('take')
    usedIds.add(id)
    const createdAt = typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) ? row.createdAt : Date.now()
    const seconds = typeof row.seconds === 'number' && Number.isFinite(row.seconds) && row.seconds > 0 ? row.seconds : 0
    const format = typeof row.format === 'string' && VALID_FORMATS.has(row.format) ? row.format : 'wav'
    records.push({
      id,
      createdAt,
      mode: row.mode,
      text: row.text.slice(0, MAX_TEXT_CHARS),
      instruct: asString(row.instruct).slice(0, 500),
      promptId: typeof row.promptId === 'string' && row.promptId ? row.promptId : null,
      promptName: asString(row.promptName),
      language: asString(row.language),
      languageName: asString(row.languageName),
      format,
      seconds,
      mock: row.mock === true,
      progressive: row.progressive !== false,
      settings: mergeSettings(row.settings),
    })
  }
  if (records.length === 0) {
    throw new Error('No valid takes were found in that file.')
  }
  return records
}
