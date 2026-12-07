export type PermissionMode = 'ask' | 'auto' | 'read-only'

export interface DefaultModel {
  id: string
  providerID: string
  variant?: string | null
}

export interface AppSettings {
  permissionMode: PermissionMode
  notifyOnFinish: boolean
  closeToTray: boolean
  /** Mantém apenas um turno ativo: ao mudar de conversa, o anterior é parado. */
  singleChatAtOnce: boolean
  /** Usa OCR local e, se necessário, o leitor de visão gratuita para imagens. */
  freeVision: boolean
  defaultModel: DefaultModel | null
  /** Procura versões novas no GitHub ao abrir e de 6 em 6 horas. */
  autoUpdate: boolean
  updateUrl: string
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  permissionMode: 'read-only',
  notifyOnFinish: true,
  closeToTray: true,
  singleChatAtOnce: true,
  freeVision: true,
  defaultModel: null,
  autoUpdate: true,
  updateUrl: ''
}

export const PERMISSION_MODES: Array<{
  id: PermissionMode
  label: string
  detail: string
}> = [
  {
    id: 'read-only',
    label: 'Leitura automática',
    detail: 'Autoriza leitura, pesquisa e listagem. Escrita, shell e remoção pedem confirmação.'
  },
  {
    id: 'ask',
    label: 'Perguntar sempre',
    detail: 'Mostra um pedido de autorização para cada ferramenta sensível.'
  },
  {
    id: 'auto',
    label: 'Automático',
    detail: 'Autoriza todas as ferramentas sem interromper o turno. Usa com cuidado.'
  }
]

const MODES = new Set<PermissionMode>(PERMISSION_MODES.map((mode) => mode.id))

export function isPermissionMode(value: unknown): value is PermissionMode {
  return typeof value === 'string' && MODES.has(value as PermissionMode)
}

export function isReadOnlyAction(action: unknown): boolean {
  if (typeof action !== 'string') return false
  return /^(read|glob|grep|list|search|webfetch|websearch|ls|find|view)$/i.test(action.trim())
}

export function normalizeSettings(input: unknown): AppSettings {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const model = raw.defaultModel
  let defaultModel: DefaultModel | null = null
  if (model && typeof model === 'object') {
    const value = model as Record<string, unknown>
    if (typeof value.id === 'string' && value.id.trim() && typeof value.providerID === 'string' && value.providerID.trim()) {
      defaultModel = {
        id: value.id.trim(),
        providerID: value.providerID.trim(),
        variant: typeof value.variant === 'string' && value.variant.trim() ? value.variant.trim() : null
      }
    }
  }
  return {
    permissionMode: isPermissionMode(raw.permissionMode) ? raw.permissionMode : DEFAULT_APP_SETTINGS.permissionMode,
    notifyOnFinish: typeof raw.notifyOnFinish === 'boolean' ? raw.notifyOnFinish : DEFAULT_APP_SETTINGS.notifyOnFinish,
    closeToTray: typeof raw.closeToTray === 'boolean' ? raw.closeToTray : DEFAULT_APP_SETTINGS.closeToTray,
    singleChatAtOnce:
      typeof raw.singleChatAtOnce === 'boolean'
        ? raw.singleChatAtOnce
        : DEFAULT_APP_SETTINGS.singleChatAtOnce,
    freeVision:
      typeof raw.freeVision === 'boolean' ? raw.freeVision : DEFAULT_APP_SETTINGS.freeVision,
    defaultModel,
    autoUpdate: typeof raw.autoUpdate === 'boolean' ? raw.autoUpdate : DEFAULT_APP_SETTINGS.autoUpdate,
    updateUrl: typeof raw.updateUrl === 'string' ? raw.updateUrl.trim().slice(0, 500) : DEFAULT_APP_SETTINGS.updateUrl
  }
}

export function mergeSettings(current: AppSettings, patch: unknown): AppSettings {
  const value = patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}
  return normalizeSettings({ ...current, ...value })
}