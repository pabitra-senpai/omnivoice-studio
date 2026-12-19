import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../components/Icon'
import { Select } from '../../components/Select'
import { Toggle } from '../../components/Toggle'
import { DEFAULT_GENERATION_SETTINGS, FORMAT_LABELS, PLAYABLE_FORMATS, SEED_UI_MAX } from '../../lib/constants'
import type { GenerationSettings } from '../../lib/types'
import { clamp, cn } from '../../lib/utils'

export interface SettingsDrawerProps {
  open: boolean
  onClose: () => void
  settings: GenerationSettings
  onChange: (next: GenerationSettings) => void
  progressive: boolean
  onProgressiveChange: (next: boolean) => void
  /** Effective single-pass format (WAV while progressive streaming is on). */
  responseFormat: string
  onResponseFormatChange: (next: string) => void
  /** Encoders the connected server can actually produce. */
  formats: string[]
}

type TabKey = 'decode' | 'sampling' | 'timing' | 'longform' | 'post' | 'output'
type NumericKey =
  | 'num_step'
  | 'guidance_scale'
  | 't_shift'
  | 'layer_penalty_factor'
  | 'position_temperature'
  | 'class_temperature'
  | 'audio_chunk_duration'
  | 'audio_chunk_threshold'
  | 'pad_duration'
  | 'fade_duration'

interface RangeDef {
  key: NumericKey
  label: string
  hint: string
  min: number
  max: number
  step: number
  digits: number
  unit?: string
}

const TABS: Array<{ id: TabKey; label: string }> = [
  { id: 'decode', label: 'Decode' },
  { id: 'sampling', label: 'Sampling' },
  { id: 'timing', label: 'Timing' },
  { id: 'longform', label: 'Long-form' },
  { id: 'post', label: 'Post' },
  { id: 'output', label: 'Output' },
]

const RANGES_BY_TAB: Record<Exclude<TabKey, 'timing' | 'output'>, RangeDef[]> = {
  decode: [
    {
      key: 'num_step',
      label: 'Unmasking steps',
      hint: 'Iterative decoding steps. Higher can improve quality but is slower; 16 is a faster draft, 32 is the default.',
      min: 4,
      max: 128,
      step: 1,
      digits: 0,
      unit: ' steps',
    },
    {
      key: 'guidance_scale',
      label: 'Classifier-free guidance',
      hint: 'How strongly generation follows the text and voice prompt. 2.0 is the upstream default; 0 disables guidance.',
      min: 0,
      max: 10,
      step: 0.1,
      digits: 1,
    },
    {
      key: 't_shift',
      label: 'Noise schedule shift',
      hint: 'Time-step shift for the noise schedule. Smaller values emphasise earlier steps in decoding.',
      min: 0.01,
      max: 1,
      step: 0.01,
      digits: 2,
    },
  ],
  sampling: [
    {
      key: 'position_temperature',
      label: 'Mask-position temperature',
      hint: 'Temperature for choosing which mask position to unmask next. Lower is more deterministic; 0.1 is the slider minimum (upstream docs describe 0 as greedy).',
      min: 0.1,
      max: 20,
      step: 0.1,
      digits: 1,
    },
    {
      key: 'class_temperature',
      label: 'Token temperature',
      hint: 'Temperature for sampling acoustic tokens at each step. 0 is greedy (deterministic); higher adds variation.',
      min: 0,
      max: 2,
      step: 0.05,
      digits: 2,
    },
    {
      key: 'layer_penalty_factor',
      label: 'Codebook layer penalty',
      hint: 'Penalises deeper codebook layers so earlier, coarser layers tend to unmask first.',
      min: 0,
      max: 20,
      step: 0.1,
      digits: 1,
    },
  ],
  longform: [
    {
      key: 'audio_chunk_duration',
      label: 'Chunk target duration',
      hint: 'When long-form chunking activates, each segment aims for roughly this many seconds. Longer scripts are split to keep VRAM near-constant.',
      min: 2,
      max: 120,
      step: 0.5,
      digits: 1,
      unit: ' s',
    },
    {
      key: 'audio_chunk_threshold',
      label: 'Chunking threshold',
      hint: 'Estimated speech duration above which the text is split into chunks. Keep this above the chunk target.',
      min: 1,
      max: 600,
      step: 0.5,
      digits: 1,
      unit: ' s',
    },
  ],
  post: [
    {
      key: 'pad_duration',
      label: 'Silence padding',
      hint: 'Silence added per side in seconds. Set to 0 to disable.',
      min: 0,
      max: 2,
      step: 0.01,
      digits: 2,
      unit: ' s',
    },
    {
      key: 'fade_duration',
      label: 'Fade in / out',
      hint: 'Fade curve duration at each edge in seconds. Set to 0 to disable.',
      min: 0,
      max: 2,
      step: 0.01,
      digits: 2,
      unit: ' s',
    },
  ],
}

