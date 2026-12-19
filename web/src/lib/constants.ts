import type { GenerationSettings, TTSMode } from './types'

export const MAX_TEXT_CHARS = 6000
export const MAX_BATCH_ITEMS = 16
export const MAX_HISTORY_ITEMS = 24
export const MIN_REF_SECONDS = 3
export const MAX_REF_SECONDS = 10
export const TARGET_SAMPLE_RATE = 24000
export const SEED_UI_MAX = 2147483647

/** Downloadable formats offered in the HTTP player. Raw PCM is API/stream-only. */
export const PLAYABLE_FORMATS = ['wav', 'mp3', 'flac', 'ogg'] as const
export const ALL_FORMATS = ['wav', 'pcm', 'mp3', 'flac', 'ogg'] as const

export const FORMAT_LABELS: Record<string, string> = {
  wav: 'WAV · lossless',
  pcm: 'PCM · raw s16le (API only)',
  mp3: 'MP3 · compact',
  flac: 'FLAC · lossless compressed',
  ogg: 'OGG · Opus',
}

export const DEFAULT_GENERATION_SETTINGS: GenerationSettings = {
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
}

export const DEFAULT_DESIGN_SELECTIONS: Record<string, string> = {
  gender: 'female',
  age: 'young adult',
  pitch: 'moderate pitch',
  accent: 'british accent',
}

export const DEFAULT_SCRIPT =
  'Hello! This is OmniVoice Studio — one model, every voice. Write anything, in any language, and shape how it sounds.'

export const MODE_LABELS: Record<TTSMode, string> = {
  clone: 'Voice cloning',
  design: 'Voice design',
  auto: 'Auto voice',
}
