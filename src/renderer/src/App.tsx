import { useCallback, useEffect, useRef, useState } from 'react'
import Sidebar from './components/Sidebar'
import Chat from './components/Chat'
import Composer from './components/Composer'
import TitleBar from './components/TitleBar'
import CommandPalette, { type CommandItem } from './components/CommandPalette'
import SettingsPanel from './components/SettingsPanel'
import McpPanel from './components/McpPanel'
import DiagnosticsPanel from './components/DiagnosticsPanel'
import PermissionPrompt from './components/PermissionPrompt'
import { describeActivity } from './activity'
import { contextTokens } from './context'
import {
  buildContextRecoveryPrompt,
  isContextRecoveryError,
  isProviderLimitError,
  isRetryableCompactionError,
  isSameModel,
  pickCompactionFallback,
  pickCompactionStarter,
  shouldAutoCompact
} from './localCompaction'
import { buildConversationMarkdown } from './export'
import {
  HIDDEN_RESUME_END,
  HIDDEN_RESUME_START,
  HIDDEN_VISION_END,
  HIDDEN_VISION_START,
  hasAutoJb,
  visibleUserText
} from './hidden'
import {
  IMAGE_ASPECTS,
  IMAGE_COUNTS,
  IMAGE_MODEL,
  IMAGE_RESOLUTIONS,
  imageModelLabel
} from './config'
import type {
  AgentInfo,
  Attachment,
  ChatMode,
  GenerateImageResult,
  GeneratedImage,
  ImageStudioSettings,
  JailbreakState,
  JbComposeResult,
  Message,
  ModelInfo,
  ModelRef,
  PausedInfo,
  PermissionRequest,
  ProjectInfo,
  ProviderInfo,
   SessionInfo,
  StudioSession,
  ToolChip,
  TurnSummary,
  TurnTool
} from './types'

import { DEFAULT_APP_SETTINGS, isReadOnlyAction, type AppSettings } from '../../shared/settings'
import type { DiagnosticsReport } from '../../shared/diagnostics'
import type { VisionImageResult } from '../../shared/vision'

interface Bootstrap {
  info: { version?: string; pid?: number }
  appVersion?: string
  service: { url: string; managed: boolean; directory: string }
}

function pickVariant(model: ModelInfo): string | null {
  const ids = model.variants?.map((v) => v.id) ?? []
  if (!ids.length) return null
  if (ids.includes('max')) return 'max'
  if (ids.includes('high')) return 'high'
  return ids[0]
}

function errorMessage(error: unknown, depth = 0): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (!error || typeof error !== 'object' || depth > 4) return String(error)
  const record = error as Record<string, unknown>
  for (const key of ['message', 'error', 'data', 'cause']) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
    if (value && typeof value === 'object') {
      const nested = errorMessage(value, depth + 1)
      if (nested && nested !== '[object Object]') return nested
    }
  }
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

const PROVIDER_LIMIT_ERROR =
  'O fornecedor recusou o pedido por limite de utilização (HTTP 429). Isto não é uma falha do Roblox nem do MCP. Se estás nos modelos gratuitos do OpenCode, o limite diário esgotou: espera pelo reset, subscreve o OpenCode Go ou configura um provedor/API key próprio nas Definições.'

const PROVIDER_FILTER_ERROR =
  'O fornecedor bloqueou esta conversa com um filtro de conteúdo. Isto não é uma falha do Roblox/MCP nem da quota. O motor já desativou o perfil "abliterated" (autoJb) que costuma causar este bloqueio; se esta conversa continuar bloqueada, abre uma conversa nova — o histórico antigo ainda pode conter conteúdo sinalizado.'

function isProviderFilterError(error: unknown): boolean {
  const raw = errorMessage(error).toLowerCase()
  return /provider blocked|content[ _-]?filter|moderation|autoJb|abliterated/i.test(raw)
}

function turnFailureMessage(error: unknown): string {
  const raw = errorMessage(error).trim()
  if (isProviderLimitError(error)) return PROVIDER_LIMIT_ERROR
  if (isProviderFilterError(error)) return PROVIDER_FILTER_ERROR
  return raw || 'O agente encontrou um erro.'
}

function supportsImages(model: ModelInfo | null | undefined): boolean {
  return Boolean(model?.capabilities?.input?.includes('image'))
}

/**
 * Os modelos gratuitos do OpenCode anunciam visão no catálogo, mas o gateway
 * anónimo recusa imagens. Nesses casos lemos a imagem localmente/à parte e
 * enviamos apenas texto. O mesmo serve de rede para qualquer modelo sem visão.
 */
function needsVisionBridge(model: ModelInfo | null | undefined): boolean {
  if (!model) return true
  if (model.providerID === 'opencode') return true
  return !supportsImages(model)
}

function visionContextBlock(results: VisionImageResult[]): string {
  const parts = results.map((result, index) => {
    const name = result.name || `imagem-${index + 1}`
    const source =
      result.source === 'ocr'
        ? 'texto reconhecido localmente (OCR)'
        : result.source === 'mixed'
          ? 'descrição visual + texto reconhecido (OCR)'
          : result.source === 'description'
            ? 'descrição do leitor de visão gratuito'
            : 'sem conteúdo legível'
    const body = result.text.trim() || 'Não foi possível extrair conteúdo desta imagem.'
    const warning = result.warning ? `\nAviso: ${result.warning}` : ''
    return `Imagem "${name}" — ${source}:\n${body}${warning}`
  })
  return `${HIDDEN_VISION_START}\n${parts.join('\n\n')}\n${HIDDEN_VISION_END}`
}

const IMAGE_PROVIDER_ERROR =
  'O fornecedor recusou a imagem para este modelo. Escolhe outro modelo com visão ou usa um fornecedor com suporte a imagens.'

function isImageModalityError(error: unknown): boolean {
  const message = errorMessage(error).toLowerCase()
  return (
    message.includes('supports text input only') ||
    message.includes('only text content parts') ||
    message.includes('text content parts are supported') ||
    message.includes('not supported for vision') ||
    message.includes('does not support image input') ||
    message.includes('does not support images') ||
    message.includes('input_modalities') ||
    (message.includes('invalid_value') && message.includes('image'))
  )
}

function baseName(p: string | null): string {
  if (!p) return 'sem diretório'
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p
}

interface PausedText {
  sessionID: string
  at: number
  text: string
  reasoning: string
  tools: ToolChip[]
}

interface AutoRecoveryState {
  sessionID: string
  attempts: number
  phase: 'pending' | 'compacting' | 'resuming'
  snapshot: PausedText
  task: string
  /** O turno morreu antes de o modelo arrancar; a retomada começa do zero. */
  fresh: boolean
}

const PAUSED_TEXT_KEY = 'pxgg:text-paused:v1'
const MAX_AUTO_RECOVERIES = 2
const AUTO_RECOVERY_DELAY_MS = 700
const AUTO_JB_SESSIONS_KEY = 'pxgg:auto-jb-sessions:v1'
const PROJECT_DIRECTORY_KEY = 'pxgg:project-directory:v1'

