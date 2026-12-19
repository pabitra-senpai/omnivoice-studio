import type { GenerationSettings, TTSMode, TTSRequest } from './types'

export interface BuildRequestInput {
  text: string
  mode: TTSMode
  language: string
  instruct: string
  promptId: string | null
  settings: GenerationSettings
  /** What the server should encode: "wav" for progressive streams, otherwise the chosen format. */
  responseFormat: string
}

/** Build the exact JSON payload accepted by POST /tts and POST /tts/stream. */
export function buildTTSRequest(input: BuildRequestInput): TTSRequest {
  const { settings } = input
  const instruct = input.mode === 'auto' ? null : input.instruct.trim() || null
  return {
    text: input.text.trim(),
    mode: input.mode,
    language: input.language || null,
    instruct,
    prompt_id: input.mode === 'clone' ? input.promptId : null,
    normalize_text: settings.normalize_text,
    num_step: Math.round(settings.num_step),
    guidance_scale: settings.guidance_scale,
    t_shift: settings.t_shift,
    layer_penalty_factor: settings.layer_penalty_factor,
    position_temperature: settings.position_temperature,
    class_temperature: settings.class_temperature,
    denoise: settings.denoise,
    preprocess_prompt: settings.preprocess_prompt,
    postprocess_output: settings.postprocess_output,
    audio_chunk_duration: settings.audio_chunk_duration,
    audio_chunk_threshold: settings.audio_chunk_threshold,
    pad_duration: settings.pad_duration,
    fade_duration: settings.fade_duration,
    speed: settings.speed,
    duration: settings.duration,
    seed: settings.seed,
    response_format: input.responseFormat,
  }
}
