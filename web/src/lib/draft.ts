import {
  DEFAULT_DESIGN_SELECTIONS,
  DEFAULT_GENERATION_SETTINGS,
  DEFAULT_SCRIPT,
  MAX_TEXT_CHARS,
} from './constants'
import { mergeSettings } from './settings'
import type { StudioDraft, TTSMode } from './types'

export function isTTSMode(value: unknown): value is TTSMode {
  return value === 'auto' || value === 'design' || value === 'clone'
}

export function createDefaultDraft(): StudioDraft {
  return {
    mode: 'design',
    text: DEFAULT_SCRIPT,
    language: 'en',
    clonePromptId: '',
    cloneInstruct: '',
    designSelections: { ...DEFAULT_DESIGN_SELECTIONS },
    designExtra: '',
    settings: { ...DEFAULT_GENERATION_SETTINGS },
    progressive: true,
    responseFormat: 'wav',
  }
}

/** Turn a stored/partial draft into a complete, safe draft. Never throws. */
export function mergeDraft(raw: unknown): StudioDraft {
  const base = createDefaultDraft()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base
  const value = raw as Record<string, unknown>

  const selectionSource = value.designSelections
  const hasSelectionMap =
    selectionSource !== null && typeof selectionSource === 'object' && !Array.isArray(selectionSource)
  const selections: Record<string, string> = {}
  if (hasSelectionMap) {
    for (const [key, option] of Object.entries(selectionSource as Record<string, unknown>)) {
      if (typeof option === 'string' && option.trim()) selections[key] = option
    }
  }

  return {
    mode: isTTSMode(value.mode) ? value.mode : base.mode,
    text: typeof value.text === 'string' ? value.text.slice(0, MAX_TEXT_CHARS) : base.text,
    language: typeof value.language === 'string' ? value.language : base.language,
    clonePromptId: typeof value.clonePromptId === 'string' ? value.clonePromptId : base.clonePromptId,
    cloneInstruct: typeof value.cloneInstruct === 'string' ? value.cloneInstruct.slice(0, 500) : base.cloneInstruct,
    designSelections: hasSelectionMap ? selections : base.designSelections,
    designExtra: typeof value.designExtra === 'string' ? value.designExtra.slice(0, 500) : base.designExtra,
    settings: mergeSettings(value.settings),
    progressive: typeof value.progressive === 'boolean' ? value.progressive : base.progressive,
    responseFormat: typeof value.responseFormat === 'string' ? value.responseFormat : base.responseFormat,
  }
}
