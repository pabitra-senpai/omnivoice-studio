import { useId } from 'react'
import { cn } from '../lib/utils'

export interface ToggleProps {
  checked: boolean
  onChange: (next: boolean) => void
  label?: string
  hint?: string
  disabled?: boolean
  ariaLabel?: string
  className?: string
}

export function Toggle({ checked, onChange, label, hint, disabled = false, ariaLabel, className }: ToggleProps) {
  const id = useId()
  return (
    <div className={cn('flex items-start justify-between gap-4', className)}>
      {label && (
        <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer select-none">
          <span className="block text-sm font-medium leading-snug text-ink">{label}</span>
          {hint && <span className="mt-1 block text-xs leading-relaxed text-muted">{hint}</span>}
        </label>
      )}
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label ? undefined : (ariaLabel ?? 'Toggle')}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 h-7 w-12 shrink-0 rounded-full border transition-colors duration-200',
          checked ? 'border-transparent bg-accent' : 'border-line-strong bg-surface-2',
          disabled && 'cursor-not-allowed opacity-40',
        )}
      >
        <span
          className={cn(
            'absolute top-1/2 block h-5 w-5 -translate-y-1/2 rounded-full shadow-sm transition-all duration-200',
            checked ? 'left-[25px] bg-accent-ink' : 'left-[3px] bg-muted',
          )}
        />
      </button>
    </div>
  )
}
