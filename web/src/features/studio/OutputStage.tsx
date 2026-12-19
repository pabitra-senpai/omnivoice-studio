import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../components/Icon'
import { Waveform } from '../../components/Waveform'
import { formatOptionLabel } from '../../lib/api'
import { MODE_LABELS } from '../../lib/constants'
import type { OutputTake, StageError, StudioStatus, TTSMode } from '../../lib/types'
import { clamp, cn, downloadBlob, formatBytes, formatClock, formatDuration } from '../../lib/utils'

export interface OutputStageProps {
  status: StudioStatus
  error: StageError | null
  output: OutputTake | null
  phaseDetail: string
  blockReason: string | null
  connected: boolean
  mode: TTSMode
  voiceLabel: string
  languageName: string
  progressive: boolean
  responseFormat: string
  summary: string[]
  mockServer: boolean
  onGenerate: () => void
  onStop: () => void
  onOpenConnect: () => void
  onOpenSettings: () => void
}

const STATUS_BADGE: Record<StudioStatus, { label: string; className: string }> = {
  idle: { label: 'Standing by', className: 'badge' },
  preparing: { label: 'Preparing', className: 'badge badge-accent' },
  streaming: { label: 'Streaming', className: 'badge badge-accent' },
  draining: { label: 'Finishing', className: 'badge badge-aqua' },
  done: { label: 'Take ready', className: 'badge badge-good' },
  error: { label: 'Needs attention', className: 'badge badge-bad' },
  cancelled: { label: 'Stopped', className: 'badge badge-warn' },
}

