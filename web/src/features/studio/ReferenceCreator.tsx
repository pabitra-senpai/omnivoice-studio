import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { Icon } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { Select } from '../../components/Select'
import { Toggle } from '../../components/Toggle'
import { Waveform } from '../../components/Waveform'
import { describeApiError } from '../../lib/api'
import type { ApiClient } from '../../lib/api'
import { computePeaks, decodeToReferenceWav, pcm16ToFloat32 } from '../../lib/audio'
import { MAX_REF_SECONDS, MIN_REF_SECONDS } from '../../lib/constants'
import { LANGUAGE_SELECT_OPTIONS, isKnownLanguage } from '../../lib/languages'
import type { PromptMeta, StageError, ToastKind } from '../../lib/types'
import { cn, formatDuration } from '../../lib/utils'

export interface ReferenceCreatorProps {
  open: boolean
  onClose: () => void
  api: ApiClient | null
  connected: boolean
  mock: boolean
  initialLanguage?: string
  onCreated: (prompt: PromptMeta, mock: boolean) => void
  notify: (kind: ToastKind, title: string, message?: string) => void
}

interface PreparedClip {
  blob: Blob
  duration: number
  peaks: number[]
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Could not read that clip. Try a short WAV, MP3 or M4A file.'
}

export function ReferenceCreator(props: ReferenceCreatorProps) {
  // Mount the dialog only while open so every recording starts clean.
  if (!props.open) return null
  return <ReferenceDialog {...props} />
}

