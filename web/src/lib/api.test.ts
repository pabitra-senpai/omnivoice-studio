import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiClient, ApiRequestError, describeApiError, formatOptionLabel } from './api'
import type { BatchItem, TTSRequest } from './types'

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>

function jsonResponse(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function stubFetch(handler: Handler) {
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    return handler(url, init ?? {})
  })
  vi.stubGlobal('fetch', fn as unknown as typeof fetch)
  return fn
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const sampleRequest: TTSRequest = {
  text: 'Hello',
  mode: 'auto',
  language: 'en',
  response_format: 'wav',
}

describe('ApiClient construction and health', () => {
  it('normalizes the base URL and omits the API key header when unset', async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({
        status: 'ok',
        model_loaded: true,
        device: 'cuda:0',
        dtype: 'float16',
        mode: 'live',
        model: 'k2-fsa/OmniVoice',
        sample_rate: 24000,
        version: '1.0.0',
        formats: ['wav', 'pcm', 'mp3'],
        capabilities: ['clone', 'design', 'auto'],
        languages_count: 646,
        prompts_count: 3,
        asr_model: 'openai/whisper-large-v3-turbo',
        flashinfer: true,
        limits: { max_text_chars: 6000, max_batch_items: 16, min_ref_seconds: 3, max_ref_seconds: 10, max_audio_mb: 12 },
      }),
    )
    const client = new ApiClient({ baseUrl: 'https://demo.trycloudflare.com/docs/' })
    const health = await client.health()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('https://demo.trycloudflare.com/health')
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('GET')
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toEqual({})
    expect(health).toMatchObject({
      status: 'ok',
      model_loaded: true,
      device: 'cuda:0',
      dtype: 'float16',
      mode: 'live',
      sample_rate: 24000,
      version: '1.0.0',
      formats: ['wav', 'pcm', 'mp3'],
      languages_count: 646,
      prompts_count: 3,
      flashinfer: true,
      limits: { max_text_chars: 6000, max_batch_items: 16, min_ref_seconds: 3, max_ref_seconds: 10, max_audio_mb: 12 },
    })
  })

  it('fills defaults for a sparse health payload and sends X-API-Key when set', async () => {
    const fetchMock = stubFetch(() => jsonResponse({ status: 'ok', formats: [] }))
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:8000', apiKey: '  secret  ' })
    const health = await client.health()
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toEqual({ 'X-API-Key': 'secret' })
    expect(health).toMatchObject({
      status: 'ok',
      model_loaded: false,
      device: 'unknown',
      dtype: 'unknown',
      mode: 'live',
      model: 'k2-fsa/OmniVoice',
      sample_rate: 24000,
      version: '0.0.0',
      formats: [],
      languages_count: 0,
      prompts_count: 0,
      flashinfer: false,
      limits: { max_text_chars: 6000, max_batch_items: 16, min_ref_seconds: 3, max_ref_seconds: 10, max_audio_mb: 12 },
    })
  })

  it('maps a 503 degraded health response to model_not_ready with a hint', async () => {
    stubFetch(() =>
      jsonResponse(
        { status: 'degraded', model_loaded: false, detail: 'Loading weights from k2-fsa/OmniVoice…' },
        503,
      ),
    )
    const client = new ApiClient({ baseUrl: 'https://demo.trycloudflare.com' })
    const error = await client.health().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiRequestError)
    const requestError = error as ApiRequestError
    expect(requestError.status).toBe(503)
    expect(requestError.code).toBe('model_not_ready')
    expect(requestError.message).toBe('Loading weights from k2-fsa/OmniVoice…')
    expect(requestError.hint).toMatch(/notebook log/i)
  })

  it('rejects a URL that is not an OmniVoice Studio server', async () => {
    stubFetch(() => jsonResponse({ hello: 'world' }))
    const client = new ApiClient({ baseUrl: 'https://example.com' })
    await expect(client.health()).rejects.toMatchObject({
      status: 0,
      code: 'invalid_response',
    })
  })

  it('normalizes network failures and preserves AbortError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }) as unknown as typeof fetch,
    )
    const client = new ApiClient({ baseUrl: 'https://gone.trycloudflare.com', apiKey: 'k' })
    await expect(client.health()).rejects.toMatchObject({
      status: 0,
      code: 'network_error',
      message: 'Could not reach the studio server at gone.trycloudflare.com.',
    })

    const abortError = new DOMException('Aborted', 'AbortError')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw abortError
      }) as unknown as typeof fetch,
    )
    const controller = new AbortController()
    controller.abort()
    await expect(client.health(controller.signal)).rejects.toBe(abortError)
  })

  it('refuses to send when the base URL is empty', async () => {
    const spy = stubFetch(() => jsonResponse({}))
    const client = new ApiClient({ baseUrl: '   ' })
    await expect(client.health()).rejects.toMatchObject({ code: 'not_configured' })
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('error shapes and formatting', () => {
  it('parses nested backend errors, detail strings and HTTP fallbacks', async () => {
    stubFetch(() =>
      jsonResponse(
        { error: { code: 'missing_instruct', message: 'Voice Design needs an instruction.', hint: 'Add attributes.' } },
        400,
      ),
    )
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    await expect(client.normalize('hi', 'en')).rejects.toMatchObject({
      status: 400,
      code: 'missing_instruct',
      message: 'Voice Design needs an instruction.',
      hint: 'Add attributes.',
    })

    stubFetch(() => jsonResponse({ detail: 'Not found here.' }, 404))
    await expect(client.normalize('hi', null)).rejects.toMatchObject({
      status: 404,
      code: 'request_failed',
      message: 'Not found here.',
    })

    stubFetch(() => new Response('bad gateway', { status: 502 }))
    const error = await client.normalize('hi', null).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiRequestError)
    expect((error as ApiRequestError).status).toBe(502)
    expect((error as ApiRequestError).message).toMatch(/backend did not answer/i)
  })

  it('describes ApiRequestError and plain errors for the UI', () => {
    expect(describeApiError(new ApiRequestError(400, 'bad', 'Nope', 'Try again'))).toEqual({
      message: 'Nope',
      hint: 'Try again',
    })
    expect(describeApiError(new ApiRequestError(400, 'bad', 'Nope'))).toEqual({ message: 'Nope', hint: undefined })
    expect(describeApiError(new Error('Network down'))).toEqual({ message: 'Network down' })
    expect(describeApiError('weird')).toEqual({ message: 'Something went wrong. Please try again.' })
  })

  it('formats option labels', () => {
    expect(formatOptionLabel('mp3')).toBe('MP3 · compact')
    expect(formatOptionLabel('WAV')).toBe('WAV')
    expect(formatOptionLabel('unknown')).toBe('UNKNOWN')
  })
})

describe('metadata and prompt endpoints', () => {
  it('loads languages and design options', async () => {
    const fetchMock = stubFetch((url) => {
      if (url.endsWith('/languages')) {
        return jsonResponse({ languages: [{ code: 'bn', name: 'Bengali', iso: 'ben' }], count: 1 })
      }
      return jsonResponse({ categories: [], nonverbal_tags: ['[sigh]'], defaults: {}, ranges: {} })
    })
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    const languages = await client.languages()
    expect(languages).toEqual([{ code: 'bn', name: 'Bengali', iso: 'ben' }])
    const options = await client.designOptions()
    expect(options.nonverbal_tags).toEqual(['[sigh]'])
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual(['https://a.test/languages', 'https://a.test/design-options'])
  })

  it('loads, imports, downloads and deletes prompts', async () => {
    const fetchMock = stubFetch((url, init) => {
      if (url.endsWith('/prompts') && (init.method ?? 'GET') === 'GET') {
        return jsonResponse({
          prompts: [
            {
              id: 'vp_1',
              name: 'Demo',
              language: 'en',
              ref_text: 'Hi',
              duration: 4.2,
              created_at: 1_700_000_000,
              mock: false,
              source: 'upload',
            },
          ],
          count: 1,
          mock: false,
          note: 'Saved on the notebook disk.',
        })
      }
      if (url.endsWith('/prompts/import')) {
        return jsonResponse(
          {
            prompt: { id: 'vp_2', name: 'Imported', language: null, ref_text: '', duration: 5, created_at: 1, mock: true, source: 'import' },
            registered: true,
            mock: true,
          },
          201,
        )
      }
      if (url.endsWith('/prompts/vp_1/download')) {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment; filename="demo voice.pt"',
            'X-OmniVoice-Mock': '0',
          },
        })
      }
      if (url.endsWith('/prompts/vp_9/download')) {
        return new Response(new Uint8Array([9]), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Content-Disposition': "attachment; filename*=UTF-8''%E0%A6%AD%E0%A7%87%E0%A6%B2%E0%A6%BF.mock.json",
            'X-OmniVoice-Mock': '1',
          },
        })
      }
      if (url.endsWith('/prompts/vp_1') && init.method === 'DELETE') {
        return jsonResponse({ id: 'vp_1', deleted: true })
      }
      return jsonResponse({ error: { code: 'not_found', message: 'No such prompt.' } }, 404)
    })
    const client = new ApiClient({ baseUrl: 'https://a.test' })

    const list = await client.prompts()
    expect(list.count).toBe(1)
    expect(list.note).toBe('Saved on the notebook disk.')
    expect(list.prompts[0].name).toBe('Demo')

    const importFile = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/octet-stream' })
    const imported = await client.importPrompt({
      file: importFile,
      filename: 'saved.pt',
      name: 'Imported',
      consent: true,
    })
    expect(imported.prompt.id).toBe('vp_2')
    expect(imported.registered).toBe(true)
    const importInit = fetchMock.mock.calls[1][1] as RequestInit
    expect(importInit.method).toBe('POST')
    const importForm = importInit.body as FormData
    expect(importForm.get('name')).toBe('Imported')
    expect(importForm.get('consent')).toBe('true')
    expect(importForm.get('file')).toBeInstanceOf(Blob)

    const downloaded = await client.downloadPrompt('vp_1')
    expect(downloaded.filename).toBe('demo voice.pt')
    expect(downloaded.mock).toBe(false)
    expect(downloaded.blob.size).toBe(4)

    const mockDownload = await client.downloadPrompt('vp_9')
    expect(mockDownload.filename).toBe('ভেলি.mock.json')
    expect(mockDownload.mock).toBe(true)

    await expect(client.downloadPrompt('missing')).rejects.toMatchObject({ status: 404, code: 'not_found' })
    await expect(client.deletePrompt('vp_1')).resolves.toEqual({ id: 'vp_1', deleted: true })
    const deleteCall = fetchMock.mock.calls.find((call) => (call[1] as RequestInit).method === 'DELETE')
    expect(deleteCall?.[0]).toBe('https://a.test/prompts/vp_1')
  })

  it('uploads a reference clip as multipart form data', async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({
        prompt: { id: 'vp_3', name: 'My Clip', language: 'en', ref_text: 'Ref', duration: 5, created_at: 1, mock: false, source: 'upload' },
        registered: true,
        mock: false,
      }),
    )
    const client = new ApiClient({ baseUrl: 'https://a.test', apiKey: 'key123' })
    const clip = new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/wav' })
    const result = await client.cloneVoice({
      audio: clip,
      name: 'My Clip',
      refText: ' Ref words ',
      language: 'en',
      consent: true,
    })
    expect(result.prompt.id).toBe('vp_3')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://a.test/clone')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['X-API-Key']).toBe('key123')
    const form = init.body as FormData
    expect(form.get('name')).toBe('My Clip')
    expect(form.get('ref_text')).toBe('Ref words')
    expect(form.get('language')).toBe('en')
    expect(form.get('consent')).toBe('true')
    expect(form.get('audio')).toBeInstanceOf(Blob)
  })
})

