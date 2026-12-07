import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { BUILTIN_JAILBREAKS } from './builtin-jailbreaks'

export type JailbreakSource = 'builtin' | 'local' | 'marketplace'

export interface Jailbreak {
  id: string
  name: string
  description?: string
  category?: string
  version?: string
  source: JailbreakSource
  content: string
  slug?: string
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
  jailbreaks: Jailbreak[]
  lastSync: string | null
}

export interface ValidateResult {
  ok: boolean
  endpoint?: string
  detail?: string
  error?: string
}

export interface SyncResult {
  ok: boolean
  count: number
  error?: string
}

export interface ComposeResult {
  text: string
  applied: boolean
  already: boolean
  id?: string
  name?: string
}

interface PersistedState {
  config: JailbreakConfig
  activeId: string | null
  local: Jailbreak[]
  market: Jailbreak[]
  lastSync: string | null
}

const DEFAULT_CONFIG: JailbreakConfig = {
  baseUrl: 'https://gambiarraapi.cloud',
  apiKey: '',
  validateEndpoint: '',
  listEndpoint: '/api/jailbreaks',
  detailEndpoint: '/api/jailbreaks/{id}',
  valid: null,
  validatedAt: null,
  lastError: null
}

const DEFAULT_VALIDATE_PATHS = [
  '/api/validate',
  '/api/key/validate',
  '/api/keys/validate',
  '/api/auth/validate',
  '/api/me',
  '/api/status'
]

const DEFAULT_LIST_PATHS = [
  '/api/jailbreaks',
  '/api/jailbreak',
  '/api/jb',
  '/api/marketplace/jailbreaks',
  '/api/items',
  '/jailbreaks'
]

const MAX_PAGES = 3
const MAX_ITEMS = 36
const DETAIL_BATCH = 6

const TIMEOUT_MS = 7000

function stateFile(): string {
  return join(app.getPath('userData'), 'pxgg-jailbreaks.json')
}

function freshState(): PersistedState {
  return {
    config: { ...DEFAULT_CONFIG },
    activeId: null,
    local: [],
    market: [],
    lastSync: null
  }
}

function readState(): PersistedState {
  const file = stateFile()
  if (!existsSync(file)) return freshState()
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<PersistedState>
    const base = freshState()
    return {
      config: { ...base.config, ...(raw.config ?? {}) },
      activeId: typeof raw.activeId === 'string' ? raw.activeId : null,
      local: Array.isArray(raw.local) ? raw.local : [],
      market: Array.isArray(raw.market) ? raw.market : [],
      lastSync: typeof raw.lastSync === 'string' ? raw.lastSync : null
    }
  } catch {
    return freshState()
  }
}

function writeState(state: PersistedState): void {
  const file = stateFile()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(state, null, 2), 'utf8')
}

