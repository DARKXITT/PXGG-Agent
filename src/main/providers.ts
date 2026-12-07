import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { server } from './server'
import {
  clampProviderLimit,
  DEFAULT_PROVIDER_CONTEXT,
  DEFAULT_PROVIDER_OUTPUT,
  normalizeProviderModels,
  normalizeVisionModels,
  providerSlug,
  type CustomProvider,
  type CustomProviderInfo,
  type CustomProviderInput,
  type CustomProviderTestInput,
  type CustomProviderTestResult
} from '../shared/providers'

interface CredentialEntry {
  id: string
  integrationID: string
  active?: boolean
}

interface IntegrationEntry {
  id: string
}

const MANAGED_PREFIX = 'pxgg-'
const PACKAGE = '@opencode/ai/providers/openai-compatible'

function storeFile(): string {
  return join(app.getPath('userData'), 'providers.json')
}

function configFile(root: string): string {
  return join(root, 'config', 'opencode', 'opencode.json')
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function cleanName(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 60) : ''
}

function cleanBaseURL(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) throw new Error('Indica o Base URL do provedor.')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('O Base URL não é válido. Usa algo como https://api.exemplo.com/v1.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('O Base URL tem de usar http:// ou https://.')
  }
  if (!url.hostname) throw new Error('O Base URL não tem um domínio válido.')
  const trimmed = raw.replace(/\/+$/, '')
  return trimmed || raw
}

function sanitizeProvider(raw: unknown): CustomProvider | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const name = cleanName(value.name)
  if (!name) return null
  let baseURL: string
  try {
    baseURL = cleanBaseURL(value.baseURL)
  } catch {
    return null
  }
  const models = normalizeProviderModels(value.models)
  if (!models.length) return null
  const visionModels = normalizeVisionModels(value.visionModels, models)
  const id =
    typeof value.id === 'string' && value.id.startsWith(MANAGED_PREFIX)
      ? value.id.slice(0, 64)
      : `${MANAGED_PREFIX}${providerSlug(name)}`
  const context = clampProviderLimit(value.context, DEFAULT_PROVIDER_CONTEXT, 4096, 2_000_000)
  const output = Math.min(
    clampProviderLimit(value.output, DEFAULT_PROVIDER_OUTPUT, 1024, 262144),
    context
  )
  return { id, name, baseURL, models, visionModels, context, output }
}

function readStore(): CustomProvider[] {
  const file = storeFile()
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { providers?: unknown }).providers)
        ? (parsed as { providers: unknown[] }).providers
        : []
    const seen = new Set<string>()
    const providers: CustomProvider[] = []
    for (const item of list) {
      const provider = sanitizeProvider(item)
      if (!provider || seen.has(provider.id)) continue
      seen.add(provider.id)
      providers.push(provider)
    }
    return providers
  } catch {
    return []
  }
}

function writeStore(providers: CustomProvider[]): void {
  const file = storeFile()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify({ providers }, null, 2)}\n`, 'utf8')
}

function writeJsonAtomic(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.pxgg-tmp`
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  try {
    renameSync(temp, file)
  } catch {
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  }
}

function providerDefinition(provider: CustomProvider): Record<string, unknown> {
  const models: Record<string, unknown> = {}
  for (const modelID of provider.models) {
    const supportsImages = provider.visionModels.includes(modelID)
    models[modelID] = {
      name: modelID,
      capabilities: {
        tools: true,
        input: supportsImages ? ['text', 'image'] : ['text'],
        output: ['text']
      },
      limit: { context: provider.context, output: provider.output }
    }
  }
  return {
    name: provider.name,
    package: PACKAGE,
    settings: { baseURL: provider.baseURL },
    models
  }
}