describe('normalize, synthesize and batch', () => {
  it('posts /normalize with the language or null', async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ text: '25', language: 'en', normalized: 'twenty five', mock: true }),
    )
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    const result = await client.normalize('25', 'en')
    expect(result).toEqual({ text: '25', language: 'en', normalized: 'twenty five', mock: true })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://a.test/normalize')
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json')
    expect(JSON.parse(init.body as string)).toEqual({ text: '25', language: 'en' })

    await client.normalize('25', null)
    expect(JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string)).toEqual({
      text: '25',
      language: null,
    })
  })

  it('returns the encoded blob and honest headers from /tts', async () => {
    const fetchMock = stubFetch(
      () =>
        new Response(new Uint8Array([82, 73, 70, 70]), {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'X-OmniVoice-Format': 'mp3',
            'X-OmniVoice-Seconds': '3.21',
            'X-OmniVoice-Mock': '1',
          },
        }),
    )
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    const result = await client.synthesize({ ...sampleRequest, response_format: 'mp3' })
    expect(result.format).toBe('mp3')
    expect(result.seconds).toBe(3.21)
    expect(result.mock).toBe(true)
    expect(result.blob.size).toBe(4)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://a.test/tts')
    expect(JSON.parse(init.body as string).response_format).toBe('mp3')
  })

  it('falls back to the requested format when the header is absent', async () => {
    stubFetch(() => new Response(new Uint8Array([1]), { status: 200 }))
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    const result = await client.synthesize({ ...sampleRequest, response_format: 'wav' })
    expect(result.format).toBe('wav')
    expect(result.seconds).toBe(0)
    expect(result.mock).toBe(false)
  })

  it('surfaces JSON errors from /tts', async () => {
    stubFetch(() =>
      jsonResponse({ error: { code: 'text_too_long', message: 'Script too long.', hint: 'Trim it.' } }, 400),
    )
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    await expect(client.synthesize(sampleRequest)).rejects.toMatchObject({
      status: 400,
      code: 'text_too_long',
      message: 'Script too long.',
    })
  })

  it('downloads a batch ZIP and reads the mock header', async () => {
    const fetchMock = stubFetch(
      () =>
        new Response(new Uint8Array([80, 75, 3, 4]), {
          status: 200,
          headers: { 'Content-Type': 'application/zip', 'X-OmniVoice-Mock': '1' },
        }),
    )
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    const result = await client.batch([{ ...sampleRequest, id: 'row1' } as BatchItem])
    expect(result.mock).toBe(true)
    expect(result.blob.size).toBe(4)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://a.test/tts/batch')
    expect(JSON.parse(init.body as string)).toEqual({ items: [{ ...sampleRequest, id: 'row1' }] })
  })

  it('reports server-side batch errors', async () => {
    stubFetch(() => jsonResponse({ error: { code: 'too_many_items', message: 'Too many rows.' } }, 400))
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    await expect(client.batch([sampleRequest as BatchItem])).rejects.toMatchObject({
      status: 400,
      code: 'too_many_items',
    })
  })
})