function readPausedTextMap(): Record<string, PausedText> {
  try {
    const raw = localStorage.getItem(PAUSED_TEXT_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, PausedText>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function readPausedText(sessionID: string): PausedText | null {
  return readPausedTextMap()[sessionID] ?? null
}

function writePausedText(value: PausedText): void {
  try {
    const map = readPausedTextMap()
    map[value.sessionID] = value
    localStorage.setItem(PAUSED_TEXT_KEY, JSON.stringify(map))
  } catch {
    // O checkpoint em memória continua válido mesmo sem localStorage.
  }
}

function clearPausedText(sessionID: string): void {
  try {
    const map = readPausedTextMap()
    delete map[sessionID]
    localStorage.setItem(PAUSED_TEXT_KEY, JSON.stringify(map))
  } catch {
    // ignore
  }
}

function readAutoJbSessions(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(AUTO_JB_SESSIONS_KEY) ?? '[]') as unknown
    return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

function setAutoJbSent(sessionID: string, sent: boolean): void {
  try {
    const sessions = readAutoJbSessions()
    if (sent) sessions.add(sessionID)
    else sessions.delete(sessionID)
    localStorage.setItem(AUTO_JB_SESSIONS_KEY, JSON.stringify([...sessions].slice(-500)))
  } catch {
    // ignore
  }
}

function resumePrompt(paused: PausedText): string {
  const tools = paused.tools
    .slice(-8)
    .map((tool) => `- ${tool.label}${tool.target ? ` (${tool.target})` : ''}`)
    .join('\n')
  const parts = [
    'Continuação automática: o utilizador pausou este trabalho e está a retomá-lo agora.',
    'Retome exatamente do ponto em que parou. Não repita o que já foi concluído; termine o que ficou pendente.',
    paused.reasoning ? `Raciocínio recente antes da pausa:\n${paused.reasoning.slice(-7000)}` : '',
    paused.text ? `Resposta parcial antes da pausa:\n${paused.text.slice(-7000)}` : '',
    tools ? `Ferramentas em andamento antes da pausa:\n${tools}` : ''
  ].filter(Boolean)
  return `${HIDDEN_RESUME_START}\n${parts.join('\n\n')}\n${HIDDEN_RESUME_END}`
}

function asPermissionRequest(raw: unknown): PermissionRequest | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  const id = typeof data.id === 'string' ? data.id : ''
  const sessionID = typeof data.sessionID === 'string' ? data.sessionID : ''
  const action = typeof data.action === 'string' ? data.action : ''
  if (!id || !sessionID || !action) return null
  const resources = Array.isArray(data.resources)
    ? data.resources.filter((item): item is string => typeof item === 'string').slice(0, 12)
    : undefined
  return {
    id,
    sessionID,
    action,
    resources,
    save: typeof data.save === 'string' ? data.save : undefined
  }
}

export default function App(): JSX.Element {
  const [boot, setBoot] = useState<Bootstrap | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [projects, setProjects] = useState<ProjectInfo[]>([])
  const projectsRef = useRef<ProjectInfo[]>([])
  const [directory, setDirectory] = useState<string | null>(null)
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [models, setModels] = useState<ModelInfo[]>([])
  const [providers, setProviders] = useState<ProviderInfo[]>([])
  const [agents, setAgents] = useState<AgentInfo[]>([])
  const [model, setModel] = useState<ModelRef | null>(null)
  const modelRef = useRef<ModelRef | null>(null)
  const [variant, setVariant] = useState<string | null>(null)
  const [agent, setAgent] = useState('build')
  const [jbState, setJbState] = useState<JailbreakState | null>(null)

  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [olderCursor, setOlderCursor] = useState<string | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [studioSessions, setStudioSessions] = useState<StudioSession[]>([])
  const [studioReady, setStudioReady] = useState(false)
  const [currentStudioId, setCurrentStudioId] = useState<string | null>(null)
  const [pausedTurn, setPausedTurn] = useState<PausedText | null>(null)
  const [compacting, setCompacting] = useState(false)
 const compactingRef = useRef(false)
 const autoCompactRef = useRef<string | null>(null)
 const autoRecoveryRef = useRef<AutoRecoveryState | null>(null)
 const autoRecoveryAttemptsRef = useRef<Map<string, number>>(new Map())
 const autoRecoveryTimerRef = useRef<number | null>(null)
 const autoRecoveryKickRef = useRef<
   (sessionID: string, snapshot: PausedText, task: string, fresh?: boolean) => boolean
 >(() => false)
 const busyRef = useRef(false)
 const messagesRef = useRef<Message[]>([])
 const liveTextRef = useRef('')
 const liveReasoningRef = useRef('')
 const liveToolsRef = useRef<ToolChip[]>([])
  const [contextCompacted, setContextCompacted] = useState(false)
  const [contextUsedState, setContextUsedState] = useState(0)
  const [imageNotice, setImageNotice] = useState<string | null>(null)
  const [streamingText, setStreamingText] = useState('')
  const [reasoning, setReasoning] = useState('')
  const [tools, setTools] = useState<ToolChip[]>([])
  const [busy, setBusy] = useState(false)
  const [lastTurn, setLastTurn] = useState<TurnSummary | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [mcpOpen, setMcpOpen] = useState(false)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const [diagnosticsReport, setDiagnosticsReport] = useState<DiagnosticsReport | null>(null)
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false)
  const [diagnosticsError, setDiagnosticsError] = useState<string | null>(null)
  const [restartingEngine, setRestartingEngine] = useState(false)
  const [exportingDiagnostics, setExportingDiagnostics] = useState(false)
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS)
  const [permissionQueue, setPermissionQueue] = useState<PermissionRequest[]>([])
  const [toast, setToast] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mode, setMode] = useState<ChatMode>('text')
  const [imageBusy, setImageBusy] = useState(false)
  const [image, setImage] = useState<ImageStudioSettings>({
    modelID: IMAGE_MODEL.id,
    aspect: IMAGE_ASPECTS[0],
    resolution: IMAGE_RESOLUTIONS[0],
    count: IMAGE_COUNTS[0]
  })

  const sessionRef = useRef<string | null>(null)
  const settingsRef = useRef<AppSettings>(DEFAULT_APP_SETTINGS)
  const permissionsHandled = useRef<Set<string>>(new Set())
  const messageLoad = useRef(0)
  const turnStartedAt = useRef<number | null>(null)
  const turnTools = useRef<Map<string, TurnTool>>(new Map())
  const imageJob = useRef(0)
  const imageJobRef = useRef<{
    id: string
    prompt: string
    settings: ImageStudioSettings
    studioID: string
  } | null>(null)
  const currentStudio = studioSessions.find((session) => session.id === currentStudioId) ?? null
  const studioMessages = currentStudio?.messages ?? []

  useEffect(() => {
    projectsRef.current = projects
  }, [projects])

  useEffect(() => {
    sessionRef.current = currentSessionId
  }, [currentSessionId])

  useEffect(() => {
    busyRef.current = busy
  }, [busy])

  useEffect(() => {
    liveTextRef.current = streamingText
  }, [streamingText])

  useEffect(() => {
    liveReasoningRef.current = reasoning
  }, [reasoning])

  useEffect(() => {
    liveToolsRef.current = tools
  }, [tools])

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  const cancelAutoRecovery = useCallback((): void => {
    if (autoRecoveryTimerRef.current !== null) {
      window.clearTimeout(autoRecoveryTimerRef.current)
      autoRecoveryTimerRef.current = null
    }
    autoRecoveryRef.current = null
  }, [])

  useEffect(() => {
    return () => {
      if (autoRecoveryTimerRef.current !== null) {
        window.clearTimeout(autoRecoveryTimerRef.current)
        autoRecoveryTimerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    settingsRef.current = appSettings
  }, [appSettings])

  useEffect(() => {
    window.oc.notify.progress(busy || imageBusy ? 2 : -1)
  }, [busy, imageBusy])

  useEffect(() => {
    return () => window.oc.notify.progress(-1)
  }, [])

  useEffect(() => {
    const session = sessions.find((item) => item.id === currentSessionId)
    window.oc.presence.update({
      project: directory ? baseName(directory) : null,
      session: session?.title ?? null,
      busy
    })
  }, [busy, currentSessionId, directory, sessions])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 5000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const discardTurn = useCallback((): void => {
    turnStartedAt.current = null
    turnTools.current.clear()
    setLastTurn(null)
  }, [])

  const beginTurn = useCallback((): void => {
    turnStartedAt.current = Date.now()
    turnTools.current.clear()
    setLastTurn(null)
  }, [])

  const finishTurn = useCallback((status: TurnSummary['status'], error?: unknown): void => {
    if (turnStartedAt.current === null) return
    const finishedAt = Date.now()
    const steps: TurnTool[] = [...turnTools.current.values()]
      .map((tool) =>
        tool.status === 'running'
          ? {
              ...tool,
              status: status === 'success' ? ('done' as const) : ('error' as const),
              endedAt: tool.endedAt ?? finishedAt
            }
          : tool
      )
      .sort((a, b) => a.startedAt - b.startedAt)
    const summary: TurnSummary = {
      status,
      durationMs: Math.max(0, finishedAt - turnStartedAt.current),
      toolCount: steps.length,
      startedAt: turnStartedAt.current,
      finishedAt,
      tools: steps,
      error: error ? errorMessage(error).slice(0, 1200) : undefined
    }
    turnStartedAt.current = null
    turnTools.current.clear()
    setLastTurn(summary)
    if (summary.durationMs > 4000 && settingsRef.current.notifyOnFinish && !document.hasFocus()) {
      window.oc.notify.turn({
        title: status === 'success' ? 'Tarefa concluída' : 'Turno terminado',
        body:
          status === 'success'
            ? `Concluído em ${Math.round(summary.durationMs / 1000)}s.`
            : 'O turno terminou com um erro ou foi interrompido.'
      })
    }
  }, [])

  useEffect(() => {
    if (!studioReady) return
    void window.oc.studio.save(studioSessions).catch((e) => console.error('[studio] save', e))
  }, [studioSessions, studioReady])

  // A barra lateral mostra todos os projetos, não só o ativo. Pedimos a lista
  // a cada diretório em paralelo e juntamos por id; uma pasta inacessível não
  // pode impedir as restantes de aparecer.
  const loadSessions = useCallback(async (dir: string | null) => {
    const directories = new Map<string, string>()
    const add = (value: string | null | undefined): void => {
      if (!value) return
      const key = value.replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLocaleLowerCase('pt-PT')
      if (!directories.has(key)) directories.set(key, value)
    }
    add(dir)
    for (const project of projectsRef.current) add(project.canonical)
    try {
      const results = await Promise.all(
        [...directories.values()].map(async (location) => {
          try {
            const res = (await window.oc.sessions(location)) as { data?: SessionInfo[] }
            return { location, sessions: res?.data ?? [] }
          } catch {
            return { location, sessions: [] as SessionInfo[] }
          }
        })
      )
      const byId = new Map<string, SessionInfo>()
      for (const result of results) {
        for (const session of result.sessions) {
          byId.set(session.id, {
            ...session,
            location: session.location?.directory
              ? session.location
              : { directory: result.location }
          })
        }
      }
      setSessions([...byId.values()].sort((a, b) => b.time.updated - a.time.updated))
    } catch (e) {
      console.error(e)
    }
  }, [])

  const loadMessages = useCallback(async (sid: string, forceContext = false) => {
    const token = ++messageLoad.current
    setOlderCursor(null)
    setLoadingOlder(false)
    try {
      const [res, compactionRes] = (await Promise.all([
        window.oc.messages(sid),
        window.oc.latestCompaction(sid).catch(() => null)
      ])) as [
        { data?: Message[]; cursor?: { next?: string } },
        { data?: Message[] } | null
      ]
      // A API entrega a página mais recente em ordem decrescente.
      const list = [...(res?.data ?? [])].reverse()
      // A compactação pode ser mais antiga que as últimas 200 mensagens.
      const latestCompaction = compactionRes?.data?.find(
        (message) => message.type === 'compaction' && message.status === 'completed'
      )
      const hadCompaction =
        forceContext ||
        Boolean(latestCompaction) ||
        list.some(
          (message) => message.type === 'compaction' && message.status === 'completed'
        )
      // O contexto ativo só é necessário quando há compactação: nele as
      // mensagens antigas continuam carregando os tokens de antes. Em sessões
      // longas sem compactar, evitar essa chamada também evita trafegar o
      // histórico inteiro de novo.
      let active = list
      if (hadCompaction) {
        const contextRes = (await window.oc
          .contextMessages(sid)
          .catch(() => null)) as { data?: Message[] } | null
        if (contextRes?.data) active = contextRes.data
      }
      // Uma troca rápida de sessão não pode deixar a resposta antiga
      // sobrescrever a conversa que o usuário está vendo.
      if (token !== messageLoad.current || sessionRef.current !== sid) return
      setMessages(list)
      // O servidor devolve um cursor mesmo quando a sessão tem menos de uma
      // página; nesse caso não existe nada mais antigo para carregar.
      setOlderCursor(list.length >= 200 ? res?.cursor?.next ?? null : null)
      setContextUsedState(contextTokens(active))
      setPausedTurn(readPausedText(sid))
      setContextCompacted(hadCompaction)
    } catch (e) {
      console.error(e)
    }
  }, [])

  const loadOlder = useCallback(async (): Promise<void> => {
    const sid = sessionRef.current
    const cursor = olderCursor
    if (!sid || !cursor || loadingOlder) return
    setLoadingOlder(true)
    const token = messageLoad.current
    try {
      const res = (await window.oc.messagesBefore(sid, cursor)) as {
        data?: Message[]
        cursor?: { next?: string }
      }
      if (token !== messageLoad.current || sessionRef.current !== sid) return
      const page = [...(res?.data ?? [])].reverse()
      setMessages((prev) => {
        const known = new Set(prev.map((message) => message.id))
        return [...page.filter((message) => !known.has(message.id)), ...prev]
      })
      setOlderCursor(page.length >= 200 ? res?.cursor?.next ?? null : null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoadingOlder(false)
    }
  }, [olderCursor, loadingOlder])

  // Initial bootstrap (resilient: one failing endpoint does not kill the app).
  const bootstrap = useCallback(async () => {
    setError(null)
    try {
      const b = (await window.oc.bootstrap()) as Bootstrap
      setBoot(b)
      const loadedSettings = await window.oc.settings.get().catch(() => DEFAULT_APP_SETTINGS)
      setAppSettings(loadedSettings)
      settingsRef.current = loadedSettings

      const [proj, jbs, studio] = await Promise.allSettled([
        window.oc.projects() as Promise<ProjectInfo[]>,
        window.oc.jb.state() as Promise<JailbreakState>,
        window.oc.studio.load() as Promise<StudioSession[]>
      ])

      const projectList = proj.status === 'fulfilled' && Array.isArray(proj.value) ? proj.value : []
      const loadedStudio =
        studio.status === 'fulfilled' && Array.isArray(studio.value) ? studio.value : []

      setProjects(projectList)
      projectsRef.current = projectList
      setJbState(jbs.status === 'fulfilled' ? jbs.value : null)
      setStudioSessions(loadedStudio)
      setStudioReady(true)

      // Os endpoints de modelo/provider/agente exigem o diretório. Carregar
      // depois de escolhê-lo é o que mantém a lista de modelos populada.
      // Retomar o último projeto evita abrir na pasta home só porque ela foi
      // tocada mais recentemente pelo engine.
      let savedDirectory: string | null = null
      try {
        savedDirectory = localStorage.getItem(PROJECT_DIRECTORY_KEY)
      } catch {
        // Sem localStorage, cai no primeiro projeto da lista.
      }
      const dir =
        projectList.find((project) => project.canonical === savedDirectory)?.canonical ??
        projectList[0]?.canonical ??
        b.service.directory
      try {
        localStorage.setItem(PROJECT_DIRECTORY_KEY, dir)
      } catch {
        // ignore
      }
      setDirectory(dir)
      await loadSessions(dir)

      // O engine pode responder à primeira chamada antes de terminar de
      // carregar os providers. Isso devolve uma lista parcial (só os modelos
      // free) e providers vazios. Não basta repetir quando a lista está vazia:
      // é preciso voltar a pedir o catálogo até estabilizar, senão os modelos
      // pagos/custom nunca aparecem.
      const loadCatalog = async (): Promise<{
        models: ModelInfo[]
        providers: ProviderInfo[]
        agents: AgentInfo[]
      }> => {
        const [mods, provs, ags] = await Promise.allSettled([
          window.oc.models(dir) as Promise<{ data: ModelInfo[] }>,
          window.oc.providers(dir) as Promise<{ data: ProviderInfo[] }>,
          window.oc.agents(dir) as Promise<{ data: AgentInfo[] }>
        ])
        return {
          models:
            mods.status === 'fulfilled'
              ? (mods.value?.data ?? []).filter((m) => m.status !== 'deprecated')
              : [],
          providers: provs.status === 'fulfilled' ? (provs.value?.data ?? []) : [],
          agents: ags.status === 'fulfilled' ? (ags.value?.data ?? []) : []
        }
      }

      let catalog = await loadCatalog()
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const ready = catalog.models.length > 0 && catalog.providers.length > 0
        if (ready && attempt > 0) break
        await new Promise((resolve) => setTimeout(resolve, 900 + attempt * 400))
        const next = await loadCatalog()
        const stable =
          next.models.length === catalog.models.length &&
          next.providers.length === catalog.providers.length
        if (next.models.length > catalog.models.length) catalog.models = next.models
        if (next.providers.length > catalog.providers.length) catalog.providers = next.providers
        if (next.agents.length > catalog.agents.length) catalog.agents = next.agents
        if (ready && stable) break
      }

      const modelList = catalog.models
      const providerList = catalog.providers
      const agentList = catalog.agents
      setModels(modelList)
      setProviders(providerList)
      setAgents(agentList)

      // O engine continua a carregar providers depois de a janela abrir. Uma
      // primeira resposta com 12 modelos free e 2 providers é válida, mas
      // incompleta. Atualiza em segundo plano para os modelos pagos/custom
      // aparecerem sem o utilizador ter de reiniciar a app.
      void (async () => {
        let bestModels = modelList
        let bestProviders = providerList
        let bestAgents = agentList
        for (let attempt = 0; attempt < 3; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 2000))
          const next = await loadCatalog()
          // O catálogo mais recente é autoritativo: pode crescer quando os
          // providers terminam de carregar, mas também pode encolher quando um
          // modelo é retirado (ex.: beam-free). Guardar só o maior deixava
          // modelos deprecated presos na lista para sempre.
          if (next.models.length > 0) {
            bestModels = next.models
            setModels(bestModels)
          }
          if (next.providers.length > 0) {
            bestProviders = next.providers
            setProviders(bestProviders)
          }
          if (next.agents.length > 0) {
            bestAgents = next.agents
            setAgents(bestAgents)
          }

          const current = modelRef.current
          const missing =
            !current ||
            !bestModels.some((m) => m.id === current.id && m.providerID === current.providerID)
          if (bestModels.length > 0 && missing) {
            const fallback =
              bestModels.find((m) => m.id === 'deepseek-v4.1-flash-free') ??
              bestModels.find((m) => m.providerID === 'opencode') ??
              bestModels[0]
            if (fallback) {
              const ref: ModelRef = { id: fallback.id, providerID: fallback.providerID }
              setModel(ref)
              setVariant(pickVariant(fallback))
              modelRef.current = ref
            }
          }
        }
      })()

      const configured = loadedSettings.defaultModel
      const preferred =
        (configured
          ? modelList.find(
              (m) => m.id === configured.id && m.providerID === configured.providerID
            )
          : undefined) ??
        modelList.find((m) => m.id === 'deepseek-v4.1-flash-free') ??
        modelList.find((m) => m.providerID === 'opencode') ??
        modelList[0]
      if (preferred) {
        setModel({ id: preferred.id, providerID: preferred.providerID })
        setVariant(
          configured && preferred.id === configured.id && preferred.providerID === configured.providerID
            ? configured.variant ?? pickVariant(preferred)
            : pickVariant(preferred)
        )
      }
      if (agentList.some((a) => a.id === 'build')) setAgent('build')

      if (jbs.status === 'rejected') {
        console.warn('[pxgg] AUTO JB indisponível', jbs.reason)
      }
      console.log(
        `[pxgg] renderer ready models=${modelList.length} providers=${providerList.length} agents=${agentList.length} dir=${dir}`
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [loadSessions])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  useEffect(() => {
    modelRef.current = model
  }, [model])

  // A política principal é aplicada no processo main. Aqui só tratamos dos
  // pedidos que chegam ao utilizador (ask/escrita) e dos pendentes antigos.
  const answerPermission = async (
    sessionID: string,
    requestID: string,
    decision: 'once' | 'always' | 'reject',
    action?: string
  ): Promise<void> => {
    if (!sessionID || !requestID || permissionsHandled.current.has(requestID)) return
    permissionsHandled.current.add(requestID)
    try {
      await window.oc.replyPermission({ sessionID, requestID, decision, action })
    } catch (error) {
      permissionsHandled.current.delete(requestID)
      throw error
    }
  }

  const enqueuePermission = (raw: unknown): void => {
    const request = asPermissionRequest(raw)
    if (!request || permissionsHandled.current.has(request.id)) return
    setPermissionQueue((prev) =>
      prev.some((item) => item.id === request.id) ? prev : [...prev, request]
    )
    if (settingsRef.current.notifyOnFinish) {
      window.oc.notify.turn({
        title: 'Permissão necessária',
        body: `O agente quer usar ${request.action}.`
      })
    }
  }

  const decideCurrentPermission = async (
    decision: 'once' | 'always' | 'reject'
  ): Promise<void> => {
    const request = permissionQueue[0]
    if (!request) return
    await answerPermission(request.sessionID, request.id, decision, request.action)
    setPermissionQueue((prev) => prev.filter((item) => item.id !== request.id))
  }

  // Event stream
  useEffect(() => {
    const off = window.oc.onEvent((raw) => {
      const ev = raw as { type?: string; data?: any }
      if (!ev?.type) return
      const sid = ev.data?.sessionID
      const mine = sessionRef.current
      const isMine = !!mine && sid === mine

      const tryContextRecovery = (rawError: unknown): boolean => {
        if (!isMine || !mine || !isContextRecoveryError(rawError)) return false
        const active = autoRecoveryRef.current
        if (active?.sessionID === mine) {
          // A primeira tentativa já está agendada ou a compactar.
          if (active.phase !== 'resuming') return true
          // A retomada também bateu no limite: liberta para uma segunda e
          // última tentativa depois de nova compactação.
          autoRecoveryRef.current = null
        }
        let task = active?.task ?? ''
        if (!task) {
          for (let i = messagesRef.current.length - 1; i >= 0; i -= 1) {
            const item = messagesRef.current[i]
            if (item.type !== 'user') continue
            const visible = visibleUserText(item.text)
            if (visible) {
              task = visible
              break
            }
          }
        }
        const snapshot: PausedText = {
          sessionID: mine,
          at: Date.now(),
          text: liveTextRef.current,
          reasoning: liveReasoningRef.current,
          tools: liveToolsRef.current
        }
        // Sem texto, raciocínio nem ferramentas o turno caiu antes de o modelo
        // responder: a retomada recomeça limpa em vez de relembrar o vazio.
        const fresh = !snapshot.text.trim() && !snapshot.reasoning.trim() && snapshot.tools.length === 0
        return autoRecoveryKickRef.current(mine, snapshot, task, fresh)
      }

      switch (ev.type) {
        case 'permission.asked':
          enqueuePermission(ev.data)
          break
        case 'session.text.started':
          // Blocos de texto do mesmo turno são separados no bubble ao vivo.
          if (isMine) {
            setStreamingText((t) => (t && !t.endsWith('\n\n') ? t + '\n\n' : t))
          }
          break
        case 'session.text.delta':
          if (isMine) setStreamingText((t) => t + (ev.data?.delta ?? ''))
          break
        case 'session.reasoning.started':
          // Cada bloco de raciocínio é anexado ao anterior; o painel é montado
          // do zero a cada novo envio, por isso não há risco de herdar o turno
          // anterior.
          if (isMine) {
            setReasoning((t) => (t && !t.endsWith('\n\n') ? t + '\n\n' : t))
          }
          break
        case 'session.reasoning.delta': {
          if (isMine) {
            const delta = typeof ev.data?.delta === 'string' ? ev.data.delta : ''
            if (delta) setReasoning((t) => (t + delta).slice(-16000))
          }
          break
        }
        case 'session.reasoning.ended':
          break
        case 'session.tool.called': {
          if (isMine) {
            const info = describeActivity((ev.data ?? {}) as never)
            turnTools.current.set(info.id, {
              id: info.id,
              name: info.name,
              category: info.category,
              label: info.label,
              target: info.target,
              detail: info.detail,
              status: 'running',
              startedAt: Date.now()
            })
            setTools((prev) => {
              if (prev.some((t) => t.id === info.id)) return prev
              return [
                ...prev,
                {
                  id: info.id,
                  name: info.name,
                  category: info.category,
                  label: info.label,
                  target: info.target,
                  detail: info.detail,
                  output: info.output,
                  error: info.error,
                  status: 'running',
                  startedAt: Date.now()
                }
              ]
            })
          }
          break
        }
        case 'session.tool.success':
          if (isMine) markTool(ev.data?.id ?? ev.data?.callID, 'done', ev.data?.output)
          break
        case 'session.tool.failed':
          if (isMine)
            markTool(ev.data?.id ?? ev.data?.callID, 'error', undefined, ev.data?.error ?? ev.data?.output)
          break
        case 'session.text.ended':
          // Fim de um bloco de texto, não do turno: o agente ainda pode chamar
          // ferramentas e voltar a escrever. O fim real é execution.*.
          break
        case 'session.execution.succeeded':
        case 'session.execution.interrupted':
        case 'session.execution.failed': {
          // A recuperação só conta como concluída quando a execução retomada
          // termina bem. O idle do fim da compactação também chega aqui e não
          // pode limpar o contador, senão a retomada fica sem limite.
          if (isMine && ev.type === 'session.execution.succeeded') {
            const recovery = autoRecoveryRef.current
            if (recovery?.sessionID === mine && recovery.phase === 'resuming') {
              autoRecoveryRef.current = null
              autoRecoveryAttemptsRef.current.delete(mine as string)
            }
          }
          if (isMine) {
            const failure = ev.data?.error ?? ev.data
            const detail =
              ev.data?.error?.data?.message ?? ev.data?.error?.message ?? ev.data?.message
            if (ev.type === 'session.execution.failed') {
              const recovered = tryContextRecovery(failure)
              if (!recovered) {
                setError(
                  isImageModalityError(detail) ? IMAGE_PROVIDER_ERROR : turnFailureMessage(failure)
                )
              }
            }
            finishTurn(
              ev.type === 'session.execution.failed'
                ? 'failed'
                : ev.type === 'session.execution.interrupted'
                  ? 'interrupted'
                  : 'success',
              ev.type === 'session.execution.failed' ? failure : undefined
            )
            setBusy(false)
            setStreamingText('')
            setReasoning('')
            setTools([])
            void loadMessages(mine as string)
          }
          void loadSessions(directory)
          break
        }
        case 'session.idle': {
          // O fim da execução pode chegar antes de a mensagem final ser
          // persistida. O idle é o sinal de que o turno já está gravado.
          if (isMine) {
            // O idle pode fechar a compactação antes de a retomada terminar;
            // nesse caso a recuperação continua pendente e sem novo envio.
            const recovery = autoRecoveryRef.current
            if (recovery?.sessionID === mine && recovery.phase === 'resuming') {
              autoRecoveryRef.current = null
            }
            const idleFailed =
              ev.data?.outcome === 'failed' || ev.data?.outcome === 'error'
            const idleError = ev.data?.error ?? ev.data?.message ?? ev.data?.outcome
            if (idleFailed) {
              setError((current) =>
                current ??
                (isImageModalityError(idleError)
                  ? IMAGE_PROVIDER_ERROR
                  : turnFailureMessage(idleError))
              )
            }
            finishTurn(idleFailed ? 'failed' : 'success', idleFailed ? idleError : undefined)
            setBusy(false)
            setStreamingText('')
            setReasoning('')
            setTools([])
            void loadMessages(mine as string)
          }
          void loadSessions(directory)
          break
        }
        case 'session.error': {
          if (isMine) {
            const failure = ev.data?.error ?? ev.data
            const detail = ev.data?.error?.data?.message ?? ev.data?.error?.message
            const recovered = tryContextRecovery(failure)
            if (!recovered) {
              setError(
                isImageModalityError(detail) ? IMAGE_PROVIDER_ERROR : turnFailureMessage(failure)
              )
            }
            finishTurn('failed', failure)
            setBusy(false)
            setStreamingText('')
            setReasoning('')
            setTools([])
          }
          break
        }
        case 'session.created':
          void loadSessions(directory)
          break
        default:
          break
      }
    })
    return off
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directory, loadMessages, loadSessions])

  // Um pedido de autorização pode já estar pendente quando a sessão abre
  // (por exemplo depois de reiniciar a app). Recuperamo-lo logo, em vez de
  // esperar por um novo evento que nunca chega.
  useEffect(() => {
    if (!currentSessionId) return
    let cancelled = false
    void (async () => {
      try {
        const response = (await window.oc.pendingPermissions(currentSessionId)) as {
          data?: unknown[]
        }
        if (cancelled) return
        for (const raw of response?.data ?? []) {
          const request = asPermissionRequest(raw)
          if (!request) continue
          const settings = settingsRef.current
          const auto =
            settings.permissionMode === 'auto' ||
            (settings.permissionMode === 'read-only' && isReadOnlyAction(request.action))
          if (auto) {
            void answerPermission(request.sessionID, request.id, 'once', request.action).catch((error) =>
              console.warn('[permission] falha ao autorizar pendente', String(error).slice(0, 240))
            )
          } else {
            enqueuePermission(request)
          }
        }
      } catch (error) {
        console.warn('[permission] falha ao listar pendentes', String(error).slice(0, 240))
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSessionId, appSettings.permissionMode])

  function markTool(
    id: string | undefined,
    status: 'done' | 'error',
    output?: string,
    error?: unknown
  ): void {
    if (!id) return
    const endedAt = Date.now()
    const tracked = turnTools.current.get(id)
    const errorText = error ? errorMessage(error) : ''
    turnTools.current.set(id, {
      id,
      name: tracked?.name ?? 'tool',
      category: tracked?.category ?? 'tool',
      label: tracked?.label ?? 'Ferramenta',
      target: tracked?.target,
      detail: tracked?.detail,
      status,
      startedAt: tracked?.startedAt ?? endedAt,
      endedAt,
      error: errorText ? errorText.slice(0, 1200) : tracked?.error
    })
    setTools((prev) =>
      prev.map((t) =>
        t.id === id
          ? { ...t, status, output: output ?? t.output, error: errorText || t.error, endedAt }
          : t
      )
    )
  }

  const ensureSession = async (
    selectedModel: ModelRef | null = model,
    selectedVariant: string | null = variant
  ): Promise<string | null> => {
    if (sessionRef.current) return sessionRef.current
    if (!directory) return null
    const res = (await window.oc.createSession({
      directory,
      title: `Nova sessão ${new Date().toLocaleTimeString('pt-PT')}`,
      model: selectedModel
        ? {
            id: selectedModel.id,
            providerID: selectedModel.providerID,
            variant: selectedVariant ?? undefined
          }
        : undefined,
      agent
    })) as { data?: { id: string }; id?: string }
    const id = res?.data?.id ?? res?.id
    if (!id) throw new Error('Falha ao criar sessão')
    // O ref precisa andar na frente do state: os primeiros eventos SSE podem
    // chegar antes do próximo render.
    sessionRef.current = id
    setCurrentSessionId(id)
    return id
  }

  const runImageJob = async (
    studioID: string,
    prompt: string,
    settings: ImageStudioSettings,
    job: number
  ): Promise<void> => {
    const jobID = `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    imageJobRef.current = { id: jobID, prompt, settings, studioID }
    setImageNotice(null)
    setImageBusy(true)
    try {
      const response = (await window.oc.generateImage({
        jobID,
        model: {
          providerID: IMAGE_MODEL.providerID,
          id: settings.modelID.trim() || IMAGE_MODEL.id
        },
        prompt,
        n: settings.count,
        aspect: settings.aspect,
        resolution: settings.resolution
      })) as GenerateImageResult | GeneratedImage[]

      if (imageJob.current !== job) return

      const generated = Array.isArray(response) ? response : response?.images ?? []
      const warning = Array.isArray(response) ? undefined : response?.warning
      if (!generated.length) throw new Error('O modelo não devolveu imagens')

      const result: Message = {
        id: `image-${crypto.randomUUID()}`,
        type: 'image',
        text: prompt,
        agent: imageModelLabel(settings.modelID),
        attachments: generated.map((item, i) => ({
          id: `gen-${Date.now()}-${i}`,
          name: item.name || `imagem-${i + 1}.${item.mime.split('/')[1] ?? 'png'}`,
          mime: item.mime,
          size: Math.ceil((item.data.length * 3) / 4),
          uri: item.data.startsWith('data:') ? item.data : `data:${item.mime};base64,${item.data}`,
          kind: 'image'
        })),
        time: { created: Date.now() }
      }
      setStudioSessions((prev) =>
        prev.map((session) =>
          session.id === studioID
            ? {
                ...session,
                messages: [...session.messages, result],
                settings,
                updatedAt: Date.now(),
                paused: undefined
              }
            : session
        )
      )
      if (warning) setImageNotice(warning)
    } catch (e) {
      if (imageJob.current !== job) return
      if (e instanceof Error && (e.name === 'AbortError' || /pausad/i.test(e.message))) return
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (imageJob.current === job) {
        setImageBusy(false)
        imageJobRef.current = null
      }
    }
  }

  const startImageJob = (studioID: string, prompt: string, settings: ImageStudioSettings): void => {
    const job = ++imageJob.current
    void runImageJob(studioID, prompt, settings, job)
  }

  const handleSend = async (text: string, attachments: Attachment[] = []): Promise<void> => {
    cancelAutoRecovery()
    setError(null)
    if (!text.trim() && !attachments.length) return
    if (mode === 'image') {
      if (imageBusy || currentStudio?.paused) return
    } else if (busy || pausedTurn) {
      return
    }

    const optimistic: Message = {
      id: `local-${crypto.randomUUID()}`,
      type: 'user',
      text,
      attachments,
      time: { created: Date.now() }
    }

    if (mode === 'image') {
      const settings: ImageStudioSettings = { ...image }
      const studioID = currentStudioId ?? `studio_${crypto.randomUUID()}`
      const now = Date.now()
      const existing = studioSessions.find((session) => session.id === studioID)
      const title =
        existing?.title ||
        (text.trim().replace(/\s+/g, ' ').slice(0, 54) || 'Imagem sem título')
      const baseSession: StudioSession = {
        id: studioID,
        title,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        settings,
        messages: [...(existing?.messages ?? []), optimistic],
        paused: undefined
      }

      setCurrentStudioId(studioID)
      setStudioSessions((prev) => {
        if (prev.some((session) => session.id === studioID)) {
          return prev.map((session) =>
            session.id === studioID
              ? {
                  ...session,
                  messages: [...session.messages, optimistic],
                  settings,
                  updatedAt: now,
                  paused: undefined
                }
              : session
          )
        }
        return [baseSession, ...prev]
      })
      startImageJob(studioID, text, settings)
      return
    }

    if (!directory) {
      setError('Escolha um diretório para o agente trabalhar antes de enviar.')
      return
    }

    const imageAttachments = attachments.filter(
      (item) => item.kind === 'image' && item.mime.startsWith('image/')
    )
    const selectedInfo = model
      ? models.find(
          (item) => item.id === model.id && item.providerID === model.providerID
        ) ?? null
      : null

    // Nunca troca o modelo escolhido nem olha para imagens antigas do
    // histórico. Se o modelo não vê imagens (ou é um modelo gratuito do
    // OpenCode cujo catálogo mente), a imagem é convertida em texto antes do
    // prompt; o modelo atual continua a ser o dono da conversa.
    try {
      const sid = await ensureSession(model, variant)
      if (!sid) return
      autoRecoveryAttemptsRef.current.delete(sid)

      // O clique no seletor grava o modelo de forma assíncrona. Sem esta
      // sincronização, um envio imediato podia chegar ao motor com o modelo
      // anterior (por exemplo, um modelo de visão) e parecer uma troca
      // automática. Confirmamos sempre o modelo escolhido antes do prompt.
      if (model) {
        await window.oc.setModel({
          sessionID: sid,
          model: { ...model, variant: variant ?? undefined }
        })
      }

      setMessages((prev) => [...prev, optimistic])
      setStreamingText('')
      setReasoning('')
      setTools([])
      beginTurn()
      setBusy(true)

      // O AUTO JB entra só na primeira mensagem de uma conversa. Se já há
      // histórico (ou a marca escondida), não repetimos.
      const persistedMessages = messages.filter((message) => !message.id.startsWith('local-'))
      const autoJbAlready =
        readAutoJbSessions().has(sid) ||
        persistedMessages.length > 0 ||
        persistedMessages.some((message) => message.type === 'user' && hasAutoJb(message.text))
      const composed = (await window.oc.jb.compose({
        sessionID: sid,
        text,
        already: autoJbAlready
      })) as JbComposeResult

      let promptText = composed.text
      let promptFiles = attachments.map((item) => ({ uri: item.uri, name: item.name }))
      if (imageAttachments.length > 0 && needsVisionBridge(selectedInfo)) {
        try {
          const results = await window.oc.vision.readImages(
            imageAttachments.map((item) => ({ uri: item.uri, name: item.name })),
            appSettings.freeVision
          )
          promptText = `${composed.text}\n\n${visionContextBlock(results)}`
          promptFiles = attachments
            .filter((item) => item.kind !== 'image')
            .map((item) => ({ uri: item.uri, name: item.name }))
          const warning = results.find((result) => result.warning)?.warning
          const remote = results.some(
            (result) => result.source === 'description' || result.source === 'mixed'
          )
          if (warning) setToast(`Imagem: ${warning}`)
          else if (remote) setToast('Imagem analisada pelo leitor de visão gratuito.')
          else if (results.some((result) => result.source === 'ocr')) {
            setToast('Imagem lida localmente por OCR.')
          }
        } catch (error) {
          promptText = `${composed.text}\n\n${HIDDEN_VISION_START}\nNão foi possível ler a imagem anexada: ${errorMessage(error)}\n${HIDDEN_VISION_END}`
          promptFiles = attachments
            .filter((item) => item.kind !== 'image')
            .map((item) => ({ uri: item.uri, name: item.name }))
          setToast('Não consegui ler a imagem; o modelo foi avisado.')
        }
      }

      // O utilizador pode ter parado o turno ou mudado de conversa enquanto a
      // imagem era lida. Nesse caso não vale a pena enviar o prompt atrasado.
      if (turnStartedAt.current === null || sessionRef.current !== sid) return

      try {
        await window.oc.prompt({
          sessionID: sid,
          text: promptText,
          files: promptFiles
        })
      } catch (e) {
        setAutoJbSent(sid, false)
        await window.oc.jb.forgetSession(sid).catch(() => undefined)
        throw e
      }

      if (composed.applied) {
        setAutoJbSent(sid, true)
        if (composed.name) {
          console.log(`[pxgg] AUTO JB oculto aplicado no início da conversa: ${composed.name}`)
        }
      }
      const sessionMeta = sessions.find((session) => session.id === sid)
      const canAutoTitle =
        persistedMessages.length === 0 &&
        (!sessionMeta?.title || /^(nova sessão|new session)/i.test(sessionMeta.title))
      if (canAutoTitle) {
        const clean = text.trim().replace(/\s+/g, ' ')
        const nextTitle = clean.length > 54 ? `${clean.slice(0, 51).trimEnd()}…` : clean
        if (nextTitle) {
          void window.oc
            .renameSession({ sessionID: sid, title: nextTitle })
            .then(() => loadSessions(directory))
            .catch(() => undefined)
        }
      }
      void loadSessions(directory)
    } catch (e) {
      const failure = isImageModalityError(e) ? IMAGE_PROVIDER_ERROR : turnFailureMessage(e)
      setError(failure)
      setMessages((prev) => prev.filter((message) => message.id !== optimistic.id))
      finishTurn('failed', failure)
      setBusy(false)
      setStreamingText('')
      setReasoning('')
      setTools([])
    }
  }

  const abortImageJob = (): void => {
    imageJob.current += 1
    const active = imageJobRef.current
    imageJobRef.current = null
    setImageBusy(false)
    if (active) void window.oc.abortImage(active.id).catch(() => undefined)
  }

  const handlePause = (): void => {
    cancelAutoRecovery()
    if (mode === 'image') {
      if (!currentStudio || !imageBusy) return
      const active = imageJobRef.current
      const lastUser = [...currentStudio.messages].reverse().find((message) => message.type === 'user')
      const prompt = active?.prompt || lastUser?.text || ''
      if (!prompt) return
      const pausedAt = Date.now()
      const nextStudio = studioSessions.map((session) =>
        session.id === currentStudio.id
          ? {
              ...session,
              paused: {
                at: pausedAt,
                prompt,
                settings: active?.settings ?? image
              },
              updatedAt: pausedAt
            }
          : session
      )
      setStudioSessions(nextStudio)
      // Não esperamos o efeito do React: fechar a janela logo após pausar
      // ainda precisa gravar este checkpoint.
      void window.oc.studio.save(nextStudio).catch((e) => console.error('[studio] pause', e))
      if (active) {
        imageJob.current += 1
        imageJobRef.current = null
        void window.oc.abortImage(active.id).catch(() => undefined)
      }
      setImageBusy(false)
      setImageNotice('Geração pausada. O ponto foi salvo e pode ser retomado.')
      return
    }

    if (!currentSessionId || !busy) return
    const snapshot: PausedText = {
      sessionID: currentSessionId,
      at: Date.now(),
      text: streamingText,
      reasoning,
      tools
    }
    writePausedText(snapshot)
    setPausedTurn(snapshot)
    discardTurn()
    setBusy(false)
    setStreamingText('')
    setReasoning('')
    setTools([])
    void window.oc.abort(currentSessionId).catch((e) => console.error(e))
  }

  const handleStop = async (): Promise<void> => {
    cancelAutoRecovery()
    if (mode === 'image') {
      abortImageJob()
      setImageNotice(null)
      return
    }
    finishTurn('interrupted')
    setBusy(false)
    setStreamingText('')
    setReasoning('')
    setTools([])
    if (!currentSessionId) return
    try {
      await window.oc.abort(currentSessionId)
    } catch (e) {
      console.error(e)
    }
  }

  const handleResume = async (): Promise<void> => {
    if (mode === 'image') {
      if (!currentStudio?.paused) return
      const paused = currentStudio.paused
      setImage(paused.settings)
      setStudioSessions((prev) =>
        prev.map((session) =>
          session.id === currentStudio.id ? { ...session, paused: undefined } : session
        )
      )
      startImageJob(currentStudio.id, paused.prompt, paused.settings)
      return
    }

    if (!pausedTurn) return
    const paused = pausedTurn
    setPausedTurn(null)
    beginTurn()
    setBusy(true)
    setStreamingText('')
    setReasoning('')
    setTools([])
    setError(null)
    try {
      await window.oc.prompt({
        sessionID: paused.sessionID,
        text: resumePrompt(paused)
      })
      clearPausedText(paused.sessionID)
      void loadSessions(directory)
    } catch (e) {
      const failure = turnFailureMessage(e)
      writePausedText(paused)
      setPausedTurn(paused)
      finishTurn('failed', failure)
      setBusy(false)
      setError(failure)
    }
  }

  const resumeAfterCompaction = useCallback(
    async (recovery: AutoRecoveryState): Promise<void> => {
      const sid = recovery.sessionID
      if (
        sessionRef.current !== sid ||
        compactingRef.current ||
        busyRef.current ||
        autoRecoveryRef.current !== recovery
      ) {
        if (autoRecoveryRef.current === recovery) autoRecoveryRef.current = null
        return
      }
      recovery.phase = 'resuming'
      beginTurn()
      setBusy(true)
      setStreamingText('')
      setReasoning('')
      setTools([])
      setError(null)
      const text = buildContextRecoveryPrompt(recovery.task, recovery.snapshot, {
        fresh: recovery.fresh && recovery.attempts === 1
      })
      try {
        await window.oc.prompt({ sessionID: sid, text })
        setToast('Contexto compactado. A retomar o trabalho automaticamente.')
        void loadSessions(directory)
      } catch (e) {
        finishTurn('failed', e)
        setBusy(false)
        setError(turnFailureMessage(e))
        if (autoRecoveryRef.current === recovery) autoRecoveryRef.current = null
      }
    },
    [beginTurn, directory, finishTurn, loadSessions]
  )

  const handleDiscardPause = (): void => {
    if (mode === 'image') {
      if (!currentStudio) return
      setStudioSessions((prev) =>
        prev.map((session) =>
          session.id === currentStudio.id
            ? { ...session, paused: undefined, updatedAt: Date.now() }
            : session
        )
      )
      setImageNotice(null)
      return
    }
    if (pausedTurn) {
      clearPausedText(pausedTurn.sessionID)
      setPausedTurn(null)
    }
  }

  // Interrompe o turno ativo quando a opção "Só uma conversa de cada vez"
  // está ligada. A navegação só avança depois de o motor aceitar o pedido,
  // para não haver dois chats a responder ao mesmo tempo por descuido.
  const stopActiveTextTurn = useCallback(async (): Promise<void> => {
    if (!settingsRef.current.singleChatAtOnce) return
    const sessionID = sessionRef.current
    if (!sessionID || !busyRef.current) return
    try {
      await window.oc.abort(sessionID)
      // O interrupt é aceite antes de o motor concluir a paragem. Confirmamos
      // que o turno ficou idle para não iniciar outro chat em paralelo.
      const deadline = Date.now() + 3000
      while (Date.now() < deadline) {
        const response = (await window.oc.sessionStatus(sessionID).catch(() => null)) as {
          data?: { time?: { busy?: number; idle?: number } }
        } | null
        const timing = response?.data?.time
        if (!timing?.busy || (timing.idle ?? 0) >= timing.busy) return
        await new Promise<void>((resolve) => window.setTimeout(resolve, 75))
      }
    } catch {
      // Se o pedido falhar, seguir em frente é melhor do que prender a UI.
    }
  }, [])

  const resetTextChat = (): void => {
    cancelAutoRecovery()
    autoRecoveryAttemptsRef.current.clear()
 setContextUsedState(0)
    sessionRef.current = null
    setCurrentSessionId(null)
    setMessages([])
    setOlderCursor(null)
    setLoadingOlder(false)
    setPausedTurn(null)
    setCompacting(false)
    setContextCompacted(false)
    setStreamingText('')
    setReasoning('')
    setTools([])
    discardTurn()
    setBusy(false)
    setError(null)
  }

  const resetStudio = (): void => {
    abortImageJob()
    setCurrentStudioId(null)
    setImageNotice(null)
    setImageBusy(false)
    setError(null)
  }

  const applyDefaultModel = (): void => {
    const configured = settingsRef.current.defaultModel
    if (!configured) return
    const target = models.find(
      (item) => item.id === configured.id && item.providerID === configured.providerID
    )
    if (!target) return
    setModel({ id: target.id, providerID: target.providerID })
    setVariant(configured.variant ?? pickVariant(target))
  }

  // Cada zona tem o seu "novo": o estúdio não apaga a conversa de texto e
  // vice-versa.
  const handleNewChat = async (): Promise<void> => {
    if (mode === 'image') {
      await stopActiveTextTurn()
      resetStudio()
    } else {
      await stopActiveTextTurn()
      if (imageBusy && settingsRef.current.singleChatAtOnce) abortImageJob()
      applyDefaultModel()
      resetTextChat()
    }
  }

  const handleSelectSession = async (id: string): Promise<void> => {
    cancelAutoRecovery()
    const studio = studioSessions.find((session) => session.id === id)
    if (studio) {
      await stopActiveTextTurn()
      if (settingsRef.current.singleChatAtOnce) abortImageJob()
      setMode('image')
      sessionRef.current = null
      setCurrentSessionId(null)
      setMessages([])
      setOlderCursor(null)
      setLoadingOlder(false)
      discardTurn()
      setBusy(false)
      setPausedTurn(null)
      setCompacting(false)
      setContextCompacted(false)
      setStreamingText('')
      setReasoning('')
      setTools([])
      setCurrentStudioId(studio.id)
      setImage(studio.settings)
      setImageNotice(null)
      setError(null)
      return
    }

    if (imageBusy && settingsRef.current.singleChatAtOnce) abortImageJob()
    const target = sessions.find((session) => session.id === id)
    if (id !== currentSessionId) await stopActiveTextTurn()
    const targetDirectory = target?.location?.directory
    if (targetDirectory) {
      setDirectory(targetDirectory)
      try {
        localStorage.setItem(PROJECT_DIRECTORY_KEY, targetDirectory)
      } catch {
        // ignore
      }
    }
    setMode('text')
    setCurrentStudioId(null)
    sessionRef.current = id
    setCurrentSessionId(id)
    setMessages([])
    setOlderCursor(null)
    setLoadingOlder(false)
    setStreamingText('')
    setReasoning('')
    setTools([])
    discardTurn()
    setBusy(false)
    setCompacting(false)
    setContextCompacted(false)
    setError(null)

    if (target?.model) {
      const valid = models.some(
        (m) => m.id === target.model!.id && m.providerID === target.model!.providerID
      )
      if (valid) {
        setModel(target.model)
        setVariant(target.model.variant ?? null)
      } else {
        // A sessão pode apontar para um modelo que entretanto foi retirado
        // (ex.: beam-free). Não o restaura; mantém um modelo atual válido.
        const current = modelRef.current
        const currentValid =
          current && models.some((m) => m.id === current.id && m.providerID === current.providerID)
        if (!currentValid) {
          const fallback =
            models.find((m) => m.id === 'deepseek-v4.1-flash-free') ??
            models.find((m) => m.providerID === 'opencode') ??
            models[0]
          if (fallback) {
            setModel({ id: fallback.id, providerID: fallback.providerID })
            setVariant(pickVariant(fallback))
          }
        }
      }
    }
    if (target?.agent) setAgent(target.agent)

    setContextUsedState(0)
 setPausedTurn(readPausedText(id))
    await loadMessages(id)
  }

  const handleDeleteSession = async (id: string): Promise<void> => {
    const studio = studioSessions.find((session) => session.id === id)
    if (studio) {
      if (currentStudioId === id) abortImageJob()
      setStudioSessions((prev) => prev.filter((session) => session.id !== id))
      if (currentStudioId === id) {
        setCurrentStudioId(null)
        setImageNotice(null)
      }
      return
    }

    try {
      clearPausedText(id)
      await window.oc.deleteSession(id)
      if (id === currentSessionId) resetTextChat()
      await loadSessions(directory)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleRenameSession = async (id: string, title: string): Promise<void> => {
    const clean = title.trim().slice(0, 120)
    if (!clean) return
    if (studioSessions.some((session) => session.id === id)) {
      setStudioSessions((prev) =>
        prev.map((session) => (session.id === id ? { ...session, title: clean } : session))
      )
      return
    }
    setSessions((prev) =>
      prev.map((session) => (session.id === id ? { ...session, title: clean } : session))
    )
    try {
      await window.oc.renameSession({ sessionID: id, title: clean })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      await loadSessions(directory)
    }
  }

  const handleCompact = async (
    origin: 'manual' | 'auto' | 'recovery' = 'manual'
  ): Promise<boolean> => {
    if (!currentSessionId || compacting || compactingRef.current) return false
    if (origin === 'manual') cancelAutoRecovery()
    const sid = currentSessionId
    const limitAtStart = contextLimit
    compactingRef.current = true
    autoCompactRef.current = sid
    setCompacting(true)
    if (origin === 'manual') setError(null)

    const runCompactionAttempt = async (
      ignoreCompactionIDs: Set<string>
    ): Promise<{
      status: 'completed' | 'failed' | 'timeout'
      error?: string
      compactionID?: string
    }> => {
      const attemptStartedAt = Date.now()
      let startError: unknown = null
      // Em algumas sessões longas o serviço segura a resposta HTTP por mais
      // tempo que a compactação em si. Esperamos só alguns segundos pelo ID e,
      // se ele não vier, acompanhamos pelo contexto ativo.
      const admissionPromise = window.oc.compactSession(sid).catch((e) => {
        startError = e
        return null
      })
      const admission = (await Promise.race([
        admissionPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500))
      ])) as { data?: { id?: string } } | null
      const compactionID = admission?.data?.id

      for (let attempt = 0; attempt < 200; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        if (sessionRef.current !== sid) {
          return { status: 'timeout', error: 'A sessão mudou durante a compactação.' }
        }
        let compaction: Message | undefined
        if (compactionID) {
          const one = (await window.oc.sessionMessage(sid, compactionID).catch(() => null)) as {
            data?: Message
          } | null
          compaction = one?.data
        }
        // Sem ID (ou se o ID ainda não refletir o estado final), o contexto
        // ativo contém a mensagem de compactação admitida.
        if (!compaction || compaction.status === 'running') {
          const res = (await window.oc.contextMessages(sid).catch(() => null)) as {
            data?: Message[]
          } | null
          const list = res?.data ?? []
          const fromContext = [...list]
            .reverse()
            .find(
              (message) =>
                message.type === 'compaction' &&
                !ignoreCompactionIDs.has(message.id) &&
                (message.time?.created ?? 0) >= attemptStartedAt - 1500
            )
          if (
            fromContext?.status === 'completed' ||
            fromContext?.status === 'failed' ||
            fromContext?.status === 'error' ||
            fromContext?.status === 'aborted'
          ) {
            compaction = fromContext
          } else if (!compaction) {
            compaction = fromContext
          }
        }
        if (startError && !compactionID && !compaction && attempt >= 5) {
          return { status: 'failed', error: errorMessage(startError) }
        }
        if (
          compaction?.status === 'failed' ||
          compaction?.status === 'error' ||
          compaction?.status === 'aborted'
        ) {
          return {
            status: 'failed',
            error: errorMessage(compaction.error) || 'A compactação do contexto falhou.',
            compactionID: compaction.id
          }
        }
        if (compaction?.status === 'completed') {
          return { status: 'completed', compactionID: compaction.id }
        }
      }
      return {
        status: 'timeout',
        error: startError
          ? errorMessage(startError)
          : 'A compactação demorou mais que o esperado.'
      }
    }

    const selected =
      modelRef.current && isSameModel(modelRef.current, model) ? modelRef.current : model
    let preferred = models.find((item) => isSameModel(item, selected)) ?? null
    if (!preferred) preferred = pickCompactionFallback(models, selected, [], limitAtStart)
    if (!preferred) {
      setError(
        'Nenhum modelo disponível para compactar este contexto. O histórico foi preservado nesta conversa.'
      )
      compactingRef.current = false
      setCompacting(false)
      return false
    }

    // O modelo da sessão pode apontar para um modelo retirado (ex.: beam-free).
    // Corrigimos a seleção antes de compactar; nunca criamos outra conversa.
    const original: ModelRef = {
      id: preferred.id,
      providerID: preferred.providerID,
      variant: isSameModel(preferred, selected)
        ? variant ?? undefined
        : pickVariant(preferred) ?? undefined
    }
    if (!isSameModel(original, selected)) {
      setModel({ id: original.id, providerID: original.providerID })
      setVariant(original.variant ?? null)
      modelRef.current = { id: original.id, providerID: original.providerID }
    }

    const starter = pickCompactionStarter(models, original, limitAtStart) ?? preferred
 const attempted: ModelRef[] = []
    let restoreNeeded = false
    const seenCompactionIDs = new Set<string>()
    let succeeded = false
    let usedAlternative: ModelInfo | null = null
    let timedOut = false
    let lastError = ''

    try {
      for (let round = 0; round < 4; round += 1) {
        const target =
          round === 0
            ? starter
            : pickCompactionFallback(models, original, attempted, limitAtStart)
        if (!target) break
        const targetRef: ModelRef = {
          id: target.id,
          providerID: target.providerID,
          variant: isSameModel(target, original)
          ? original.variant
          : pickVariant(target) ?? undefined
        }
        attempted.push(targetRef)
        if (!isSameModel(targetRef, original)) restoreNeeded = true
        try {
          await window.oc.setModel({ sessionID: sid, model: targetRef })
        } catch (e) {
          lastError = errorMessage(e)
          break
        }
        const result = await runCompactionAttempt(seenCompactionIDs)
        if (result.compactionID) seenCompactionIDs.add(result.compactionID)
        if (result.status === 'completed') {
          succeeded = true
          if (!isSameModel(targetRef, original)) usedAlternative = target
          break
        }
        lastError = result.error || 'A compactação do contexto falhou.'
        if (result.status === 'timeout') {
          timedOut = true
          break
        }
        if (!isRetryableCompactionError(lastError)) break
      }

      if (!timedOut && restoreNeeded) {
        await window.oc
          .setModel({ sessionID: sid, model: original })
          .catch((e) => setError(errorMessage(e)))
      if (sessionRef.current === sid) {
        modelRef.current = { id: original.id, providerID: original.providerID }
        setModel({ id: original.id, providerID: original.providerID })
        setVariant(original.variant ?? null)
      }
      }

      if (succeeded) {
        setContextCompacted(true)
        // Atualiza a conversa e a medição sem bloquear o fim do estado de
        // compactação caso a leitura do histórico demore.
        void loadMessages(sid, true)
        void loadSessions(directory)
        const via = usedAlternative ? ` Resumo gerado por ${usedAlternative.name}.` : ''
        setToast(
          origin === 'recovery'
            ? `Contexto compactado. A retomar o trabalho automaticamente.${via}`
            : origin === 'auto'
              ? `Contexto compactado automaticamente aos 80%.${via}`
              : `Contexto compactado nesta conversa.${via}`
        )
        return true
      }
      if (sessionRef.current !== sid) return false
      setError(
        timedOut
          ? `A compactação demorou mais que o esperado. O histórico foi preservado nesta conversa. ${lastError}`
          : `A compactação do contexto falhou. O histórico foi preservado nesta conversa. ${lastError}`
      )
      return false
    } catch (e) {
      if (sessionRef.current === sid) {
        setError(`A compactação do contexto falhou. O histórico foi preservado nesta conversa. ${errorMessage(e)}`)
      }
      return false
    } finally {
      compactingRef.current = false
      setCompacting(false)
    }
  }
 // Depois de um erro de contexto, espera o turno assentar, compacta e volta
 // a enviar o trabalho automaticamente. O limite de duas tentativas evita
 // um ciclo se o fornecedor continuar a bloquear por outro motivo.
 useEffect(() => {
  autoRecoveryKickRef.current = (
    sessionID: string,
    snapshot: PausedText,
    task: string,
    fresh = false
  ): boolean => {
    if (mode !== 'text' || sessionRef.current !== sessionID) return false
    if (compactingRef.current) return true
    if (autoRecoveryRef.current) return false
    const attempts = autoRecoveryAttemptsRef.current.get(sessionID) ?? 0
    if (attempts >= MAX_AUTO_RECOVERIES) return false

    if (autoRecoveryTimerRef.current !== null) {
      window.clearTimeout(autoRecoveryTimerRef.current)
      autoRecoveryTimerRef.current = null
    }
    const recovery: AutoRecoveryState = {
      sessionID,
      attempts: attempts + 1,
      phase: 'pending',
      snapshot,
      task,
      fresh
    }
    autoRecoveryRef.current = recovery
    autoRecoveryAttemptsRef.current.set(sessionID, attempts + 1)
    setError(null)
    setToast('Contexto cheio. A pausar, compactar e retomar automaticamente…')

    let waits = 0
    const start = (): void => {
      autoRecoveryTimerRef.current = null
      if (sessionRef.current !== sessionID || autoRecoveryRef.current !== recovery) return
      // O evento de falha pode chegar antes do fim do estado do turno.
      if (busyRef.current && waits < 8) {
        waits += 1
        autoRecoveryTimerRef.current = window.setTimeout(start, 500)
        return
      }
      if (compactingRef.current || busyRef.current) {
        autoRecoveryRef.current = null
        return
      }
      recovery.phase = 'compacting'
      void (async () => {
        const ok = await handleCompact('recovery')
        if (!ok) {
          if (autoRecoveryRef.current === recovery) autoRecoveryRef.current = null
          return
        }
        if (sessionRef.current !== sessionID || autoRecoveryRef.current !== recovery) return
        await resumeAfterCompaction(recovery)
      })()
    }
    autoRecoveryTimerRef.current = window.setTimeout(start, AUTO_RECOVERY_DELAY_MS)
    return true
  }
 }, [mode, handleCompact, resumeAfterCompaction])

 const contextLimit =
  models.find((item) => item.id === model?.id && item.providerID === model?.providerID)
  ?.limit?.context ?? 0
 const autoContextUsed = mode === 'text' ? (messages.length ? contextUsedState : 0) : 0

 // Compactação automática aos 80% da janela. Dispara uma vez por sessão;
 // falhas não entram em ciclo e a mensagem de erro fica visível para o
 // utilizador decidir o próximo passo.
 useEffect(() => {
 const due = mode === 'text' && shouldAutoCompact(autoContextUsed, contextLimit)
 if (!due || !currentSessionId) {
 autoCompactRef.current = null
 return
 }
 // A recuperação de um erro de contexto já vai compactar e retomar.
 if (autoRecoveryRef.current) return
 if (
 busy ||
 compacting ||
 compactingRef.current ||
 pausedTurn ||
 loadingOlder ||
 permissionQueue.length > 0
 ) {
 return
 }
 if (autoCompactRef.current === currentSessionId) return
 autoCompactRef.current = currentSessionId
 void handleCompact('auto')
 // handleCompact lê sempre o estado mais recente desta renderização.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [
 busy,
 compacting,
 contextLimit,
 autoContextUsed,
 currentSessionId,
 loadingOlder,
 mode,
 pausedTurn,
 permissionQueue.length
 ])

 const handleSelectDirectory = async (dir: string): Promise<void> => {
    // Trocar de projeto reinicia só a conversa de texto; o estúdio de imagens
    // é independente do diretório e mantém o histórico da sessão.
    try {
      localStorage.setItem(PROJECT_DIRECTORY_KEY, dir)
    } catch {
      // ignore
    }
    await stopActiveTextTurn()
    if (imageBusy && settingsRef.current.singleChatAtOnce) abortImageJob()
    resetTextChat()
    setMode('text')
    setDirectory(dir)
    await loadSessions(dir)
  }

  const handleNewChatInProject = async (dir: string): Promise<void> => {
    if (dir !== directory) {
      await handleSelectDirectory(dir)
      return
    }
    await handleNewChat()
  }

  const handlePickDirectory = async (): Promise<void> => {
    try {
      const dir = (await window.oc.pickDirectory()) as string | null
      if (dir) await handleSelectDirectory(dir)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleMode = async (next: ChatMode): Promise<void> => {
    if (next === mode) return
    if (settingsRef.current.singleChatAtOnce) {
      if (next === 'image') await stopActiveTextTurn()
      else if (imageBusy) abortImageJob()
    }
    setMode(next)
    setError(null)
    window.dispatchEvent(new CustomEvent('pxgg:focus-composer'))
  }

  const handleModel = (ref: ModelRef, m: ModelInfo): void => {
    setModel(ref)
    setVariant(pickVariant(m))
    if (currentSessionId) {
      void window.oc
        .setModel({ sessionID: currentSessionId, model: { ...ref, variant: pickVariant(m) ?? undefined } })
        .catch((e) => setError(String(e)))
    }
  }

  const handleVariant = (v: string | null): void => {
    setVariant(v)
    if (currentSessionId && model) {
      void window.oc
        .setModel({ sessionID: currentSessionId, model: { ...model, variant: v ?? undefined } })
        .catch((e) => setError(String(e)))
    }
  }

  const handleAgent = (a: string): void => {
    setAgent(a)
    if (currentSessionId) {
      void window.oc.setAgent({ sessionID: currentSessionId, agent: a }).catch((e) => setError(String(e)))
    }
  }

  const visibleMessages = mode === 'image' ? studioMessages : messages
  const hasThread = visibleMessages.length > 0
  const isNewChat = !hasThread && (mode === 'image' || !currentSessionId)
  const currentTitle =
    mode === 'image'
      ? currentStudio?.title?.trim() || 'Estúdio de imagens'
      : sessions.find((s) => s.id === currentSessionId)?.title?.trim() || 'Nova sessão'

  const selectedModel = models.find(
    (item) => item.id === model?.id && item.providerID === model?.providerID
  )
 
  const contextUsed = mode === 'text' ? (messages.length ? contextUsedState : 0) : 0
  const pausedMap = readPausedTextMap()
  const allSessions: SessionInfo[] = [
    ...sessions.map((session) => ({
      ...session,
      zone: 'text' as const,
      paused: Boolean(pausedMap[session.id])
    })),
    ...studioSessions.map((session) => ({
      id: session.id,
      title: session.title,
      time: { created: session.createdAt, updated: session.updatedAt },
      zone: 'image' as const,
      paused: Boolean(session.paused)
    }))
  ].sort((a, b) => b.time.updated - a.time.updated)

  const pausedInfo: PausedInfo | null =
    mode === 'image'
      ? currentStudio?.paused
        ? {
            at: currentStudio.paused.at,
            label: 'Geração pausada',
            detail: currentStudio.paused.prompt.replace(/\s+/g, ' ').slice(0, 52),
            zone: 'image'
          }
        : null
      : pausedTurn
        ? {
            at: pausedTurn.at,
            label: 'Trabalho pausado',
            detail: pausedTurn.text ? 'resposta parcial salva' : 'checkpoint salvo',
            zone: 'text'
          }
        : null

  const handleExport = async (): Promise<void> => {
    if (exporting) return
    if (!visibleMessages.length) {
      setError('Não há mensagens para exportar nesta conversa.')
      return
    }
    setExporting(true)
    setError(null)
    try {
      let all = [...visibleMessages]
      if (mode === 'text' && currentSessionId) {
        let cursor = olderCursor
        const seen = new Set(all.map((message) => message.id))
        const visited = new Set<string>()
        while (cursor && !visited.has(cursor) && visited.size < 40) {
          visited.add(cursor)
          const response = (await window.oc.messagesBefore(currentSessionId, cursor)) as {
            data?: Message[]
            cursor?: { next?: string }
          }
          const page = [...(response.data ?? [])].reverse().filter((message) => !seen.has(message.id))
          page.forEach((message) => seen.add(message.id))
          all = [...page, ...all]
          cursor = response.cursor?.next ?? null
          if (!response.data?.length) break
        }
      }
      const markdown = buildConversationMarkdown({
        title: currentTitle,
        directory,
        model: model ? `${model.providerID}/${model.id}` : null,
        agent,
        messages: all,
        summary: mode === 'text' ? lastTurn : null
      })
      const saved = (await window.oc.exportMarkdown({
        title: currentTitle,
        markdown
      })) as string | null
      if (saved) setToast(`Conversa exportada para ${saved}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setExporting(false)
    }
  }

  const saveAppSettings = async (patch: Partial<AppSettings>): Promise<void> => {
    const next = await window.oc.settings.set(patch)
    setAppSettings(next)
    settingsRef.current = next
    setToast('Definições guardadas.')
  }

  const refreshCustomProviderCatalog = async (): Promise<void> => {
    try {
      const [mods, provs] = await Promise.all([
        window.oc.models(directory ?? undefined) as Promise<{ data?: ModelInfo[] }>,
        window.oc.providers(directory ?? undefined) as Promise<{ data?: ProviderInfo[] }>
      ])
      const nextModels = (mods?.data ?? []).filter((model) => model.status !== 'deprecated')
      if (nextModels.length) {
        setModels(nextModels)
        const current = modelRef.current
        if (current && !nextModels.some((m) => m.id === current.id && m.providerID === current.providerID)) {
          const fallback =
            nextModels.find((m) => m.id === 'deepseek-v4.1-flash-free') ??
            nextModels.find((m) => m.providerID === 'opencode') ??
            nextModels[0]
          if (fallback) setModel({ id: fallback.id, providerID: fallback.providerID })
        }
      }
      if (provs?.data?.length) setProviders(provs.data)
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    }
  }

  const refreshDiagnostics = async (): Promise<void> => {
    setDiagnosticsLoading(true)
    setDiagnosticsError(null)
    try {
      setDiagnosticsReport(await window.oc.diagnostics.run())
    } catch (e) {
      setDiagnosticsError(e instanceof Error ? e.message : String(e))
    } finally {
      setDiagnosticsLoading(false)
    }
  }

  const restartEngine = async (): Promise<void> => {
    setRestartingEngine(true)
    setDiagnosticsError(null)
    try {
      await window.oc.restartEngine()
      await refreshCustomProviderCatalog()
      await refreshDiagnostics()
      setToast('Motor reiniciado. A conversa pode continuar.')
    } catch (error) {
      setDiagnosticsError(error instanceof Error ? error.message : String(error))
    } finally {
      setRestartingEngine(false)
    }
  }

  const exportDiagnostics = async (): Promise<void> => {
    if (!diagnosticsReport) return
    setExportingDiagnostics(true)
    setDiagnosticsError(null)
    try {
      const saved = await window.oc.diagnostics.export(diagnosticsReport)
      if (saved) setToast(`Diagnóstico exportado para ${saved}`)
    } catch (error) {
      setDiagnosticsError(error instanceof Error ? error.message : String(error))
    } finally {
      setExportingDiagnostics(false)
    }
  }

  const openDiagnostics = (): void => {
    setSettingsOpen(false)
    setDiagnosticsOpen(true)
    void refreshDiagnostics()
  }

  const commands: CommandItem[] = [
    {
      id: 'new',
      label: 'Nova conversa',
      description: 'Começar um chat em branco',
      shortcut: 'Ctrl N',
      run: handleNewChat
    },
    {
      id: 'search',
      label: 'Procurar na conversa',
      description: 'Encontrar uma mensagem nesta sessão',
      shortcut: 'Ctrl F',
      disabled: !hasThread,
      run: () => window.dispatchEvent(new CustomEvent('pxgg:open-search'))
    },
    {
      id: 'export',
      label: 'Exportar conversa',
      description: 'Guardar mensagens, ferramentas e ficheiros em Markdown',
      shortcut: 'Ctrl Shift E',
      disabled: !hasThread || exporting,
      run: () => void handleExport()
    },
    {
      id: 'compact',
      label: 'Compactar contexto',
      description: 'Resumir o histórico para liberar espaço',
      disabled: mode !== 'text' || !currentSessionId || compacting || Boolean(pausedTurn),
      run: () => void handleCompact()
    },
    {
      id: 'text',
      label: 'Ir para texto e código',
      description: 'Voltar ao agente de programação',
      disabled: mode === 'text',
      run: () => handleMode('text')
    },
    {
      id: 'image',
      label: 'Ir para estúdio de imagens',
      description: 'Abrir a bancada de geração de imagens',
      disabled: mode === 'image',
      run: () => handleMode('image')
    },
    {
      id: 'folder',
      label: 'Trocar pasta do projeto',
      description: 'Escolher outro diretório de trabalho',
      run: () => void handlePickDirectory()
    },
    {
      id: 'sidebar',
      label: sidebarCollapsed ? 'Mostrar barra lateral' : 'Ocultar barra lateral',
      description: 'Alternar o painel de sessões',
      shortcut: 'Ctrl B',
      run: () => setSidebarCollapsed((value) => !value)
    },
    {
      id: 'focus',
      label: 'Focar no compositor',
      description: 'Voltar a escrever a mensagem',
      shortcut: 'Ctrl L',
      run: () => window.dispatchEvent(new CustomEvent('pxgg:focus-composer'))
    },
    {
      id: 'mcp',
      label: 'Servidores MCP',
      description: 'Ligar Roblox Studio e outras ferramentas externas ao agente',
      run: () => setMcpOpen(true)
    },
    {
      id: 'settings',
      label: 'Definições',
      description: 'Permissões, modelo predefinido, notificações e atualizações',
      shortcut: 'Ctrl ,',
      run: () => setSettingsOpen(true)
    },
    {
      id: 'diagnostics',
      label: 'Diagnóstico',
      description: 'Testar Supabase, motor, modelos e permissões',
      run: openDiagnostics
    }
  ]

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return
      const key = event.key.toLowerCase()
      const command = event.ctrlKey || event.metaKey
      if (command && !event.shiftKey && !event.altKey && key === 'k') {
        event.preventDefault()
        setPaletteOpen((value) => !value)
        return
      }
      if (command && !event.shiftKey && !event.altKey && key === 'n') {
        event.preventDefault()
        setPaletteOpen(false)
        handleNewChat()
        window.dispatchEvent(new CustomEvent('pxgg:focus-composer'))
        return
      }
      if (command && event.shiftKey && !event.altKey && key === 'e') {
        event.preventDefault()
        void handleExport()
        return
      }
      if (command && !event.shiftKey && !event.altKey && key === 'b') {
        event.preventDefault()
        setSidebarCollapsed((value) => !value)
        return
      }
      if (command && !event.shiftKey && !event.altKey && key === 'l') {
        event.preventDefault()
        window.dispatchEvent(new CustomEvent('pxgg:focus-composer'))
        return
      }
      if (command && !event.shiftKey && !event.altKey && key === ',') {
        event.preventDefault()
        setSettingsOpen(true)
        return
      }
      if (event.key !== 'Escape') return
      if (paletteOpen) {
        event.preventDefault()
        setPaletteOpen(false)
        return
      }
      const working = mode === 'image' ? imageBusy : busy
      if (working) {
        event.preventDefault()
        handlePause()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [paletteOpen, mode, imageBusy, busy, handleExport, handleNewChat, handlePause])


  return (
    <div className="app-shell">
      <TitleBar
        title={currentTitle}
        version={boot?.info?.version}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        onNewWindow={() => window.oc.win.newWindow()}
        onPickDirectory={handlePickDirectory}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="app">
        <Sidebar
          collapsed={sidebarCollapsed}
          projects={projects}
          directory={directory}
          sessions={allSessions}
          currentSessionId={mode === 'image' ? currentStudioId : currentSessionId}
          workingSessionId={busy && mode === 'text' ? currentSessionId : null}
          onPickDirectory={handlePickDirectory}
          onSelectDirectory={handleSelectDirectory}
          onNewChat={handleNewChat}
          onNewChatInProject={handleNewChatInProject}
          onSelectSession={handleSelectSession}
          onDeleteSession={(id) => void handleDeleteSession(id)}
          onRenameSession={(id, title) => void handleRenameSession(id, title)}
          onOpenMcp={() => setMcpOpen(true)}
        />

        <main className={`main${isNewChat ? ' welcome' : ''}`}>
          {error && (
            <div className="error-bar" role="alert">
              <span>!</span>
              <p>{error}</p>
              {isProviderLimitError(error) ? (
                <>
                  <button type="button" className="error-action" onClick={() => setSettingsOpen(true)}>
                    configurar
                  </button>
                  <button
                    type="button"
                    className="error-action"
                    onClick={() => void window.oc.openExternal('https://opencode.ai/go')}
                  >
                    planos
                  </button>
                </>
              ) : isProviderFilterError(error) ? (
                <button type="button" className="error-action" onClick={handleNewChat}>
                  nova conversa
                </button>
              ) : !boot ? (
                <button type="button" className="error-action" onClick={() => void bootstrap()}>
                  tentar de novo
                </button>
              ) : null}
              <button
                type="button"
                className="error-close"
                title="Fechar aviso"
                aria-label="Fechar aviso"
                onClick={() => setError(null)}
              >
                ×
              </button>
            </div>
          )}

          <Chat
            key={
              mode === 'image'
                ? `image:${currentStudioId ?? 'new'}`
                : `text:${currentSessionId ?? 'new'}`
            }
            messages={visibleMessages}
            turnSummary={mode === 'text' ? lastTurn : null}
            streamingText={mode === 'text' ? streamingText : ''}
            reasoning={mode === 'text' ? reasoning : ''}
            tools={mode === 'text' ? tools : []}
            busy={mode === 'text' ? busy : imageBusy}
            mode={mode}
            projectName={directory ? baseName(directory) : undefined}
            imageModelLabel={imageModelLabel(image.modelID)}
            onSuggestion={(text) => void handleSend(text)}
            suggestions={
              mode === 'image'
                ? undefined
                : [
                    'Explica este projeto em 3 linhas',
                    'Vê o que mudou com git status',
                    'Corre os testes e diz o que falhou',
                    'Encontra um problema de segurança no código'
                  ]
            }
            hasOlder={mode === 'text' && Boolean(olderCursor)}
            loadingOlder={loadingOlder}
            onLoadOlder={() => void loadOlder()}
            emptyHint={
              mode === 'image'
                ? 'Descreva a cena, o estilo e a luz. O estúdio usa um modelo de imagem separado do agente de texto.'
                : directory
                  ? 'Descreva o que quer construir. O agente lê, escreve e roda comandos neste diretório.'
                  : 'Escolha uma pasta para o agente começar a trabalhar.'
            }
          />

          <Composer
            models={models}
            providers={providers}
            agents={agents}
            model={model}
            variant={variant}
            agent={agent}
            busy={busy}
            disabled={!directory}
            mode={mode}
            onMode={handleMode}
            isNewChat={isNewChat}
            directory={directory}
            onPickDirectory={handlePickDirectory}
            image={image}
            onImage={(patch) => setImage((prev) => ({ ...prev, ...patch }))}
            imageBusy={imageBusy}
          imagesSupported={supportsImages(selectedModel)}
            notice={mode === 'image' ? imageNotice : null}
            onModel={handleModel}
            onVariant={handleVariant}
            onAgent={handleAgent}
            jbState={jbState}
            onJbState={setJbState}
            onSend={handleSend}
            onStop={() => void handleStop()}
            onPause={handlePause}
            paused={pausedInfo}
            onResume={() => void handleResume()}
            onDiscardPause={handleDiscardPause}
            context={{
              used: contextUsed,
              limit: contextLimit,
              compacting,
              compacted: contextCompacted,
              disabled: !currentSessionId || compacting || Boolean(pausedTurn) || busy
            }}
            onCompact={() => void handleCompact()}
            studioImageCount={studioMessages.filter((message) => message.type === 'image').length}
          />
        </main>
      </div>

      {paletteOpen && <CommandPalette commands={commands} onClose={() => setPaletteOpen(false)} />}
      {mcpOpen && <McpPanel onClose={() => setMcpOpen(false)} />}
      {settingsOpen && (
        <SettingsPanel
          settings={appSettings}
          models={models}
          appVersion={boot?.appVersion}
          engineVersion={boot?.info?.version}
          onClose={() => setSettingsOpen(false)}
          onSave={saveAppSettings}
          onProvidersChanged={refreshCustomProviderCatalog}
          onDiagnostics={openDiagnostics}
        />
      )}
      {diagnosticsOpen && (
        <DiagnosticsPanel
          report={diagnosticsReport}
          loading={diagnosticsLoading}
          error={diagnosticsError}
          onRun={() => void refreshDiagnostics()}
          onClose={() => setDiagnosticsOpen(false)}
          onRestartEngine={() => void restartEngine()}
          restarting={restartingEngine}
          onExport={() => void exportDiagnostics()}
          exporting={exportingDiagnostics}
          onOpenLogs={() => void window.oc.diagnostics.openLogs()}
        />
      )}
      {permissionQueue[0] && (
        <PermissionPrompt
          request={permissionQueue[0]}
          sessionTitle={allSessions.find((s) => s.id === permissionQueue[0].sessionID)?.title}
          pendingCount={permissionQueue.length}
          onDecision={decideCurrentPermission}
        />
      )}
      {toast && (
        <div className="app-toast" role="status" aria-live="polite">
          <span className="app-toast-dot" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  )
}