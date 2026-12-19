export type TTSMode = 'auto' | 'design' | 'clone'

export type ResponseFormat = 'wav' | 'pcm' | 'mp3' | 'flac' | 'ogg'

export interface HealthLimits {
  max_text_chars: number
  max_batch_items: number
  min_ref_seconds: number
  max_ref_seconds: number
  max_audio_mb: number
}

export interface Health {
  status: string
  model_loaded: boolean
  device: string
  dtype: string
  mode: 'mock' | 'live' | string
  model: string
  sample_rate: number
  version: string
  formats: string[]
  capabilities: string[]
  languages_count: number
  prompts_count: number
  asr_model: string
  flashinfer: boolean
  limits: HealthLimits
  detail?: string
}

export interface Language {
  code: string
  name: string
  iso: string
}

export interface DesignOption {
  value: string
  label: string
  zh?: string
}

export interface DesignCategory {
  key: string
  label: string
  hint: string
  options: DesignOption[]
}

export interface DesignOptions {
  categories: DesignCategory[]
  nonverbal_tags: string[]
  defaults: Partial<GenerationSettings>
  ranges?: Record<string, [number, number]>
  formats?: string[]
  streaming?: { mode: string; frame_level: boolean }
  sample_rate?: number
}

export interface PromptMeta {
  id: string
  name: string
  language: string | null
  ref_text: string
  duration: number
  created_at: number
  mock: boolean
  source: string
  instruct?: string
}

export interface PromptListResponse {
  prompts: PromptMeta[]
  count: number
  mock: boolean
  note: string
}

export interface CloneResult {
  prompt: PromptMeta
  registered: boolean
  mock: boolean
}

export interface GenerationSettings {
  normalize_text: boolean
  num_step: number
  guidance_scale: number
  t_shift: number
  layer_penalty_factor: number
  position_temperature: number
  class_temperature: number
  denoise: boolean
  preprocess_prompt: boolean
  postprocess_output: boolean
  audio_chunk_duration: number
  audio_chunk_threshold: number
  pad_duration: number
  fade_duration: number
  speed: number | null
  duration: number | null
  seed: number | null
}

export interface TTSRequest {
  text: string
  mode: TTSMode
  language?: string | null
  instruct?: string | null
  prompt_id?: string | null
  normalize_text?: boolean
  num_step?: number
  guidance_scale?: number
  t_shift?: number
  layer_penalty_factor?: number
  position_temperature?: number
  class_temperature?: number
  denoise?: boolean
  preprocess_prompt?: boolean
  postprocess_output?: boolean
  audio_chunk_duration?: number
  audio_chunk_threshold?: number
  pad_duration?: number
  fade_duration?: number
  speed?: number | null
  duration?: number | null
  seed?: number | null
  response_format?: string
}

export interface BatchItem extends TTSRequest {
  id?: string
  [key: string]: unknown
}

export interface NormalizeResponse {
  text: string
  language: string | null
  normalized: string
  mock: boolean
}

export interface StreamMeta {
  sampleRate: number
  streamMode: string
  mock: boolean
  mode: string
}

export interface SynthesizedAudio {
  blob: Blob
  format: string
  seconds: number
  mock: boolean
}

export interface StreamEvent {
  type: string
  [key: string]: unknown
}

export interface StudioIntent {
  /** Omit to keep the current voice route (e.g. when only opening settings). */
  mode?: TTSMode
  promptId?: string
  openCreator?: boolean
  openSettings?: boolean
  nonce: number
}

export interface StudioDraft {
  mode: TTSMode
  text: string
  language: string
  clonePromptId: string
  cloneInstruct: string
  designSelections: Record<string, string>
  designExtra: string
  settings: GenerationSettings
  progressive: boolean
  responseFormat: string
}

export interface TakeRecord {
  id: string
  createdAt: number
  mode: TTSMode
  text: string
  instruct: string
  promptId: string | null
  promptName: string
  language: string
  languageName: string
  format: string
  seconds: number
  mock: boolean
  progressive: boolean
  settings: GenerationSettings
}

export interface OutputTake {
  blob: Blob
  url: string
  peaks: number[]
  format: string
  seconds: number
  mock: boolean
  progressive: boolean
  mode: TTSMode
}

export interface StageError {
  message: string
  hint?: string
}

export type StudioStatus =
  | 'idle'
  | 'preparing'
  | 'streaming'
  | 'draining'
  | 'done'
  | 'error'
  | 'cancelled'

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'error'

export interface ConnectionConfig {
  url: string
  apiKey: string
}

export type ToastKind = 'success' | 'error' | 'info'

export interface ToastItem {
  id: string
  kind: ToastKind
  title: string
  message?: string
}
