import { describe, expect, it } from 'vitest'
import {
  clamp,
  cn,
  concatUint8,
  formatBytes,
  formatClock,
  formatDuration,
  formatRelativeTime,
  formatServerTime,
  hostLabel,
  isAbortError,
  normalizeServerUrl,
  uid,
} from './utils'

describe('normalizeServerUrl', () => {
  it('adds https to public hosts and strips endpoint suffixes', () => {
    expect(normalizeServerUrl('example.com')).toBe('https://example.com')
    expect(normalizeServerUrl('https://abc.trycloudflare.com/')).toBe('https://abc.trycloudflare.com')
    expect(normalizeServerUrl('https://abc.trycloudflare.com/health')).toBe('https://abc.trycloudflare.com')
    expect(normalizeServerUrl('https://abc.trycloudflare.com/docs/')).toBe('https://abc.trycloudflare.com')
    expect(normalizeServerUrl('https://abc.trycloudflare.com/redoc')).toBe('https://abc.trycloudflare.com')
    expect(normalizeServerUrl('https://abc.trycloudflare.com/openapi.json')).toBe('https://abc.trycloudflare.com')
  })

  it('adds http to local hosts only', () => {
    expect(normalizeServerUrl('localhost:8000')).toBe('http://localhost:8000')
    expect(normalizeServerUrl('127.0.0.1:8000/docs')).toBe('http://127.0.0.1:8000')
    expect(normalizeServerUrl('0.0.0.0:8000')).toBe('http://0.0.0.0:8000')
    expect(normalizeServerUrl('myhost:8000')).toBe('https://myhost:8000')
  })

  it('keeps meaningful subpaths and trims whitespace', () => {
    expect(normalizeServerUrl('  https://example.com/subpath/docs  ')).toBe('https://example.com/subpath')
    expect(normalizeServerUrl('https://example.com/subpath/')).toBe('https://example.com/subpath')
  })

  it('returns an empty string for unusable input', () => {
    expect(normalizeServerUrl('')).toBe('')
    expect(normalizeServerUrl('   ')).toBe('')
    expect(normalizeServerUrl('https://')).toBe('')
    expect(normalizeServerUrl('https://[broken')).toBe('')
  })
})

describe('formatting helpers', () => {
  it('formats clocks and durations', () => {
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(Number.NaN)).toBe('0:00')
    expect(formatClock(65.9)).toBe('1:05')
    expect(formatClock(3600)).toBe('60:00')
    expect(formatDuration(0)).toBe('0.0s')
    expect(formatDuration(Number.NaN)).toBe('0.0s')
    expect(formatDuration(12.34)).toBe('12.3s')
    expect(formatDuration(125)).toBe('2m 05s')
  })

  it('formats byte sizes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(Number.NaN)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
  })

  it('formats relative and server timestamps', () => {
    const now = Date.now()
    expect(formatRelativeTime(0)).toBe('unknown time')
    expect(formatRelativeTime(now - 10_000)).toBe('just now')
    expect(formatRelativeTime(now - 5 * 60_000)).toBe('5m ago')
    expect(formatRelativeTime(now - 2 * 3600_000)).toBe('2h ago')
    expect(formatRelativeTime(now - 3 * 86400_000)).toBe('3d ago')
    expect(formatServerTime((now - 60_000) / 1000)).toBe('1m ago')
    expect(formatServerTime(0)).toBe('unknown time')
  })

  it('labels hosts safely', () => {
    expect(hostLabel('https://abc.trycloudflare.com/')).toBe('abc.trycloudflare.com')
    expect(hostLabel('not a url')).toBe('not a url')
  })
})

describe('misc helpers', () => {
  it('clamps and joins class names', () => {
    expect(clamp(5, 0, 3)).toBe(3)
    expect(clamp(-1, 0, 3)).toBe(0)
    expect(clamp(2, 0, 3)).toBe(2)
    expect(cn('a', false, null, undefined, 'b')).toBe('a b')
  })

  it('concatenates Uint8Arrays without mutating inputs', () => {
    const a = new Uint8Array([1, 2])
    const b = new Uint8Array([3])
    const merged = concatUint8([a, b, new Uint8Array(0)])
    expect(Array.from(merged)).toEqual([1, 2, 3])
    expect(Array.from(a)).toEqual([1, 2])
  })

  it('generates prefixed unique ids', () => {
    const first = uid('take')
    const second = uid('take')
    expect(first).toMatch(/^take_/)
    expect(second).toMatch(/^take_/)
    expect(first).not.toBe(second)
  })

  it('detects abort errors only by AbortError name', () => {
    expect(isAbortError(new DOMException('Aborted', 'AbortError'))).toBe(true)
    expect(isAbortError(new Error('nope'))).toBe(false)
    expect(isAbortError(null)).toBe(false)
    expect(isAbortError({ name: 'AbortError' })).toBe(true)
  })
})
