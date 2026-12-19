import { describe, expect, it } from 'vitest'
import { computePeaks, encodeWav, floatTo16BitPCM, pcm16ToFloat32, pcm16ToWav } from './audio'

function bytes(blob: Blob): Promise<Uint8Array> {
  return blob.arrayBuffer().then((buffer) => new Uint8Array(buffer))
}

describe('audio helpers', () => {
  it('clamps and converts floats to signed 16-bit PCM', () => {
    const pcm = floatTo16BitPCM([-2, -1, -0.5, 0, 0.5, 1, 2])
    expect(Array.from(pcm)).toEqual([-32768, -32768, -16384, 0, 16384, 32767, 32767])
  })

  it('round-trips little-endian s16 PCM into float samples', () => {
    const pcm = floatTo16BitPCM([-0.5, 0, 0.5, 1, -1])
    const floats = pcm16ToFloat32(new Uint8Array(pcm.buffer))
    expect(floats).toHaveLength(5)
    expect(floats[0]).toBeCloseTo(-0.5, 4)
    expect(floats[1]).toBe(0)
    expect(floats[2]).toBeCloseTo(0.5, 4)
    expect(floats[3]).toBeCloseTo(1, 4)
    expect(floats[4]).toBeCloseTo(-1, 4)
  })

  it('ignores an odd trailing byte when reading PCM', () => {
    const floats = pcm16ToFloat32(new Uint8Array([0x00, 0x40, 0x99]))
    expect(floats).toHaveLength(1)
    expect(floats[0]).toBeCloseTo(0.5, 4)
  })

  it('writes a canonical 44-byte mono 24 kHz WAV header', async () => {
    const pcm = new Uint8Array([1, 2, 3, 4, 5, 6, 7])
    const blob = pcm16ToWav(pcm, 24_000)
    expect(blob.type).toBe('audio/wav')
    const data = await bytes(blob)
    const view = new DataView(data.buffer)
    const text = (start: number, length: number) => String.fromCharCode(...data.slice(start, start + length))
    expect(data.byteLength).toBe(44 + 6) // trailing odd byte is trimmed
    expect(text(0, 4)).toBe('RIFF')
    expect(view.getUint32(4, true)).toBe(36 + 6)
    expect(text(8, 4)).toBe('WAVE')
    expect(text(12, 4)).toBe('fmt ')
    expect(view.getUint32(16, true)).toBe(16)
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(24_000)
    expect(view.getUint32(28, true)).toBe(48_000)
    expect(view.getUint16(32, true)).toBe(2)
    expect(view.getUint16(34, true)).toBe(16)
    expect(text(36, 4)).toBe('data')
    expect(view.getUint32(40, true)).toBe(6)
    expect(Array.from(data.slice(44))).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('encodes float samples as WAV and accepts ArrayBuffer input', async () => {
    const pcm = floatTo16BitPCM([0.25, -0.25])
    const fromView = await bytes(pcm16ToWav(new Uint8Array(pcm.buffer), 16_000))
    const fromBuffer = await bytes(pcm16ToWav(pcm.buffer, 16_000))
    const fromEncode = await bytes(encodeWav(new Float32Array([0.25, -0.25]), 16_000))
    expect(Array.from(fromView)).toEqual(Array.from(fromBuffer))
    expect(Array.from(fromEncode)).toEqual(Array.from(fromView))
    expect(new DataView(fromBuffer.buffer).getUint32(24, true)).toBe(16_000)
  })

  it('handles empty audio blobs', async () => {
    const blob = pcm16ToWav(new Uint8Array(0), 24_000)
    expect(blob.size).toBe(44)
    expect(blob.size).toBeGreaterThan(0)
  })

  it('computes normalized waveform peaks per bucket', () => {
    const samples = [0, 0, 0.25, -0.5, 0.1, 0.2, 1, -1]
    const peaks = computePeaks(samples, 4)
    expect(peaks).toHaveLength(4)
    expect(peaks[0]).toBe(0)
    expect(peaks[1]).toBeCloseTo(0.5, 5)
    expect(peaks[2]).toBeCloseTo(0.2, 5)
    expect(peaks[3]).toBe(1)
    expect(Math.max(...peaks)).toBe(1)
  })

  it('copies normalized peak arrays when nothing is non-zero', () => {
    expect(computePeaks([], 6)).toEqual([0, 0, 0, 0, 0, 0])
    expect(computePeaks([0, 0, 0], 3)).toEqual([0, 0, 0])
    expect(computePeaks([0.2, 0.4], 0)).toEqual([])
    expect(computePeaks([0.2, 0.4], 2)).toEqual([0.5, 1])
  })

  it('limits peak count to the sample count', () => {
    const peaks = computePeaks([0.5, 1], 96)
    expect(peaks).toHaveLength(2)
    expect(peaks).toEqual([0.5, 1])
  })
})
