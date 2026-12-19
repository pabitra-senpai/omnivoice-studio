import { describe, expect, it } from 'vitest'
import { DEFAULT_GENERATION_SETTINGS } from './constants'
import { buildTTSRequest } from './request'

describe('buildTTSRequest', () => {
  const base = {
    text: '  Hello from the signal room.  ',
    language: 'en',
    instruct: '',
    promptId: null,
    settings: { ...DEFAULT_GENERATION_SETTINGS },
    responseFormat: 'wav',
  }

  it('sends every generation parameter with defaults intact', () => {
    const payload = buildTTSRequest({ ...base, mode: 'design' })
    expect(payload).toEqual({
      text: 'Hello from the signal room.',
      mode: 'design',
      language: 'en',
      instruct: null,
      prompt_id: null,
      normalize_text: false,
      num_step: 32,
      guidance_scale: 2.0,
      t_shift: 0.1,
      layer_penalty_factor: 5.0,
      position_temperature: 5.0,
      class_temperature: 0.0,
      denoise: true,
      preprocess_prompt: true,
      postprocess_output: true,
      audio_chunk_duration: 15.0,
      audio_chunk_threshold: 30.0,
      pad_duration: 0.1,
      fade_duration: 0.1,
      speed: null,
      duration: null,
      seed: null,
      response_format: 'wav',
    })
  })

  it('auto mode never sends an instruction or prompt id', () => {
    const payload = buildTTSRequest({
      ...base,
      mode: 'auto',
      instruct: 'female, whisper',
      promptId: 'should_not_send',
      language: '',
      responseFormat: 'mp3',
    })
    expect(payload.instruct).toBeNull()
    expect(payload.prompt_id).toBeNull()
    expect(payload.language).toBeNull()
    expect(payload.response_format).toBe('mp3')
  })

  it('design mode trims the instruction and leaves prompt_id empty', () => {
    const payload = buildTTSRequest({
      ...base,
      mode: 'design',
      instruct: '  male, middle-aged, whisper  ',
      promptId: 'ignored',
      settings: { ...DEFAULT_GENERATION_SETTINGS, guidance_scale: 3.25, num_step: 16, seed: 99 },
    })
    expect(payload.instruct).toBe('male, middle-aged, whisper')
    expect(payload.prompt_id).toBeNull()
    expect(payload.guidance_scale).toBe(3.25)
    expect(payload.num_step).toBe(16)
    expect(payload.seed).toBe(99)
  })

  it('clone mode forwards prompt id and an optional delivery instruction', () => {
    const withDirection = buildTTSRequest({
      ...base,
      mode: 'clone',
      promptId: 'vp_abc',
      instruct: '  close-mic, unhurried  ',
      settings: { ...DEFAULT_GENERATION_SETTINGS, speed: 1.2, duration: null, postprocess_output: false },
    })
    expect(withDirection.prompt_id).toBe('vp_abc')
    expect(withDirection.instruct).toBe('close-mic, unhurried')
    expect(withDirection.speed).toBe(1.2)
    expect(withDirection.duration).toBeNull()
    expect(withDirection.postprocess_output).toBe(false)

    const bare = buildTTSRequest({ ...base, mode: 'clone', promptId: 'vp_abc' })
    expect(bare.instruct).toBeNull()
    expect(bare.prompt_id).toBe('vp_abc')
  })

  it('uses the requested response format for progressive WAV streams', () => {
    const payload = buildTTSRequest({
      ...base,
      mode: 'auto',
      responseFormat: 'wav',
      settings: { ...DEFAULT_GENERATION_SETTINGS, normalize_text: true, denoise: false, duration: 8.5 },
    })
    expect(payload.response_format).toBe('wav')
    expect(payload.normalize_text).toBe(true)
    expect(payload.denoise).toBe(false)
    expect(payload.duration).toBe(8.5)
  })
})
