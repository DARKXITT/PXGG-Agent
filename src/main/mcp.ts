import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { server } from './server'
import { appendRotatingLog } from './logFile'
import {
  mcpBuiltinServers,
  mergeEngineMcpServers,
  mcpCatalogEntry,
  mcpServerFromCatalog,
  mcpStatusFromEngine,
  normalizeMcpServer,
  validateMcpServer,
  type McpServerInfo,
  type McpServerState
} from '../shared/mcp'

function storeFile(): string {
  return join(app.getPath('userData'), 'mcp.json')
}

function configFile(root: string): string {
  return join(root, 'config', 'opencode', 'opencode.json')
}

function writeJsonAtomic(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true })
  const serialized = `${JSON.stringify(value, null, 2)}\n`
  const temp = `${file}.pxgg-tmp`
  writeFileSync(temp, serialized, 'utf8')
  try {
    renameSync(temp, file)
  } catch {
    writeFileSync(file, serialized, 'utf8')
  }
}

interface McpStore {
  servers: McpServerInfo[]
  /** Todos os IDs que a app já geriu, incluindo servidores removidos. */
  knownIds: string[]
}

/** Caminhos dos servidores embutidos (funciona em dev e na app empacotada). */
function builtinPaths(): { nodePath: string; visionScript: string; outputDir: string } {
  const file = 'pxgg-vision-mcp.mjs'
  const candidates = [
    join(process.resourcesPath, 'resources', file),
    join(app.getAppPath(), 'resources', file)
  ]
  return {
    // O próprio executável da app corre o script como Node (ELECTRON_RUN_AS_NODE).
    nodePath: process.execPath,
    visionScript: candidates.find((candidate) => existsSync(candidate)) ?? candidates[1],
    outputDir: join(app.getPath('userData'), 'browser-output')
  }
}

/**
 * Junta os servidores embutidos à lista guardada. A definição (comando, caminhos)
 * vem sempre do código; só o estado ativo fica com a escolha do utilizador.
 */
function withBuiltinServers(store: McpStore): McpStore {
  const builtins = mcpBuiltinServers(builtinPaths())
  const servers = [...store.servers]
  for (const definition of builtins) {
    const index = servers.findIndex((item) => item.id === definition.id)
    const current = index >= 0 ? servers[index] : undefined
    const merged = { ...definition, enabled: current?.enabled ?? true, updatedAt: current?.updatedAt ?? Date.now() }
    if (index >= 0) servers[index] = merged
    else servers.push(merged)
  }
  return { servers, knownIds: store.knownIds }
}

function readStore(): McpStore {
  return withBuiltinServers(readStoreFile())
}

function readStoreFile(): McpStore {
  const file = storeFile()
  if (!existsSync(file)) return { servers: [], knownIds: [] }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      servers?: unknown
      knownIds?: unknown
    }
    const servers = Array.isArray(parsed?.servers)
      ? parsed.servers
          .map((entry) => normalizeMcpServer(entry))
          .filter((entry) => Boolean(entry.id))
      : []
    const knownIds = Array.isArray(parsed?.knownIds)
      ? parsed.knownIds
          .map((entry) => normalizeMcpServer({ id: entry }).id)
          .filter(Boolean)
      : []
    return { servers, knownIds: [...new Set([...knownIds, ...servers.map((entry) => entry.id)])] }
  } catch (error) {
    appendRotatingLog('pxgg-app.log', `[mcp] store inválido: ${String(error).slice(0, 200)}`)
    return { servers: [], knownIds: [] }
  }
}

function writeStore(store: McpStore): void {
  writeJsonAtomic(storeFile(), {
    servers: store.servers,
    knownIds: [...new Set(store.knownIds)]
  })
}

/** Ficheiro do motor, sem o tocar: devolve {} quando não existe. */
function readEngineConfig(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {}
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('O ficheiro de configuração do motor está inválido; não foi alterado.')
  }
  return parsed as Record<string, unknown>
}

/**
 * Escreve os servidores MCP geridos pelo PXGG no opencode.json do motor,
 * preservando tudo o resto (provedores, servidores do Gambiarra, etc.). O
 * motor observa o ficheiro e liga/desliga os servidores sem reiniciar.
 */