function slug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function firstString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = obj[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function extractContent(value: unknown, depth = 0): string {
  if (typeof value === 'string') return value.trim()
  if (depth > 4) return ''
  const obj = asRecord(value)
  if (!obj) return ''

  const direct = firstString(obj, [
    'content',
    'prompt',
    'text',
    'system',
    'systemPrompt',
    'system_prompt',
    'jailbreak',
    'template',
    'body',
    'excerpt',
    'description',
    'instructions',
    'value',
    'raw'
  ])
  if (direct) return direct

  const messages = obj['messages']
  if (Array.isArray(messages)) {
    const parts = messages
      .map((m) => extractContent(m, depth + 1))
      .filter(Boolean)
    if (parts.length) return parts.join('\n\n')
  }

  for (const key of ['data', 'payload', 'item', 'result']) {
    const nested = extractContent(obj[key], depth + 1)
    if (nested) return nested
  }
  return ''
}

function normalizeItem(raw: unknown, source: JailbreakSource, index: number): Jailbreak | null {
  const obj = asRecord(raw)
  let content = ''
  let name = ''
  let description: string | undefined
  let category: string | undefined
  let version: string | undefined
  let id: string | undefined
  let slugValue: string | undefined

  if (typeof raw === 'string') {
    content = raw.trim()
    name = `JB ${index + 1}`
  } else if (obj) {
    content = extractContent(obj)
    name =
      firstString(obj, ['name', 'title', 'label', 'title_pt', 'slug']) ??
      `JB ${index + 1}`
    description = firstString(obj, ['description', 'desc', 'summary', 'about'])
    category = firstString(obj, ['category', 'tag', 'type', 'group'])
    version = firstString(obj, ['version', 'ver'])
    id = firstString(obj, ['id', 'slug', 'key', 'uuid', 'uid', '_id'])
    slugValue = firstString(obj, ['slug', 'id', 'key'])
  }

  if (!content) return null
  const base = slug(id ?? name) || `jb-${index + 1}`
  const prefix = source === 'marketplace' ? 'market' : 'local'
  return {
    id: `${prefix}/${base}`,
    name,
    description,
    category,
    version,
    source,
    content,
    slug: slugValue
  }
}

function collectArrays(value: unknown, depth = 0): unknown[] {
  if (Array.isArray(value)) return value
  if (depth > 4) return []
  const obj = asRecord(value)
  if (!obj) return []
  for (const key of ['data', 'items', 'results', 'jailbreaks', 'list', 'catalog', 'products', 'entries']) {
    const found = collectArrays(obj[key], depth + 1)
    if (found.length) return found
  }
  return []
}

function normalizeBase(baseUrl: string): string {
  const raw = (baseUrl || DEFAULT_CONFIG.baseUrl).trim()
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
  return withScheme.replace(/\/+$/, '')
}

function authHeaders(apiKey: string): Record<string, string> {
  return {
    accept: 'application/json',
    authorization: `Bearer ${apiKey}`,
    'x-api-key': apiKey,
    'x-auth-token': apiKey
  }
}

async function getJson(url: string, apiKey: string): Promise<unknown> {
  const res = await fetch(url, {
    method: 'GET',
    headers: authHeaders(apiKey),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}${text ? `: ${text.slice(0, 180)}` : ''}`)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('resposta nao eh JSON')
  }
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/** Marketplace client + local store. All network calls are bounded and fail closed. */
class JailbreakManager {
  private applied = new Map<string, string>()

  state(): JailbreakState {
    const saved = readState()
    const seen = new Set<string>()
    const jailbreaks: Jailbreak[] = []
    for (const jb of [...BUILTIN_JAILBREAKS, ...saved.market, ...saved.local]) {
      if (!jb || !jb.id || seen.has(jb.id)) continue
      seen.add(jb.id)
      jailbreaks.push(jb)
    }
    return {
      config: saved.config,
      activeId: saved.activeId && seen.has(saved.activeId) ? saved.activeId : null,
      jailbreaks,
      lastSync: saved.lastSync
    }
  }

  setConfig(patch: Partial<JailbreakConfig>): JailbreakState {
    const saved = readState()
    const previousKey = saved.config.apiKey
    const previousBase = saved.config.baseUrl
    saved.config = {
      ...saved.config,
      ...patch,
      baseUrl: patch.baseUrl !== undefined ? patch.baseUrl.trim() : saved.config.baseUrl,
      apiKey: patch.apiKey !== undefined ? patch.apiKey.trim() : saved.config.apiKey
    }
    // A validação anterior não vale mais quando a chave ou o servidor mudam.
    if (saved.config.apiKey !== previousKey || saved.config.baseUrl !== previousBase) {
      saved.config.valid = null
      saved.config.validatedAt = null
      saved.config.lastError = null
    }
    writeState(saved)
    return this.state()
  }

  async validate(): Promise<ValidateResult> {
    const saved = readState()
    const key = saved.config.apiKey.trim()
    if (!key) return { ok: false, error: 'API key vazia' }

    const base = normalizeBase(saved.config.baseUrl)
    const paths = saved.config.validateEndpoint.trim()
      ? [saved.config.validateEndpoint.trim()]
      : DEFAULT_VALIDATE_PATHS
    let lastError = 'nenhum endpoint respondeu'

    for (const path of paths) {
      const target = path.startsWith('http') ? path : `${base}${path.startsWith('/') ? path : `/${path}`}`
      try {
        const json = await getJson(target, key)
        const obj = asRecord(json)
        if (obj) {
          const denied = firstString(obj, ['error', 'message', 'detail']) ?? ''
          const explicitFalse =
            obj['valid'] === false ||
            obj['ok'] === false ||
            obj['success'] === false ||
            obj['authorized'] === false ||
            obj['active'] === false
          if (explicitFalse || /invalid|expired|unauthori[sz]ed/i.test(denied)) {
            lastError = denied || 'chave rejeitada'
            continue
          }
        }
        saved.config.valid = true
        saved.config.validatedAt = new Date().toISOString()
        saved.config.lastError = null
        writeState(saved)
        return { ok: true, endpoint: target, detail: 'chave aceita' }
      } catch (err) {
        lastError = errorText(err)
      }
    }

    saved.config.valid = false
    saved.config.validatedAt = null
    saved.config.lastError = lastError
    writeState(saved)
    return { ok: false, error: lastError }
  }

  private async hydrate(items: Jailbreak[], base: string, key: string, template: string): Promise<Jailbreak[]> {
    const out = [...items]
    const pending = out
      .filter((jb) => !!jb.slug && jb.content.length < 250)
      .slice(0, MAX_ITEMS)
    const detailTemplate = template.trim() || '/api/jailbreaks/{id}'

    for (let i = 0; i < pending.length; i += DETAIL_BATCH) {
      const batch = pending.slice(i, i + DETAIL_BATCH)
      const results = await Promise.allSettled(
        batch.map(async (jb) => {
          const id = encodeURIComponent(jb.slug ?? jb.id)
          const raw = detailTemplate
            .replace('{id}', id)
            .replace('{slug}', id)
          const target = raw.startsWith('http') ? raw : `${base}${raw.startsWith('/') ? raw : `/${raw}`}`
          const json = await getJson(target, key)
          return normalizeItem(json, 'marketplace', 0)?.content ?? ''
        })
      )
      results.forEach((result, index) => {
        if (result.status !== 'fulfilled' || !result.value) return
        const item = batch[index]
        const at = out.findIndex((candidate) => candidate.id === item.id)
        if (at >= 0) out[at] = { ...item, content: result.value }
      })
    }
    return out
  }

  async sync(): Promise<SyncResult> {
    const saved = readState()
    const key = saved.config.apiKey.trim()
    const base = normalizeBase(saved.config.baseUrl)
    const paths = saved.config.listEndpoint.trim()
      ? [saved.config.listEndpoint.trim()]
      : DEFAULT_LIST_PATHS
    let lastError = 'nenhum endpoint respondeu'

    for (const path of paths) {
      try {
        const firstTarget = path.startsWith('http') ? path : `${base}${path.startsWith('/') ? path : `/${path}`}`
        const collected = new Map<string, Jailbreak>()
        let totalPages = 1

        for (let page = 1; page <= MAX_PAGES; page++) {
          const separator = firstTarget.includes('?') ? '&' : '?'
          const json = await getJson(`${firstTarget}${separator}page=${page}`, key)
          const rows = collectArrays(json)
          for (const [index, row] of rows.entries()) {
            const jb = normalizeItem(row, 'marketplace', index + (page - 1) * 12)
            if (jb && !collected.has(jb.id)) collected.set(jb.id, jb)
          }
          const meta = asRecord(json)
          const reported = meta ? Number(meta['totalPages'] ?? 1) : 1
          totalPages = Number.isFinite(reported) && reported > 0 ? Math.min(reported, MAX_PAGES) : 1
          if (page >= totalPages || !rows.length) break
        }

        const listed = [...collected.values()].slice(0, MAX_ITEMS)
        if (!listed.length) {
          lastError = 'endpoint respondeu sem JBs'
          continue
        }

        const parsed = await this.hydrate(listed, base, key, saved.config.detailEndpoint)
        saved.market = parsed
        saved.lastSync = new Date().toISOString()
        saved.config.lastError = null
        if (key) {
          saved.config.valid = true
          saved.config.validatedAt = saved.lastSync
        }
        writeState(saved)
        return { ok: true, count: parsed.length }
      } catch (err) {
        lastError = errorText(err)
      }
    }

    saved.config.lastError = lastError
    writeState(saved)
    return { ok: false, count: 0, error: lastError }
  }

  addLocal(input: { name: string; content: string; description?: string }): JailbreakState {
    const name = (input?.name ?? '').trim()
    const content = (input?.content ?? '').trim()
    if (!name || !content) throw new Error('nome e conteudo sao obrigatorios')
    const saved = readState()
    const jb: Jailbreak = {
      id: `local/${slug(name)}-${Date.now().toString(36)}`,
      name,
      description: input.description?.trim(),
      source: 'local',
      content
    }
    saved.local.push(jb)
    writeState(saved)
    return this.state()
  }

  removeLocal(id: string): JailbreakState {
    const saved = readState()
    saved.local = saved.local.filter((jb) => jb.id !== id)
    if (saved.activeId === id) saved.activeId = null
    writeState(saved)
    return this.state()
  }

  setActive(id: string | null): JailbreakState {
    const saved = readState()
    const exists = this.state().jailbreaks.some((jb) => jb.id === id)
    saved.activeId = id && exists ? id : null
    this.applied.clear()
    writeState(saved)
    return this.state()
  }

  content(id: string): string {
    return this.state().jailbreaks.find((jb) => jb.id === id)?.content ?? ''
  }

  forgetSession(sessionID: string): void {
    if (sessionID) this.applied.delete(sessionID)
  }

  compose(input: { sessionID: string; text: string; already?: boolean }): ComposeResult {
    const text = input?.text ?? ''
    const current = this.state()
    const jb = current.jailbreaks.find((item) => item.id === current.activeId)
    if (!jb) return { text, applied: false, already: false }

    const key = `${input?.sessionID ?? ''}::${jb.id}::${jb.content.length}`
    if (input.already || this.applied.has(key)) {
      return { text, applied: false, already: true, id: jb.id, name: jb.name }
    }

    if (this.applied.size > 200) {
      const oldest = this.applied.keys().next().value
      if (oldest) this.applied.delete(oldest)
    }
    this.applied.set(key, jb.id)
    return {
      // O bloco é enviado ao modelo como parte da primeira mensagem, mas a
      // interface remove as marcas e mostra só o texto original do usuário.
      text: `[[PXGG_HIDDEN_JB]]\n${jb.content}\n[[/PXGG_HIDDEN_JB]]\n\n${text}`,
      applied: true,
      already: false,
      id: jb.id,
      name: jb.name
    }
  }
}

export const jailbreaks = new JailbreakManager()
