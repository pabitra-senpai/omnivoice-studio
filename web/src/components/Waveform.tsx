import { useMemo } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { clamp, cn } from '../lib/utils'

export interface WaveformProps {
  peaks: number[]
  progress?: number
  onSeek?: (fraction: number) => void
  active?: boolean
  bars?: number
  className?: string
  ariaLabel?: string
  compact?: boolean
}

function resample(peaks: number[], count: number): number[] {
  if (peaks.length === count) return peaks.map((value) => clamp(value, 0, 1))
  const out: number[] = []
  for (let i = 0; i < count; i += 1) {
    const start = Math.floor((i * peaks.length) / count)
    const end = Math.max(start + 1, Math.floor(((i + 1) * peaks.length) / count))
    let sum = 0
    let n = 0
    for (let j = start; j < Math.min(end, peaks.length); j += 1) {
      sum += Math.abs(peaks[j])
      n += 1
    }
    out.push(n > 0 ? clamp(sum / n, 0, 1) : 0)
  }
  return out
}

function idlePattern(count: number): number[] {
  const out: number[] = []
  for (let i = 0; i < count; i += 1) {
    const x = count <= 1 ? 0.5 : i / (count - 1)
    const envelope = Math.sin(Math.PI * x) ** 0.7
    const texture = 0.55 + 0.28 * Math.sin(i * 0.77) + 0.17 * Math.sin(i * 0.31 + 1.4)
    out.push(clamp(0.28 + envelope * 0.55 * texture, 0.16, 0.95))
  }
  return out
}

export function Waveform({
  peaks,
  progress = 0,
  onSeek,
  active = false,
  bars = 56,
  className,
  ariaLabel,
  compact = false,
}: WaveformProps) {
  const count = Math.max(8, bars)
  const values = useMemo(() => {
    if (peaks.length > 0) return resample(peaks, count)
    return idlePattern(count)
  }, [peaks, count])

  const clampedProgress = clamp(progress, 0, 1)
  const interactive = Boolean(onSeek)

  const seekFromPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (!onSeek) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    onSeek(clamp((event.clientX - rect.left) / rect.width, 0, 1))
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onSeek) return
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault()
      onSeek(clamp(clampedProgress + 0.05, 0, 1))
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault()
      onSeek(clamp(clampedProgress - 0.05, 0, 1))
    } else if (event.key === 'Home') {
      event.preventDefault()
      onSeek(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      onSeek(1)
    }
  }

  return (
    <div
      role={interactive ? 'slider' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? (ariaLabel ?? 'Audio waveform') : undefined}
      aria-valuemin={interactive ? 0 : undefined}
      aria-valuemax={interactive ? 100 : undefined}
      aria-valuenow={interactive ? Math.round(clampedProgress * 100) : undefined}
      aria-hidden={interactive ? undefined : true}
      onPointerDown={interactive ? seekFromPointer : undefined}
      onKeyDown={interactive ? handleKeyDown : undefined}
      className={cn(
        'flex w-full touch-none select-none items-center gap-[2px]',
        compact ? 'h-9' : 'h-16',
        active && 'wave-live',
        interactive && 'cursor-pointer rounded-lg',
        className,
      )}
    >
      {values.map((value, index) => {
        const played = count > 1 ? index / (count - 1) <= clampedProgress && clampedProgress > 0 : clampedProgress > 0
        const height = Math.round(12 + clamp(value, 0, 1) * 88)
        return (
          <span
            key={index}
            className="wave-bar min-w-[2px] flex-1 rounded-full transition-all duration-150"
            style={{
              height: `${height}%`,
              background: played
                ? 'var(--accent)'
                : active
                  ? 'color-mix(in srgb, var(--accent) 58%, var(--line-strong))'
                  : 'var(--line-strong)',
              animationDelay: active ? `${(index % 14) * 65}ms` : undefined,
            }}
          />
        )
      })}
    </div>
  )
}
