export type CheckStatus = 'ok' | 'warn' | 'fail'

export interface DiagnosticCheck {
  id: string
  label: string
  status: CheckStatus
  detail: string
}

export interface PermissionAuditEntry {
  at: number
  sessionID: string
  requestID: string
  action: string
  decision: 'once' | 'always' | 'reject'
  mode: string
  automatic: boolean
}

export interface DiagnosticsReport {
  generatedAt: number
  appVersion: string
  checks: DiagnosticCheck[]
  permissions: PermissionAuditEntry[]
}

export type UpdateState =
  | 'current'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'unconfigured'
  | 'disabled'
  | 'error'

export interface UpdateCheck {
  state: UpdateState
  currentVersion: string
  latestVersion?: string
  message: string
  /** Percentagem de transferência, quando state === 'downloading'. */
  progress?: number
  /** Bloqueio de segurança: o feed ou o instalador não passaram na validação. */
  blocked?: boolean
}