function rangeValue(settings: GenerationSettings, key: NumericKey): number {
  return settings[key] as number
}

function isDefault(settings: GenerationSettings, key: NumericKey): boolean {
  return rangeValue(settings, key) === (DEFAULT_GENERATION_SETTINGS[key] as number)
}

export function SettingsDrawer({
  open,
  onClose,
  settings,
  onChange,
  progressive,
  onProgressiveChange,
  responseFormat,
  onResponseFormatChange,
  formats,
}: SettingsDrawerProps) {
  const [tab, setTab] = useState<TabKey>('decode')
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const focusTimer = window.setTimeout(() => closeRef.current?.focus(), 60)
    return () => {
      document.removeEventListener('keydown', handleKey)
      document.body.style.overflow = previousOverflow
      window.clearTimeout(focusTimer)
    }
  }, [open, onClose])

  const dirtyTabs = useMemo(() => {
    const dirty = new Set<TabKey>()
    if (
      settings.denoise !== DEFAULT_GENERATION_SETTINGS.denoise ||
      RANGES_BY_TAB.decode.some((def) => !isDefault(settings, def.key))
    ) {
      dirty.add('decode')
    }
    if (RANGES_BY_TAB.sampling.some((def) => !isDefault(settings, def.key))) dirty.add('sampling')
    if (
      settings.speed !== DEFAULT_GENERATION_SETTINGS.speed ||
      settings.duration !== DEFAULT_GENERATION_SETTINGS.duration ||
      settings.seed !== DEFAULT_GENERATION_SETTINGS.seed
    ) {
      dirty.add('timing')
    }
    if (RANGES_BY_TAB.longform.some((def) => !isDefault(settings, def.key))) dirty.add('longform')
    if (
      settings.preprocess_prompt !== DEFAULT_GENERATION_SETTINGS.preprocess_prompt ||
      settings.postprocess_output !== DEFAULT_GENERATION_SETTINGS.postprocess_output ||
      RANGES_BY_TAB.post.some((def) => !isDefault(settings, def.key))
    ) {
      dirty.add('post')
    }
    if (progressive !== true || responseFormat !== 'wav') dirty.add('output')
    return dirty
  }, [settings, progressive, responseFormat])

  const changedCount = useMemo(() => {
    let count = 0
    if (settings.denoise !== DEFAULT_GENERATION_SETTINGS.denoise) count += 1
    for (const def of [...RANGES_BY_TAB.decode, ...RANGES_BY_TAB.sampling, ...RANGES_BY_TAB.longform, ...RANGES_BY_TAB.post]) {
      if (!isDefault(settings, def.key)) count += 1
    }
    if (settings.speed !== DEFAULT_GENERATION_SETTINGS.speed) count += 1
    if (settings.duration !== DEFAULT_GENERATION_SETTINGS.duration) count += 1
    if (settings.seed !== DEFAULT_GENERATION_SETTINGS.seed) count += 1
    if (settings.preprocess_prompt !== DEFAULT_GENERATION_SETTINGS.preprocess_prompt) count += 1
    if (settings.postprocess_output !== DEFAULT_GENERATION_SETTINGS.postprocess_output) count += 1
    if (progressive !== true) count += 1
    if (responseFormat !== 'wav' && !progressive) count += 1
    return count
  }, [settings, progressive, responseFormat])

  if (!open) return null

  const update = (patch: Partial<GenerationSettings>) => onChange({ ...settings, ...patch })

  const resetAll = () => {
    onChange({ ...DEFAULT_GENERATION_SETTINGS })
    onProgressiveChange(true)
    onResponseFormatChange('wav')
  }

  const formatOptions = PLAYABLE_FORMATS.filter((item) => formats.length === 0 || formats.includes(item)).map((item) => ({
    value: item,
    label: FORMAT_LABELS[item] ?? item.toUpperCase(),
  }))
  if (formatOptions.length === 0) formatOptions.push({ value: 'wav', label: FORMAT_LABELS.wav })

  const renderRanges = (defs: RangeDef[]) =>
    defs.map((def) => {
      const id = `setting-${def.key}`
      const value = rangeValue(settings, def.key)
      const defaultValue = DEFAULT_GENERATION_SETTINGS[def.key] as number
      const modified = !isDefault(settings, def.key)
      return (
        <div key={def.key}>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={id} className="text-sm font-medium text-ink">
              {def.label}
            </label>
            <div className="flex shrink-0 items-center gap-1">
              <span className="font-mono text-xs tabular-nums text-accent">
                {value.toFixed(def.digits)}
                {def.unit ?? ''}
              </span>
              <button
                type="button"
                className={cn('grid h-7 w-7 place-items-center rounded-lg transition-colors', modified ? 'text-muted hover:bg-surface-2 hover:text-ink' : 'text-faint opacity-35')}
                onClick={() => update({ [def.key]: defaultValue })}
                disabled={!modified}
                title={`Reset to ${defaultValue}`}
                aria-label={`Reset ${def.label} to default`}
              >
                <Icon name="refresh" size={13} />
              </button>
            </div>
          </div>
          <input
            id={id}
            type="range"
            className="range mt-1"
            min={def.min}
            max={def.max}
            step={def.step}
            value={value}
            onChange={(event) => {
              const raw = Number(event.target.value)
              if (!Number.isFinite(raw)) return
              update({ [def.key]: raw })
            }}
          />
          <div className="flex items-start justify-between gap-3 text-[0.7rem] leading-relaxed text-faint">
            <p className="min-w-0 flex-1">{def.hint}</p>
            <span className="shrink-0 font-mono text-[0.62rem]">
              {def.min}–{def.max}
            </span>
          </div>
        </div>
      )
    })

  const bothSpeedAndDuration = settings.speed !== null && settings.duration !== null

  return createPortal(
    <div className="fixed inset-0 z-[85]">
      <div className="drawer-backdrop absolute inset-0 bg-black/65 backdrop-blur-sm" aria-hidden="true" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Generation settings"
        className="drawer-panel absolute right-0 top-0 flex h-full w-full max-w-[460px] flex-col border-l border-line-strong bg-surface shadow-panel"
      >
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <span className="eyebrow">Engine room</span>
            <h2 className="card-title mt-1.5 text-xl text-ink">Generation settings</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              Every decoding, sampling, timing and long-form knob OmniVoice exposes.
            </p>
          </div>
          <button ref={closeRef} type="button" className="icon-btn -mr-1 -mt-1" onClick={onClose} aria-label="Close settings">
            <Icon name="x" size={19} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
          <div className="grid grid-cols-3 gap-1 rounded-2xl border border-line bg-bg-2 p-1" role="tablist" aria-label="Setting groups">
            {TABS.map((item) => {
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(item.id)}
                  className={cn(
                    'relative inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-medium transition-colors',
                    active ? 'bg-surface-2 text-ink shadow-sm' : 'text-muted hover:text-ink',
                  )}
                >
                  {item.label}
                  {dirtyTabs.has(item.id) && (
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-label="Changed from default" />
                  )}
                </button>
              )
            })}
          </div>

          <div className="mt-5 space-y-5">
            {tab === 'decode' && (
              <>
                <div className="rounded-2xl border border-line bg-bg-2 p-3.5">
                  <Toggle
                    checked={settings.denoise}
                    onChange={(next) => update({ denoise: next })}
                    label="Prepend denoise token"
                    hint="Signals the model to produce cleaner speech. Part of the upstream decoding defaults."
                  />
                </div>
                {renderRanges(RANGES_BY_TAB.decode)}
              </>
            )}

            {tab === 'sampling' && <>{renderRanges(RANGES_BY_TAB.sampling)}</>}

            {tab === 'timing' && (
              <>
                <div className="rounded-2xl border border-line bg-bg-2 p-3.5">
                  <Toggle
                    checked={settings.speed !== null}
                    onChange={(next) => update({ speed: next ? 1 : null })}
                    label="Override speaking speed"
                    hint="Off uses the model's natural duration estimate (speed = 1.0). Values above 1.0 make shorter, faster audio."
                  />
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <label htmlFor="setting-speed" className="text-sm font-medium text-ink">
                      Speed factor
                    </label>
                    <div className="flex items-center gap-1">
                      <span className="font-mono text-xs tabular-nums text-accent">
                        {settings.speed === null ? 'Auto' : `${settings.speed.toFixed(2)}×`}
                      </span>
                      <button
                        type="button"
                        className={cn('grid h-7 w-7 place-items-center rounded-lg transition-colors', settings.speed !== null ? 'text-muted hover:bg-surface-2 hover:text-ink' : 'text-faint opacity-35')}
                        onClick={() => update({ speed: null })}
                        disabled={settings.speed === null}
                        title="Reset to auto (1.0)"
                        aria-label="Reset speed to automatic"
                      >
                        <Icon name="refresh" size={13} />
                      </button>
                    </div>
                  </div>
                  <input
                    id="setting-speed"
                    type="range"
                    className="range mt-1"
                    min={0.5}
                    max={2}
                    step={0.05}
                    value={settings.speed ?? 1}
                    disabled={settings.speed === null}
                    onChange={(event) => {
                      const raw = Number(event.target.value)
                      if (Number.isFinite(raw)) update({ speed: raw })
                    }}
                  />
                  <div className="flex justify-between font-mono text-[0.62rem] text-faint">
                    <span>0.50× slower</span>
                    <span>1.00×</span>
                    <span>2.00× faster</span>
                  </div>
                </div>

                <div className="rounded-2xl border border-line bg-bg-2 p-3.5">
                  <Toggle
                    checked={settings.duration !== null}
                    onChange={(next) => update({ duration: next ? 8 : null })}
                    label="Fix output duration"
                    hint="Target length in seconds. Overrides speed when both are set. Post-processing may trim trailing silence, so set postprocess_output off for an exact length."
                  />
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <label htmlFor="setting-duration" className="text-sm font-medium text-ink">
                      Duration
                    </label>
                    <div className="flex items-center gap-1">
                      <span className="font-mono text-xs tabular-nums text-accent">
                        {settings.duration === null ? 'Auto' : `${settings.duration.toFixed(1)} s`}
                      </span>
                      <button
                        type="button"
                        className={cn('grid h-7 w-7 place-items-center rounded-lg transition-colors', settings.duration !== null ? 'text-muted hover:bg-surface-2 hover:text-ink' : 'text-faint opacity-35')}
                        onClick={() => update({ duration: null })}
                        disabled={settings.duration === null}
                        title="Reset to automatic duration"
                        aria-label="Reset duration to automatic"
                      >
                        <Icon name="refresh" size={13} />
                      </button>
                    </div>
                  </div>
                  <input
                    id="setting-duration"
                    type="range"
                    className="range mt-1"
                    min={0.5}
                    max={300}
                    step={0.5}
                    value={settings.duration ?? 8}
                    disabled={settings.duration === null}
                    onChange={(event) => {
                      const raw = Number(event.target.value)
                      if (Number.isFinite(raw)) update({ duration: raw })
                    }}
                  />
                  <div className="flex justify-between font-mono text-[0.62rem] text-faint">
                    <span>0.5 s</span>
                    <span>300 s max</span>
                  </div>
                </div>

                {bothSpeedAndDuration && (
                  <div className="notice notice-warn">
                    <span className="notice-icon">
                      <Icon name="alert" size={17} />
                    </span>
                    <div>
                      <span className="notice-title">Duration wins over speed</span>
                      Both are enabled, so the server ignores your speed factor. Turn one off to use the other.
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="setting-seed" className="label-mono mb-1.5">
                    Seed · optional
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      id="setting-seed"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={SEED_UI_MAX}
                      step={1}
                      className="field field-sm min-w-[10rem] flex-1 font-mono"
                      placeholder="Random each run"
                      value={settings.seed === null ? '' : String(settings.seed)}
                      onChange={(event) => {
                        const raw = event.target.value.trim()
                        if (!raw) {
                          update({ seed: null })
                          return
                        }
                        const parsed = Number(raw)
                        if (!Number.isFinite(parsed)) return
                        update({ seed: clamp(Math.round(parsed), 0, SEED_UI_MAX) })
                      }}
                    />
                    <button
                      type="button"
                      className="btn min-h-[40px] px-3 py-1.5 text-xs"
                      onClick={() => update({ seed: Math.floor(Math.random() * (SEED_UI_MAX + 1)) })}
                    >
                      <Icon name="sparkles" size={14} />
                      Random
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost min-h-[40px] px-3 py-1.5 text-xs"
                      onClick={() => update({ seed: null })}
                      disabled={settings.seed === null}
                    >
                      Clear
                    </button>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-faint">
                    A large integer passed to the sampler for repeatable runs. Leave empty for a fresh variation each
                    take.
                  </p>
                </div>
              </>
            )}

            {tab === 'longform' && (
              <>
                {renderRanges(RANGES_BY_TAB.longform)}
                <div className="notice notice-info">
                  <span className="notice-icon">
                    <Icon name="info" size={17} />
                  </span>
                  <div>
                    <span className="notice-title">How long-form works</span>
                    When estimated speech exceeds the threshold, OmniVoice splits the text into smaller segments and
                    synthesizes each at roughly the chunk target, keeping VRAM near-constant. Short scripts ignore both
                    values.
                  </div>
                </div>
              </>
            )}

            {tab === 'post' && (
              <>
                <div className="space-y-3 rounded-2xl border border-line bg-bg-2 p-3.5">
                  <Toggle
                    checked={settings.preprocess_prompt}
                    onChange={(next) => update({ preprocess_prompt: next })}
                    label="Preprocess reference prompt"
                    hint="Trims long silences from cloned reference audio and adds closing punctuation to its transcript."
                  />
                  <div className="hairline" />
                  <Toggle
                    checked={settings.postprocess_output}
                    onChange={(next) => update({ postprocess_output: next })}
                    label="Post-process generated audio"
                    hint="Removes long silences from the output. Turn off if you need a fixed duration to match exactly."
                  />
                </div>
                {renderRanges(RANGES_BY_TAB.post)}
              </>
            )}

            {tab === 'output' && (
              <>
                <div className="rounded-2xl border border-line bg-bg-2 p-3.5">
                  <Toggle
                    checked={progressive}
                    onChange={onProgressiveChange}
                    label="Sentence-progressive streaming"
                    hint="Decode and play one sentence or chunk at a time. Playback starts as soon as the first chunk is ready — this is not frame-level streaming, and the first sound waits for the first full chunk."
                  />
                </div>

                <Select
                  label="Download format"
                  options={formatOptions}
                  value={formatOptions.some((option) => option.value === responseFormat) ? responseFormat : 'wav'}
                  onChange={onResponseFormatChange}
                  searchable={false}
                  disabled={progressive}
                  buttonClassName={progressive ? 'opacity-60' : undefined}
                />
                <p className="-mt-3 text-xs leading-relaxed text-faint">
                  {progressive
                    ? 'Progressive takes always arrive as raw PCM chunks and are saved as a single WAV (16-bit, 24 kHz mono). Turn streaming off to choose MP3, FLAC or OGG.'
                    : 'Single-pass generation returns one encoded file in the format you choose. Raw PCM is available through the API and stream endpoint only.'}
                </p>

                <div className="notice notice-info">
                  <span className="notice-icon">
                    <Icon name="info" size={17} />
                  </span>
                  <div>
                    <span className="notice-title">Format support depends on the server</span>
                    WAV, PCM and MP3 are built in. FLAC and OGG appear when the notebook has soundfile with those
                    encoders installed.
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-4">
          <div className="min-w-0">
            <span className="block font-mono text-[0.66rem] uppercase tracking-wider text-faint">
              {changedCount === 0 ? 'All defaults' : `${changedCount} changed from defaults`}
            </span>
            <button
              type="button"
              className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-muted transition-colors hover:text-ink disabled:opacity-40"
              onClick={resetAll}
              disabled={changedCount === 0}
            >
              <Icon name="refresh" size={13} />
              Reset everything
            </button>
          </div>
          <button type="button" className="btn btn-primary min-w-[110px]" onClick={onClose}>
            Done
          </button>
        </footer>
      </aside>
    </div>,
    document.body,
  )
}