/** Escreve os provedores geridos pelo PXGG no opencode.json, preservando o resto. */
export async function syncCustomProviders(): Promise<void> {
  const providers = readStore()
  const handle = await server.ensure()
  const file = configFile(handle.xdgRoot)
  let config: Record<string, unknown> = {}
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        config = parsed as Record<string, unknown>
      }
    } catch (error) {
      console.error('[providers] opencode.json inválido; não foi alterado', String(error).slice(0, 200))
      throw new Error('O ficheiro de configuração do motor está inválido; não foi alterado.')
    }
  }
  const current =
    config.providers && typeof config.providers === 'object' && !Array.isArray(config.providers)
      ? { ...(config.providers as Record<string, unknown>) }
      : {}
  const wanted = new Set(providers.map((provider) => provider.id))
  for (const id of Object.keys(current)) {
    if (id.startsWith(MANAGED_PREFIX) && !wanted.has(id)) delete current[id]
  }
  for (const provider of providers) current[provider.id] = providerDefinition(provider)
  config.providers = current
  const serialized = `${JSON.stringify(config, null, 2)}\n`
  let previous = ''
  try {
    previous = existsSync(file) ? readFileSync(file, 'utf8') : ''
  } catch {
    previous = ''
  }
  if (previous === serialized) return
  writeJsonAtomic(file, config)
  // O motor observa o ficheiro e recarrega os providers; dá-lhe um instante
  // antes de a UI pedir o catálogo ou de ligarmos a credencial.
  await sleep(450)
}

async function listCredentials(): Promise<CredentialEntry[]> {
  try {
    const result = await server.request<{ data?: CredentialEntry[] }>('GET', '/api/credential')
    return Array.isArray(result?.data) ? result.data : []
  } catch {
    return []
  }
}

async function waitForIntegration(id: string): Promise<void> {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    try {
      const result = await server.request<{ data?: IntegrationEntry[] }>('GET', '/api/integration')
      if (Array.isArray(result?.data) && result.data.some((item) => item.id === id)) return
    } catch {
      /* o motor pode ainda estar a recarregar */
    }
    await sleep(250)
  }
}

async function deleteCredentials(integrationID: string, keepID?: string): Promise<void> {
  const credentials = (await listCredentials()).filter(
    (item) => item.integrationID === integrationID && item.id !== keepID
  )
  for (const credential of credentials) {
    try {
      await server.request('DELETE', `/api/credential/${encodeURIComponent(credential.id)}`)
    } catch (error) {
      console.warn('[providers] não foi possível remover credencial antiga', String(error).slice(0, 160))
    }
  }
}

async function replaceCredential(provider: CustomProvider, key: string): Promise<void> {
  await waitForIntegration(provider.id)
  // Cria primeiro a chave nova. Se o POST falhar, a chave antiga continua a funcionar.
  const created = await server.request<{ data?: CredentialEntry }>('POST', '/api/credential', {
    integrationID: provider.id,
    label: provider.name,
    value: { type: 'key', key },
    activate: true
  })
  const newID = created?.data?.id
  if (newID) await deleteCredentials(provider.id, newID)
}

export async function listCustomProviders(): Promise<CustomProviderInfo[]> {
  const providers = readStore()
  const credentials = server.current ? await listCredentials() : []
  return providers.map((provider) => ({
    ...provider,
    hasKey: credentials.some((item) => item.integrationID === provider.id && item.active)
  }))
}

export async function saveCustomProvider(input: CustomProviderInput): Promise<CustomProviderInfo[]> {
  if (!input || typeof input !== 'object') throw new Error('Dados do provedor inválidos.')
  const name = cleanName(input.name)
  if (!name) throw new Error('Dá um nome ao provedor.')
  const baseURL = cleanBaseURL(input.baseURL)
  const models = normalizeProviderModels(input.models)
  if (!models.length) throw new Error('Indica pelo menos um modelo.')
  const existing = readStore()
  const requestedID = typeof input.id === 'string' ? input.id.trim() : ''
  let id = requestedID
  if (id) {
    if (!id.startsWith(MANAGED_PREFIX) || !existing.some((provider) => provider.id === id)) {
      throw new Error('Provedor não encontrado. Recarrega as Definições.')
    }
  } else {
    const base = `${MANAGED_PREFIX}${providerSlug(name)}`
    id = base
    let suffix = 2
    while (existing.some((provider) => provider.id === id)) {
      id = `${base}-${suffix}`
      suffix += 1
    }
  }
  if (id.length > 64) id = id.slice(0, 64)
  const context = clampProviderLimit(input.context, DEFAULT_PROVIDER_CONTEXT, 4096, 2_000_000)
  const output = Math.min(
    clampProviderLimit(input.output, DEFAULT_PROVIDER_OUTPUT, 1024, 262144),
    context
  )
  const visionModels = normalizeVisionModels(input.visionModels, models)
  const provider: CustomProvider = { id, name, baseURL, models, visionModels, context, output }
  const next = existing.some((item) => item.id === id)
    ? existing.map((item) => (item.id === id ? provider : item))
    : [...existing, provider]
  writeStore(next)
  await syncCustomProviders()
  const key = typeof input.key === 'string' ? input.key.trim() : ''
  if (key) await replaceCredential(provider, key)
  return listCustomProviders()
}