describe('sentence-progressive PCM streaming', () => {
  function pcmResponse(chunks: Uint8Array[], headers: Record<string, string> = {}): Response {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk)
        controller.close()
      },
    })
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Sample-Rate': '24000',
        'X-OmniVoice-Stream-Mode': 'sentence-progressive',
        'X-OmniVoice-Mock': '1',
        'X-OmniVoice-Mode': 'design',
        ...headers,
      },
    })
  }

  it('aligns odd byte chunks to 16-bit boundaries and preserves every byte', async () => {
    const source = new Uint8Array([1, 0, 2, 0, 3, 0, 4, 0])
    const fetchMock = stubFetch(() => pcmResponse([source.slice(0, 3), source.slice(3, 5), source.slice(5, 8)]))
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    const chunks: Uint8Array[] = []
    const metas: unknown[] = []
    await client.streamPcm(
      { ...sampleRequest, mode: 'design', instruct: 'female' },
      { onChunk: (chunk) => chunks.push(chunk), onMeta: (meta) => metas.push(meta) },
    )
    expect(chunks.map((chunk) => chunk.byteLength)).toEqual([2, 2, 4])
    const merged = new Uint8Array(8)
    let offset = 0
    for (const chunk of chunks) {
      expect(chunk.byteLength % 2).toBe(0)
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    expect(Array.from(merged)).toEqual(Array.from(source))
    expect(metas).toEqual([
      { sampleRate: 24000, streamMode: 'sentence-progressive', mock: true, mode: 'design' },
    ])
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://a.test/tts/stream')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['accept']).toBe('application/octet-stream')
    expect(JSON.parse(init.body as string)).toMatchObject({ mode: 'design', response_format: 'wav' })
  })

  it('uses fallback metadata headers when absent', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([0, 1]))
        controller.close()
      },
    })
    stubFetch(() => new Response(body, { status: 200 }))
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    const chunks: Uint8Array[] = []
    let meta: unknown = null
    await client.streamPcm(sampleRequest, {
      onChunk: (chunk) => chunks.push(chunk),
      onMeta: (value) => {
        meta = value
      },
    })
    expect(chunks).toHaveLength(1)
    expect(meta).toEqual({ sampleRate: 24000, streamMode: 'sentence-progressive', mock: false, mode: 'auto' })
  })

  it('flushes a trailing odd byte at the end of the stream', async () => {
    stubFetch(() =>
      pcmResponse([new Uint8Array([9, 8, 7])], { 'X-Sample-Rate': '16000', 'X-OmniVoice-Mode': 'clone' }),
    )
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    const chunks: Uint8Array[] = []
    await client.streamPcm({ ...sampleRequest, mode: 'clone' }, { onChunk: (chunk) => chunks.push(chunk) })
    expect(chunks.map((chunk) => Array.from(chunk))).toEqual([[9, 8], [7]])
  })

  it('throws a readable API error for non-OK stream responses', async () => {
    stubFetch(() =>
      jsonResponse({ error: { code: 'model_not_ready', message: 'Still loading weights.', hint: 'Wait.' } }, 503),
    )
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    await expect(client.streamPcm(sampleRequest, { onChunk: () => undefined })).rejects.toMatchObject({
      status: 503,
      code: 'model_not_ready',
      message: 'Still loading weights.',
    })
  })

  it('wraps a broken stream body in stream_interrupted but preserves AbortError', async () => {
    const failing = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('socket dropped'))
      },
    })
    stubFetch(() => new Response(failing, { status: 200 }))
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    await expect(client.streamPcm(sampleRequest, { onChunk: () => undefined })).rejects.toMatchObject({
      code: 'stream_interrupted',
    })

    const abortError = new DOMException('Aborted', 'AbortError')
    const aborted = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(abortError)
      },
    })
    stubFetch(() => new Response(aborted, { status: 200 }))
    const controller = new AbortController()
    controller.abort()
    await expect(
      client.streamPcm(sampleRequest, { signal: controller.signal, onChunk: () => undefined }),
    ).rejects.toBe(abortError)
  })

  it('rejects a successful response with no body', async () => {
    stubFetch(() => new Response(null, { status: 200 }))
    const client = new ApiClient({ baseUrl: 'https://a.test' })
    await expect(client.streamPcm(sampleRequest, { onChunk: () => undefined })).rejects.toMatchObject({
      code: 'empty_stream',
    })
  })
})