function ReferenceDialog({
  onClose,
  api,
  connected,
  mock,
  initialLanguage = '',
  onCreated,
  notify,
}: ReferenceCreatorProps) {
  const [name, setName] = useState('')
  const [refText, setRefText] = useState('')
  const [language, setLanguage] = useState(isKnownLanguage(initialLanguage) || initialLanguage === '' ? initialLanguage : '')
  const [source, setSource] = useState<'upload' | 'record'>('upload')
  const [clip, setClip] = useState<PreparedClip | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [clipError, setClipError] = useState('')
  const [decoding, setDecoding] = useState(false)
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [consent, setConsent] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<StageError | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const mountedRef = useRef(true)
  const discardRef = useRef(false)
  const previewUrlRef = useRef('')

  const recorderSupported =
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)

  const setPreview = useCallback((blob: Blob | null) => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    const next = blob ? URL.createObjectURL(blob) : ''
    previewUrlRef.current = next
    setPreviewUrl(next)
  }, [])

  const clearTimer = useCallback(() => {
    if (tickRef.current !== null) {
      clearInterval(tickRef.current)
      tickRef.current = null
    }
  }, [])

  const releaseStream = useCallback(() => {
    const stream = streamRef.current
    streamRef.current = null
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop()
        } catch {
          // ignore
        }
      }
    }
  }, [])

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current
    clearTimer()
    setRecording(false)
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        // ignore
      }
    }
  }, [clearTimer])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      discardRef.current = true
      clearTimer()
      const recorder = recorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch {
          // ignore
        }
      }
      recorderRef.current = null
      releaseStream()
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current)
        previewUrlRef.current = ''
      }
    }
  }, [clearTimer, releaseStream])

  const prepareBlob = useCallback(
    async (raw: Blob) => {
      setDecoding(true)
      setClipError('')
      try {
        const prepared = await decodeToReferenceWav(raw)
        let peaks: number[] = []
        try {
          const wavBuffer = await prepared.blob.slice(44).arrayBuffer()
          peaks = computePeaks(pcm16ToFloat32(wavBuffer), 64)
        } catch {
          peaks = []
        }
        if (!mountedRef.current) return
        setClip({ blob: prepared.blob, duration: prepared.duration, peaks })
        setPreview(prepared.blob)
        if (prepared.duration < MIN_REF_SECONDS) {
          setClipError(`This clip is ${prepared.duration.toFixed(1)}s — record or upload at least ${MIN_REF_SECONDS} seconds.`)
        } else if (prepared.duration > MAX_REF_SECONDS) {
          setClipError(`This clip is ${prepared.duration.toFixed(1)}s — trim it to ${MAX_REF_SECONDS} seconds or less.`)
        }
      } catch (error) {
        if (!mountedRef.current) return
        setClip(null)
        setPreview(null)
        setClipError(errorMessage(error))
      } finally {
        if (mountedRef.current) setDecoding(false)
      }
    },
    [setPreview],
  )

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    setSource('upload')
    void prepareBlob(file)
    event.target.value = ''
  }

  const startRecording = async () => {
    if (!recorderSupported || recording || decoding) return
    setClipError('')
    setClip(null)
    setPreview(null)
    setElapsed(0)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current = stream
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
      const mimeType = preferred.find((type) => {
        try {
          return MediaRecorder.isTypeSupported(type)
        } catch {
          return false
        }
      })
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      recorderRef.current = recorder
      chunksRef.current = []
      discardRef.current = false
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data)
      }
      recorder.onstop = () => {
        clearTimer()
        const chunks = chunksRef.current
        chunksRef.current = []
        recorderRef.current = null
        releaseStream()
        if (discardRef.current || !mountedRef.current) return
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
        if (blob.size === 0) {
          setClipError('The recording was empty. Try again, a little closer to the microphone.')
          return
        }
        void prepareBlob(blob)
      }
      recorder.onerror = () => {
        clearTimer()
        setRecording(false)
        setClipError('The browser recorder hit an error. Try uploading a clip instead.')
      }
      recorder.start(250)
      setRecording(true)
      setSource('record')
      const startedAt = performance.now()
      tickRef.current = setInterval(() => {
        const seconds = (performance.now() - startedAt) / 1000
        if (!mountedRef.current) return
        setElapsed(Math.min(seconds, MAX_REF_SECONDS))
        if (seconds >= MAX_REF_SECONDS) stopRecording()
      }, 100)
    } catch (error) {
      clearTimer()
      releaseStream()
      setRecording(false)
      setClipError(
        error instanceof Error && error.name === 'NotAllowedError'
          ? 'Microphone access was blocked. Allow it in the browser, or upload a clip instead.'
          : 'Could not start the microphone. Check that one is connected, or upload a clip.',
      )
    }
  }

  const cancelRecording = () => {
    discardRef.current = true
    chunksRef.current = []
    setElapsed(0)
    stopRecording()
    setClipError('')
  }

  const durationOk = Boolean(clip && clip.duration >= MIN_REF_SECONDS && clip.duration <= MAX_REF_SECONDS)
  const cleanName = name.trim()
  const nameOk = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$/.test(cleanName) && !/[ _-]$/.test(cleanName)
  const canSubmit = Boolean(api && connected && clip && durationOk && nameOk && consent && !submitting && !recording && !decoding)

  const validationHint = !connected
    ? 'Connect a studio server before creating a saved voice.'
    : !clip || !durationOk
      ? `Add a clean single-speaker clip between ${MIN_REF_SECONDS} and ${MAX_REF_SECONDS} seconds.`
      : !nameOk
        ? 'Name it with 1–32 letters, digits, spaces, dashes or underscores.'
        : !consent
          ? 'Confirm you own the voice or have permission to clone it.'
          : ''

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canSubmit || !api || !clip || submitting) return
    setSubmitting(true)
    setSubmitError(null)
    try {
      const result = await api.cloneVoice({
        audio: clip.blob,
        filename: 'reference.wav',
        name: cleanName,
        refText: refText.trim(),
        language: language || undefined,
        consent,
      })
      if (!mountedRef.current) return
      onCreated(result.prompt, result.mock)
      notify(
        'success',
        `Voice prompt “${result.prompt.name}” saved`,
        result.mock
          ? 'MOCK mode stored a labelled placeholder, not a real cloned voice.'
          : 'Reusable on this notebook’s disk. Download the .pt file to keep it across sessions.',
      )
      onClose()
    } catch (error) {
      if (mountedRef.current) setSubmitError(describeApiError(error))
    } finally {
      if (mountedRef.current) setSubmitting(false)
    }
  }

  const languageOptions = useMemo(() => {
    const agnostic = {
      value: '',
      label: 'Language-agnostic',
      meta: 'skip',
      description: 'Optional label for this reference clip',
    }
    return [agnostic, ...LANGUAGE_SELECT_OPTIONS.filter((option) => option.value !== '')]
  }, [])

  return (
    <Modal
      open
      onClose={() => {
        if (!submitting) onClose()
      }}
      size="lg"
      title="New reference clip"
      subtitle="A 3–10 second clean clip becomes a reusable voice prompt. OmniVoice clones zero-shot — no training step."
    >
      <form onSubmit={submit} className="space-y-5">
        {mock && (
          <div className="notice notice-warn">
            <span className="notice-icon">
              <Icon name="alert" size={17} />
            </span>
            <div>
              <span className="notice-title">Mock server connected</span>
              The clip is still validated and stored, but the prompt is a labelled placeholder. MOCK mode never clones a
              real voice.
            </div>
          </div>
        )}

        <div>
          <span className="label-mono mb-2">1 · Choose a source</span>
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              className={cn(
                'flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors',
                source === 'upload' ? 'border-accent bg-accent-soft' : 'border-line bg-bg-2 hover:border-line-strong',
              )}
              aria-pressed={source === 'upload'}
              onClick={() => setSource('upload')}
              disabled={recording}
            >
              <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl', source === 'upload' ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-muted')}>
                <Icon name="upload" size={17} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">Upload audio</span>
                <span className="mt-0.5 block text-[0.7rem] text-faint">WAV, MP3, M4A, OGG or WebM</span>
              </span>
            </button>
            <button
              type="button"
              className={cn(
                'flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors',
                source === 'record' ? 'border-accent bg-accent-soft' : 'border-line bg-bg-2 hover:border-line-strong',
                !recorderSupported && 'cursor-not-allowed opacity-50',
              )}
              aria-pressed={source === 'record'}
              onClick={() => setSource('record')}
              disabled={!recorderSupported || recording}
              title={recorderSupported ? undefined : 'MediaRecorder is not available in this browser.'}
            >
              <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl', source === 'record' ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-muted')}>
                <Icon name="record" size={17} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">Record here</span>
                <span className="mt-0.5 block text-[0.7rem] text-faint">
                  {recorderSupported ? 'Auto-stops at 10 seconds' : 'Not supported in this browser'}
                </span>
              </span>
            </button>
          </div>

          {source === 'upload' ? (
            <div className="mt-3">
              <input ref={fileInputRef} type="file" accept="audio/*" className="sr-only" onChange={handleFile} />
              <button
                type="button"
                className="flex w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-line-strong bg-bg-2 px-4 py-5 text-center transition-colors hover:border-accent"
                onClick={() => fileInputRef.current?.click()}
                disabled={decoding || recording}
              >
                <span className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 text-accent">
                  {decoding ? <Icon name="refresh" size={18} className="animate-dash-spin" /> : <Icon name="upload" size={18} />}
                </span>
                <span className="text-sm font-medium text-ink">
                  {decoding ? 'Decoding and preparing WAV…' : 'Select an audio clip'}
                </span>
                <span className="text-xs text-faint">Converted in your browser to 24 kHz mono WAV. Nothing is uploaded until you save.</span>
              </button>
            </div>
          ) : (
            <div className="mt-3 flex flex-col items-center gap-3 rounded-2xl border border-line bg-bg-2 px-4 py-5 text-center">
              <div className="flex items-center gap-2">
                <span className={cn('h-2.5 w-2.5 rounded-full', recording ? 'animate-pulse bg-bad' : 'bg-line-strong')} />
                <span className="font-mono text-sm tabular-nums text-ink">
                  {Math.min(elapsed, MAX_REF_SECONDS).toFixed(1)}s
                  <span className="text-faint"> / {MAX_REF_SECONDS}.0s</span>
                </span>
              </div>
              <Waveform peaks={[]} active={recording} bars={48} compact className="max-w-sm" />
              {recording ? (
                <button type="button" className="btn btn-danger" onClick={stopRecording}>
                  <Icon name="stop" size={16} />
                  Stop &amp; use clip
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void startRecording()}
                  disabled={!recorderSupported || decoding}
                >
                  <Icon name="record" size={17} />
                  {elapsed > 0 ? 'Record again' : 'Start recording'}
                </button>
              )}
              {recording && elapsed < MAX_REF_SECONDS && (
                <button type="button" className="btn btn-ghost min-h-[32px] px-2.5 py-1 text-xs" onClick={cancelRecording}>
                  Discard this recording
                </button>
              )}
              <p className="text-xs leading-relaxed text-faint">
                Read one clean sentence aloud. Keep background noise low and aim for 3–10 seconds.
              </p>
            </div>
          )}

          {clipError && (
            <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-relaxed text-bad" role="alert">
              <Icon name="alert" size={14} className="mt-0.5 shrink-0" />
              <span>{clipError}</span>
            </p>
          )}

          {clip && (
            <div className="mt-3 rounded-2xl border border-line bg-bg-2 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="badge badge-accent">Clip ready</span>
                <span className="font-mono text-[0.66rem] text-faint">
                  {formatDuration(clip.duration)} · 24 kHz mono WAV
                </span>
              </div>
              <Waveform peaks={clip.peaks} bars={64} compact className="mt-2.5" />
              {previewUrl && <audio controls src={previewUrl} className="mt-2.5 h-9 w-full" preload="metadata" />}
            </div>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="ref-name" className="label-mono mb-1.5">
              2 · Voice name
            </label>
            <input
              id="ref-name"
              type="text"
              className="field"
              placeholder="e.g. Studio Narrator"
              value={name}
              maxLength={32}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
              disabled={submitting}
            />
            <p className="mt-1.5 text-xs text-faint">1–32 letters, digits, spaces, dashes or underscores.</p>
          </div>
          <Select
            label="Language label · optional"
            options={languageOptions}
            value={language}
            onChange={setLanguage}
            searchPlaceholder="Search 646 languages…"
            disabled={submitting}
          />
        </div>

        <div>
          <label htmlFor="ref-text" className="label-mono mb-1.5">
            Reference transcript · optional
          </label>
          <textarea
            id="ref-text"
            className="field min-h-[84px] resize-y"
            placeholder="Exact words spoken in the clip. Leave empty and the server asks Whisper to transcribe it."
            value={refText}
            maxLength={1000}
            onChange={(event) => setRefText(event.target.value)}
            disabled={submitting}
          />
          <p className="mt-1.5 text-xs leading-relaxed text-faint">
            Supplying the exact transcript gives the cleanest clone. Empty means auto-transcribe with Whisper (the first
            use downloads the ASR model; mock mode skips it).
          </p>
        </div>

        <Toggle
          checked={consent}
          onChange={setConsent}
          label="I own this voice or have explicit permission to clone it"
          hint="Never clone a person without consent. Synthetic speech should be disclosed, and the model adds no watermark."
          disabled={submitting}
        />

        {submitError && (
          <div className="notice notice-bad" role="alert">
            <span className="notice-icon">
              <Icon name="alert" size={17} />
            </span>
            <div className="min-w-0">
              <span className="notice-title">Could not save this reference</span>
              <span className="break-words">{submitError.message}</span>
              {submitError.hint && <span className="mt-1 block text-xs opacity-85">{submitError.hint}</span>}
            </div>
          </div>
        )}

        <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-relaxed text-faint">
            {validationHint || 'Ready to save. The server re-checks WAV duration and consent.'}
          </p>
          <div className="flex gap-2 sm:shrink-0">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
              {submitting ? (
                <>
                  <Icon name="refresh" size={17} className="animate-dash-spin" />
                  Saving clip…
                </>
              ) : (
                <>
                  <Icon name="mic" size={17} />
                  Save voice prompt
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
