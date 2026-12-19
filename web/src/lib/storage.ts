export const STORAGE_PREFIX = 'omnivoice-studio:'

export const STORAGE_KEYS = {
  theme: 'theme',
  connection: 'connection',
  draft: 'studio-draft',
  batchDraft: 'batch-draft',
  history: 'take-history',
} as const

function storageAvailable(): boolean {
  try {
    return typeof localStorage !== 'undefined'
  } catch {
    return false
  }
}

export function getItem<T>(key: string, fallback: T): T {
  if (!storageAvailable()) return fallback
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

export function setItem(key: string, value: unknown): void {
  if (!storageAvailable()) return
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value))
  } catch {
    // Private mode / quota exceeded: drafts are best-effort only.
  }
}

export function removeItem(key: string): void {
  if (!storageAvailable()) return
  try {
    localStorage.removeItem(STORAGE_PREFIX + key)
  } catch {
    // ignore
  }
}