export function OutputStage({
  status,
  error,
  output,
  phaseDetail,
  blockReason,
  connected,
  mode,
  voiceLabel,
  languageName,
  progressive,
  responseFormat,
  summary,
  mockServer,
  onGenerate,
  onStop,
  onOpenConnect,
  onOpenSettings,
}: OutputStageProps) {
  const active = status === 'preparing' || status === 'streaming' || status === 'draining'
  const badge = STATUS_BADGE[status]

  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [audioDuration, setAudioDuration] = useState(0)

  useEffect(() => {
    setPlaying(false)
    setCurrent(0)
    setAudioDuration(0)
  }, [output?.url])

  const total = audioDuration > 0 ? audioDuration : (output?.seconds ?? 0)
  const progress = total > 0 ? clamp(current / total, 0, 1) : 0

  const togglePlay = () => {
    const audio = audioRef.current
    if (!audio) return
    if (playing) {
      audio.pause()
      return
    }
    if (audio.ended || (total > 0 && audio.currentTime >= total - 0.04)) {
      audio.currentTime = 0
      setCurrent(0)
    }
    void audio.play().catch(() => setPlaying(false))
  }

  const seek = (fraction: number) => {
    const audio = audioRef.current
    if (!audio || total <= 0) return
    const next = clamp(fraction, 0, 1) * total
    audio.currentTime = next
    setCurrent(next)
  }

  const handleDownload = () => {
    if (!output) return
    downloadBlob(output.blob, `omnivoice-${output.mode}-${output.format}.${output.format}`)
  }

  const downloadLabel = output
    ? `Download ${output.format.toUpperCase()} · ${formatBytes(output.blob.size)}`
    : ''

  return (
    <section className="panel overflow-hidden" aria-label="Output stage">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <span className="eyebrow">Output stage</span>
          <h2 className="card-title mt-1.5 text-lg text-ink sm:text-xl">
            {active ? 'On air' : output ? 'Your take' : status === 'error' ? 'Signal lost' : status === 'cancelled' ? 'Stopped' : 'Standing by'}
          </h2>
        </div>
        <span className={badge.className} aria-live="polite">
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          {badge.label}
        </span>
      </div>

      <div className="relative overflow-hidden px-5 pb-5 pt-6">
        <div className="stage-grid pointer-events-none absolute inset-0 opacity-70" aria-hidden="true" />

        <div className="relative flex flex-col items-center">
          <div className="stage-orb" data-active={active}>
            <span className="orb-ring" aria-hidden="true" />
            <span className="orb-ring orb-ring-2" aria-hidden="true" />
            <Icon name={output && !active ? 'check' : 'wave'} size={52} className="stage-orb-icon" strokeWidth={1.9} />
          </div>

          <p className="relative mt-6 max-w-sm text-center text-xs leading-relaxed text-muted" role="status" aria-live="polite">
            {phaseDetail}
          </p>
        </div>

        {active && (
          <div className="relative mt-5">
            <Waveform peaks={[]} active bars={64} className="opacity-90" />
            <div className="mt-2 flex items-center justify-between font-mono text-[0.64rem] uppercase tracking-wider text-faint">
              <span>{status === 'preparing' ? 'Request in flight' : status === 'draining' ? 'Playback tail' : 'Sentence-progressive PCM'}</span>
              <span>{mockServer ? 'Mock tones' : '24 kHz mono'}</span>
            </div>
          </div>
        )}

        {output && !active && (
          <div className="relative mt-5 rounded-2xl border border-line bg-bg-2 p-3.5">
            <Waveform
              peaks={output.peaks}
              progress={progress}
              onSeek={seek}
              bars={64}
              ariaLabel="Seek in the generated take"
            />
            <div className="mt-2.5 flex items-center gap-2.5">
              <button
                type="button"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-accent-ink shadow-[0_8px_24px_-10px_var(--accent-glow)] transition-transform hover:scale-[1.04]"
                onClick={togglePlay}
                aria-label={playing ? 'Pause take' : 'Play take'}
              >
                <Icon name={playing ? 'pause' : 'play'} size={18} />
              </button>
              <div className="min-w-0">
                <span className="block font-mono text-[0.72rem] tabular-nums text-ink">
                  {formatClock(current)} <span className="text-faint">/ {formatClock(total)}</span>
                </span>
                <span className="block truncate text-[0.68rem] text-faint">
                  {output.progressive ? 'Progressive stream · stitched to WAV' : `Single-pass · ${output.format.toUpperCase()}`}
                </span>
              </div>
              <span className={cn('ml-auto hidden sm:inline-flex', output.progressive ? 'badge badge-aqua' : 'badge')}>
                {output.progressive ? 'Progressive' : 'Single-pass'}
              </span>
            </div>
            <audio
              ref={audioRef}
              src={output.url}
              preload="metadata"
              className="hidden"
              onLoadedMetadata={(event) => {
                const value = event.currentTarget.duration
                setAudioDuration(Number.isFinite(value) && value > 0 ? value : 0)
              }}
              onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => {
                setPlaying(false)
                setCurrent(total)
              }}
            />
          </div>
        )}

        {output?.mock && !active && (
          <div className="notice notice-warn relative mt-4">
            <span className="notice-icon">
              <Icon name="alert" size={17} />
            </span>
            <div>
              <span className="notice-title">Synthetic mock take — not speech</span>
              This file was generated by the MOCK engine as a tone pattern. It is never a real voice, a clone, or a
              transcription.
            </div>
          </div>
        )}

        {status === 'error' && error && (
          <div className="notice notice-bad relative mt-4" role="alert">
            <span className="notice-icon">
              <Icon name="alert" size={17} />
            </span>
            <div className="min-w-0">
              <span className="notice-title">Generation failed</span>
              <span className="break-words">{error.message}</span>
              {error.hint && <span className="mt-1 block break-words text-xs opacity-85">{error.hint}</span>}
            </div>
          </div>
        )}

        {status === 'cancelled' && (
          <div className="notice notice-warn relative mt-4">
            <span className="notice-icon">
              <Icon name="stop" size={16} />
            </span>
            <div>
              <span className="notice-title">Take stopped</span>
              Partial audio was discarded and nothing was added to your take history. Your script and settings are
              untouched.
            </div>
          </div>
        )}

        {output && !active && (
          <dl className="relative mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {[
              ['Route', MODE_LABELS[output.mode]],
              ['Language', languageName],
              ['Length', formatDuration(output.seconds)],
              ['Format', output.format.toUpperCase()],
              ['Delivery', output.progressive ? 'Progressive' : 'Single-pass'],
              ['Source', output.mock ? 'Mock (synthetic)' : 'OmniVoice'],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0 rounded-xl border border-line bg-bg-2 px-2.5 py-2">
                <dt className="font-mono text-[0.58rem] uppercase tracking-[0.14em] text-faint">{label}</dt>
                <dd className="mt-0.5 truncate text-xs font-medium text-ink" title={value}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      <div className="space-y-2.5 border-t border-line px-5 py-4">
        {active ? (
          <button type="button" className="btn btn-danger w-full" onClick={onStop}>
            <Icon name="stop" size={17} />
            Stop generating
          </button>
        ) : !connected ? (
          <>
            <button type="button" className="btn btn-primary w-full" onClick={onOpenConnect}>
              <Icon name="plug" size={17} />
              Connect a studio server
            </button>
            <p className="text-center text-xs leading-relaxed text-faint">
              The site is a static interface. Start the free-GPU notebook, then paste its tunnel URL.
            </p>
          </>
        ) : output ? (
          <>
            <button type="button" className="btn btn-primary w-full" onClick={handleDownload}>
              <Icon name="download" size={17} />
              {downloadLabel}
            </button>
            <button type="button" className="btn w-full" onClick={onGenerate} disabled={Boolean(blockReason)}>
              <Icon name="refresh" size={16} />
              Generate again with these settings
            </button>
            {blockReason && <p className="text-center text-xs leading-relaxed text-warn">{blockReason}</p>}
          </>
        ) : (
          <>
            <button type="button" className="btn btn-primary min-h-[50px] w-full text-[0.95rem]" onClick={onGenerate} disabled={Boolean(blockReason)}>
              <Icon name="sparkles" size={18} />
              {mode === 'clone' ? 'Generate clone' : mode === 'design' ? 'Generate designed voice' : 'Generate auto voice'}
              <span className="ml-1 rounded-md border border-black/15 bg-black/10 px-1.5 py-0.5 font-mono text-[0.6rem] font-medium uppercase tracking-wider opacity-80">
                {progressive ? 'Stream' : responseFormat.toUpperCase()}
              </span>
            </button>
            {blockReason && (
              <p className="flex items-start justify-center gap-1.5 text-center text-xs leading-relaxed text-warn">
                <Icon name="info" size={14} className="mt-0.5 shrink-0" />
                <span>{blockReason}</span>
              </p>
            )}
            {!blockReason && (
              <p className="text-center text-xs leading-relaxed text-faint">
                {progressive
                  ? 'Playback begins as soon as the first sentence finishes decoding; the full take is saved as WAV.'
                  : 'Generation runs once, then the finished file lands here for playback and download.'}
              </p>
            )}
          </>
        )}
      </div>

      <div className="border-t border-line bg-bg-2 px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <span className="label-mono">Current setup</span>
          <button type="button" className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-surface-2 hover:text-ink" onClick={onOpenSettings}>
            <Icon name="sliders" size={14} />
            Tune engine
          </button>
        </div>
        <p className="mt-1.5 break-words text-xs leading-relaxed text-muted">
          <span className="font-medium text-ink">{MODE_LABELS[mode]}</span>
          <span className="text-faint"> · </span>
          {languageName}
          <span className="text-faint"> · </span>
          {progressive ? 'Progressive → WAV' : formatOptionLabel(responseFormat)}
        </p>
        <p className="mt-1 break-words text-[0.7rem] leading-relaxed text-faint" title={voiceLabel}>
          {voiceLabel}
        </p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {summary.map((item) => (
            <span key={item} className="badge">
              {item}
            </span>
          ))}
        </div>
      </div>
    </section>
  )
}
