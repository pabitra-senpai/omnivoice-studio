import { FORMAT_LABELS } from './constants'
import type {
  BatchItem,
  CloneResult,
  DesignOptions,
  Health,
  Language,
  NormalizeResponse,
  PromptListResponse,
  StageError,
  StreamMeta,
  SynthesizedAudio,
  TTSRequest,
} from './types'
import { hostLabel, isAbortError, normalizeServerUrl } from './utils'

export class ApiRequestError extends Error {
  readonly status: number
  readonly code: string
  readonly hint: string

  constructor(status: number, code: string, message: string, hint = '') {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
    this.hint = hint
  }
}

export function describeApiError(error: unknown): StageError {
  if (error instanceof ApiRequestError) {
    return { message: error.message, hint: error.hint || undefined }
  }
  if (error instanceof Error && error.message) {
    return { message: error.message }
  }
  return { message: 'Something went wrong. Please try again.' }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorFromPayload(status: number, payload: unknown): ApiRequestError {
  if (isRecord(payload)) {
    const nested = payload.error
    if (isRecord(nested)) {
      const message = typeof nested.message === 'string' ? nested.message : 'The server rejected the request.'
      const code = typeof nested.code === 'string' ? nested.code : 'request_failed'
      const hint = typeof nested.hint === 'string' ? nested.hint : ''
      return new ApiRequestError(status, code, message, hint)
    }
    if (typeof payload.detail === 'string' && payload.detail) {
      return new ApiRequestError(status, 'request_failed', payload.detail)
    }
  }
  const fallback: Record<number, string> = {
    400: 'The server rejected that request.',
    401: 'The API key was rejected. Check the key in Connection settings.',
    403: 'That action is not allowed by the server.',
    404: 'The server endpoint was not found. Check the studio URL.',
    409: 'That change conflicts with something already saved.',
    410: 'That file is no longer available on the server.',
    413: 'The upload is too large for the server.',
    422: 'Some fields need attention before this can be generated.',
    429: 'The server is busy. Wait a moment and try again.',
    500: 'The server hit an internal error.',
    502: 'The tunnel reached the server, but the backend did not answer.',
    503: 'The model is not ready yet. Watch the notebook log and retry.',
  }
  return new ApiRequestError(status, 'request_failed', fallback[status] ?? `Request failed with HTTP ${status}.`)
}

async function apiErrorFromResponse(response: Response): Promise<ApiRequestError> {
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  return errorFromPayload(response.status, payload)
}

function filenameFromDisposition(disposition: string | null): string | null {
  if (!disposition) return null
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition)
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1])
    } catch {
      // fall through
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition)
  return plain ? plain[1] : null
}

