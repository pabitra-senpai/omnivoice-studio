import { useId } from 'react'
import { cn } from '../lib/utils'

export function Brand({ compact = false, className }: { compact?: boolean; className?: string }) {
  const gradientId = useId()
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-[15px] border border-line bg-bg-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
        <svg viewBox="0 0 44 44" className="h-9 w-9" aria-hidden="true">
          <defs>
            <linearGradient id={gradientId} x1="6" y1="6" x2="38" y2="38" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="var(--accent)" />
              <stop offset="1" stopColor="var(--aqua)" />
            </linearGradient>
          </defs>
          <circle cx="22" cy="22" r="17.5" fill="none" stroke="var(--line-strong)" strokeWidth="1.2" strokeDasharray="2.5 4.5" />
          <path
            d="M22 6.5a15.5 15.5 0 1 1-13.4 7.3"
            fill="none"
            stroke={`url(#${gradientId})`}
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <g fill="var(--accent)">
            <rect x="14" y="19" width="2.6" height="6" rx="1.3" />
            <rect x="18" y="14" width="2.6" height="16" rx="1.3" />
            <rect x="22" y="11" width="2.6" height="22" rx="1.3" fill="var(--aqua)" />
            <rect x="26" y="17" width="2.6" height="10" rx="1.3" />
          </g>
        </svg>
      </span>
      {!compact && (
        <span className="min-w-0">
          <span className="block font-display text-[1.06rem] font-semibold leading-tight tracking-[-0.02em] text-ink">
            OmniVoice
          </span>
          <span className="mt-0.5 block font-mono text-[0.56rem] font-medium uppercase tracking-[0.26em] text-faint">
            Studio · Signal room
          </span>
        </span>
      )}
    </div>
  )
}
