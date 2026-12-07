import { contextBridge, ipcRenderer } from 'electron'
import type { AuthResetResult, AuthResult, AuthSnapshot } from '../shared/auth'
import type { AppSettings } from '../shared/settings'
import type {
  CustomProviderInfo,
  CustomProviderInput,
  CustomProviderTestInput,
  CustomProviderTestResult
} from '../shared/providers'
import type { DiagnosticsReport, UpdateCheck } from '../shared/diagnostics'
import type { PresenceState } from '../shared/presence'
import type { McpServerState } from '../shared/mcp'
import type { VisionImageInput, VisionImageResult } from '../shared/vision'

type AnyFn = (...args: any[]) => any

const invoke = <T = unknown>(channel: string, ...args: unknown[]): Promise<T> =>
  ipcRenderer.invoke(channel, ...args)

const api = {
  auth: {
    snapshot: () => invoke<AuthSnapshot>('auth:snapshot'),
    login: (email: string, password: string) =>
      invoke<AuthResult>('auth:login', { email, password }),
    resetPassword: (email: string) =>
      invoke<AuthResetResult>('auth:reset-password', { email }),
    logout: () => invoke<AuthSnapshot>('auth:logout'),
    refresh: () => invoke<AuthSnapshot>('auth:refresh'),
    onChanged: (cb: (value: AuthSnapshot) => void) => {
      const listener = (_e: unknown, value: AuthSnapshot): void => cb(value)
      ipcRenderer.on('auth:changed', listener as AnyFn)
      return () => {
        ipcRenderer.removeListener('auth:changed', listener as AnyFn)
      }
    }
  },
  bootstrap: () => invoke('oc:bootstrap'),
  settings: {
    get: () => invoke<AppSettings>('settings:get'),
    set: (patch: Partial<AppSettings>) => invoke<AppSettings>('settings:set', patch)
  },
  vision: {
    readImages: (images: VisionImageInput[], allowRemote: boolean) =>
      invoke<VisionImageResult[]>('pxgg:images:read', { images, allowRemote })
  },
  mcp: {
    list: (directory?: string) => invoke<McpServerState[]>('pxgg:mcp:list', directory),
    save: (input: unknown) => invoke<McpServerState[]>('pxgg:mcp:save', input),
    remove: (id: string) => invoke<McpServerState[]>('pxgg:mcp:remove', id),
    toggle: (id: string, enabled: boolean) =>
      invoke<McpServerState[]>('pxgg:mcp:toggle', { id, enabled }),
    install: (id: string, env?: Record<string, string>) =>
      invoke<McpServerState[]>('pxgg:mcp:install', { id, env: env ?? {} })
  },
  customProviders: {
    list: () => invoke<CustomProviderInfo[]>('pxgg:providers:list'),
    save: (input: CustomProviderInput) =>
      invoke<CustomProviderInfo[]>('pxgg:providers:save', input),
    remove: (id: string) => invoke<CustomProviderInfo[]>('pxgg:providers:remove', id),
    removeKey: (id: string) => invoke<CustomProviderInfo[]>('pxgg:providers:removeKey', id),
    test: (input: CustomProviderTestInput) =>
      invoke<CustomProviderTestResult>('pxgg:providers:test', input)
  },
  diagnostics: {
    run: () => invoke<DiagnosticsReport>('diagnostics:run'),
    export: (report: DiagnosticsReport) => invoke<string | null>('diagnostics:export', report),
    openLogs: () => invoke<void>('diagnostics:openLogs'),
    log: (message: string) => ipcRenderer.send('diagnostics:log', message)
  },
  updates: {
    check: (silent?: boolean) => invoke<UpdateCheck>('updates:check', silent === true),
    download: () => invoke<UpdateCheck>('updates:download'),
    install: () => invoke<UpdateCheck>('updates:install'),
    onChanged: (cb: (value: UpdateCheck) => void) => {
      const listener = (_e: unknown, value: UpdateCheck): void => cb(value)
      ipcRenderer.on('updates:changed', listener as AnyFn)
      return () => {
        ipcRenderer.removeListener('updates:changed', listener as AnyFn)
      }
    }
  },
  notify: {
    turn: (payload: { title?: string; body?: string }) => ipcRenderer.send('notify:turn', payload),
    progress: (value: number) => ipcRenderer.send('notify:progress', value)
  },
  models: (directory?: string) => invoke('oc:models', directory),
  providers: (directory?: string) => invoke('oc:providers', directory),
  agents: (directory?: string) => invoke('oc:agents', directory),
  projects: () => invoke('oc:projects'),
  sessions: (directory?: string) => invoke('oc:sessions', directory),
  createSession: (payload: unknown) => invoke('oc:sessionCreate', payload),
  restartEngine: () => invoke<{ data: { url: string; managed: boolean } }>('oc:restartEngine'),
  messages: (sessionID: string) => invoke('oc:sessionMessages', sessionID),
  latestCompaction: (sessionID: string) => invoke('oc:sessionCompaction', sessionID),
  messagesBefore: (sessionID: string, cursor: string) =>
    invoke('oc:sessionMessagesBefore', { sessionID, cursor }),
  sessionMessage: (sessionID: string, messageID: string) =>
    invoke('oc:sessionMessage', { sessionID, messageID }),
  contextMessages: (sessionID: string) => invoke('oc:sessionContext', sessionID),
  prompt: (payload: unknown) => invoke('oc:sessionPrompt', payload),
  pendingPermissions: (sessionID: string) => invoke('oc:sessionPermissions', sessionID),
  replyPermission: (payload: {
    sessionID: string
    requestID: string
    action?: string
    decision?: 'once' | 'always' | 'reject'
  }) => invoke('oc:sessionPermissionReply', payload),
  generateImage: (payload: unknown) => invoke('oc:generateImage', payload),
  abortImage: (jobID: string) => invoke('oc:imageAbort', jobID),
  setModel: (payload: unknown) => invoke('oc:sessionModel', payload),
  setAgent: (payload: unknown) => invoke('oc:sessionAgent', payload),
  abort: (sessionID: string) => invoke('oc:sessionAbort', sessionID),
  sessionStatus: (sessionID: string) => invoke('oc:sessionStatus', sessionID),
  deleteSession: (sessionID: string) => invoke('oc:sessionDelete', sessionID),
  renameSession: (payload: { sessionID: string; title: string }) =>
    invoke('oc:sessionRename', payload),
  compactSession: (sessionID: string) => invoke('oc:sessionCompact', sessionID),
 sessionExport: (sessionID: string) => invoke('oc:sessionExport', sessionID),
 sessionImport: (payload: { info: unknown; messages: unknown[] }) =>
 invoke('oc:sessionImport', payload),
  studio: {
    load: () => invoke('studio:load'),
    save: (sessions: unknown) => invoke('studio:save', sessions)
  },
  pickDirectory: () => invoke('oc:pickDirectory'),
  exportMarkdown: (payload: { title?: string; markdown: string }) =>
    invoke('oc:exportMarkdown', payload),
  openExternal: (url: string) => invoke('oc:openExternal', url),
  presence: {
    update: (state: PresenceState) => ipcRenderer.send('presence:update', state)
  },
  jb: {
    state: () => invoke('jb:state'),
    config: (patch: unknown) => invoke('jb:config', patch),
    validate: () => invoke('jb:validate'),
    sync: () => invoke('jb:sync'),
    addLocal: (input: unknown) => invoke('jb:addLocal', input),
    removeLocal: (id: string) => invoke('jb:removeLocal', id),
    setActive: (id: string | null) => invoke('jb:setActive', id),
    content: (id: string) => invoke('jb:content', id),
    compose: (input: { sessionID: string; text: string; already?: boolean }) =>
      invoke('jb:compose', input),
    forgetSession: (sessionID: string) => invoke('jb:forgetSession', sessionID)
  },
  win: {
    minimize: () => ipcRenderer.send('win:minimize'),
    toggleMaximize: () => ipcRenderer.send('win:toggle-maximize'),
    close: () => ipcRenderer.send('win:close'),
    newWindow: () => ipcRenderer.send('win:new-window'),
    isMaximized: () => invoke<boolean>('win:is-maximized'),
    onMaximized: (cb: (value: boolean) => void) => {
      const listener = (_e: unknown, value: boolean): void => cb(value)
      ipcRenderer.on('win:maximized', listener as AnyFn)
      return () => {
        ipcRenderer.removeListener('win:maximized', listener as AnyFn)
      }
    }
  },
  onEvent: (cb: (event: unknown) => void) => {
    const listener = (_e: unknown, event: unknown): void => cb(event)
    ipcRenderer.on('oc:event', listener as AnyFn)
    return () => {
      ipcRenderer.removeListener('oc:event', listener as AnyFn)
    }
  }
}

contextBridge.exposeInMainWorld('oc', api)

export type OcApi = typeof api
