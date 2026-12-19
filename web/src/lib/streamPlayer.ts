/**
 * Sentence-progressive PCM player.
 *
 * The backend decodes each sentence/chunk and streams raw s16le mono PCM.
 * Chunks are scheduled back-to-back on a Web Audio timeline, so playback
 * starts while later sentences are still decoding. This is NOT frame-level
 * streaming: the first audio arrives only after the first chunk is decoded.
 */
export class ProgressivePlayer {
  private readonly sampleRate: number
  private ctx: AudioContext | null = null
  private nextTime = 0
  private readonly sources = new Set<AudioBufferSourceNode>()
  private stopped = false
  private closed = false
  private finishResolver: (() => void) | null = null
  private finishTimer: ReturnType<typeof setTimeout> | null = null

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate > 0 ? sampleRate : 24000
  }

  /** Create and resume the AudioContext. Call synchronously from a click handler. */
  async resume(): Promise<void> {
    if (this.stopped || this.closed) return
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext()
      } catch {
        this.ctx = null
        return
      }
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume()
      } catch {
        // Playback stays silent; the final WAV is still offered after the stream.
      }
    }
  }

  /** Schedule one PCM chunk. Odd trailing bytes are ignored. */
  push(pcm: ArrayBuffer | Uint8Array): void {
    if (this.stopped || this.closed || !this.ctx) return
    const bytes = pcm instanceof Uint8Array ? pcm : new Uint8Array(pcm)
    const count = Math.floor(bytes.byteLength / 2)
    if (count <= 0) return
    const buffer = this.ctx.createBuffer(1, count, this.sampleRate)
    const channel = buffer.getChannelData(0)
    const view = new DataView(bytes.buffer, bytes.byteOffset, count * 2)
    for (let i = 0; i < count; i += 1) {
      const sample = view.getInt16(i * 2, true)
      channel[i] = sample < 0 ? sample / 32768 : sample / 32767
    }
    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    source.connect(this.ctx.destination)
    const startAt = Math.max(this.ctx.currentTime + 0.03, this.nextTime)
    source.start(startAt)
    this.nextTime = startAt + buffer.duration
    this.sources.add(source)
    source.onended = () => {
      this.sources.delete(source)
      if (this.sources.size === 0) this.settleFinish()
    }
  }

  /**
   * Resolve once every scheduled chunk has finished playing.
   * Call after the HTTP stream has ended. Safe to call with no audio queued.
   */
  finish(): Promise<void> {
    if (this.stopped || this.closed || !this.ctx || this.sources.size === 0) {
      this.closeContext()
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      this.finishResolver = resolve
      const remainingMs = Math.max(0, (this.nextTime - this.ctx!.currentTime) * 1000) + 250
      this.finishTimer = setTimeout(() => this.settleFinish(), remainingMs)
    })
  }

  /** Stop immediately, cancel queued audio and release the AudioContext. */
  stop(): void {
    if (this.stopped) return
    this.stopped = true
    this.settleFinish()
    for (const source of this.sources) {
      try {
        source.stop()
      } catch {
        // already ended
      }
      source.onended = null
    }
    this.sources.clear()
    this.closeContext()
  }

  private settleFinish(): void {
    if (this.finishTimer !== null) {
      clearTimeout(this.finishTimer)
      this.finishTimer = null
    }
    const resolve = this.finishResolver
    this.finishResolver = null
    if (resolve) resolve()
    if (this.sources.size === 0) this.closeContext()
  }

  private closeContext(): void {
    if (this.finishTimer !== null) {
      clearTimeout(this.finishTimer)
      this.finishTimer = null
    }
    if (this.closed) return
    this.closed = true
    const ctx = this.ctx
    this.ctx = null
    if (ctx) {
      try {
        void ctx.close().catch(() => undefined)
      } catch {
        // ignore
      }
    }
  }
}