export async function syncMcpServers(): Promise<void> {
  const handle = await server.ensure()
  const file = configFile(handle.xdgRoot)
  const config = readEngineConfig(file)
  const current =
    config.mcp && typeof config.mcp === 'object' && !Array.isArray(config.mcp)
      ? { ...(config.mcp as Record<string, unknown>) }
      : {}
  const store = readStore()
  config.mcp = {
    ...current,
    servers: mergeEngineMcpServers(current.servers, store.servers, store.knownIds)
  }
  const serialized = `${JSON.stringify(config, null, 2)}\n`
  const previous = existsSync(file) ? readFileSync(file, 'utf8') : ''
  if (previous === serialized) return
  writeJsonAtomic(file, config)
  // O motor recarrega o ficheiro sozinho; damos-lhe um instante antes de a UI
  // pedir os estados.
  await new Promise((resolve) => setTimeout(resolve, 500))
}

async function engineStates(directory?: string): Promise<Map<string, { status: string; error: string | null }>> {
  const out = new Map<string, { status: string; error: string | null }>()
  try {
    const result = await server.request<{ data?: { name?: string; status?: unknown }[] }>(
      'GET',
      `/api/mcp${directory ? `?directory=${encodeURIComponent(directory)}` : ''}`
    )
    for (const item of Array.isArray(result?.data) ? result.data : []) {
      if (!item?.name) continue
      out.set(item.name, mcpStatusFromEngine(item.status))
    }
  } catch (error) {
    appendRotatingLog('pxgg-app.log', `[mcp] estado indisponível: ${String(error).slice(0, 200)}`)
  }
  return out
}

export async function listMcpServers(directory?: string): Promise<McpServerState[]> {
  const { servers } = readStore()
  const states = await engineStates(directory)
  return servers.map((entry) => {
    const state = states.get(entry.id)
    return {
      ...entry,
      status: !entry.enabled ? 'disabled' : (state?.status as McpServerState['status']) ?? 'pending',
      error: entry.enabled ? (state?.error ?? null) : null
    }
  })
}

function upsert(servers: McpServerInfo[], server: McpServerInfo): McpServerInfo[] {
  const index = servers.findIndex((item) => item.id === server.id)
  if (index >= 0) servers[index] = server
  else servers.push(server)
  return servers
}

export async function saveMcpServer(input: unknown): Promise<McpServerState[]> {
  const store = readStore()
  const server = normalizeMcpServer(input)
  if (!server.id) throw new Error('Dá um nome ao servidor (letras, números e hífenes).')
  if (store.servers.some((item) => item.id === server.id && item.builtin)) {
    throw new Error('Este servidor é embutido: pode ser ativado ou desativado, mas não editado.')
  }
  const problem = validateMcpServer(server)
  if (problem) throw new Error(problem)
  server.updatedAt = Date.now()
  server.builtin = false
  writeStore({
    servers: upsert(store.servers, server),
    knownIds: [...store.knownIds, server.id]
  })
  await syncMcpServers()
  return listMcpServers()
}

export async function removeMcpServer(id: string): Promise<McpServerState[]> {
  const clean = normalizeMcpServer({ id }).id
  const store = readStore()
  if (store.servers.some((item) => item.id === clean && item.builtin)) {
    throw new Error('Este servidor é embutido e não pode ser removido; desativa-o se não o quiseres usar.')
  }
  writeStore({
    servers: store.servers.filter((item) => item.id !== clean),
    knownIds: [...store.knownIds, clean]
  })
  await syncMcpServers()
  return listMcpServers()
}

export async function toggleMcpServer(id: string, enabled: boolean): Promise<McpServerState[]> {
  const clean = normalizeMcpServer({ id }).id
  const store = readStore()
  writeStore({
    servers: store.servers.map((item) =>
      item.id === clean ? { ...item, enabled, updatedAt: Date.now() } : item
    ),
    knownIds: [...store.knownIds, clean]
  })
  await syncMcpServers()
  return listMcpServers()
}

export async function installMcpCatalogEntry(
  id: string,
  env: Record<string, string> = {}
): Promise<McpServerState[]> {
  const entry = mcpCatalogEntry(id)
  if (!entry) throw new Error('Servidor desconhecido.')
  const store = readStore()
  const server = mcpServerFromCatalog(entry, env)
  writeStore({
    servers: upsert(store.servers, server),
    knownIds: [...store.knownIds, server.id]
  })
  await syncMcpServers()
  return listMcpServers()
}