export async function removeCustomProvider(id: string): Promise<CustomProviderInfo[]> {
  if (typeof id !== 'string' || !id.startsWith(MANAGED_PREFIX)) {
    throw new Error('Provedor inválido.')
  }
  const existing = readStore()
  if (!existing.some((provider) => provider.id === id)) {
    throw new Error('Provedor não encontrado.')
  }
  writeStore(existing.filter((provider) => provider.id !== id))
  await syncCustomProviders()
  await deleteCredentials(id)
  return listCustomProviders()
}

export async function removeCustomProviderKey(id: string): Promise<CustomProviderInfo[]> {
  if (typeof id !== 'string' || !id.startsWith(MANAGED_PREFIX)) {
    throw new Error('Provedor inválido.')
  }
  if (!readStore().some((provider) => provider.id === id)) {
    throw new Error('Provedor não encontrado.')
  }
  await deleteCredentials(id)
  return listCustomProviders()
}

/**
 * Testa a ligação a um endpoint OpenAI-compatible. A chave nunca é guardada
 * nesta operação; serve apenas para este pedido.
 */
export async function testCustomProvider(input: CustomProviderTestInput): Promise<CustomProviderTestResult> {
  if (!input || typeof input !== 'object') throw new Error('Dados do provedor inválidos.')
  const baseURL = cleanBaseURL(input.baseURL)
  const key = typeof input.key === 'string' ? input.key.trim() : ''
  const endpoint = /\/models\/?$/i.test(baseURL) ? baseURL : `${baseURL}/models`
  const started = Date.now()
  try {
    const res = await fetch(endpoint, {
      headers: {
        accept: 'application/json',
        ...(key ? { authorization: `Bearer ${key}` } : {})
      },
      signal: AbortSignal.timeout(15000)
    })
    const raw = (await res.text()).slice(0, 100000)
    const latencyMs = Date.now() - started
    if (!res.ok) {
      const detail = raw.replace(/\s+/g, ' ').trim().slice(0, 220)
      return {
        ok: false,
        message: `O provedor respondeu HTTP ${res.status}${detail ? ` · ${detail}` : ''}`,
        models: [],
        latencyMs,
        insecure: baseURL.startsWith('http://')
      }
    }
    let parsed: unknown = null
    try {
      parsed = JSON.parse(raw)
    } catch {
      return {
        ok: false,
        message: 'O endpoint /models não devolveu JSON.',
        models: [],
        latencyMs,
        insecure: baseURL.startsWith('http://')
      }
    }
    const rows = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { data?: unknown }).data)
        ? (parsed as { data: unknown[] }).data
        : []
    const models: string[] = []
    const seen = new Set<string>()
    for (const row of rows) {
      const value = typeof row === 'string' ? row : row && typeof row === 'object' ? (row as { id?: unknown }).id : ''
      if (typeof value !== 'string') continue
      const id = value.trim().slice(0, 200)
      if (!id || seen.has(id)) continue
      seen.add(id)
      models.push(id)
      if (models.length >= 200) break
    }
    return {
      ok: true,
      message: models.length
        ? `Ligação OK · ${models.length} modelos em ${latencyMs} ms`
        : `Ligação OK (${latencyMs} ms), mas /models não devolveu modelos.`,
      models,
      latencyMs,
      insecure: baseURL.startsWith('http://')
    }
  } catch (error) {
    return {
      ok: false,
      message: `Não foi possível contactar o provedor: ${String(error).slice(0, 220)}`,
      models: [],
      insecure: baseURL.startsWith('http://')
    }
  }
}