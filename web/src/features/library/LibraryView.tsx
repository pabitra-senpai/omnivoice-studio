import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { Icon } from '../../components/Icon'
import { Modal } from '../../components/Modal'
import { Toggle } from '../../components/Toggle'
import { describeApiError } from '../../lib/api'
import type { ApiClient } from '../../lib/api'
import type { PromptMeta, StageError, ToastKind } from '../../lib/types'
import { downloadBlob, formatBytes, formatDuration, formatServerTime } from '../../lib/utils'

export interface LibraryViewProps {
  api: ApiClient | null
  connected: boolean
  mock: boolean
  prompts: PromptMeta[]
  promptsNote: string
  refreshPrompts: () => Promise<void>
  notify: (kind: ToastKind, title: string, message?: string) => void
  onUsePrompt: (prompt: PromptMeta) => void
  onNewClone: () => void
  onOpenConnect: () => void
}

function sourceLabel(source: string): string {
  if (source === 'openai-api') return 'OpenAI API'
  if (source === 'import') return 'Imported'
  return 'Uploaded'
}

export function LibraryView({
  api,
  connected,
  mock,
  prompts,
  promptsNote,
  refreshPrompts,
  notify,
  onUsePrompt,
  onNewClone,
  onOpenConnect,
}: LibraryViewProps) {
  const [importOpen, setImportOpen] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)

  useEffect(() => {
    if (!confirmId) return
    const timer = window.setTimeout(() => setConfirmId(null), 4500)
    return () => window.clearTimeout(timer)
  }, [confirmId])

  const download = async (prompt: PromptMeta) => {
    if (!api) return
    setBusyKey(`download:${prompt.id}`)
    try {
      const result = await api.downloadPrompt(prompt.id)
      downloadBlob(result.blob, result.filename)
      if (result.mock) {
        notify('info', `Downloaded ${result.filename}`, 'Mock prompt placeholder (JSON). It is not a loadable PyTorch checkpoint.')
      } else {
        notify('success', `Downloaded ${result.filename}`, 'Keep this .pt file to import the voice into a later notebook session.')
      }
    } catch (error) {
      const detail = describeApiError(error)
      notify('error', 'Download failed', detail.hint ? `${detail.message} ${detail.hint}` : detail.message)
    } finally {
      setBusyKey(null)
    }
  }

  const remove = async (prompt: PromptMeta) => {
    if (!api) return
    if (confirmId !== prompt.id) {
      setConfirmId(prompt.id)
      return
    }
    setBusyKey(`delete:${prompt.id}`)
    try {
      await api.deletePrompt(prompt.id)
      setConfirmId(null)
      notify('success', `Deleted “${prompt.name}”`, 'The saved prompt file was removed from the notebook disk.')
      await refreshPrompts()
    } catch (error) {
      const detail = describeApiError(error)
      notify('error', 'Could not delete prompt', detail.hint ? `${detail.message} ${detail.hint}` : detail.message)
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="view-shell">
      <header className="mb-5 flex flex-col gap-4 lg:mb-7 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <span className="eyebrow">Saved references · prompt locker</span>
          <h1 className="mt-2.5 font-display text-[clamp(1.9rem,4.6vw,3rem)] font-semibold leading-[1.02] tracking-[-0.04em] text-ink">
            Your <span className="text-gradient">voice locker.</span>
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted">
            Reusable OmniVoice voice prompts built from 3–10 second reference clips. They live on your notebook’s disk —
            download the <code className="font-mono text-[0.76rem] text-ink">.pt</code> files you want to keep across sessions.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary"
            onClick={connected ? onNewClone : onOpenConnect}
          >
            <Icon name={connected ? 'mic' : 'plug'} size={17} />
            {connected ? 'New reference clip' : 'Connect server'}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setImportOpen(true)}
            disabled={!connected || !api}
            title={connected ? 'Import a .pt VoiceClonePrompt saved from OmniVoice or this studio' : 'Connect a studio server first'}
          >
            <Icon name="upload" size={17} />
            Import prompt
          </button>
        </div>
      </header>

      {!connected && (
        <div className="notice notice-warn mb-5 items-center">
          <span className="notice-icon mt-0">
            <Icon name="plug" size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <span className="notice-title">Connect a studio server to open your voice locker</span>
            <span className="block text-xs leading-relaxed">
              Prompts are stored on the backend, not in this website. Start the Colab or Kaggle notebook and paste its
              tunnel URL to see, create, import or download prompts.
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
            <span className="notice-title">Mock server — every prompt here is a labelled placeholder</span>
            MOCK mode exercises the whole locker workflow without a GPU. Prompts are JSON stand-ins (<code className="font-mono">.mock.json</code>),
            never real cloned voices, and downloads are not loadable model checkpoints.
          </div>
        </div>
      )}

      {connected && promptsNote && (
        <div className="notice notice-info mb-5">
          <span className="notice-icon">
            <Icon name="info" size={18} />
          </span>
          <div aria-live="polite">{promptsNote}</div>
        </div>
      )}

      {connected && prompts.length === 0 ? (
        <section className="panel relative overflow-hidden px-6 py-12 text-center sm:py-16">
          <div className="stage-grid pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />
          <div className="relative mx-auto flex max-w-md flex-col items-center">
            <span className="grid h-16 w-16 place-items-center rounded-[22px] border border-line bg-bg-2 text-accent shadow-glow">
              <Icon name="library" size={28} />
            </span>
            <h2 className="card-title mt-5 text-xl text-ink">No saved voice prompts yet</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Record or upload one clean, 3–10 second single-speaker clip you own or have permission to use. It becomes a
              reusable prompt you can pick in Clone mode for any script and any of the 646 languages.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button type="button" className="btn btn-primary" onClick={onNewClone}>
                <Icon name="mic" size={17} />
                Create your first reference clip
              </button>
              <button type="button" className="btn" onClick={() => setImportOpen(true)}>
                <Icon name="upload" size={17} />
                Import a .pt prompt
              </button>
            </div>
            <p className="mt-4 text-xs leading-relaxed text-faint">
              Already have a <code className="font-mono">VoiceClonePrompt.save()</code> file from OmniVoice? Import it above.
              On a free notebook, the library is wiped when the runtime ends unless you download it first.
            </p>
          </div>
        </section>
      ) : (
        connected && (
          <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-[0.68rem] uppercase tracking-[0.14em] text-faint">
                {prompts.length} saved {prompts.length === 1 ? 'prompt' : 'prompts'}
              </p>
              <button
                type="button"
                className="btn btn-ghost min-h-[32px] px-2.5 py-1 text-xs"
                onClick={() => void refreshPrompts()}
                disabled={busyKey !== null}
              >
                <Icon name="refresh" size={14} />
                Refresh list
              </button>
            </div>
            <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {prompts.map((prompt) => {
                const downloading = busyKey === `download:${prompt.id}`
                const deleting = busyKey === `delete:${prompt.id}`
                const confirming = confirmId === prompt.id
                const busy = busyKey !== null
                return (
                  <article key={prompt.id} className="panel flex min-w-0 flex-col p-4 sm:p-5">
                    <div className="flex items-start gap-3">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-line bg-bg-2 text-accent">
                        <Icon name="wave" size={20} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h2 className="card-title truncate text-base text-ink" title={prompt.name}>
                          {prompt.name}
                        </h2>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <span className="badge badge-aqua">{prompt.language || 'language-agnostic'}</span>
                          <span className="badge">{formatDuration(prompt.duration)}</span>
                          <span className="badge">{sourceLabel(prompt.source)}</span>
                          {prompt.mock && <span className="badge badge-warn">Mock</span>}
                        </div>
                      </div>
                    </div>

                    <blockquote className="mt-3.5 line-clamp-3 min-h-[4.3rem] rounded-xl border border-line bg-bg-2 px-3 py-2.5 text-xs italic leading-relaxed text-muted">
                      {prompt.ref_text ? `“${prompt.ref_text}”` : 'No reference transcript was stored for this prompt.'}
                    </blockquote>

                    <p className="mt-2 font-mono text-[0.62rem] uppercase tracking-[0.1em] text-faint">
                      Created {formatServerTime(prompt.created_at)} · id {prompt.id}
                    </p>

                    <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                      <button
                        type="button"
                        className="btn btn-primary min-h-[38px] flex-1 px-3 py-1.5 text-xs"
                        onClick={() => onUsePrompt(prompt)}
                        disabled={busy}
                        title="Open this voice in Clone mode in the studio"
                      >
                        <Icon name="mic" size={15} />
                        Use in studio
                      </button>
                      <button
                        type="button"
                        className="icon-btn h-9 w-9"
                        onClick={() => void download(prompt)}
                        disabled={busy}
                        aria-label={`Download ${prompt.name}`}
                        title="Download prompt file"
                      >
                        {downloading ? <Icon name="refresh" size={16} className="animate-dash-spin" /> : <Icon name="download" size={16} />}
                      </button>
                      {confirming ? (
                        <button
                          type="button"
                          className="btn btn-danger min-h-[36px] px-2.5 py-1 text-xs"
                          onClick={() => void remove(prompt)}
                          disabled={busy}
                        >
                          {deleting ? <Icon name="refresh" size={14} className="animate-dash-spin" /> : <Icon name="trash" size={14} />}
                          {deleting ? 'Deleting…' : 'Confirm delete'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="icon-btn h-9 w-9 hover:text-bad"
                          onClick={() => void remove(prompt)}
                          disabled={busy}
                          aria-label={`Delete ${prompt.name}`}
                          title="Delete prompt from the server"
                        >
                          <Icon name="trash" size={16} />
                        </button>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>

            <div className="notice notice-info mt-5">
              <span className="notice-icon">
                <Icon name="lock" size={18} />
              </span>
              <div>
                <span className="notice-title">Prompt files are portable; this browser is not the store</span>
                Each live prompt is a genuine <code className="font-mono">VoiceClonePrompt</code> saved as <code className="font-mono">.pt</code> on the
                server. Free Colab and Kaggle runtimes are temporary, so download the prompts you care about and import
                them after the next restart. Only clone voices you own or have explicit permission to use.
              </div>
            </div>
          </>
        )
      )}

      {importOpen && api && (
        <ImportPromptDialog
          api={api}
          mock={mock}
          onClose={() => setImportOpen(false)}
          onImported={() => {
            void refreshPrompts()
          }}
          notify={notify}
        />
      )}
    </div>
  )
}

interface ImportPromptDialogProps {
  api: ApiClient
  mock: boolean
  onClose: () => void
  onImported: () => void
  notify: (kind: ToastKind, title: string, message?: string) => void
}

function ImportPromptDialog({ api, mock, onClose, onImported, notify }: ImportPromptDialogProps) {
  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState('')
  const [consent, setConsent] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<StageError | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.files?.[0] ?? null
    setError(null)
    if (!next) {
      setFile(null)
      return
    }
    if (next.size > 25 * 1024 * 1024) {
      setFile(null)
      setError({ message: 'That file is larger than 25 MB.', hint: 'VoiceClonePrompt files are usually a few megabytes. Check you picked the right file.' })
      event.target.value = ''
      return
    }
    setFile(next)
    if (!name.trim()) {
      const stem = next.name.replace(/\.(mock\.json|pt|json)$/i, '').replace(/[_-]+/g, ' ').trim()
      if (stem) setName(stem.slice(0, 32))
    }
  }

  const canSubmit = Boolean(file && consent && !submitting)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!file || !consent || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const result = await api.importPrompt({
        file,
        filename: file.name,
        name: name.trim(),
        consent,
      })
      notify(
        'success',
        `Imported “${result.prompt.name}”`,
        result.mock ? 'Mock mode stored a labelled placeholder — not a loadable voice checkpoint.' : 'Validated as an OmniVoice VoiceClonePrompt and saved to the locker.',
      )
      onImported()
      onClose()
    } catch (caught) {
      setError(describeApiError(caught))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open
      onClose={() => {
        if (!submitting) onClose()
      }}
      size="md"
      title="Import a saved voice prompt"
      subtitle="Bring in a VoiceClonePrompt .pt file created by this studio or by OmniVoice’s VoiceClonePrompt.save()."
    >
      <form onSubmit={submit} className="space-y-4">
        {mock && (
          <div className="notice notice-warn">
            <span className="notice-icon">
              <Icon name="alert" size={17} />
            </span>
            <div>
              <span className="notice-title">Mock server connected</span>
              In MOCK mode any small file is accepted as a placeholder prompt. Real <code className="font-mono">.pt</code> files are
              validated only on a live server.
            </div>
          </div>
        )}

        <div>
          <span className="label-mono mb-1.5">Prompt file</span>
          <input
            ref={fileRef}
            type="file"
            accept=".pt,.json,application/json,application/octet-stream"
            className="sr-only"
            onChange={handleFile}
          />
          <button
            type="button"
            className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-line-strong bg-bg-2 px-4 py-4 text-left transition-colors hover:border-accent"
            onClick={() => fileRef.current?.click()}
            disabled={submitting}
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-accent">
              <Icon name="file" size={18} />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-ink">{file ? file.name : 'Choose a .pt prompt file'}</span>
              <span className="mt-0.5 block text-xs text-faint">
                {file ? `${formatBytes(file.size)} · ready to import` : 'Up to 25 MB. Mock placeholders (.mock.json) work in mock mode.'}
              </span>
            </span>
          </button>
        </div>

        <div>
          <label htmlFor="import-name" className="label-mono mb-1.5">
            Display name · optional
          </label>
          <input
            id="import-name"
            type="text"
            className="field"
            placeholder="Defaults to the file name"
            value={name}
            maxLength={32}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            disabled={submitting}
          />
          <p className="mt-1.5 text-xs leading-relaxed text-faint">
            Names are unique on the server. 1–32 letters, digits, spaces, dashes or underscores.
          </p>
        </div>

        <Toggle
          checked={consent}
          onChange={setConsent}
          label="I have permission to use this voice prompt"
          hint="Only import voices you own or are explicitly allowed to clone. Synthetic speech should be disclosed."
          disabled={submitting}
        />

        {error && (
          <div className="notice notice-bad" role="alert">
            <span className="notice-icon">
              <Icon name="alert" size={17} />
            </span>
            <div className="min-w-0">
              <span className="notice-title">Import failed</span>
              <span className="break-words">{error.message}</span>
              {error.hint && <span className="mt-1 block text-xs opacity-85">{error.hint}</span>}
            </div>
          </div>
        )}

        <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
            {submitting ? (
              <>
                <Icon name="refresh" size={17} className="animate-dash-spin" />
                Validating &amp; importing…
              </>
            ) : (
              <>
                <Icon name="upload" size={17} />
                Import prompt
              </>
            )}
          </button>
        </div>
      </form>
    </Modal>
  )
}
