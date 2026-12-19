import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { Icon } from '../../components/Icon'
import { MODE_LABELS } from '../../lib/constants'
import { parseHistoryPayload } from '../../lib/history'
import type { TakeRecord, ToastKind } from '../../lib/types'
import { cn, downloadBlob, formatDuration, formatRelativeTime } from '../../lib/utils'

export interface TakeHistoryProps {
  history: TakeRecord[]
  onReplay: (take: TakeRecord) => void
  onDelete: (id: string) => void
  onClear: () => void
  onImport: (records: TakeRecord[]) => void
  notify: (kind: ToastKind, title: string, message?: string) => void
}

export function TakeHistory({ history, onReplay, onDelete, onClear, onImport, notify }: TakeHistoryProps) {
  const [confirmClear, setConfirmClear] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!confirmClear) return
    const timer = window.setTimeout(() => setConfirmClear(false), 6000)
    return () => window.clearTimeout(timer)
  }, [confirmClear])

  const exportHistory = () => {
    if (history.length === 0) return
    const payload = {
      format: 'omnivoice-studio-takes',
      version: 1,
      exportedAt: new Date().toISOString(),
      note: 'Settings and script metadata only. No audio is included.',
      items: history,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const stamp = new Date().toISOString().slice(0, 10)
    downloadBlob(blob, `omnivoice-takes-${stamp}.json`)
    notify('success', 'Take history exported', `${history.length} ${history.length === 1 ? 'take' : 'takes'} saved as JSON — metadata only.`)
  }

  const importHistory = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('That history file is larger than 2 MB.')
      const raw: unknown = JSON.parse(await file.text())
      const records = parseHistoryPayload(raw)
      onImport(records)
      notify('success', `Imported ${records.length} ${records.length === 1 ? 'take' : 'takes'}`, 'Imported setups are added to the top of this browser’s history.')
    } catch (error) {
      const message = error instanceof SyntaxError ? 'That file is not valid JSON.' : error instanceof Error ? error.message : 'Could not read that history file.'
      notify('error', 'History import failed', message)
    }
  }

  return (
    <section className="panel overflow-hidden" aria-label="Take history">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <span className="eyebrow">Session log</span>
          <h2 className="card-title mt-1.5 flex items-baseline gap-2 text-lg text-ink">
            Take history
            <span className="font-mono text-[0.68rem] font-normal tracking-normal text-faint">{history.length}</span>
          </h2>
        </div>
        <div className="flex items-center gap-1">
          <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" onChange={(event) => void importHistory(event)} />
          <button
            type="button"
            className="icon-btn h-9 w-9"
            onClick={() => fileRef.current?.click()}
            title="Import take history (.json)"
            aria-label="Import take history"
          >
            <Icon name="upload" size={16} />
          </button>
          <button
            type="button"
            className="icon-btn h-9 w-9"
            onClick={exportHistory}
            disabled={history.length === 0}
            title="Export take history (.json)"
            aria-label="Export take history"
          >
            <Icon name="download" size={16} />
          </button>
        </div>
      </div>

      {confirmClear && history.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2 px-5 py-3">
          <p className="text-xs text-ink">Clear all {history.length} saved setups?</p>
          <div className="flex gap-1.5">
            <button type="button" className="btn min-h-[32px] px-2.5 py-1 text-xs" onClick={() => setConfirmClear(false)}>
              Keep them
            </button>
            <button
              type="button"
              className="btn btn-danger min-h-[32px] px-2.5 py-1 text-xs"
              onClick={() => {
                onClear()
                setConfirmClear(false)
              }}
            >
              Clear all
            </button>
          </div>
        </div>
      )}

      {history.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-8 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl border border-line bg-bg-2 text-faint">
            <Icon name="clock" size={21} />
          </span>
          <p className="mt-3 font-display text-sm font-semibold text-ink">No takes logged yet</p>
          <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">
            Each finished take leaves a setup here — script, voice and engine values — so you can reload it in one click.
            Audio itself never leaves your browser.
          </p>
        </div>
      ) : (
        <>
          <ul className="max-h-[30rem] divide-y divide-line overflow-y-auto overscroll-contain">
            {history.map((take) => (
              <li key={take.id} className="group px-5 py-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className={cn('badge', take.mode === 'clone' ? 'badge-aqua' : take.mode === 'design' ? 'badge-accent' : '')}>
                      {MODE_LABELS[take.mode]}
                    </span>
                    {take.mock && <span className="badge badge-warn">Mock</span>}
                    {take.progressive && <span className="badge">Stream</span>}
                  </div>
                  <span className="shrink-0 font-mono text-[0.62rem] text-faint">{formatRelativeTime(take.createdAt)}</span>
                </div>

                <p className="mt-2 line-clamp-2 text-sm leading-snug text-ink" title={take.text}>
                  {take.text}
                </p>

                <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono text-[0.64rem] text-faint">
                  <span>{take.languageName}</span>
                  {take.seconds > 0 && (
                    <>
                      <span>·</span>
                      <span>{formatDuration(take.seconds)}</span>
                    </>
                  )}
                  <span>·</span>
                  <span className="uppercase">{take.format}</span>
                  {take.promptName && (
                    <>
                      <span>·</span>
                      <span className="truncate text-muted">{take.promptName}</span>
                    </>
                  )}
                </div>

                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    className="btn min-h-[34px] px-2.5 py-1.5 text-xs"
                    onClick={() => onReplay(take)}
                    title="Reload this script, voice and settings into the studio"
                  >
                    <Icon name="refresh" size={13} />
                    Load setup
                  </button>
                  <button
                    type="button"
                    className="icon-btn ml-auto h-8 w-8 text-faint hover:text-bad"
                    onClick={() => onDelete(take.id)}
                    aria-label={`Remove take: ${take.text.slice(0, 40)}`}
                    title="Remove from history"
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="border-t border-line bg-bg-2 px-5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[0.7rem] leading-relaxed text-faint">
                Metadata only — stored locally, never uploaded. Loading a setup does not replay audio; press Generate to
                synthesize again.
              </p>
              {!confirmClear && (
                <button
                  type="button"
                  className="shrink-0 text-[0.7rem] font-medium text-muted underline decoration-line-strong underline-offset-4 transition-colors hover:text-bad"
                  onClick={() => setConfirmClear(true)}
                >
                  Clear all
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
