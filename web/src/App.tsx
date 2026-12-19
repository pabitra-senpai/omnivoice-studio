import { useCallback, useEffect, useRef, useState } from 'react'
import { Brand } from './components/Brand'
import { Icon } from './components/Icon'
import type { IconName } from './components/Icon'
import { BatchView } from './features/batch/BatchView'
import { ConnectDialog } from './features/connect/ConnectDialog'
import { LibraryView } from './features/library/LibraryView'
import { StudioView } from './features/studio/StudioView'
import { useTheme } from './hooks/useTheme'
import { useToasts } from './hooks/useToasts'
import { ApiClient, describeApiError } from './lib/api'
import {
  COLAB_URL,
  DOCS_URL,
  KAGGLE_NOTEBOOK_URL,
  MODEL_URL,
  REPO_ISSUES_URL,
  REPO_URL,
  UPSTREAM_URL,
} from './lib/links'
import { getItem, removeItem, setItem, STORAGE_KEYS } from './lib/storage'
import type {
  ConnectionConfig,
  ConnectionStatus,
  DesignOptions,
  Health,
  PromptMeta,
  StageError,
  StudioIntent,
  ToastItem,
} from './lib/types'
import { cn, hostLabel, isAbortError, normalizeServerUrl } from './lib/utils'

type AppView = 'studio' | 'library' | 'batch'

const NAV_ITEMS: Array<{ id: AppView; label: string; shortLabel: string; icon: IconName; caption: string }> = [
  { id: 'studio', label: 'Studio', shortLabel: 'Studio', icon: 'wave', caption: 'Write, voice, render' },
  { id: 'library', label: 'Voice library', shortLabel: 'Voices', icon: 'library', caption: 'Saved prompts' },
  { id: 'batch', label: 'Batch', shortLabel: 'Batch', icon: 'layers', caption: 'JSONL → ZIP' },
]

const TOAST_CLASS: Record<ToastItem['kind'], string> = {
  success: 'notice-good',
  error: 'notice-bad',
  info: 'notice-info',
}

const TOAST_ICON: Record<ToastItem['kind'], IconName> = {
  success: 'check',
  error: 'alert',
  info: 'info',
}

function viewFromHash(): AppView {
  if (typeof window === 'undefined') return 'studio'
  const value = window.location.hash.replace(/^#\/?/, '').toLowerCase()
  if (value === 'library') return 'library'
  if (value === 'batch') return 'batch'
  return 'studio'
}

function loadConnection(): ConnectionConfig {
  const raw = getItem<unknown>(STORAGE_KEYS.connection, null)
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const value = raw as Record<string, unknown>
    return {
      url: typeof value.url === 'string' ? value.url : '',
      apiKey: typeof value.apiKey === 'string' ? value.apiKey : '',
    }
  }
  return { url: '', apiKey: '' }
}

