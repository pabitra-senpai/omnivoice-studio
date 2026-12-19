import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { cn } from '../lib/utils'
import { Icon } from './Icon'

export interface SelectOption {
  value: string
  label: string
  meta?: string
  description?: string
}

export interface SelectProps {
  options: SelectOption[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  searchable?: boolean
  disabled?: boolean
  label?: string
  ariaLabel?: string
  className?: string
  buttonClassName?: string
  id?: string
}

const MAX_RENDERED_OPTIONS = 140

export function Select({
  options,
  value,
  onChange,
  placeholder = 'Choose…',
  searchPlaceholder = 'Search…',
  emptyText = 'No matches. Try a different spelling.',
  searchable = true,
  disabled = false,
  label,
  ariaLabel,
  className,
  buttonClassName,
  id,
}: SelectProps) {
  const generatedId = useId()
  const triggerId = id ?? generatedId
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = `${triggerId}-listbox`

  const selected = useMemo(() => options.find((option) => option.value === value), [options, value])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return options
    return options.filter((option) => {
      const haystack = `${option.label} ${option.meta ?? ''} ${option.description ?? ''}`.toLowerCase()
      return haystack.includes(needle)
    })
  }, [options, query])

  const visible = filtered.slice(0, MAX_RENDERED_OPTIONS)

  useEffect(() => {
    if (!open) return
    setQuery('')
    const focusTimer = window.setTimeout(() => {
      if (searchable) searchRef.current?.focus()
    }, 30)
    const handlePointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', handlePointer)
    document.addEventListener('keydown', handleKey)
    return () => {
      window.clearTimeout(focusTimer)
      document.removeEventListener('pointerdown', handlePointer)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open, searchable])

  const choose = (next: string) => {
    onChange(next)
    setOpen(false)
  }

  const hasGroupsHint = filtered.length > visible.length

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      {label && (
        <label htmlFor={triggerId} className="label-mono mb-1.5">
          {label}
        </label>
      )}
      <button
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={label ? undefined : (ariaLabel ?? placeholder)}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setOpen(true)
          }
        }}
        className={cn('field flex items-center justify-between gap-2 text-left', disabled && 'cursor-not-allowed opacity-50', buttonClassName)}
      >
        <span className={cn('min-w-0 flex-1 truncate text-sm', selected ? 'text-ink' : 'text-faint')}>
          {selected ? selected.label : placeholder}
        </span>
        {selected?.meta && (
          <span className="hidden shrink-0 font-mono text-[0.64rem] uppercase tracking-wider text-faint sm:inline">
            {selected.meta}
          </span>
        )}
        <Icon
          name="chevronDown"
          size={16}
          className={cn('shrink-0 text-faint transition-transform duration-150', open && 'rotate-180')}
        />
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/45 max-sm:block sm:hidden"
            aria-hidden="true"
            onClick={() => setOpen(false)}
          />
          <div
            className="absolute left-0 right-0 z-50 mt-2 overflow-hidden rounded-2xl border border-line-strong bg-surface p-2 shadow-panel max-sm:fixed max-sm:inset-x-3 max-sm:bottom-3 max-sm:top-auto max-sm:z-[80]"
            onKeyDown={(event) => {
              if (event.key === 'Tab') setOpen(false)
            }}
          >
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line-strong sm:hidden" aria-hidden="true" />
            {searchable && (
              <div className="relative mb-2">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint">
                  <Icon name="search" size={16} />
                </span>
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    if (listRef.current) listRef.current.scrollTop = 0
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      const first = visible.find((option) => option.value !== value)
                      if (first) choose(first.value)
                    }
                  }}
                  placeholder={searchPlaceholder}
                  aria-label="Search options"
                  aria-controls={listId}
                  className="field field-sm pl-9"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
            )}
            <div
              ref={listRef}
              id={listId}
              role="listbox"
              aria-label={label ?? ariaLabel ?? 'Options'}
              className="max-h-[min(56vh,22rem)] space-y-0.5 overflow-y-auto overscroll-contain pr-0.5"
            >
              {visible.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted">{emptyText}</p>}
              {visible.map((option) => {
                const active = option.value === value
                return (
                  <button
                    key={option.value || '__agnostic__'}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => choose(option.value)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors',
                      active ? 'bg-accent-soft text-accent' : 'text-ink hover:bg-surface-2',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{option.label}</span>
                      {option.description && (
                        <span className="mt-0.5 block truncate text-[0.7rem] text-faint">{option.description}</span>
                      )}
                    </span>
                    {option.meta && (
                      <span className="shrink-0 font-mono text-[0.64rem] uppercase tracking-wider text-faint">
                        {option.meta}
                      </span>
                    )}
                    {active && <Icon name="check" size={15} className="shrink-0 text-accent" />}
                  </button>
                )
              })}
            </div>
            {hasGroupsHint && (
              <p className="border-t border-line px-3 pb-1 pt-2 text-[0.7rem] text-faint">
                Showing {visible.length} of {filtered.length}. Type to narrow the list.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  )
}
