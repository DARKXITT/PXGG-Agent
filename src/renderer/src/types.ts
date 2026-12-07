export interface ModelRef {
  id: string
  providerID: string
  variant?: string
}

export interface ModelInfo {
  id: string
  modelID: string
  providerID: string
  name: string
  family?: string
  status?: string
  capabilities?: { input?: string[]; output?: string[]; tools?: boolean }
  variants?: { id: string }[]
  limit?: { context?: number; output?: number }
  // O motor 4.3 devolve uma lista de preços; versões anteriores usavam um
  // objeto com text.input/output. Aceitamos os dois formatos.
  cost?:
    | {
        text?: {
          input?: { price?: number }
          output?: { price?: number }
        }
      }
    | { input?: number; output?: number }[]
}

export interface ProviderInfo {
  id: string
  name: string
}

export interface AgentInfo {
  id: string
  name: string
  description?: string
  mode?: string
}

export interface ProjectInfo {
  id: string
  canonical: string
}

export interface TokenUsage {
  input?: number
  output?: number
  reasoning?: number
  cache?: { read?: number; write?: number }
}

export interface SessionInfo {
  id: string
  projectID?: string
  title?: string
  agent?: string
  model?: ModelRef
  time: { created: number; updated: number }
  tokens?: TokenUsage
  outcome?: string
 cost?: number
 location?: { directory: string }
 subpath?: string
  /** "text" vem do motor; "image" é uma sessão local do estúdio. */
  zone?: ChatMode
  paused?: boolean
}

export interface SessionExportData {
  info: SessionInfo
  messages: Message[]
}

export interface MessageContent {
  type: string
  text?: string
  name?: string
  id?: string
  state?: unknown
}

/** File staged in the composer. Images keep a data: URL preview; other files keep their bytes. */
export interface Attachment {
  id: string
  name: string
  mime: string
  size: number
  uri: string
  kind: 'image' | 'file'
}

/** Kept as an alias so existing call sites keep compiling. */
export type ImageAttachment = Attachment

export interface GeneratedImage {
  id: string
  name: string
  mime: string
  data: string
}

/** Resposta do processo principal ao gerar imagens (pode ser parcial). */
export interface GenerateImageResult {
  images: GeneratedImage[]
  warning?: string
}

export interface MessageFile {
  name?: string
  mime?: string
  uri?: string
}

export interface Message {
  id: string
  type: string
  text?: string
  attachments?: Attachment[]
  /** Formato bruto do motor para ficheiros anexados a mensagens antigas. */
  files?: MessageFile[]
  content?: MessageContent[]
  agent?: string
  model?: ModelRef
  time?: { created?: number; completed?: number }
  tokens?: TokenUsage
  status?: string
  reason?: string
  summary?: string
 description?: string
 error?: unknown
}

export type ChatMode = 'text' | 'image'

export interface PausedInfo {
  at: number
  label: string
  detail?: string
  zone: ChatMode
}

export interface ImageModelOption {
  id: string
  label: string
  providerID: string
  hint?: string
}

export interface ImageStudioSettings {
  modelID: string
  aspect: string
  resolution: string
  count: number
}

export interface StudioPaused {
  at: number
  prompt: string
  settings: ImageStudioSettings
}

/** Sessão do estúdio de imagens, guardada no processo principal. */
export interface StudioSession {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: Message[]
  settings: ImageStudioSettings
  paused?: StudioPaused
}

export type TurnStatus = 'success' | 'interrupted' | 'failed'

/** Passo de ferramenta preservado no resumo do turno para consulta posterior. */
export interface TurnTool {
  id: string
  name: string
  category: ToolCategory
  label: string
  target?: string
  detail?: string
  status: ToolStatus
  startedAt: number
  endedAt?: number
  error?: string
}

export interface TurnSummary {
  status: TurnStatus
  durationMs: number
  toolCount: number
  startedAt: number
  finishedAt: number
  tools: TurnTool[]
  /** Motivo do erro quando o turno falhou. */
  error?: string
}

export type ToolStatus = 'running' | 'done' | 'error'
export type ToolCategory = 'read' | 'write' | 'exec' | 'search' | 'web' | 'task' | 'tool'

export interface ToolChip {
  id: string
  name: string
  category: ToolCategory
  label: string
  target?: string
  detail?: string
  output?: string
  error?: string
  status: ToolStatus
  startedAt: number
  endedAt?: number
}

export type JailbreakSource = 'builtin' | 'local' | 'marketplace'

export interface JailbreakInfo {
  id: string
  name: string
  description?: string
  category?: string
  version?: string
  source: JailbreakSource
  content?: string
}

export interface JailbreakConfig {
  baseUrl: string
  apiKey: string
  validateEndpoint: string
  listEndpoint: string
  detailEndpoint: string
  valid: boolean | null
  validatedAt: string | null
  lastError: string | null
}

export interface JailbreakState {
  config: JailbreakConfig
  activeId: string | null
  jailbreaks: JailbreakInfo[]
  lastSync: string | null
}

export interface JbComposeResult {
  text: string
  applied: boolean
  already: boolean
  id?: string
  name?: string
}

export interface JbValidateResult {
  ok: boolean
  endpoint?: string
  detail?: string
  error?: string
}

export interface JbSyncResult {
  ok: boolean
  count: number
  error?: string
}
export interface PermissionRequest {
  id: string
  sessionID: string
  action: string
  resources?: string[]
  save?: string
}