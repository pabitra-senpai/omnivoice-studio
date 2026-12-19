import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { Icon } from '../../components/Icon'
import { describeApiError } from '../../lib/api'
import type { ApiClient } from '../../lib/api'
import { buildBatchSample, parseBatchJsonl } from '../../lib/batch'
import { MAX_BATCH_ITEMS } from '../../lib/constants'
import { getItem, setItem, STORAGE_KEYS } from '../../lib/storage'
import type { Health, PromptMeta, StageError, ToastKind } from '../../lib/types'
import { downloadBlob, formatBytes, isAbortError } from '../../lib/utils'

export interface BatchViewProps {
  api: ApiClient | null
  connected: boolean
  health: Health | null
  prompts: PromptMeta[]
  notify: (kind: ToastKind, title: string, message?: string) => void
  onOpenConnect: () => void
}

interface BatchOutput {
  blob: Blob
  mock: boolean
  rows: number
  completedAt: number
}

const MAX_BATCH_FILE_BYTES = 512 * 1024

function loadBatchDraft(): string {
  const stored = getItem<unknown>(STORAGE_KEYS.batchDraft, null)
  return typeof stored === 'string' ? stored : buildBatchSample()
}

export function BatchView({ api, connected, health, prompts, notify, onOpenConnect }: BatchViewProps) {
  const [text, setText] = useState(loadBatchDraft)
  const [running, setRunning] = useState(false)
  const [stopped, setStopped] = useState(false)
  const [runError, setRunError] = useState<StageError | null>(null)
  const [output, setOutput] = useState<BatchOutput | null>(null)
  const [uploadError, setUploadError] = useState('')

  const fileRef = useRef<HTMLInputElement>(null)
  const runRef = useRef<{ id: string; controller: AbortController } | null>(null)

  const mock = health?.mode === 'mock'
  const rowLimit = health?.limits.max_batch_items || MAX_BATCH_ITEMS
  const parsed = useMemo(() => parseBatchJsonl(text), [text])
  const tooManyRows = parsed.items.length > rowLimit
  const blockingErrors = tooManyRows
    ? [
        ...parsed.errors.filter((item) => item.line !== 0),
        {
          line: 0,
          message: `The server accepts at most ${rowLimit} rows per batch. Remove ${parsed.items.length - rowLimit} or split the run.`,
        },
      ]
    : parsed.errors
  const canRun =
    Boolean(api) && connected && !running && parsed.items.length > 0 && blockingErrors.length === 0

  useEffect(() => {
    setItem(STORAGE_KEYS.batchDraft, text)
  }, [text])

  // Abort an in-flight ZIP when the view unmounts.
  useEffect(() => {
    return () => {
      const active = runRef.current
      if (active) {
        runRef.current = null
        active.controller.abort()
      }
    }
  }, [])

  const updateText = (next: string) => {
    setStopped(false)
    setRunError(null)
    setUploadError('')
    setText(next)
  }

  const loadSample = () => {
    updateText(buildBatchSample(prompts[0], mock))
    setOutput(null)
    notify(
      'info',
      'Sample batch loaded',
      prompts[0]
        ? `Includes one cloned row using “${prompts[0].name}”. Edit the JSONL freely.`
        : 'Three clean rows: auto, designed and a non-verbal sigh. Edit the JSONL freely.',
    )
  }

  const handleUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setUploadError('')
    if (file.size > MAX_BATCH_FILE_BYTES) {
      setUploadError('That file is larger than 512 KB — much more than 16 JSONL rows need.')
      return
    }
    try {
      const raw = await file.text()
      updateText(raw.replace(/\r\n/g, '\n'))
      setOutput(null)
      notify('success', `Loaded ${file.name}`, 'Rows were parsed locally. Nothing was sent until you press Run batch.')
    } catch {
      setUploadError('Could not read that file. Save it as UTF-8 JSONL or plain text and try again.')
    }
  }

  const run = async () => {
    if (!api || !canRun) return
    const runId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const controller = new AbortController()
    runRef.current = { id: runId, controller }
    setRunning(true)
    setStopped(false)
    setRunError(null)
    setOutput(null)
    const rowCount = parsed.items.length
    try {
      const result = await api.batch(parsed.items, controller.signal)
      if (runRef.current?.id !== runId) return
      setOutput({ blob: result.blob, mock: result.mock, rows: rowCount, completedAt: Date.now() })
      notify(
        'success',
        `Batch ZIP ready — ${rowCount} ${rowCount === 1 ? 'row' : 'rows'}`,
        result.mock
          ? 'MOCK mode: every WAV inside is a synthetic tone, not speech.'
          : 'Includes manifest.json plus one audio file per row. Download and keep the ZIP.',
      )
    } catch (error) {
      if (runRef.current?.id !== runId) return
      if (isAbortError(error)) return
      const detail = describeApiError(error)
      setRunError(detail)
      notify('error', 'Batch failed', detail.hint ? `${detail.message} ${detail.hint}` : detail.message)
    } finally {
      if (runRef.current?.id === runId) {
        runRef.current = null
        setRunning(false)
      }
    }
  }

  const stop = () => {
    const active = runRef.current
    if (!active) return
    runRef.current = null
    active.controller.abort()
    setRunning(false)
    setStopped(true)
  }

  const downloadZip = () => {
    if (!output) return
    downloadBlob(output.blob, 'omnivoice-batch.zip')
    if (output.mock) {
      notify('info', 'Downloaded omnivoice-batch.zip', 'Mock archive: placeholder tones and a labelled manifest, never speech.')
    } else {
      notify('success', 'Downloaded omnivoice-batch.zip', `${output.rows} audio ${output.rows === 1 ? 'file' : 'files'} plus manifest.json.`)
    }
  }

  return (
    <div className="view-shell">
      <header className="mb-5 flex flex-col gap-4 lg:mb-7 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <span className="eyebrow">Production queue · JSONL to ZIP</span>
          <h1 className="mt-2.5 font-display text-[clamp(1.9rem,4.6vw,3rem)] font-semibold leading-[1.02] tracking-[-0.04em] text-ink">
            A whole <span className="text-gradient">rundown, one ZIP.</span>
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted">
            Describe each line as one JSON object — auto voice, designed voice or cloned prompt — and OmniVoice renders
            them in order on the notebook GPU. The finished archive contains every take plus a{' '}
            <code className="font-mono text-[0.76rem] text-ink">manifest.json</code>.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button type="button" className="btn min-h-[38px] px-3 py-1.5 text-xs" onClick={loadSample}>
            <Icon name="book" size={15} />
            Load sample
          </button>
          <button
            type="button"
            className="btn min-h-[38px] px-3 py-1.5 text-xs"
            onClick={() => fileRef.current?.click()}
            disabled={running}
          >
            <Icon name="upload" size={15} />
            Upload file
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
              You can draft and validate JSONL offline — it stays in this browser. Start the free-GPU notebook and
              connect its tunnel URL to render the ZIP.
            </span>
          </div>
          <button type="button" className="btn btn-primary min-h-[38px] shrink-0 px-3.5 py-1.5 text-xs" onClick={onOpenConnect}>
            <Icon name="plug" size={15} />
            Connect
          </button>
        </div>
      )}

      {connected && mock && (
        <div className="notice notice-warn mb-5">
          <span className="notice-icon">
            <Icon name="alert" size={18} />
          </span>
          <div>
            <span className="notice-title">Mock server — this ZIP will contain synthetic tones, not speech</span>
            MOCK mode exercises the full JSONL → ZIP path without a GPU. Every returned WAV is a placeholder tone labelled
            in the manifest; never mistake it for a cloned or designed voice.
          </div>
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-12">
        <div className="min-w-0 space-y-4 xl:col-span-7">
          <section className="panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5 sm:px-5">
              <div className="min-w-0">
                <span className="eyebrow">Batch script</span>
                <h2 className="card-title mt-1 text-base text-ink sm:text-lg">JSONL input</h2>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`badge ${parsed.items.length > 0 ? 'badge-accent' : ''}`}>
                  {parsed.items.length} / {rowLimit} rows
                </span>
                {blockingErrors.length > 0 && (
                  <span className="badge badge-bad">
                    {blockingErrors.length} {blockingErrors.length === 1 ? 'issue' : 'issues'}
                  </span>
                )}
              </div>
            </div>

            <div className="px-4 py-4 sm:px-5">
              <input
                ref={fileRef}
                type="file"
                accept=".jsonl,.json,.txt,application/x-ndjson,application/json,text/plain"
                className="sr-only"
                onChange={(event) => void handleUpload(event)}
              />

              <p className="mb-2 text-xs leading-relaxed text-muted">
                One JSON object per line. Required: <code className="font-mono text-[0.72rem] text-ink">text</code>.
                Optional: <code className="font-mono text-[0.72rem] text-ink">id</code>,{' '}
                <code className="font-mono text-[0.72rem] text-ink">mode</code> (default auto),{' '}
                <code className="font-mono text-[0.72rem] text-ink">language</code>,{' '}
                <code className="font-mono text-[0.72rem] text-ink">instruct</code>,{' '}
                <code className="font-mono text-[0.72rem] text-ink">prompt_id</code> and any generation parameter such as{' '}
                <code className="font-mono text-[0.72rem] text-ink">num_step</code> or{' '}
                <code className="font-mono text-[0.72rem] text-ink">seed</code>.
              </p>

              <textarea
                className="field min-h-[340px] resize-y whitespace-pre font-mono text-[0.76rem] leading-relaxed sm:min-h-[420px]"
                value={text}
                spellCheck={false}
                aria-label="JSONL batch input"
                placeholder='{"id":"line_1","text":"Hello from OmniVoice.","mode":"auto","language":"en"}'
                onChange={(event) => updateText(event.target.value)}
                disabled={running}
              />

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-ghost min-h-[32px] px-2.5 py-1 text-xs"
                    onClick={() => fileRef.current?.click()}
                    disabled={running}
                  >
                    <Icon name="upload" size={13} />
                    Read .jsonl file
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost min-h-[32px] px-2.5 py-1 text-xs"
                    onClick={() => updateText('')}
                    disabled={running || !text}
                  >
                    <Icon name="trash" size={13} />
                    Clear editor
                  </button>
                </div>
                <span className="font-mono text-[0.64rem] text-faint">
                  {text.split(/\r?\n/).filter((line) => line.trim()).length} non-empty lines · draft saved locally
                </span>
              </div>

              {uploadError && (
                <p className="mt-2.5 text-xs leading-relaxed text-bad" role="alert">
                  {uploadError}
                </p>
              )}

              {blockingErrors.length > 0 && (
                <div className="notice notice-bad mt-3.5" role="alert">
                  <span className="notice-icon">
                    <Icon name="alert" size={17} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <span className="notice-title">
                      {blockingErrors.length} {blockingErrors.length === 1 ? 'row needs' : 'rows need'} fixing before this batch can run
                    </span>
                    <ul className="mt-1.5 space-y-1 text-xs leading-relaxed">
                      {blockingErrors.slice(0, 8).map((issue, index) => (
                        <li key={`${issue.line}-${index}`} className="break-words">
                          <span className="font-mono text-[0.7rem] text-ink">
                            {issue.line > 0 ? `Line ${issue.line}` : 'Batch'}
                          </span>
                          {' · '}
                          {issue.message}
                        </li>
                      ))}
                    </ul>
                    {blockingErrors.length > 8 && (
                      <p className="mt-1.5 text-xs text-faint">
                        + {blockingErrors.length - 8} more {blockingErrors.length - 8 === 1 ? 'issue' : 'issues'} below.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="min-w-0 space-y-4 xl:col-span-5">
          <section className="panel overflow-hidden" aria-label="Render queue">
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5">
              <div className="min-w-0">
                <span className="eyebrow">Render queue</span>
                <h2 className="card-title mt-1 text-base text-ink sm:text-lg">Run the batch</h2>
              </div>
              <span className={`badge ${running ? 'badge-accent' : output ? 'badge-good' : ''}`} aria-live="polite">
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {running ? 'Rendering' : output ? 'Archive ready' : stopped ? 'Stopped' : 'Standing by'}
              </span>
            </div>

            <div className="relative overflow-hidden px-4 py-5 sm:px-5">
              <div className="stage-grid pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />

              <div className="relative flex items-center gap-3.5">
                <div className="stage-orb !h-[72px] !w-[72px]" data-active={running ? 'true' : 'false'} aria-hidden="true">
                  <Icon name={running ? 'layers' : output ? 'package' : 'layers'} size={26} className="stage-orb-icon" strokeWidth={1.9} />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-base font-semibold text-ink">
                    {running
                      ? `Rendering ${parsed.items.length} ${parsed.items.length === 1 ? 'row' : 'rows'}…`
                      : output
                        ? `${output.rows} ${output.rows === 1 ? 'take' : 'takes'} zipped`
                        : 'Ready when you are'}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    {running
                      ? 'The server renders rows one at a time. The ZIP is returned only after every row finishes, so keep this tab open.'
                      : output
                        ? `${formatBytes(output.blob.size)} archive · manifest.json included · ${output.mock ? 'mock tones' : '24 kHz audio files'}`
                        : `${parsed.items.length} valid ${parsed.items.length === 1 ? 'row' : 'rows'} queued. The server renders them sequentially and sends one ZIP at the end.`}
                  </p>
                </div>
              </div>

              {output && !running && (
                <div className="relative mt-4 rounded-2xl border border-line bg-bg-2 p-3.5">
                  <div className="flex items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                      <Icon name="package" size={19} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-mono text-xs text-ink">omnivoice-batch.zip</span>
                        {output.mock && <span className="badge badge-warn">Mock</span>}
                      </div>
                      <p className="mt-0.5 font-mono text-[0.64rem] text-faint">
                        {formatBytes(output.blob.size)} · {output.rows} {output.rows === 1 ? 'file' : 'files'} + manifest
                      </p>
                    </div>
                  </div>
                  {output.mock && (
                    <div className="notice notice-warn mt-3">
                      <span className="notice-icon">
                        <Icon name="alert" size={16} />
                      </span>
                      <div>
                        <span className="notice-title">Synthetic placeholder archive</span>
                        Every WAV inside was generated by the MOCK engine as a tone pattern. It is not speech, not a clone
                        and not a real render.
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(runError || stopped) && !running && (
                <div className={`notice mt-4 ${runError ? 'notice-bad' : 'notice-warn'}`} role="alert">
                  <span className="notice-icon">
                    <Icon name={runError ? 'alert' : 'stop'} size={16} />
                  </span>
                  <div className="min-w-0">
                    <span className="notice-title">{runError ? 'Batch failed' : 'Batch stopped'}</span>
                    {runError ? (
                      <>
                        <span className="break-words">{runError.message}</span>
                        {runError.hint && <span className="mt-1 block break-words text-xs opacity-85">{runError.hint}</span>}
                      </>
                    ) : (
                      'The request was aborted before the ZIP arrived. Nothing was added to your downloads and your JSONL is untouched.'
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2.5 border-t border-line px-4 py-4 sm:px-5">
              {running ? (
                <button type="button" className="btn btn-danger w-full" onClick={stop}>
                  <Icon name="stop" size={17} />
                  Stop batch
                </button>
              ) : !connected ? (
                <>
                  <button type="button" className="btn btn-primary w-full" onClick={onOpenConnect}>
                    <Icon name="plug" size={17} />
                    Connect a studio server
                  </button>
                  <p className="text-center text-xs leading-relaxed text-faint">
                    The batch is rendered by your own Colab or Kaggle backend — this static site stores only the draft.
                  </p>
                </>
              ) : output ? (
                <>
                  <button type="button" className="btn btn-primary min-h-[48px] w-full" onClick={downloadZip}>
                    <Icon name="download" size={17} />
                    Download omnivoice-batch.zip · {formatBytes(output.blob.size)}
                  </button>
                  <button type="button" className="btn w-full" onClick={() => void run()} disabled={!canRun}>
                    <Icon name="refresh" size={16} />
                    Run batch again
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-primary min-h-[50px] w-full text-[0.95rem]" onClick={() => void run()} disabled={!canRun}>
                    <Icon name="layers" size={18} />
                    Run batch
                    <span className="ml-1 rounded-md border border-black/15 bg-black/10 px-1.5 py-0.5 font-mono text-[0.6rem] font-medium uppercase tracking-wider opacity-80">
                      {parsed.items.length} {parsed.items.length === 1 ? 'row' : 'rows'} → ZIP
                    </span>
                  </button>
                  {blockingErrors.length > 0 && (
                    <p className="text-center text-xs leading-relaxed text-warn">
                      Fix the highlighted {blockingErrors.length === 1 ? 'issue' : 'issues'} in the JSONL before running.
                    </p>
                  )}
                  {blockingErrors.length === 0 && parsed.items.length === 0 && (
                    <p className="text-center text-xs leading-relaxed text-warn">
                      Add at least one JSONL row — or load the sample to see the shape.
                    </p>
                  )}
                  {blockingErrors.length === 0 && parsed.items.length > 0 && (
                    <p className="text-center text-xs leading-relaxed text-faint">
                      Rows render sequentially on the GPU. Large scripts at high step counts can take a while — the ZIP
                      appears once the last row is encoded.
                    </p>
                  )}
                </>
              )}
            </div>
          </section>

          <section className="panel-quiet p-4 sm:p-5" aria-label="Batch notes">
            <span className="eyebrow">How batch really works</span>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-muted">
              <li className="flex gap-2">
                <Icon name="check" size={14} className="mt-0.5 shrink-0 text-accent" />
                <span>
                  Up to <strong className="font-medium text-ink">{rowLimit} rows</strong> per request. Each row accepts the
                  same fields as <code className="font-mono text-[0.7rem] text-ink">POST /tts</code>, so you can mix auto,
                  design and clone rows in one batch.
                </span>
              </li>
              <li className="flex gap-2">
                <Icon name="check" size={14} className="mt-0.5 shrink-0 text-accent" />
                <span>
                  The response is one <strong className="font-medium text-ink">ZIP</strong> containing{' '}
                  <code className="font-mono text-[0.7rem] text-ink">manifest.json</code> and one audio file per row, built
                  only after every row finishes. Every row is validated first: an invalid row returns a JSON error naming
                  it (e.g. <code className="font-mono text-[0.7rem] text-ink">Row 2: …</code>) and no ZIP is produced.
                </span>
              </li>
              <li className="flex gap-2">
                <Icon name="check" size={14} className="mt-0.5 shrink-0 text-accent" />
                <span>
                  The archive arrives only after every row has finished. This is <strong className="font-medium text-ink">not</strong>{' '}
                  frame-level or progressive streaming — use the Studio&apos;s sentence-progressive mode for live playback.
                </span>
              </li>
              <li className="flex gap-2">
                <Icon name="check" size={14} className="mt-0.5 shrink-0 text-accent" />
                <span>
                  Only this JSONL draft is saved locally in your browser. Nothing is uploaded until you press Run batch, and
                  the ZIP is never stored by this static site.
                </span>
              </li>
              <li className="flex gap-2">
                <Icon name="info" size={14} className="mt-0.5 shrink-0 text-aqua" />
                <span>
                  Duplicate row ids or unsafe characters are sanitized server-side for filenames; the manifest keeps the
                  mapping from row to file.
                </span>
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  )
}