function headerNumber(value: string | null, fallback: number): number {
  const parsed = value === null ? NaN : Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export interface RequestOptions {
  signal?: AbortSignal
}

export interface CloneVoiceInput {
  audio: Blob
  filename?: string
  name: string
  refText?: string
  language?: string
  consent: boolean
}

export interface ImportPromptInput {
  file: Blob
  filename?: string
  name: string
  consent: boolean
}

export interface DownloadedPrompt {
  blob: Blob
  filename: string
  mock: boolean
}

export interface StreamHandlers {
  signal?: AbortSignal
  onChunk: (chunk: Uint8Array) => void
  onMeta?: (meta: StreamMeta) => void
}

export interface BatchResult {
  blob: Blob
  mock: boolean
}

/**
 * Thin typed wrapper around the OmniVoice Studio backend.
 * Every failure is normalized to ApiRequestError or AbortError.
 */
export class ApiClient {
  readonly baseUrl: string
  private readonly apiKey: string

  constructor(options: { baseUrl: string; apiKey?: string }) {
    this.baseUrl = normalizeServerUrl(options.baseUrl)
    this.apiKey = (options.apiKey ?? '').trim()
  }

  private url(path: string): string {
    return `${this.baseUrl}${path}`
  }

  private authHeaders(): Record<string, string> {
    return this.apiKey ? { 'X-API-Key': this.apiKey } : {}
  }

  private async send(path: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    if (!this.baseUrl) {
      throw new ApiRequestError(0, 'not_configured', 'No studio server URL is set.', 'Open Connection settings and paste your Colab or Kaggle URL.')
    }
    const headers: Record<string, string> = { ...this.authHeaders() }
    if (init.headers) {
      const provided = new Headers(init.headers)
      provided.forEach((value, key) => {
        headers[key] = value
      })
    }
    try {
      return await fetch(this.url(path), { ...init, headers, signal: signal ?? init.signal ?? undefined })
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) throw error
      throw new ApiRequestError(
        0,
        'network_error',
        `Could not reach the studio server at ${hostLabel(this.baseUrl)}.`,
        'Make sure the notebook cell is still running and the tunnel URL is current, then reconnect.',
      )
    }
  }

  private async sendJson(path: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    return this.send(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) } }, signal)
  }

  private async readJson(response: Response): Promise<unknown> {
    try {
      return await response.json()
    } catch {
      return null
    }
  }

  async health(signal?: AbortSignal): Promise<Health> {
    const response = await this.send('/health', { method: 'GET' }, signal)
    const payload = await this.readJson(response)
    if (!response.ok) {
      if (response.status === 503 && isRecord(payload) && typeof payload.status === 'string') {
        const message = typeof payload.detail === 'string' && payload.detail
          ? payload.detail
          : 'The server answered, but the OmniVoice model has not finished loading.'
        throw new ApiRequestError(
          503,
          'model_not_ready',
          message,
          'Watch the notebook log — the first load downloads weights and can take a few minutes. Then reconnect.',
        )
      }
      throw errorFromPayload(response.status, payload)
    }
    if (!isRecord(payload) || typeof payload.status !== 'string' || !Array.isArray(payload.formats)) {
      throw new ApiRequestError(
        0,
        'invalid_response',
        'That URL answered, but it does not look like an OmniVoice Studio server.',
        'Use the https://….trycloudflare.com URL printed by the notebook (or http://127.0.0.1:8000 locally).',
      )
    }
    const formats = (payload.formats as unknown[]).filter((item): item is string => typeof item === 'string')
    const limits = isRecord(payload.limits) ? payload.limits : {}
    const health: Health = {
      status: payload.status,
      model_loaded: payload.model_loaded === true,
      device: typeof payload.device === 'string' ? payload.device : 'unknown',
      dtype: typeof payload.dtype === 'string' ? payload.dtype : 'unknown',
      mode: typeof payload.mode === 'string' ? payload.mode : 'live',
      model: typeof payload.model === 'string' ? payload.model : 'k2-fsa/OmniVoice',
      sample_rate: typeof payload.sample_rate === 'number' ? payload.sample_rate : 24000,
      version: typeof payload.version === 'string' ? payload.version : '0.0.0',
      formats,
      capabilities: Array.isArray(payload.capabilities)
        ? (payload.capabilities as unknown[]).filter((item): item is string => typeof item === 'string')
        : [],
      languages_count: typeof payload.languages_count === 'number' ? payload.languages_count : 0,
      prompts_count: typeof payload.prompts_count === 'number' ? payload.prompts_count : 0,
      asr_model: typeof payload.asr_model === 'string' ? payload.asr_model : '',
      flashinfer: payload.flashinfer === true,
      limits: {
        max_text_chars: typeof limits.max_text_chars === 'number' ? limits.max_text_chars : 6000,
        max_batch_items: typeof limits.max_batch_items === 'number' ? limits.max_batch_items : 16,
        min_ref_seconds: typeof limits.min_ref_seconds === 'number' ? limits.min_ref_seconds : 3,
        max_ref_seconds: typeof limits.max_ref_seconds === 'number' ? limits.max_ref_seconds : 10,
        max_audio_mb: typeof limits.max_audio_mb === 'number' ? limits.max_audio_mb : 12,
      },
      detail: typeof payload.detail === 'string' ? payload.detail : undefined,
    }
    return health
  }

  async languages(signal?: AbortSignal): Promise<Language[]> {
    const response = await this.send('/languages', { method: 'GET' }, signal)
    const payload = await this.readJson(response)
    if (!response.ok) throw errorFromPayload(response.status, payload)
    if (!isRecord(payload) || !Array.isArray(payload.languages)) {
      throw new ApiRequestError(0, 'invalid_response', 'The server returned an unexpected language list.')
    }
    return payload.languages as Language[]
  }

  async designOptions(signal?: AbortSignal): Promise<DesignOptions> {
    const response = await this.send('/design-options', { method: 'GET' }, signal)
    const payload = await this.readJson(response)
    if (!response.ok) throw errorFromPayload(response.status, payload)
    if (!isRecord(payload) || !Array.isArray(payload.categories)) {
      throw new ApiRequestError(0, 'invalid_response', 'The server returned unexpected design options.')
    }
    return payload as unknown as DesignOptions
  }

  async prompts(signal?: AbortSignal): Promise<PromptListResponse> {
    const response = await this.send('/prompts', { method: 'GET' }, signal)
    const payload = await this.readJson(response)
    if (!response.ok) throw errorFromPayload(response.status, payload)
    if (!isRecord(payload) || !Array.isArray(payload.prompts)) {
      throw new ApiRequestError(0, 'invalid_response', 'The server returned an unexpected prompts list.')
    }
    return payload as unknown as PromptListResponse
  }

  async cloneVoice(input: CloneVoiceInput): Promise<CloneResult> {
    const form = new FormData()
    form.append('audio', input.audio, input.filename || 'reference.wav')
    form.append('name', input.name)
    form.append('consent', String(input.consent))
    if (input.refText && input.refText.trim()) form.append('ref_text', input.refText.trim())
    if (input.language) form.append('language', input.language)
    const response = await this.send('/clone', { method: 'POST', body: form })
    const payload = await this.readJson(response)
    if (!response.ok) throw errorFromPayload(response.status, payload)
    if (!isRecord(payload) || !isRecord(payload.prompt)) {
      throw new ApiRequestError(0, 'invalid_response', 'The server did not return the saved voice prompt.')
    }
    return payload as unknown as CloneResult
  }

  async importPrompt(input: ImportPromptInput): Promise<CloneResult> {
    const form = new FormData()
    form.append('file', input.file, input.filename || 'voice.pt')
    form.append('name', input.name)
    form.append('consent', String(input.consent))
    const response = await this.send('/prompts/import', { method: 'POST', body: form })
    const payload = await this.readJson(response)
    if (!response.ok) throw errorFromPayload(response.status, payload)
    if (!isRecord(payload) || !isRecord(payload.prompt)) {
      throw new ApiRequestError(0, 'invalid_response', 'The server did not return the imported voice prompt.')
    }
    return payload as unknown as CloneResult
  }

  async downloadPrompt(promptId: string): Promise<DownloadedPrompt> {
    const response = await this.send(`/prompts/${encodeURIComponent(promptId)}/download`, { method: 'GET' })
    if (!response.ok) throw await apiErrorFromResponse(response)
    const blob = await response.blob()
    const mock = response.headers.get('x-omnivoice-mock') === '1'
    const filename = filenameFromDisposition(response.headers.get('content-disposition')) ?? (mock ? 'voice.mock.json' : 'voice.pt')
    return { blob, filename, mock }
  }

  async deletePrompt(promptId: string): Promise<{ id: string; deleted: boolean }> {
    const response = await this.send(`/prompts/${encodeURIComponent(promptId)}`, { method: 'DELETE' })
    const payload = await this.readJson(response)
    if (!response.ok) throw errorFromPayload(response.status, payload)
    return (isRecord(payload) ? payload : { id: promptId, deleted: true }) as { id: string; deleted: boolean }
  }

  async normalize(text: string, language: string | null, signal?: AbortSignal): Promise<NormalizeResponse> {
    const response = await this.sendJson(
      '/normalize',
      { method: 'POST', body: JSON.stringify({ text, language: language || null }) },
      signal,
    )
    const payload = await this.readJson(response)
    if (!response.ok) throw errorFromPayload(response.status, payload)
    if (!isRecord(payload) || typeof payload.normalized !== 'string') {
      throw new ApiRequestError(0, 'invalid_response', 'The server returned an unexpected normalization preview.')
    }
    return payload as unknown as NormalizeResponse
  }

  async synthesize(request: TTSRequest, signal?: AbortSignal): Promise<SynthesizedAudio> {
    const response = await this.sendJson('/tts', { method: 'POST', body: JSON.stringify(request) }, signal)
    if (!response.ok) throw await apiErrorFromResponse(response)
    const blob = await response.blob()
    const format = response.headers.get('x-omnivoice-format') || request.response_format || 'wav'
    return {
      blob,
      format,
      seconds: headerNumber(response.headers.get('x-omnivoice-seconds'), 0),
      mock: response.headers.get('x-omnivoice-mock') === '1',
    }
  }

  /**
   * Consume the sentence-progressive PCM stream from POST /tts/stream.
   * Chunks are aligned to 16-bit sample boundaries before reaching onChunk.
   */
  async streamPcm(request: TTSRequest, handlers: StreamHandlers): Promise<void> {
    const response = await this.sendJson(
      '/tts/stream',
      { method: 'POST', headers: { Accept: 'application/octet-stream' }, body: JSON.stringify(request) },
      handlers.signal,
    )
    if (!response.ok) throw await apiErrorFromResponse(response)
    const meta: StreamMeta = {
      sampleRate: headerNumber(response.headers.get('x-sample-rate'), 24000) || 24000,
      streamMode: response.headers.get('x-omnivoice-stream-mode') || 'sentence-progressive',
      mock: response.headers.get('x-omnivoice-mock') === '1',
      mode: response.headers.get('x-omnivoice-mode') || request.mode,
    }
    handlers.onMeta?.(meta)
    if (!response.body) {
      throw new ApiRequestError(500, 'empty_stream', 'The server returned an empty stream.', 'Check the notebook log and try again.')
    }
    const reader = response.body.getReader()
    let carry: Uint8Array | null = null
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.byteLength === 0) continue
        let chunk: Uint8Array
        if (carry) {
          chunk = new Uint8Array(carry.byteLength + value.byteLength)
          chunk.set(carry, 0)
          chunk.set(value, carry.byteLength)
          carry = null
        } else {
          chunk = value
        }
        if (chunk.byteLength % 2 === 1) {
          carry = chunk.slice(chunk.byteLength - 1)
          chunk = chunk.slice(0, chunk.byteLength - 1)
        }
        if (chunk.byteLength > 0) handlers.onChunk(chunk)
      }
      if (carry) handlers.onChunk(carry)
    } catch (error) {
      if (isAbortError(error) || handlers.signal?.aborted) throw error
      if (error instanceof ApiRequestError) throw error
      throw new ApiRequestError(
        0,
        'stream_interrupted',
        'The audio stream ended unexpectedly.',
        'The tunnel may have dropped or the runtime restarted. Check the notebook and try again.',
      )
    } finally {
      try {
        reader.releaseLock()
      } catch {
        // already released
      }
    }
  }

  async batch(items: BatchItem[], signal?: AbortSignal): Promise<BatchResult> {
    const response = await this.sendJson('/tts/batch', { method: 'POST', body: JSON.stringify({ items }) }, signal)
    if (!response.ok) throw await apiErrorFromResponse(response)
    const blob = await response.blob()
    return { blob, mock: response.headers.get('x-omnivoice-mock') === '1' }
  }
}

export function formatOptionLabel(format: string): string {
  return FORMAT_LABELS[format] ?? format.toUpperCase()
}
