import { useCallback, useEffect, useState } from 'react'
import { getItem, setItem, STORAGE_KEYS } from '../lib/storage'

export type Theme = 'dark' | 'light'

function readInitialTheme(): Theme {
  const stored = getItem<unknown>(STORAGE_KEYS.theme, null)
  if (stored === 'dark' || stored === 'light') return stored
  try {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light'
    }
  } catch {
    // ignore
  }
  return 'dark'
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readInitialTheme)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = theme
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#07090d' : '#f1f0e9')
    setItem(STORAGE_KEYS.theme, theme)
  }, [theme])

  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'))
  }, [])

  return { theme, setTheme, toggleTheme }
}
