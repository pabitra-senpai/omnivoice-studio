import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../components/Icon'
import type { IconName } from '../../components/Icon'
import { Select } from '../../components/Select'
import { ApiRequestError, describeApiError } from '../../lib/api'
import type { ApiClient } from '../../lib/api'
import { analyseAudioBlob, computePeaks, pcm16ToFloat32, pcm16ToWav } from '../../lib/audio'
import { MAX_HISTORY_ITEMS, MAX_TEXT_CHARS, MODE_LABELS, PLAYABLE_FORMATS, TARGET_SAMPLE_RATE } from '../../lib/constants'
import { composeInstruct, designCategories, nonverbalTags } from '../../lib/design'
import { mergeDraft } from '../../lib/draft'
import { parseHistoryPayload } from '../../lib/history'
import { isKnownLanguage, languageName } from '../../lib/languages'
import { buildTTSRequest } from '../../lib/request'
import { COLAB_URL, KAGGLE_NOTEBOOK_URL } from '../../lib/links'
import { getItem, setItem, STORAGE_KEYS } from '../../lib/storage'
import { ProgressivePlayer } from '../../lib/streamPlayer'
import type { DesignOptions, GenerationSettings, Health, OutputTake, PromptMeta, StageError, StudioDraft, StudioIntent, StudioStatus, TakeRecord, ToastKind, TTSMode } from '../../lib/types'
import { concatUint8, formatDuration, uid } from '../../lib/utils'
import { DesignBuilder } from './DesignBuilder'
import { OutputStage } from './OutputStage'
import { ReferenceCreator } from './ReferenceCreator'
import { ScriptEditor } from './ScriptEditor'
import { SettingsDrawer } from './SettingsDrawer'
import { TakeHistory } from './TakeHistory'

export interface StudioViewProps {
  api: ApiClient | null
  connected: boolean
  health: Health | null
  designOptions: DesignOptions | null
  prompts: PromptMeta[]
  promptsNote: string
  refreshPrompts: () => Promise<void>
  notify: (kind: ToastKind, title: string, message?: string) => void
  intent: StudioIntent | null
  onIntentHandled: (nonce: number) => void
  onOpenConnect: () => void
}

interface ActiveRun {
  id: string
  controller: AbortController
  player: ProgressivePlayer | null
}

interface RequestSnapshot {
  mode: TTSMode
  text: string
  instruct: string
  promptId: string | null
  promptName: string
  language: string
  languageName: string
  format: string
  progressive: boolean
  settings: GenerationSettings
}

const IDLE_DETAIL = 'Your next take lands here. Write a script, choose a voice route, then press Generate.'
const MAX_INSTRUCT_CHARS = 500

const MODE_CARDS: Array<{ mode: TTSMode; icon: IconName; label: string; desc: string }> = [
  { mode: 'clone', icon: 'mic', label: 'Clone', desc: 'Borrow a timbre from a 3–10 s reference clip.' },
  { mode: 'design', icon: 'wand', label: 'Design', desc: 'Describe a speaker with gender, age, pitch and accent.' },
  { mode: 'auto', icon: 'sparkles', label: 'Auto', desc: 'No prompt at all — let OmniVoice choose the voice.' },
]

function loadHistory(): TakeRecord[] {
  const raw = getItem<unknown>(STORAGE_KEYS.history, null)
  if (raw === null) return []
  if (Array.isArray(raw) && raw.length === 0) return []
  try {
    return parseHistoryPayload(raw).slice(0, MAX_HISTORY_ITEMS)
  } catch {
    return []
  }
}

function SectionHead({ index, title, hint }: { index: string; title: string; hint: string }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-line bg-bg-2 font-mono text-[0.66rem] font-medium text-accent">
        {index}
      </span>
      <div className="min-w-0">
        <h2 className="card-title text-base text-ink sm:text-lg">{title}</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{hint}</p>
      </div>
    </div>
  )
}

