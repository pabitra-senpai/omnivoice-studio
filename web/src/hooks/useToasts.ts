import { useCallback, useEffect, useRef, useState } from 'react'
import type { ToastItem, ToastKind } from '../lib/types'
import { uid } from '../lib/utils'

const TOAST_LIFETIME_MS: Record<ToastKind, number> = {
  success: 4600,
  info: 5200,
  error: 8000,
}

const MAX_VISIBLE_TOASTS = 4

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const dismiss = useCallback((id: string) => {
    const timer = timers.current.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      timers.current.delete(id)
    }
    setToasts((current) => current.filter((toast) => toast.id !== id))
  }, [])

  const push = useCallback(
    (kind: ToastKind, title: string, message?: string) => {
      const id = uid('toast')
      setToasts((current) => {
        const next = [...current, { id, kind, title, message }]
        // Drop the oldest toasts beyond the cap and clear their timers.
        while (next.length > MAX_VISIBLE_TOASTS) {
          const removed = next.shift()
          if (removed) {
            const timer = timers.current.get(removed.id)
            if (timer !== undefined) {
              clearTimeout(timer)
              timers.current.delete(removed.id)
            }
          }
        }
        return next
      })
      const timer = setTimeout(() => dismiss(id), TOAST_LIFETIME_MS[kind])
      timers.current.set(id, timer)
      return id
    },
    [dismiss],
  )

  useEffect(() => {
    const active = timers.current
    return () => {
      active.forEach((timer) => clearTimeout(timer))
      active.clear()
    }
  }, [])

  return { toasts, push, dismiss }
}
