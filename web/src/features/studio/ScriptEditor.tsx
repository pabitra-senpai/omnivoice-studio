import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../components/Icon'
import { Select } from '../../components/Select'
import { Toggle } from '../../components/Toggle'
import { describeApiError } from '../../lib/api'
import type { ApiClient } from '../../lib/api'
import { MAX_TEXT_CHARS } from '../../lib/constants'
import { LANGUAGE_SELECT_OPTIONS } from '../../lib/languages'
import type { NormalizeResponse, StageError, ToastKind } from '../../lib/types'
import { cn } from '../../lib/utils'

export interface ScriptEditorProps {
  api: ApiClient | null
  connected: boolean
  text: string
  onTextChange: (next: string) => void
  language: string
  onLanguageChange: (next: string) => void
  normalize: boolean
  onNormalizeChange: (next: boolean) => void
  tags: string[]
  notify: (kind: ToastKind, title: string, message?: string) => void
}

type HelperTab = 'tags' | 'pinyin' | 'cmu'

const PINYIN_EXAMPLE = '这批货物打ZHE2出售后他严重SHE2本了，再也经不起ZHE1腾了。'
const CMU_EXAMPLE = 'He plays the [B EY1 S] guitar while catching a [B AE1 S] fish.'

export function ScriptEditor({
  api,
  connected,
  text,
  onTextChange,
  language,
  onLanguageChange,
  normalize,
  onNormalizeChange,
  tags,
  notify,
}: ScriptEditorProps) {
  const [tab, setTab] = useState<HelperTab>('tags')
  const [pinyinLetters, setPinyinLetters] = useState('ZHE')
  const [pinyinTone, setPinyinTone] = useState('2')
  const [phonemes, setPhonemes] = useState('B EY1 S')
  const [preview, setPreview] = useState<NormalizeResponse | null>(null)
  const [previewError, setPreviewError] = useState<StageError | null>(null)
  const [previewing, setPreviewing] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const requestSeq = useRef(0)

  // Any manual edit or language change makes an old preview stale.
  useEffect(() => {
    requestSeq.current += 1
    setPreview(null)
    setPreviewError(null)
    setPreviewing(false)
  }, [text, language])

  const charCount = text.length
  const overLimit = charCount > MAX_TEXT_CHARS
  const remaining = MAX_TEXT_CHARS - charCount

  const pinyinValid = /^[A-Za-z]+$/.test(pinyinLetters.trim())
  const pinyinToken = pinyinValid ? `${pinyinLetters.trim().toUpperCase()}${pinyinTone}` : ''

  const cmuTokens = useMemo(() => phonemes.trim().toUpperCase().split(/\s+/).filter(Boolean), [phonemes])
  const cmuValid = cmuTokens.length > 0 && cmuTokens.every((token) => /^[A-Z]+[0-2]?$/.test(token))
  const cmuToken = cmuValid ? `[${cmuTokens.join(' ')}]` : ''

  type Spacing = 'word' | 'inline' | 'none'

  const insertSnippet = (snippet: string, spacing: Spacing = 'word') => {
    const element = textareaRef.current
    if (!snippet) return
    const start = element ? element.selectionStart : text.length
    const end = element ? element.selectionEnd : text.length
    const before = text.slice(0, start)
    const after = text.slice(end)
    let addition = snippet
    if (spacing === 'word') {
      const startsWithPunctuation = /^[.,!?;:，。！？；：、]/.test(snippet)
      const endsWithPunctuation = /[.,!?;:，。！？；：、]$/.test(snippet)
      if (before.length > 0 && !/\s$/.test(before) && !startsWithPunctuation) addition = ` ${addition}`
      if (after.length > 0 && !/^\s/.test(after) && !endsWithPunctuation) addition = `${addition} `
    }
    const nextText = (before + addition + after).slice(0, MAX_TEXT_CHARS)
    onTextChange(nextText)
    const caret = Math.min(MAX_TEXT_CHARS, before.length + addition.length, nextText.length)
    window.requestAnimationFrame(() => {
      const target = textareaRef.current
      if (!target) return
      target.focus()
      target.setSelectionRange(caret, caret)
    })
  }

  const replaceWithExample = (example: string) => {
    onTextChange(example.slice(0, MAX_TEXT_CHARS))
    window.requestAnimationFrame(() => {
      const target = textareaRef.current
      if (!target) return
      target.focus()
      target.setSelectionRange(example.length, example.length)
    })
  }

  const runPreview = async () => {
    if (!api || !connected || !text.trim() || previewing) return
    const seq = ++requestSeq.current
    setPreviewing(true)
    setPreviewError(null)
    try {
      const result = await api.normalize(text, language || null)
      if (seq !== requestSeq.current) return
      setPreview(result)
    } catch (error) {
      if (seq !== requestSeq.current) return
      setPreview(null)
      setPreviewError(describeApiError(error))
    } finally {
      if (seq === requestSeq.current) setPreviewing(false)
    }
  }

  const applyPreview = () => {
    if (!preview) return
    onTextChange(preview.normalized.slice(0, MAX_TEXT_CHARS))
    notify('info', 'Normalized text applied', 'Inline tags, CMU overrides and pinyin tones were preserved by the server.')
  }

  const helperTabs: Array<{ id: HelperTab; label: string }> = [
    { id: 'tags', label: 'Non-verbal' },
    { id: 'pinyin', label: 'Pinyin tones' },
    { id: 'cmu', label: 'CMU sounds' },
  ]

  return (
    <div className="space-y-4">
      <div>
        <div className="mb-2 flex items-end justify-between gap-3">
          <label htmlFor="studio-script" className="label-mono">
            Script
          </label>
          <div className="flex items-center gap-2">
            <span className={cn('font-mono text-[0.66rem] tabular-nums', overLimit ? 'text-bad' : remaining < 300 ? 'text-warn' : 'text-faint')}>
              {charCount.toLocaleString()} / {MAX_TEXT_CHARS.toLocaleString()}
            </span>
            <button
              type="button"
              className="btn btn-ghost min-h-[30px] px-2 py-1 text-xs"
              onClick={() => onTextChange('')}
              disabled={!text}
            >
              <Icon name="trash" size={13} />
              Clear
            </button>
          </div>
        </div>
        <textarea
          id="studio-script"
          ref={textareaRef}
          className="field min-h-[190px] resize-y font-body text-[0.98rem] leading-relaxed sm:min-h-[220px]"
          value={text}
          maxLength={MAX_TEXT_CHARS}
          placeholder="Write or paste what the voice should say. Mix languages with the inline helpers below."
          onChange={(event) => onTextChange(event.target.value)}
          spellCheck={false}
        />
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs leading-relaxed text-faint">
          <Icon name="info" size={13} className="shrink-0" />
          Tags, bracket sounds and pinyin digits are passed through untouched. Leave language on agnostic to let the
          model detect it.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <Select
          label="Language"
          options={LANGUAGE_SELECT_OPTIONS}
          value={language}
          onChange={onLanguageChange}
          searchPlaceholder="Search 646 languages by name or code…"
          emptyText="No language matches that name or code."
        />
        <div className="flex flex-col justify-end">
          <div className="rounded-2xl border border-line bg-bg-2 px-3.5 py-2.5">
            <Toggle
              checked={normalize}
              onChange={onNormalizeChange}
              label="Normalize numbers & dates"
              hint="Opt-in server-side text normalization before synthesis."
            />
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-line bg-bg-2">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
          <span className="label-mono">Inline control bench</span>
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Inline text helpers">
            {helperTabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={cn(
                  'rounded-full px-2.5 py-1 text-[0.72rem] font-medium transition-colors',
                  tab === item.id ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2 hover:text-ink',
                )}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-3.5">
          {tab === 'tags' && (
            <div>
              <p className="text-xs leading-relaxed text-muted">
                Click to insert a non-verbal sound at the cursor. These work in every language and survive text
                normalization.
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className="chip tag-chip"
                    onClick={() => insertSnippet(tag, 'word')}
                    title={`Insert ${tag}`}
                  >
                    <Icon name="plus" size={11} />
                    {tag.replace(/^\[|\]$/g, '')}
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'pinyin' && (
            <div className="space-y-2.5">
              <p className="text-xs leading-relaxed text-muted">
                For Chinese pronunciation control, type uppercase pinyin plus a tone digit 1–5 directly after the
                character you want corrected — <code className="font-mono text-[0.72rem] text-accent">打ZHE2出售</code>.
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[7rem] flex-1">
                  <label htmlFor="pinyin-letters" className="label-mono mb-1">
                    Pinyin letters
                  </label>
                  <input
                    id="pinyin-letters"
                    className="field field-sm font-mono uppercase"
                    value={pinyinLetters}
                    maxLength={16}
                    placeholder="ZHE"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setPinyinLetters(event.target.value.replace(/[^A-Za-z]/g, ''))}
                  />
                </div>
                <div>
                  <span className="label-mono mb-1">Tone</span>
                  <div className="flex gap-1">
                    {['1', '2', '3', '4', '5'].map((tone) => (
                      <button
                        key={tone}
                        type="button"
                        className="chip min-h-[34px] w-8 justify-center px-0 font-mono"
                        aria-pressed={pinyinTone === tone}
                        onClick={() => setPinyinTone(tone)}
                      >
                        {tone}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn min-h-[38px] px-3 py-1.5 font-mono text-xs"
                  disabled={!pinyinValid}
                  onClick={() => insertSnippet(pinyinToken, 'inline')}
                >
                  <Icon name="plus" size={14} />
                  {pinyinToken || 'ZHE2'}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
                <span className="font-mono text-[0.68rem] text-faint">Example</span>
                <code className="min-w-0 flex-1 break-words font-mono text-[0.7rem] leading-relaxed text-muted">{PINYIN_EXAMPLE}</code>
                <button type="button" className="btn btn-ghost min-h-[30px] px-2 py-1 text-xs" onClick={() => replaceWithExample(PINYIN_EXAMPLE)}>
                  Use example
                </button>
              </div>
            </div>
          )}

          {tab === 'cmu' && (
            <div className="space-y-2.5">
              <p className="text-xs leading-relaxed text-muted">
                For English pronunciation, wrap CMU phonemes in brackets with stress digits —{' '}
                <code className="font-mono text-[0.72rem] text-accent">[B EY1 S]</code> for “base” or{' '}
                <code className="font-mono text-[0.72rem] text-accent">[B AE1 S]</code> for “bass”.
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[10rem] flex-1">
                  <label htmlFor="cmu-phonemes" className="label-mono mb-1">
                    CMU phonemes
                  </label>
                  <input
                    id="cmu-phonemes"
                    className="field field-sm font-mono uppercase"
                    value={phonemes}
                    maxLength={80}
                    placeholder="B EY1 S"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setPhonemes(event.target.value.toUpperCase())}
                  />
                </div>
                <button
                  type="button"
                  className="btn min-h-[38px] px-3 py-1.5 font-mono text-xs"
                  disabled={!cmuValid}
                  onClick={() => insertSnippet(cmuToken, 'word')}
                >
                  <Icon name="plus" size={14} />
                  {cmuToken || '[B EY1 S]'}
                </button>
              </div>
              {!cmuValid && phonemes.trim().length > 0 && (
                <p className="text-xs text-warn">
                  Use uppercase ARPAbet symbols separated by spaces, each with an optional stress digit 0, 1 or 2.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
                <span className="font-mono text-[0.68rem] text-faint">Example</span>
                <code className="min-w-0 flex-1 break-words font-mono text-[0.7rem] leading-relaxed text-muted">{CMU_EXAMPLE}</code>
                <button type="button" className="btn btn-ghost min-h-[30px] px-2 py-1 text-xs" onClick={() => replaceWithExample(CMU_EXAMPLE)}>
                  Use example
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-faint">
          Normalization previews numbers, dates and currency in spoken form without touching inline controls.
        </p>
        <button
          type="button"
          className="btn btn-ghost min-h-[36px] px-3 py-1.5 text-xs"
          onClick={() => void runPreview()}
          disabled={!connected || !api || !text.trim() || previewing}
          title={!connected ? 'Connect a studio server to preview normalization.' : undefined}
        >
          {previewing ? <Icon name="refresh" size={14} className="animate-dash-spin" /> : <Icon name="sparkles" size={14} />}
          {previewing ? 'Normalizing…' : 'Preview normalization'}
        </button>
      </div>

      {previewError && (
        <div className="notice notice-bad" role="alert">
          <span className="notice-icon">
            <Icon name="alert" size={17} />
          </span>
          <div className="min-w-0">
            <span className="notice-title">Normalization preview failed</span>
            <span className="break-words">{previewError.message}</span>
            {previewError.hint && <span className="mt-1 block text-xs opacity-85">{previewError.hint}</span>}
          </div>
        </div>
      )}

      {preview && (
        <div className="notice notice-info">
          <span className="notice-icon">
            <Icon name="sparkles" size={17} />
          </span>
          <div className="min-w-0 flex-1">
            <span className="notice-title">Normalized preview</span>
            <p className="mt-1 break-words rounded-xl border border-line bg-bg-2 p-2.5 font-mono text-[0.76rem] leading-relaxed text-ink">
              {preview.normalized}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              {preview.mock
                ? 'MOCK mode echoes a lightweight preview; live mode uses WeTextProcessing / num2words with the same protected spans.'
                : 'Computed by the server with inline tags, CMU overrides and pinyin tones protected.'}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary min-h-[34px] px-3 py-1.5 text-xs" onClick={applyPreview}>
                <Icon name="check" size={14} />
                Apply to script
              </button>
              <button type="button" className="btn btn-ghost min-h-[34px] px-3 py-1.5 text-xs" onClick={() => setPreview(null)}>
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