export function StudioView({
  api,
  connected,
  health,
  designOptions,
  prompts,
  promptsNote,
  refreshPrompts,
  notify,
  intent,
  onIntentHandled,
  onOpenConnect,
}: StudioViewProps) {
  const [draft, setDraft] = useState<StudioDraft>(() => mergeDraft(getItem<unknown>(STORAGE_KEYS.draft, null)))
  const [history, setHistory] = useState<TakeRecord[]>(loadHistory)
  const [status, setStatus] = useState<StudioStatus>('idle')
  const [error, setError] = useState<StageError | null>(null)
  const [output, setOutput] = useState<OutputTake | null>(null)
  const [phaseDetail, setPhaseDetail] = useState(IDLE_DETAIL)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [creatorOpen, setCreatorOpen] = useState(false)

  const outputRef = useRef<OutputTake | null>(null)
  const runRef = useRef<ActiveRun | null>(null)

  const patchDraft = (patch: Partial<StudioDraft>) => {
    setDraft((current) => ({ ...current, ...patch }))
  }

  useEffect(() => {
    setItem(STORAGE_KEYS.draft, draft)
  }, [draft])

  useEffect(() => {
    setItem(STORAGE_KEYS.history, history)
  }, [history])

  const applyOutput = (next: OutputTake | null) => {
    const previous = outputRef.current
    if (previous && (!next || previous.url !== next.url)) URL.revokeObjectURL(previous.url)
    outputRef.current = next
    setOutput(next)
  }

  // Tear down any active generation and free object URLs when leaving the studio.
  useEffect(() => {
    return () => {
      const run = runRef.current
      if (run) {
        runRef.current = null
        run.player?.stop()
        run.controller.abort()
      }
      const current = outputRef.current
      if (current) URL.revokeObjectURL(current.url)
    }
  }, [])

  useEffect(() => {
    if (!intent) return
    setDraft((current) => ({
      ...current,
      ...(intent.mode ? { mode: intent.mode } : {}),
      ...(intent.promptId !== undefined ? { clonePromptId: intent.promptId } : {}),
    }))
    if (intent.openCreator) setCreatorOpen(true)
    if (intent.openSettings) setSettingsOpen(true)
    onIntentHandled(intent.nonce)
  }, [intent, onIntentHandled])

  const categories = useMemo(() => designCategories(designOptions), [designOptions])
  const tags = useMemo(() => nonverbalTags(designOptions), [designOptions])

  const selectedPrompt = useMemo(
    () => prompts.find((prompt) => prompt.id === draft.clonePromptId) ?? null,
    [prompts, draft.clonePromptId],
  )

  const promptOptions = useMemo(
    () =>
      prompts.map((prompt) => ({
        value: prompt.id,
        label: prompt.name,
        meta: prompt.language || 'auto',
        description: `${formatDuration(prompt.duration)} · ${prompt.mock ? 'mock placeholder' : 'reference clip'}${
          prompt.ref_text ? ` · “${prompt.ref_text.slice(0, 64)}”` : ''
        }`,
      })),
    [prompts],
  )

  const effectiveInstruct = useMemo(() => {
    if (draft.mode === 'design') return composeInstruct(draft.designSelections, draft.designExtra, categories)
    if (draft.mode === 'clone') return draft.cloneInstruct.trim()
    return ''
  }, [draft.mode, draft.designSelections, draft.designExtra, draft.cloneInstruct, categories])

  const availableFormats = useMemo(() => {
    const raw = health?.formats?.length ? health.formats : [...PLAYABLE_FORMATS]
    const playable = PLAYABLE_FORMATS.filter((format) => raw.includes(format))
    return playable.length > 0 ? [...playable] : ['wav' as const]
  }, [health])

  const singlePassFormat = availableFormats.includes(draft.responseFormat as (typeof availableFormats)[number])
    ? draft.responseFormat
    : 'wav'
  const uiResponseFormat = draft.progressive ? 'wav' : singlePassFormat

  const generating = status === 'preparing' || status === 'streaming' || status === 'draining'

  let blockReason: string | null = null
  if (!connected || !api) {
    blockReason = 'Connect a studio server to generate speech.'
  } else if (!draft.text.trim()) {
    blockReason = 'Write a script first — even one sentence is enough.'
  } else if (draft.text.length > MAX_TEXT_CHARS) {
    blockReason = `Shorten the script to ${MAX_TEXT_CHARS.toLocaleString()} characters or fewer.`
  } else if (effectiveInstruct.length > MAX_INSTRUCT_CHARS) {
    blockReason = `The voice instruction is ${effectiveInstruct.length} characters — trim it to ${MAX_INSTRUCT_CHARS} or fewer.`
  } else if (draft.mode === 'design' && !effectiveInstruct) {
    blockReason = 'Pick at least one voice attribute or add a direction for Voice Design.'
  } else if (draft.mode === 'clone' && !draft.clonePromptId) {
    blockReason = 'Choose a saved voice prompt, or create one from a reference clip.'
  } else if (draft.mode === 'clone' && !selectedPrompt) {
    blockReason = 'That saved voice prompt is not on this server. Pick another or create a new one.'
  }

  const voiceLabel = useMemo(() => {
    if (draft.mode === 'auto') return 'Auto voice — the model chooses the speaker; no prompt or instruction is sent.'
    if (draft.mode === 'design') {
      return effectiveInstruct ? `Instruction: ${effectiveInstruct}` : 'No voice instruction yet.'
    }
    if (!selectedPrompt) return 'No saved voice prompt selected.'
    const base = `Voice prompt “${selectedPrompt.name}”${selectedPrompt.mock ? ' (mock placeholder)' : ''}`
    return effectiveInstruct ? `${base} · delivery: ${effectiveInstruct}` : base
  }, [draft.mode, effectiveInstruct, selectedPrompt])

  const summary = useMemo(() => {
    const settings = draft.settings
    const items: string[] = [
      `${settings.num_step} steps`,
      `CFG ${settings.guidance_scale.toFixed(1)}`,
      `t-shift ${settings.t_shift.toFixed(2)}`,
    ]
    if (!settings.denoise) items.push('denoise off')
    if (!settings.preprocess_prompt) items.push('prompt preprocess off')
    if (!settings.postprocess_output) items.push('output cleanup off')
    if (settings.speed !== null) {
      if (settings.duration !== null) items.push('speed ignored (duration set)')
      else items.push(`speed ${settings.speed.toFixed(2)}×`)
    }
    if (settings.duration !== null) items.push(`length ${settings.duration.toFixed(1)}s`)
    if (settings.seed !== null) items.push(`seed ${settings.seed}`)
    if (settings.normalize_text) items.push('normalize on')
    if (settings.class_temperature !== 0 || settings.position_temperature !== 5) {
      items.push(`temp ${settings.class_temperature.toFixed(2)} / ${settings.position_temperature.toFixed(1)}`)
    }
    return items
  }, [draft.settings])

  const addHistory = (record: TakeRecord) => {
    setHistory((current) => [record, ...current].slice(0, MAX_HISTORY_ITEMS))
  }

  const generate = async () => {
    if (generating || blockReason || !api || !connected) return
    const snapshot: RequestSnapshot = {
      mode: draft.mode,
      text: draft.text.trim(),
      instruct: effectiveInstruct,
      promptId: draft.mode === 'clone' ? draft.clonePromptId || null : null,
      promptName: draft.mode === 'clone' ? (selectedPrompt?.name ?? '') : '',
      language: draft.language || '',
      languageName: languageName(draft.language),
      format: draft.progressive ? 'wav' : singlePassFormat,
      progressive: draft.progressive,
      settings: { ...draft.settings },
    }
    const sampleRate = health?.sample_rate || TARGET_SAMPLE_RATE
    const runId = uid('run')
    const controller = new AbortController()
    const run: ActiveRun = { id: runId, controller, player: null }
    runRef.current = run

    applyOutput(null)
    setError(null)
    setStatus('preparing')
    setPhaseDetail(
      snapshot.progressive
        ? 'Sending the script and waking the decoder — the first audio plays when the first sentence is ready.'
        : `Sending the script — waiting for the finished ${snapshot.format.toUpperCase()} take.`,
    )

    const historyRecord = (seconds: number, format: string, mock: boolean): TakeRecord => ({
      id: uid('take'),
      createdAt: Date.now(),
      mode: snapshot.mode,
      text: snapshot.text,
      instruct: snapshot.instruct,
      promptId: snapshot.promptId,
      promptName: snapshot.promptName,
      language: snapshot.language,
      languageName: snapshot.languageName,
      format,
      seconds,
      mock,
      progressive: snapshot.progressive,
      settings: { ...snapshot.settings },
    })

    try {
      if (snapshot.progressive) {
        // Call resume() synchronously from the click path before any network wait.
        const player = new ProgressivePlayer(sampleRate)
        run.player = player
        await player.resume()
        if (runRef.current?.id !== runId) return

        const request = buildTTSRequest({
          text: snapshot.text,
          mode: snapshot.mode,
          language: snapshot.language,
          instruct: snapshot.instruct,
          promptId: snapshot.promptId,
          settings: snapshot.settings,
          responseFormat: 'wav',
        })

        const chunks: Uint8Array[] = []
        let receivedBytes = 0
        let chunkCount = 0
        let streamMock = false

        await api.streamPcm(request, {
          signal: controller.signal,
          onMeta: (meta) => {
            if (runRef.current?.id !== runId) return
            streamMock = meta.mock
            setStatus('streaming')
            setPhaseDetail(
              `Streaming sentence by sentence (${meta.streamMode === 'sentence-progressive' ? 'not frame-level' : meta.streamMode}) — each chunk plays as it arrives.`,
            )
          },
          onChunk: (chunk) => {
            if (runRef.current?.id !== runId) return
            chunks.push(chunk.slice())
            receivedBytes += chunk.byteLength
            chunkCount += 1
            player.push(chunk)
            setPhaseDetail(
              `${chunkCount} ${chunkCount === 1 ? 'sentence' : 'sentences'} received · ${(receivedBytes / 2 / sampleRate).toFixed(1)}s of PCM queued`,
            )
          },
        })
        if (runRef.current?.id !== runId) return
        if (receivedBytes === 0) {
          throw new ApiRequestError(0, 'empty_stream', 'The stream ended without any audio.', 'Check the notebook log, then try again.')
        }

        const pcm = concatUint8(chunks)
        const usableBytes = pcm.byteLength - (pcm.byteLength % 2)
        const wavBlob = pcm16ToWav(pcm, sampleRate)
        const peaks = computePeaks(pcm16ToFloat32(pcm), 96)
        const seconds = usableBytes / 2 / sampleRate

        setStatus('draining')
        setPhaseDetail('Every sentence has arrived — finishing playback and stitching your WAV for download…')
        await player.finish()
        if (runRef.current?.id !== runId) return
        run.player = null

        const url = URL.createObjectURL(wavBlob)
        applyOutput({ blob: wavBlob, url, peaks, format: 'wav', seconds, mock: streamMock, progressive: true, mode: snapshot.mode })
        setStatus('done')
        setPhaseDetail(
          streamMock
            ? 'Synthetic mock take ready — a tone pattern, never speech. Listen or download the WAV.'
            : `Take ready — ${formatDuration(seconds)} stitched from ${chunkCount} progressive ${chunkCount === 1 ? 'chunk' : 'chunks'}.`,
        )
        addHistory(historyRecord(seconds, 'wav', streamMock))
      } else {
        const request = buildTTSRequest({
          text: snapshot.text,
          mode: snapshot.mode,
          language: snapshot.language,
          instruct: snapshot.instruct,
          promptId: snapshot.promptId,
          settings: snapshot.settings,
          responseFormat: snapshot.format,
        })
        const result = await api.synthesize(request, controller.signal)
        if (runRef.current?.id !== runId) return
        let peaks: number[] = []
        try {
          peaks = await analyseAudioBlob(result.blob, 96)
        } catch {
          peaks = []
        }
        if (runRef.current?.id !== runId) return
        const format = result.format || snapshot.format
        const seconds = result.seconds > 0 ? result.seconds : 0
        const url = URL.createObjectURL(result.blob)
        applyOutput({ blob: result.blob, url, peaks, format, seconds, mock: result.mock, progressive: false, mode: snapshot.mode })
        setStatus('done')
        setPhaseDetail(
          result.mock
            ? 'Synthetic mock take ready — a tone pattern, never speech. Listen or download the file.'
            : `Take ready — ${formatDuration(seconds)} as ${format.toUpperCase()}.`,
        )
        addHistory(historyRecord(seconds, format, result.mock))
      }
    } catch (caught) {
      if (runRef.current?.id !== runId) return
      run.player?.stop()
      run.player = null
      runRef.current = null
      setStatus('error')
      setError(describeApiError(caught))
      setPhaseDetail('The take did not complete. Read the hint below, adjust what it suggests, then try again.')
    } finally {
      if (runRef.current?.id === runId) runRef.current = null
    }
  }

  const stopGeneration = () => {
    const run = runRef.current
    if (!run) return
    runRef.current = null
    run.player?.stop()
    run.player = null
    run.controller.abort()
    applyOutput(null)
    setError(null)
    setStatus('cancelled')
    setPhaseDetail('Stopped before the take finished. Partial audio was discarded; your script and settings are untouched.')
  }

  const handleReplay = (take: TakeRecord) => {
    const run = runRef.current
    if (run) {
      runRef.current = null
      run.player?.stop()
      run.player = null
      run.controller.abort()
    }
    applyOutput(null)
    setError(null)
    setStatus('idle')
    setPhaseDetail(IDLE_DETAIL)
    setDraft((current) => ({
      ...current,
      mode: take.mode,
      text: take.text.slice(0, MAX_TEXT_CHARS),
      language: take.language === '' || isKnownLanguage(take.language) ? take.language : '',
      clonePromptId: take.mode === 'clone' ? (take.promptId ?? '') : current.clonePromptId,
      cloneInstruct: take.mode === 'clone' ? take.instruct : '',
      designSelections: take.mode === 'design' ? {} : current.designSelections,
      designExtra: take.mode === 'design' ? take.instruct : '',
      settings: { ...take.settings },
      progressive: take.progressive,
      responseFormat: take.progressive ? 'wav' : take.format,
    }))
    notify('info', 'Setup loaded into the studio', 'Press Generate to synthesize it again. Take history stores settings only, never audio.')
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch {
      // ignore scrolling failures
    }
  }

  const handleImportHistory = (records: TakeRecord[]) => {
    setHistory((current) => {
      const seen = new Set(current.map((item) => item.id))
      const fresh = records.filter((item) => !seen.has(item.id))
      const unique: TakeRecord[] = []
      const batchSeen = new Set<string>()
      for (const item of fresh) {
        if (batchSeen.has(item.id)) continue
        batchSeen.add(item.id)
        unique.push(item)
      }
      return [...unique, ...current].slice(0, MAX_HISTORY_ITEMS)
    })
  }

  const handleCreatedPrompt = (prompt: PromptMeta) => {
    patchDraft({ mode: 'clone', clonePromptId: prompt.id })
    void refreshPrompts()
  }

  return (
    <div className="view-shell">
      <header className="mb-5 flex flex-col gap-4 lg:mb-7 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <span className="eyebrow">Signal room · broadcast desk</span>
          <h1 className="mt-2.5 font-display text-[clamp(1.9rem,4.6vw,3rem)] font-semibold leading-[1.02] tracking-[-0.04em] text-ink">
            One model. <span className="text-gradient">Every voice on the panel.</span>
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted">
            Clone a timbre from a short clip, design a speaker from attributes, or let OmniVoice pick — then shape every
            decoding knob across 646 languages.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button type="button" className="btn min-h-[38px] px-3 py-1.5 text-xs" onClick={() => setSettingsOpen(true)}>
            <Icon name="sliders" size={15} />
            Engine settings
          </button>
          <button
            type="button"
            className="btn min-h-[38px] px-3 py-1.5 text-xs"
            onClick={() => {
              setCreatorOpen(true)
            }}
            disabled={!connected}
            title={connected ? 'Create a voice prompt from a 3–10 s reference clip' : 'Connect a studio server first'}
          >
            <Icon name="mic" size={15} />
            New voice prompt
          </button>
        </div>
      </header>

      {!connected && (
        <div className="notice notice-warn mb-5 items-center">
          <span className="notice-icon mt-0">
            <Icon name="plug" size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <span className="notice-title">No studio server connected</span>
            <span className="block text-xs leading-relaxed">
              You can write and tune everything offline — drafts stay in this browser. Start the free Colab or Kaggle
              notebook and connect its tunnel URL to generate.
            </span>
            <span className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[0.7rem] font-medium">
              <a
                href={COLAB_URL}
                target="_blank"
                rel="noreferrer"
                className="text-accent underline decoration-line-strong underline-offset-4 transition-colors hover:text-ink"
              >
                Open Colab notebook ↗
              </a>
              <a
                href={KAGGLE_NOTEBOOK_URL}
                target="_blank"
                rel="noreferrer"
                className="text-aqua underline decoration-line-strong underline-offset-4 transition-colors hover:text-ink"
              >
                Kaggle notebook source ↗
              </a>
            </span>
          </div>
          <button type="button" className="btn btn-primary min-h-[38px] shrink-0 px-3.5 py-1.5 text-xs" onClick={onOpenConnect}>
            <Icon name="plug" size={15} />
            Connect
          </button>
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-12">
        <div className="min-w-0 space-y-4 xl:col-span-7">
          <section className="panel p-4 sm:p-5">
            <SectionHead
              index="01"
              title="Voice route"
              hint="Three ways into one model. Pick a saved voice to clone, build a speaker from attributes, or hand the choice to OmniVoice."
            />

            <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="Voice route">
              {MODE_CARDS.map((card) => {
                const active = draft.mode === card.mode
                return (
                  <button
                    key={card.mode}
                    type="button"
                    aria-pressed={active}
                    onClick={() => patchDraft({ mode: card.mode })}
                    className={
                      active
                        ? 'relative flex items-start gap-2.5 rounded-2xl border border-accent bg-accent-soft p-3 text-left transition-all'
                        : 'relative flex items-start gap-2.5 rounded-2xl border border-line bg-bg-2 p-3 text-left transition-all hover:border-line-strong hover:bg-surface-2'
                    }
                  >
                    <span
                      className={
                        active
                          ? 'grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink'
                          : 'grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-surface-2 text-muted'
                      }
                    >
                      <Icon name={card.icon} size={17} />
                    </span>
                    <span className="min-w-0 pr-2">
                      <span className="block font-display text-sm font-semibold leading-tight text-ink">{card.label}</span>
                      <span className="mt-0.5 block text-[0.7rem] leading-snug text-muted">{card.desc}</span>
                    </span>
                    {active && <span className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />}
                  </button>
                )
              })}
            </div>

            <div className="mt-4 rounded-2xl border border-line bg-bg-2 p-4">
              {draft.mode === 'clone' && (
                <div className="space-y-3.5">
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                    <Select
                      label="Saved voice prompt"
                      options={promptOptions}
                      value={selectedPrompt ? draft.clonePromptId : ''}
                      onChange={(value) => patchDraft({ clonePromptId: value })}
                      placeholder={prompts.length > 0 ? 'Choose a saved voice…' : 'No saved prompts yet'}
                      searchPlaceholder="Search saved voices…"
                      emptyText="No saved voice matches that name."
                      disabled={prompts.length === 0}
                    />
                    <button
                      type="button"
                      className="btn min-h-[46px] px-3.5"
                      onClick={() => setCreatorOpen(true)}
                      disabled={!connected}
                      title={connected ? 'Record or upload a 3–10 s reference clip' : 'Connect a studio server first'}
                    >
                      <Icon name="plus" size={16} />
                      New reference clip
                    </button>
                  </div>

                  {selectedPrompt ? (
                    <div className="rounded-xl border border-line bg-surface px-3.5 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-ink">{selectedPrompt.name}</span>
                        <span className="badge">{selectedPrompt.language || 'Language-agnostic'}</span>
                        <span className="badge">{formatDuration(selectedPrompt.duration)}</span>
                        {selectedPrompt.mock && <span className="badge badge-warn">Mock placeholder</span>}
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted">
                        {selectedPrompt.ref_text ? `“${selectedPrompt.ref_text}”` : 'No stored reference transcript.'}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs leading-relaxed text-muted">
                      {prompts.length === 0
                        ? connected
                          ? 'No saved voice prompts on this server yet. Record 3–10 seconds of a voice you own, or upload a clip, to build your first reusable prompt.'
                          : 'Connect a server to load and create saved voice prompts.'
                        : 'Pick a prompt above, or create another from a fresh reference clip.'}
                    </p>
                  )}

                  <div>
                    <label htmlFor="clone-delivery" className="label-mono mb-1.5">
                      Delivery direction · optional
                    </label>
                    <input
                      id="clone-delivery"
                      type="text"
                      className="field"
                      placeholder="e.g. warm, unhurried, close-mic"
                      value={draft.cloneInstruct}
                      maxLength={MAX_INSTRUCT_CHARS}
                      autoComplete="off"
                      onChange={(event) => patchDraft({ cloneInstruct: event.target.value })}
                    />
                    <p className="mt-1.5 text-xs leading-relaxed text-faint">
                      Sent as an extra model instruction alongside the cloned prompt. Leave empty to use the reference
                      voice exactly as captured.
                    </p>
                  </div>

                  {promptsNote && connected && <p className="text-[0.7rem] leading-relaxed text-faint">{promptsNote}</p>}
                </div>
              )}

              {draft.mode === 'design' && (
                <DesignBuilder
                  categories={categories}
                  selections={draft.designSelections}
                  onSelectionsChange={(next) => patchDraft({ designSelections: next })}
                  extra={draft.designExtra}
                  onExtraChange={(next) => patchDraft({ designExtra: next })}
                />
              )}

              {draft.mode === 'auto' && (
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
                    <Icon name="sparkles" size={19} />
                  </span>
                  <div className="min-w-0">
                    <p className="font-display text-sm font-semibold text-ink">No prompt, no attributes — pure auto voice.</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      OmniVoice picks a voice on its own for the language of your script. It is the simplest route and a
                      good baseline for any of the 646 languages.
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-faint">
                      Want a particular sound next time? Switch to Design for attributes, or Clone if you have a short
                      reference clip you are allowed to use.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="panel p-4 sm:p-5">
            <SectionHead
              index="02"
              title="Script & language"
              hint="Write the words, pick one of 646 languages (or let the model detect it), and steer delivery inline."
            />
            <ScriptEditor
              api={api}
              connected={connected}
              text={draft.text}
              onTextChange={(next) => patchDraft({ text: next.slice(0, MAX_TEXT_CHARS) })}
              language={draft.language}
              onLanguageChange={(next) => patchDraft({ language: next })}
              normalize={draft.settings.normalize_text}
              onNormalizeChange={(next) => patchDraft({ settings: { ...draft.settings, normalize_text: next } })}
              tags={tags}
              notify={notify}
            />
          </section>

          <section className="panel-quiet px-4 py-3.5 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="label-mono">What gets sent</span>
                <p className="mt-1.5 break-words text-xs leading-relaxed text-muted">
                  <span className="font-medium text-ink">{MODE_LABELS[draft.mode]}</span>
                  <span className="text-faint"> · </span>
                  {languageName(draft.language)}
                  <span className="text-faint"> · </span>
                  {draft.progressive ? 'sentence-progressive stream → WAV' : `single-pass ${singlePassFormat.toUpperCase()}`}
                </p>
                <p className="mt-1 break-words text-[0.7rem] leading-relaxed text-faint">
                  {draft.text.trim() ? `${draft.text.trim().length.toLocaleString()} characters` : 'No script yet'}
                  {draft.mode !== 'auto' && effectiveInstruct ? ` · instruction: ${effectiveInstruct}` : ''}
                </p>
              </div>
              <button
                type="button"
                className="btn min-h-[36px] shrink-0 px-3 py-1.5 text-xs"
                onClick={() => {
                  if (generating) stopGeneration()
                  else void generate()
                }}
                disabled={generating ? false : Boolean(blockReason)}
                title={blockReason ?? undefined}
              >
                <Icon name={generating ? 'stop' : 'play'} size={14} />
                {generating ? 'Stop' : 'Generate'}
              </button>
            </div>
          </section>
        </div>

        <div className="min-w-0 space-y-4 xl:col-span-5">
          <OutputStage
            status={status}
            error={error}
            output={output}
            phaseDetail={phaseDetail}
            blockReason={blockReason}
            connected={connected}
            mode={draft.mode}
            voiceLabel={voiceLabel}
            languageName={languageName(draft.language)}
            progressive={draft.progressive}
            responseFormat={uiResponseFormat}
            summary={summary}
            mockServer={health?.mode === 'mock'}
            onGenerate={() => void generate()}
            onStop={stopGeneration}
            onOpenConnect={onOpenConnect}
            onOpenSettings={() => setSettingsOpen(true)}
          />

          <TakeHistory
            history={history}
            onReplay={handleReplay}
            onDelete={(id) => setHistory((current) => current.filter((take) => take.id !== id))}
            onClear={() => setHistory([])}
            onImport={handleImportHistory}
            notify={notify}
          />
        </div>
      </div>

      <ReferenceCreator
        open={creatorOpen}
        onClose={() => setCreatorOpen(false)}
        api={api}
        connected={connected}
        mock={health?.mode === 'mock'}
        initialLanguage={draft.language}
        onCreated={handleCreatedPrompt}
        notify={notify}
      />

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={draft.settings}
        onChange={(next) => patchDraft({ settings: next })}
        progressive={draft.progressive}
        onProgressiveChange={(next) => patchDraft({ progressive: next })}
        responseFormat={uiResponseFormat}
        onResponseFormatChange={(next) => patchDraft({ responseFormat: next })}
        formats={availableFormats}
      />
    </div>
  )
}
