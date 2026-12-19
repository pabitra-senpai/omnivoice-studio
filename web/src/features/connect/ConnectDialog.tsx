import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Icon } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { COLAB_URL, KAGGLE_NOTEBOOK_URL, KAGGLE_URL } from '../../lib/links'
import type { ConnectionConfig, ConnectionStatus, Health, StageError } from '../../lib/types'

export interface ConnectDialogProps {
  open: boolean
  onClose: () => void
  connection: ConnectionConfig
  status: ConnectionStatus
  health: Health | null
  error: StageError | null
  onConnect: (next: ConnectionConfig) => Promise<void>
  onDisconnect: () => void
}

export function ConnectDialog({
  open,
  onClose,
  connection,
  status,
  health,
  error,
  onConnect,
  onDisconnect,
}: ConnectDialogProps) {
  const [url, setUrl] = useState(connection.url)
  const [apiKey, setApiKey] = useState(connection.apiKey)

  useEffect(() => {
    if (open) {
      setUrl(connection.url)
      setApiKey(connection.apiKey)
    }
  }, [open, connection.url, connection.apiKey])

  const busy = status === 'connecting'
  const connected = status === 'connected' && health !== null

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    await onConnect({ url: url.trim(), apiKey: apiKey.trim() })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Connect a studio server"
      subtitle="The interface is static; all inference happens on a backend you control. Start the notebook, then paste its public URL here."
    >
      <div className="grid gap-5 md:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
        <div className="min-w-0 space-y-4">
          <div className="notice notice-info">
            <span className="notice-icon">
              <Icon name="lock" size={17} />
            </span>
            <div>
              <span className="notice-title">Your key never leaves this browser</span>
              The server URL and optional API key are kept in this browser&apos;s local storage and sent only to the
              server you enter below. The Pages site itself runs no inference.
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="studio-url" className="label-mono mb-1.5">
                Server URL
              </label>
              <input
                id="studio-url"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                className="field font-mono text-[0.82rem]"
                placeholder="https://your-tunnel.trycloudflare.com"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                disabled={busy}
              />
              <p className="mt-1.5 text-xs leading-relaxed text-faint">
                Use the <code className="font-mono text-[0.72rem]">https://….trycloudflare.com</code> URL printed by the
                notebook, or <code className="font-mono text-[0.72rem]">http://127.0.0.1:8000</code> when running
                locally.
              </p>
            </div>

            <div>
              <label htmlFor="studio-key" className="label-mono mb-1.5">
                API key · optional
              </label>
              <input
                id="studio-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                className="field font-mono text-[0.82rem]"
                placeholder="Only if API_KEY is set on the server"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                disabled={busy}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn btn-primary flex-1" disabled={busy || !url.trim()}>
                {busy ? (
                  <>
                    <Icon name="refresh" size={17} className="animate-dash-spin" />
                    Connecting…
                  </>
                ) : (
                  <>
                    <Icon name="plug" size={17} />
                    {connected ? 'Reconnect' : 'Connect'}
                  </>
                )}
              </button>
              {connected && (
                <button type="button" className="btn btn-ghost" onClick={onDisconnect} disabled={busy}>
                  Disconnect
                </button>
              )}
            </div>
          </form>

          {error && !connected && (
            <div className="notice notice-bad" role="alert">
              <span className="notice-icon">
                <Icon name="alert" size={17} />
              </span>
              <div className="min-w-0">
                <span className="notice-title">Could not connect</span>
                <span className="break-words">{error.message}</span>
                {error.hint && <span className="mt-1 block break-words text-xs opacity-85">{error.hint}</span>}
              </div>
            </div>
          )}

          {connected && health && (
            <div className="rounded-2xl border border-line bg-bg-2 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`badge ${health.mode === 'mock' ? 'badge-warn' : 'badge-good'}`}>
                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  {health.mode === 'mock' ? 'Mock server' : 'Live server'}
                </span>
                <span className="font-mono text-[0.68rem] text-faint">v{health.version}</span>
                {health.flashinfer && <span className="badge badge-aqua">FlashInfer</span>}
              </div>
              {health.mode === 'mock' && (
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  MOCK mode is connected. Every clip is a synthetic tone, never speech; reference prompts are placeholders
                  and Whisper/normalization are mocked.
                </p>
              )}
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                <div className="min-w-0">
                  <dt className="label-mono">Model</dt>
                  <dd className="mt-0.5 truncate font-mono text-[0.72rem] text-ink" title={health.model}>
                    {health.model}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="label-mono">Device</dt>
                  <dd className="mt-0.5 truncate font-mono text-[0.72rem] text-ink">{health.device}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="label-mono">Precision</dt>
                  <dd className="mt-0.5 truncate font-mono text-[0.72rem] text-ink">{health.dtype}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="label-mono">Sample rate</dt>
                  <dd className="mt-0.5 truncate font-mono text-[0.72rem] text-ink">
                    {(health.sample_rate / 1000).toFixed(1)} kHz
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="label-mono">Voices saved</dt>
                  <dd className="mt-0.5 truncate font-mono text-[0.72rem] text-ink">{health.prompts_count}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="label-mono">Languages</dt>
                  <dd className="mt-0.5 truncate font-mono text-[0.72rem] text-ink">{health.languages_count}</dd>
                </div>
              </dl>
              <p className="mt-3 break-words text-[0.7rem] leading-relaxed text-faint">
                Formats: {(health.formats.length ? health.formats : ['wav', 'pcm']).join(', ')} · Whisper:{' '}
                {health.asr_model || 'n/a'} · text limit {health.limits.max_text_chars} chars · reference clip{' '}
                {health.limits.min_ref_seconds}–{health.limits.max_ref_seconds} s · batch limit{' '}
                {health.limits.max_batch_items} rows.
              </p>
            </div>
          )}
        </div>

        <aside className="min-w-0 space-y-4 rounded-2xl border border-line bg-bg-2 p-4 sm:p-5">
          <div>
            <span className="eyebrow">Free GPU backend</span>
            <h3 className="card-title mt-2 text-base text-ink">Three steps on a T4</h3>
          </div>
          <ol className="space-y-3 text-sm leading-relaxed text-muted">
            <li className="flex gap-2.5">
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border border-line-strong font-mono text-[0.65rem] text-ink">
                1
              </span>
              <span>
                Open the notebook in Colab (or paste it into a new Kaggle notebook) and choose a <strong className="font-medium text-ink">T4 GPU</strong> runtime.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border border-line-strong font-mono text-[0.65rem] text-ink">
                2
              </span>
              <span>
                Run the cells in order. The last cell prints a public <code className="font-mono text-[0.72rem]">trycloudflare.com</code> tunnel URL and keeps serving.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border border-line-strong font-mono text-[0.65rem] text-ink">
                3
              </span>
              <span>Paste that URL on the left and connect. The first load downloads the weights and can take a few minutes.</span>
            </li>
          </ol>

          <div className="grid gap-2">
            <a href={COLAB_URL} target="_blank" rel="noreferrer" className="btn btn-primary">
              <Icon name="external" size={17} />
              Open Colab notebook
            </a>
            <a href={KAGGLE_URL} target="_blank" rel="noreferrer" className="btn">
              <Icon name="external" size={17} />
              Open Kaggle (new notebook)
            </a>
            <a
              href={KAGGLE_NOTEBOOK_URL}
              target="_blank"
              rel="noreferrer"
              className="text-center text-xs text-muted underline decoration-line-strong underline-offset-4 transition-colors hover:text-ink"
            >
              Kaggle notebook source on GitHub
            </a>
          </div>

          <div className="notice notice-warn">
            <span className="notice-icon">
              <Icon name="alert" size={17} />
            </span>
            <div>
              <span className="notice-title">Mock mode is honest, not realistic</span>
              With <code className="font-mono">MOCK=1</code> the backend serves synthetic tones so the UI can be tested
              without a GPU. It is never speech and never clones a real voice.
            </div>
          </div>

          <p className="text-xs leading-relaxed text-faint">
            Free GPUs are shared and time-limited; tunnels expire when a runtime stops. The library lives on the
            notebook&apos;s disk, so download <code className="font-mono">.pt</code> prompts you want to keep.
          </p>
        </aside>
      </div>
    </Modal>
  )
}