export default function App() {
  const { theme, toggleTheme } = useTheme()
  const { toasts, push: notify, dismiss } = useToasts()

  const [view, setView] = useState<AppView>(viewFromHash)
  const [connectOpen, setConnectOpen] = useState(false)
  const [connection, setConnection] = useState<ConnectionConfig>(loadConnection)
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('idle')
  const [connError, setConnError] = useState<StageError | null>(null)
  const [client, setClient] = useState<ApiClient | null>(null)
  const [health, setHealth] = useState<Health | null>(null)
  const [designOptions, setDesignOptions] = useState<DesignOptions | null>(null)
  const [prompts, setPrompts] = useState<PromptMeta[]>([])
  const [promptsNote, setPromptsNote] = useState('')
  const [studioIntent, setStudioIntent] = useState<StudioIntent | null>(null)

  const clientRef = useRef<ApiClient | null>(null)
  const connectSeq = useRef(0)
  const connectAbortRef = useRef<AbortController | null>(null)
  const intentNonce = useRef(0)
  const autoConnectTried = useRef(false)

  const connected = connStatus === 'connected' && client !== null && health !== null

  const connect = useCallback(
    async (next: ConnectionConfig, options?: { silent?: boolean }) => {
      const normalized = normalizeServerUrl(next.url)
      const apiKey = next.apiKey.trim()
      if (!normalized) {
        const detail: StageError = {
          message: 'That server URL does not look valid.',
          hint: 'Use the https://….trycloudflare.com URL printed by the notebook, or http://127.0.0.1:8000 when running locally.',
        }
        setConnError(detail)
        setConnStatus('error')
        if (!options?.silent) notify('error', 'Invalid server URL', detail.hint)
        return
      }

      const seq = ++connectSeq.current
      connectAbortRef.current?.abort()
      const controller = new AbortController()
      connectAbortRef.current = controller

      // Drop the previous client while the new URL is being verified.
      clientRef.current = null
      setClient(null)
      setHealth(null)
      setDesignOptions(null)
      setPrompts([])
      setPromptsNote('')
      setConnStatus('connecting')
      setConnError(null)

      const candidate = new ApiClient({ baseUrl: normalized, apiKey })
      try {
        const nextHealth = await candidate.health(controller.signal)
        if (seq !== connectSeq.current) return

        const [designResult, promptsResult] = await Promise.allSettled([
          candidate.designOptions(controller.signal),
          candidate.prompts(controller.signal),
        ])
        if (seq !== connectSeq.current) return

        const nextDesign: DesignOptions | null = designResult.status === 'fulfilled' ? designResult.value : null
        let nextPrompts: PromptMeta[] = []
        let nextNote = ''
        if (promptsResult.status === 'fulfilled') {
          nextPrompts = promptsResult.value.prompts
          nextNote = promptsResult.value.note ?? ''
        } else {
          nextNote = `Could not load saved voice prompts: ${describeApiError(promptsResult.reason).message}`
        }

        clientRef.current = candidate
        setClient(candidate)
        setHealth(nextHealth)
        setDesignOptions(nextDesign)
        setPrompts(nextPrompts)
        setPromptsNote(nextNote)
        setConnection({ url: normalized, apiKey })
        setItem(STORAGE_KEYS.connection, { url: normalized, apiKey })
        setConnStatus('connected')
        setConnError(null)
        setConnectOpen(false)
        notify(
          'success',
          nextHealth.mode === 'mock' ? 'Connected to a MOCK server' : 'Connected to OmniVoice Studio',
          nextHealth.mode === 'mock'
            ? 'Every take is a synthetic tone; prompts and normalization are placeholders. Set MOCK=0 in the notebook for real voices.'
            : `${nextHealth.model} on ${nextHealth.device} · ${nextHealth.formats.length} output formats · ${nextPrompts.length} saved ${nextPrompts.length === 1 ? 'prompt' : 'prompts'}.`,
        )
      } catch (error) {
        if (seq !== connectSeq.current) return
        if (isAbortError(error)) return
        const detail = describeApiError(error)
        setConnStatus('error')
        setConnError(detail)
        if (!options?.silent) {
          notify('error', 'Could not connect', detail.hint ? `${detail.message} ${detail.hint}` : detail.message)
        }
      }
    },
    [notify],
  )

  const disconnect = useCallback(() => {
    connectSeq.current += 1
    connectAbortRef.current?.abort()
    connectAbortRef.current = null
    clientRef.current = null
    setClient(null)
    setHealth(null)
    setDesignOptions(null)
    setPrompts([])
    setPromptsNote('')
    setConnection({ url: '', apiKey: '' })
    removeItem(STORAGE_KEYS.connection)
    setConnStatus('idle')
    setConnError(null)
    setConnectOpen(false)
    notify('info', 'Disconnected from the studio server', 'Drafts, voice scripts and take history stay in this browser.')
  }, [notify])

  // Reconnect quietly to the saved URL (or a local backend while developing).
  useEffect(() => {
    if (autoConnectTried.current) return
    autoConnectTried.current = true
    const stored = loadConnection()
    let target = stored.url
    let apiKey = stored.apiKey
    if (!target && typeof window !== 'undefined') {
      const hostname = window.location.hostname
      if (hostname === 'localhost' || hostname === '127.0.0.1') {
        target = 'http://127.0.0.1:8000'
        apiKey = ''
      }
    }
    if (target) void connect({ url: target, apiKey }, { silent: true })
  }, [connect])

  // Abort any verification request when the app unmounts.
  useEffect(() => {
    return () => {
      connectAbortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    const handleHash = () => setView(viewFromHash())
    window.addEventListener('hashchange', handleHash)
    return () => window.removeEventListener('hashchange', handleHash)
  }, [])

  const navigate = useCallback((next: AppView) => {
    if (viewFromHash() !== next) window.location.hash = next
    setView(next)
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch {
      // ignore
    }
  }, [])

  const refreshPrompts = useCallback(async () => {
    const active = clientRef.current
    if (!active) return
    try {
      const result = await active.prompts()
      if (clientRef.current !== active) return
      setPrompts(result.prompts)
      setPromptsNote(result.note ?? '')
    } catch (error) {
      if (clientRef.current !== active) return
      const detail = describeApiError(error)
      setPromptsNote(`Could not refresh prompts: ${detail.message}`)
      notify('error', 'Could not refresh voice library', detail.hint ? `${detail.message} ${detail.hint}` : detail.message)
    }
  }, [notify])

  const openConnect = useCallback(() => setConnectOpen(true), [])

  const handlePromptUse = useCallback(
    (prompt: PromptMeta) => {
      navigate('studio')
      setStudioIntent({ mode: 'clone', promptId: prompt.id, nonce: ++intentNonce.current })
      notify('info', `“${prompt.name}” selected for cloning`, 'Press Generate in the studio to synthesize your script with this voice.')
    },
    [navigate, notify],
  )

  const handleNewClone = useCallback(() => {
    navigate('studio')
    setStudioIntent({ mode: 'clone', openCreator: true, nonce: ++intentNonce.current })
  }, [navigate])

  const handleOpenEngineSettings = useCallback(() => {
    navigate('studio')
    setStudioIntent({ openSettings: true, nonce: ++intentNonce.current })
  }, [navigate])

  const handleIntentHandled = useCallback((nonce: number) => {
    setStudioIntent((current) => (current && current.nonce === nonce ? null : current))
  }, [])

  const mock = health?.mode === 'mock'
  const statusLabel = connected
    ? mock
      ? 'Mock server'
      : 'Live GPU server'
    : connStatus === 'connecting'
      ? 'Connecting…'
      : connStatus === 'error'
        ? 'Connection failed'
        : 'Offline'

  const statusDot = connected
    ? mock
      ? 'bg-warn'
      : 'bg-good'
    : connStatus === 'connecting'
      ? 'animate-pulse bg-accent'
      : connStatus === 'error'
        ? 'bg-bad'
        : 'bg-faint'

  return (
    <div className="relative min-h-screen">
      <div className="ambient" aria-hidden="true" />

      {/* Desktop app shell */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[var(--sidebar-width)] flex-col border-r border-line bg-bg-2 lg:flex">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-4">
          <Brand />
          <button
            type="button"
            className="icon-btn h-9 w-9 shrink-0"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-3.5 py-5">
          <span className="label-mono px-2">Console</span>
          <nav className="mt-2 space-y-1.5" aria-label="Primary">
            {NAV_ITEMS.map((item) => {
              const active = view === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'group flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors',
                    active
                      ? 'border-accent bg-accent-soft text-ink'
                      : 'border-transparent text-muted hover:border-line hover:bg-surface-2 hover:text-ink',
                  )}
                >
                  <span
                    className={cn(
                      'grid h-9 w-9 shrink-0 place-items-center rounded-xl border transition-colors',
                      active
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-line bg-bg-2 text-muted group-hover:text-ink',
                    )}
                  >
                    <Icon name={item.icon} size={17} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-sm font-semibold leading-tight">{item.label}</span>
                    <span className="mt-0.5 block truncate text-[0.68rem] text-faint">{item.caption}</span>
                  </span>
                  {item.id === 'library' && connected && prompts.length > 0 && (
                    <span className="font-mono text-[0.64rem] tabular-nums text-faint">{prompts.length}</span>
                  )}
                  {active && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />}
                </button>
              )
            })}
          </nav>

          <div className="mt-6 flex items-center justify-between px-2">
            <span className="label-mono">Free GPU backend</span>
            <a
              href={COLAB_URL}
              target="_blank"
              rel="noreferrer"
              className="text-[0.66rem] font-medium text-muted underline decoration-line-strong underline-offset-4 transition-colors hover:text-ink"
            >
              Open Colab
            </a>
          </div>
          <div className="mt-2 space-y-1.5">
            <a
              href={COLAB_URL}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2.5 text-xs font-medium text-ink transition-colors hover:border-accent"
            >
              <Icon name="book" size={15} className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1">Colab T4 notebook</span>
              <Icon name="external" size={13} className="shrink-0 text-faint" />
            </a>
            <a
              href={KAGGLE_NOTEBOOK_URL}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2.5 text-xs font-medium text-ink transition-colors hover:border-accent"
            >
              <Icon name="file" size={15} className="shrink-0 text-aqua" />
              <span className="min-w-0 flex-1">Kaggle GPU notebook</span>
              <Icon name="external" size={13} className="shrink-0 text-faint" />
            </a>
          </div>

          <button
            type="button"
            className="mt-1.5 flex w-full items-center gap-2.5 rounded-xl border border-transparent px-3 py-2.5 text-left text-xs font-medium text-muted transition-colors hover:border-line hover:bg-surface-2 hover:text-ink"
            onClick={handleOpenEngineSettings}
          >
            <Icon name="sliders" size={15} className="shrink-0" />
            <span className="min-w-0 flex-1">Engine settings</span>
            <Icon name="arrowRight" size={13} className="shrink-0 text-faint" />
          </button>

          <div className="mt-6 rounded-2xl border border-line bg-surface px-3.5 py-3">
            <span className="label-mono">Signal legend</span>
            <ul className="mt-2.5 space-y-2 text-[0.7rem] leading-relaxed text-muted">
              <li className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                <span>Lime = active route and primary action</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-aqua" />
                <span>Aqua = cloned voices and progressive stream</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-warn" />
                <span>Amber = mock data or a warning worth reading</span>
              </li>
            </ul>
          </div>
        </div>

        <footer className="space-y-3 border-t border-line px-3.5 py-4">
          <div className="rounded-2xl border border-line bg-surface p-3.5">
            <div className="flex items-center gap-2">
              <span className={cn('h-2 w-2 shrink-0 rounded-full', statusDot)} aria-hidden="true" />
              <span className="font-mono text-[0.62rem] uppercase tracking-[0.16em] text-muted">{statusLabel}</span>
            </div>
            {connected && health ? (
              <>
                <p className="mt-2 truncate font-mono text-[0.7rem] text-ink" title={connection.url}>
                  {hostLabel(connection.url)}
                </p>
                <p className="mt-0.5 truncate text-[0.68rem] text-faint" title={`${health.model} · ${health.device} · ${health.dtype}`}>
                  {health.model} · {health.device}
                </p>
                {mock && <span className="badge badge-warn mt-2">Synthetic tones</span>}
              </>
            ) : (
              <p className="mt-2 text-xs leading-relaxed text-muted">
                {connStatus === 'connecting'
                  ? 'Checking /health and loading the saved prompt list…'
                  : 'Start a notebook, paste its public tunnel URL, and connect.'}
              </p>
            )}
            <button
              type="button"
              className={cn(
                'mt-3 min-h-[36px] w-full px-3 py-1.5 text-xs',
                connected ? 'btn' : 'btn btn-primary',
              )}
              onClick={openConnect}
            >
              <Icon name="plug" size={14} />
              {connected ? 'Manage connection' : connStatus === 'connecting' ? 'Connection details' : 'Connect server'}
            </button>
          </div>
          <p className="px-1 text-[0.66rem] leading-relaxed text-faint">
            Site code MIT · upstream Apache-2.0 · model weights CC-BY-NC. Not affiliated with k2-fsa or Xiaomi.
          </p>
        </footer>
      </aside>

      {/* Main column */}
      <div className="relative z-10 flex min-h-screen flex-col lg:pl-[var(--sidebar-width)]">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line bg-bg-2 px-4 py-2.5 lg:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <Brand compact />
            <div className="min-w-0">
              <span className="block truncate font-display text-sm font-semibold leading-tight tracking-[-0.02em] text-ink">
                OmniVoice Studio
              </span>
              <span className="mt-0.5 flex items-center gap-1.5 font-mono text-[0.54rem] uppercase tracking-[0.2em] text-faint">
                <span className={cn('h-1.5 w-1.5 rounded-full', statusDot)} aria-hidden="true" />
                {statusLabel}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              className="icon-btn h-9 w-9"
              onClick={openConnect}
              aria-label={connected ? 'Manage server connection' : 'Connect a studio server'}
              title={connected ? 'Manage connection' : 'Connect a studio server'}
            >
              <Icon name="plug" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn h-9 w-9"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
            </button>
          </div>
        </header>

        {connected && mock && (
          <div className="mx-auto w-full max-w-[100rem] px-4 pt-4 sm:px-6 lg:px-8">
            <div className="notice notice-warn" role="status">
              <span className="notice-icon">
                <Icon name="alert" size={18} />
              </span>
              <div className="min-w-0">
                <span className="notice-title">MOCK server connected — synthetic tones only, never speech</span>
                Prompts are labelled placeholders, Whisper is skipped and normalization is mocked. Clear{' '}
                <code className="font-mono">MOCK</code> in the notebook (run{' '}
                <code className="font-mono">MOCK=0 python -m uvicorn backend.server:app …</code>) to load real weights.
              </div>
            </div>
          </div>
        )}

        <main className="flex-1 pb-24 lg:pb-0">
          {view === 'studio' && (
            <StudioView
              api={client}
              connected={connected}
              health={health}
              designOptions={designOptions}
              prompts={prompts}
              promptsNote={promptsNote}
              refreshPrompts={refreshPrompts}
              notify={notify}
              intent={studioIntent}
              onIntentHandled={handleIntentHandled}
              onOpenConnect={openConnect}
            />
          )}

          {view === 'library' && (
            <LibraryView
              api={client}
              connected={connected}
              mock={mock}
              prompts={prompts}
              promptsNote={promptsNote}
              refreshPrompts={refreshPrompts}
              notify={notify}
              onUsePrompt={handlePromptUse}
              onNewClone={handleNewClone}
              onOpenConnect={openConnect}
            />
          )}

          {view === 'batch' && (
            <BatchView
              api={client}
              connected={connected}
              health={health}
              prompts={prompts}
              notify={notify}
              onOpenConnect={openConnect}
            />
          )}

          <footer className="mx-auto mt-4 w-full max-w-[100rem] px-4 pb-4 sm:px-6 lg:px-8">
            <div className="hairline" />
            <div className="flex flex-col gap-3 pt-5 text-xs leading-relaxed text-faint lg:flex-row lg:items-start lg:justify-between">
              <p className="max-w-2xl">
                OmniVoice Studio is an independent interface for{' '}
                <a
                  href={UPSTREAM_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="text-muted underline decoration-line-strong underline-offset-4 transition-colors hover:text-ink"
                >
                  k2-fsa/OmniVoice
                </a>
                . This site&apos;s code is MIT-licensed, upstream code is Apache-2.0, and the pretrained model weights are{' '}
                <strong className="font-medium text-muted">CC-BY-NC</strong> (non-commercial) per the model card. Not
                affiliated with k2-fsa or Xiaomi. Only clone voices you own or have explicit permission to use, and disclose
                synthetic speech. This static page runs no inference — your notebook backend does.
              </p>
              <nav className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Project links">
                <a
                  href={REPO_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-muted underline decoration-line-strong underline-offset-4 transition-colors hover:text-ink"
                >
                  <Icon name="github" size={12} />
                  Source
                </a>
                <a
                  href={DOCS_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-muted underline decoration-line-strong underline-offset-4 transition-colors hover:text-ink"
                >
                  <Icon name="book" size={12} />
                  API docs
                </a>
                <a
                  href={MODEL_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-muted underline decoration-line-strong underline-offset-4 transition-colors hover:text-ink"
                >
                  <Icon name="package" size={12} />
                  Model card
                </a>
                <a
                  href={REPO_ISSUES_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-muted underline decoration-line-strong underline-offset-4 transition-colors hover:text-ink"
                >
                  <Icon name="alert" size={12} />
                  Issues
                </a>
              </nav>
            </div>
          </footer>
        </main>

        {/* Mobile navigation */}
        <nav
          className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg-2 px-3 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-1.5 lg:hidden"
          aria-label="Primary mobile navigation"
        >
          <div className="grid grid-cols-3 gap-1.5">
            {NAV_ITEMS.map((item) => {
              const active = view === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-2xl border px-2 py-1.5 text-[0.68rem] font-medium transition-colors',
                    active
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-transparent text-muted hover:bg-surface-2 hover:text-ink',
                  )}
                >
                  <Icon name={item.icon} size={18} />
                  <span className="flex items-center gap-1">
                    {item.shortLabel}
                    {item.id === 'library' && connected && prompts.length > 0 && (
                      <span className="font-mono text-[0.6rem] tabular-nums opacity-75">{prompts.length}</span>
                    )}
                  </span>
                </button>
              )
            })}
          </div>
        </nav>
      </div>

      <ConnectDialog
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        connection={connection}
        status={connStatus}
        health={health}
        error={connError}
        onConnect={(next) => connect(next)}
        onDisconnect={disconnect}
      />

      {/* Toast viewport */}
      <div
        className="pointer-events-none fixed bottom-24 left-4 right-4 z-[110] flex flex-col items-stretch gap-2 sm:left-auto sm:right-6 sm:w-[370px] lg:bottom-6"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={cn('toast-enter notice pointer-events-auto items-start shadow-panel', TOAST_CLASS[toast.kind])}
            role={toast.kind === 'error' ? 'alert' : 'status'}
          >
            <span className="notice-icon">
              <Icon name={TOAST_ICON[toast.kind]} size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <span className="notice-title">{toast.title}</span>
              {toast.message && <span className="block break-words text-xs leading-relaxed opacity-90">{toast.message}</span>}
            </div>
            <button
              type="button"
              className="icon-btn -mr-1 -mt-1 h-7 w-7 shrink-0"
              onClick={() => dismiss(toast.id)}
              aria-label="Dismiss notification"
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
