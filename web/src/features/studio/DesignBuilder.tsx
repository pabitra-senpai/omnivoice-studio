import { Icon } from '../../components/Icon'
import { DESIGN_PRESETS, composeInstruct } from '../../lib/design'
import type { DesignCategory } from '../../lib/types'
import { cn } from '../../lib/utils'

export interface DesignBuilderProps {
  categories: DesignCategory[]
  selections: Record<string, string>
  onSelectionsChange: (next: Record<string, string>) => void
  extra: string
  onExtraChange: (next: string) => void
}

function sameSelections(a: Record<string, string>, b: Record<string, string>): boolean {
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  return aKeys.length === bKeys.length && aKeys.every((key) => a[key] === b[key])
}

export function DesignBuilder({ categories, selections, onSelectionsChange, extra, onExtraChange }: DesignBuilderProps) {
  const instruct = composeInstruct(selections, extra, categories)
  const hasAny = Object.keys(selections).length > 0 || extra.trim().length > 0

  const toggleOption = (categoryKey: string, value: string) => {
    const next = { ...selections }
    if (next[categoryKey] === value) delete next[categoryKey]
    else next[categoryKey] = value
    onSelectionsChange(next)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="label-mono">Voice attributes</span>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
            Choose at most one per category — categories combine freely. Leave some empty and the model fills the gaps.
            English accents shape English speech; Chinese dialects shape Chinese speech.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost min-h-[34px] px-2.5 py-1.5 text-xs"
          onClick={() => {
            onSelectionsChange({})
            onExtraChange('')
          }}
          disabled={!hasAny}
        >
          <Icon name="trash" size={14} />
          Clear
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="label-mono mr-1">Quick shapes</span>
        {DESIGN_PRESETS.map((preset) => {
          const active = sameSelections(selections, preset.selections) && !extra.trim()
          return (
            <button
              key={preset.id}
              type="button"
              className="chip"
              aria-pressed={active}
              title={preset.description}
              onClick={() => {
                onSelectionsChange({ ...preset.selections })
                onExtraChange('')
              }}
            >
              {preset.label}
            </button>
          )
        })}
      </div>

      <div className="grid gap-3.5">
        {categories.map((category) => (
          <div key={category.key}>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xs font-semibold text-ink">{category.label}</span>
              <span className="text-[0.68rem] text-faint">{category.hint}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {category.options.map((option) => {
                const active = selections[category.key] === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    className="chip"
                    aria-pressed={active}
                    title={option.zh ? `${option.value} · ${option.zh}` : option.value}
                    onClick={() => toggleOption(category.key, option.value)}
                  >
                    {option.label}
                    {category.key === 'dialect' && option.zh && (
                      <span className="font-mono text-[0.62rem] opacity-60">{option.zh}</span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>

      <div>
        <label htmlFor="design-extra" className="label-mono mb-1.5">
          Extra direction · optional
        </label>
        <input
          id="design-extra"
          type="text"
          className="field"
          placeholder="e.g. warm, close-mic, unhurried delivery"
          value={extra}
          maxLength={180}
          onChange={(event) => onExtraChange(event.target.value)}
          autoComplete="off"
        />
        <p className="mt-1.5 text-xs leading-relaxed text-faint">
          Appended to the composed instruction. Custom words work best when they stay short and descriptive.
        </p>
      </div>

      <div className="rounded-2xl border border-line bg-bg-2 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="label-mono">Composed instruct</span>
          <span className={cn('font-mono text-[0.62rem]', instruct.length > 500 ? 'text-bad' : 'text-faint')}>
            {instruct.length}/500
          </span>
        </div>
        <p
          className={cn(
            'mt-1.5 break-words font-mono text-xs leading-relaxed',
            instruct ? 'text-accent' : 'text-faint',
          )}
        >
          {instruct || 'Pick attributes or type an extra direction — Voice Design needs at least one.'}
        </p>
      </div>
    </div>
  )
}
