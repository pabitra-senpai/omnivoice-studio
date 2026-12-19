import { TARGET_SAMPLE_RATE } from './constants'
import { clamp } from './utils'

export function floatTo16BitPCM(samples: ArrayLike<number>): Int16Array {
  const out = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i += 1) {
    const sample = clamp(Number(samples[i]) || 0, -1, 1)
    out[i] = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767)
  }
  return out
}

/** Wrap raw little-endian s16le mono PCM bytes in a canonical 44-byte WAV header. */
export function pcm16ToWav(pcm: ArrayBuffer | Uint8Array, sampleRate: number): Blob {
  const view = pcm instanceof Uint8Array ? pcm : new Uint8Array(pcm)
  const dataSize = view.byteLength - (view.byteLength % 2)
  const buffer = new ArrayBuffer(44 + dataSize)
  const out = new Uint8Array(buffer)
  const dv = new DataView(buffer)
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) out[offset + i] = text.charCodeAt(i)
  }

  writeText(0, 'RIFF')
  dv.setUint32(4, 36 + dataSize, true)
  writeText(8, 'WAVE')
  writeText(12, 'fmt ')
  dv.setUint32(16, 16, true) // PCM chunk size
  dv.setUint16(20, 1, true) // format = PCM
  dv.setUint16(22, 1, true) // mono
  dv.setUint32(24, sampleRate, true)
  dv.setUint32(28, sampleRate * 2, true) // byte rate
  dv.setUint16(32, 2, true) // block align
  dv.setUint16(34, 16, true) // bits per sample
  writeText(36, 'data')
  dv.setUint32(40, dataSize, true)
  out.set(view.subarray(0, dataSize), 44)
  return new Blob([buffer], { type: 'audio/wav' })
}

/** Encode mono float samples ([-1, 1]) as a 16-bit WAV blob. */
export function encodeWav(channelData: Float32Array, sampleRate: number): Blob {
  const pcm = floatTo16BitPCM(channelData)
  return pcm16ToWav(new Uint8Array(pcm.buffer), sampleRate)
}

/** View raw s16le PCM as float samples without copying more than necessary. */
export function pcm16ToFloat32(pcm: ArrayBuffer | Uint8Array): Float32Array {
  const bytes = pcm instanceof Uint8Array ? pcm : new Uint8Array(pcm)
  const count = Math.floor(bytes.byteLength / 2)
  const out = new Float32Array(count)
  const view = new DataView(bytes.buffer, bytes.byteOffset, count * 2)
  for (let i = 0; i < count; i += 1) {
    const value = view.getInt16(i * 2, true)
    out[i] = value < 0 ? value / 32768 : value / 32767
  }
  return out
}

/** Peak amplitude per bucket, normalized to 0..1. Useful for waveform drawings. */
export function computePeaks(samples: ArrayLike<number>, buckets = 96): number[] {
  if (buckets <= 0) return []
  if (!samples || samples.length === 0) return new Array<number>(buckets).fill(0)
  const size = Math.max(1, Math.min(buckets, samples.length))
  const peaks = new Array<number>(size).fill(0)
  const perBucket = samples.length / size
  let maxPeak = 0
  for (let bucket = 0; bucket < size; bucket += 1) {
    const start = Math.floor(bucket * perBucket)
    const end = Math.max(start + 1, Math.min(samples.length, Math.floor((bucket + 1) * perBucket)))
    let peak = 0
    for (let i = start; i < end; i += 1) {
      const value = Math.abs(Number(samples[i]) || 0)
      if (value > peak) peak = value
    }
    peaks[bucket] = peak
    if (peak > maxPeak) maxPeak = peak
  }
  if (maxPeak <= 0) return peaks
  for (let i = 0; i < size; i += 1) peaks[i] = peaks[i] / maxPeak
  return peaks
}

/** Decode any browser-supported audio blob into waveform peaks. Returns [] on failure. */
export async function analyseAudioBlob(blob: Blob, buckets = 96): Promise<number[]> {
  if (typeof AudioContext === 'undefined') return []
  let context: AudioContext | null = null
  try {
    context = new AudioContext()
    const buffer = await blob.arrayBuffer()
    const decoded = await context.decodeAudioData(buffer)
    const data = decoded.getChannelData(0)
    return computePeaks(data, buckets)
  } catch {
    return []
  } finally {
    if (context) {
      try {
        await context.close()
      } catch {
        // ignore close errors
      }
    }
  }
}

/**
 * Browser-side reference preparation: decode an uploaded or recorded clip,
 * downmix + resample to 24 kHz mono, and encode a 16-bit WAV for /clone.
 * The backend still enforces the 3–10 s window; the UI checks duration first.
 */
export async function decodeToReferenceWav(input: Blob): Promise<{ blob: Blob; duration: number }> {
  if (typeof AudioContext === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    throw new Error('This browser cannot decode audio. Try a desktop browser instead.')
  }
  let context: AudioContext | null = null
  try {
    context = new AudioContext()
    const buffer = await input.arrayBuffer()
    const decoded = await context.decodeAudioData(buffer)
    if (!decoded || decoded.duration <= 0 || !Number.isFinite(decoded.duration)) {
      throw new Error('The clip has no readable audio.')
    }
    const frames = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE))
    const offline = new OfflineAudioContext(1, frames, TARGET_SAMPLE_RATE)
    const source = offline.createBufferSource()
    source.buffer = decoded
    source.connect(offline.destination)
    source.start(0)
    const rendered = await offline.startRendering()
    const samples = rendered.getChannelData(0)
    const blob = encodeWav(samples, TARGET_SAMPLE_RATE)
    return { blob, duration: rendered.duration }
  } finally {
    if (context) {
      try {
        await context.close()
      } catch {
        // ignore
      }
    }
  }
}

/** Decode a clip and return just its duration (for validation without rendering). */
export async function probeAudioDuration(input: Blob): Promise<number> {
  const { duration } = await decodeToReferenceWav(input)
  return duration
}
