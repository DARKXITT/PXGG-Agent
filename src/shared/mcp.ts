export type McpStatus = 'connected' | 'pending' | 'failed' | 'disabled'

export interface McpServerInfo {
  /** Nome único usado pelo motor e pelas ferramentas (sem espaços). */
  id: string
  name: string
  transport: 'local' | 'remote'
  /** Comando completo de um servidor local (stdio). */
  command: string[]
  /** URL de um servidor remoto (HTTP/SSE). */
  url: string
  /** Headers do servidor remoto, por exemplo um token de autorização. */
  headers: Record<string, string>
  /** Variáveis de ambiente do servidor local. */
  env: Record<string, string>
  enabled: boolean
  /** Criado e atualizado pela app e protegido contra edição. */
  builtin: boolean
  updatedAt: number
}

export interface McpServerState extends McpServerInfo {
  status: McpStatus
  error: string | null
}

export interface McpCatalogEntry {
  id: string
  name: string
  category: string
  summary: string
  detail: string
  transport: 'local' | 'remote'
  command?: string[]
  url?: string
  /** Variáveis que o utilizador pode preencher (tokens, chaves). */
  env?: string[]
  install?: string
  docs?: string
}

export const MCP_ROBLOX_ID = 'roblox-studio'
export const MCP_ROBLOX_COMMAND = [
  'npx',
  '-y',
  '@chrrxs/robloxstudio-mcp@latest',
  '--auto-install-plugin'
]
const MCP_ROBLOX_INSPECTOR_COMMAND = [
  'npx',
  '-y',
  '@chrrxs/robloxstudio-mcp-inspector@latest',
  '--auto-install-plugin'
]

export const MCP_CATALOG: McpCatalogEntry[] = [
  {
    id: MCP_ROBLOX_ID,
    name: 'Roblox Studio',
    category: 'Criar jogos',
    summary: 'Lê e edita o teu place, corre Luau em servidor e cliente, faz playtests e tira capturas.',
    detail:
      'Liga o agente ao Roblox Studio: scripts, instâncias, playtests com vários clientes, logs, perfis de desempenho e assets da Creator Store. Também instala o plugin do Studio; reinicia o Studio depois de instalar. Requer Node.js e Roblox Studio.',
    transport: 'local',
    command: [...MCP_ROBLOX_COMMAND],
    install: 'npm install -g @chrrxs/robloxstudio-mcp',
    docs: 'https://github.com/chrrxs/robloxstudio-mcp'
  },
  {
    id: 'roblox-studio-inspector',
    name: 'Roblox Studio (só leitura)',
    category: 'Criar jogos',
    summary: 'Inspeciona o place sem alterar o DataModel nem os scripts.',
    detail:
      'Versão de leitura do MCP do Roblox Studio: consulta instâncias, scripts, logs e seleção, mas não escreve no jogo. Usa uma ou outra versão, não as duas ao mesmo tempo.',
    transport: 'local',
    command: [...MCP_ROBLOX_INSPECTOR_COMMAND],
    install: 'npm install -g @chrrxs/robloxstudio-mcp-inspector',
    docs: 'https://github.com/chrrxs/robloxstudio-mcp'
  },
  {
    id: 'memory',
    name: 'Memória',
    category: 'Utilidades',
    summary: 'Guarda notas e factos entre conversas num grafo de conhecimento.',
    detail:
      'Servidor oficial de referência do MCP para memória persistente entre sessões.',
    transport: 'local',
    command: ['npx', '-y', '@modelcontextprotocol/server-memory@latest'],
    docs: 'https://github.com/modelcontextprotocol/servers'
  },
  {
    id: 'github',
    name: 'GitHub',
    category: 'Utilidades',
    summary: 'Issues, pull requests e código dos teus repositórios.',
    detail:
      'Servidor oficial do GitHub. Cria um token em github.com/settings/tokens com os escopos que quiseres dar ao agente.',
    transport: 'local',
    command: ['npx', '-y', '@modelcontextprotocol/server-github@latest'],
    env: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
    docs: 'https://github.com/modelcontextprotocol/servers'
  },
  {
    id: 'brave-search',
    name: 'Brave Search',
    category: 'Utilidades',
    summary: 'Pesquisa na web e pesquisa local com resultados estruturados.',
    detail:
      'Servidor oficial de referência do MCP. Pede uma chave gratuita em api.search.brave.com.',
    transport: 'local',
    command: ['npx', '-y', '@modelcontextprotocol/server-brave-search@latest'],
    env: ['BRAVE_API_KEY'],
    docs: 'https://github.com/modelcontextprotocol/servers'
  },
  {
    id: 'context7',
    name: 'Context7',
    category: 'Utilidades',
    summary: 'Documentação atualizada de bibliotecas, diretamente na conversa.',
    detail: 'Servidor remoto da Upstash com documentação de pacotes e frameworks.',
    transport: 'remote',
    url: 'https://mcp.context7.com/mcp',
    docs: 'https://github.com/upstash/context7'
  }
]

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => text(item, 400)).filter(Boolean)
}

export function mcpSlug(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

/** Mostra o comando de forma que splitCommandLine o volte a dividir igual. */
export function commandToLine(command: string[]): string {
  return command
    .map((arg) => {
      if (!/[\s"']/.test(arg)) return arg
      if (!arg.includes('"')) return `"${arg}"`
      if (!arg.includes("'")) return `'${arg}'`
      return `"${arg.replace(/"/g, '')}"`
    })
    .join(' ')
}

export function splitCommandLine(value: string): string[] {
  const out: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (const char of value) {
    if (quote) {
      if (char === quote) quote = null
      else current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
      if (current) out.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current) out.push(current)
  return out
}

function pairMap(value: unknown, maxItems: number): Record<string, string> {
  const out: Record<string, string> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out
  let count = 0
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (count >= maxItems) break
    const cleanKey = text(key, 80)
    if (!cleanKey) continue
    const cleanValue = typeof entry === 'string' ? entry.trim() : ''
    if (!cleanValue) continue
    out[cleanKey] = cleanValue.slice(0, 2000)
    count += 1
  }
  return out
}

export function normalizeMcpServer(input: unknown, fallbackId = ''): McpServerInfo {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const url = text(raw.url, 800)
  const command = stringList(raw.command)
  const transport: McpServerInfo['transport'] =
    raw.transport === 'remote' || (!command.length && url) ? 'remote' : 'local'
  const id = mcpSlug(raw.id) || mcpSlug(fallbackId) || mcpSlug(raw.name)
  return {
    id,
    name: text(raw.name, 60) || id,
    transport,
    command: transport === 'local' ? command : [],
    url: transport === 'remote' ? url : '',
    headers: transport === 'remote' ? pairMap(raw.headers, 20) : {},
    env: transport === 'local' ? pairMap(raw.env, 40) : {},
    enabled: raw.enabled !== false,
    builtin: raw.builtin === true,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0
  }
}

export function validateMcpServer(server: McpServerInfo): string | null {
  if (!server.id) return 'Dá um nome ao servidor (letras, números e hífenes).'
  if (server.transport === 'local') {
    if (!server.command.length) return 'Escreve o comando que arranca o servidor, por exemplo: npx -y pacote-mcp'
    return null
  }
  let parsed: URL
  try {
    parsed = new URL(server.url)
  } catch {
    return 'O URL do servidor não é válido. Usa algo como https://exemplo.com/mcp'
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return 'O URL do servidor tem de usar http:// ou https://.'
  }
  return null
}

export function mcpCatalogEntry(id: string): McpCatalogEntry | undefined {
  return MCP_CATALOG.find((entry) => entry.id === id)
}

export const MCP_BROWSER_ID = 'pxgg-browser'
export const MCP_VISION_ID = 'pxgg-vision'

/**
 * Servidores que a app instala e mantém sempre: navegador (Playwright, para
 * abrir e testar páginas) e visão (para o agente "ver" os screenshots).
 * Não são editáveis; só se podem ativar ou desativar.
 */
export function mcpBuiltinServers(paths: {
  nodePath: string
  visionScript: string
  outputDir: string
}): McpServerInfo[] {
  return [
    normalizeMcpServer({
      id: MCP_BROWSER_ID,
      name: 'Navegador',
      transport: 'local',
      // msedge vem instalado no Windows; headless para não abrir janelas ao agente.
      // "omit" evita mandar a imagem ao modelo de texto: o caminho do ficheiro
      // fica na resposta e o servidor de visão trata da leitura.
      command: [
        'npx',
        '-y',
        '@playwright/mcp@latest',
        '--browser',
        'msedge',
        '--headless',
        '--image-responses',
        'omit',
        '--output-dir',
        paths.outputDir
      ],
      enabled: true,
      builtin: true
    }),
    normalizeMcpServer({
      id: MCP_VISION_ID,
      name: 'Visão',
      transport: 'local',
      command: [paths.nodePath, paths.visionScript],
      env: { ELECTRON_RUN_AS_NODE: '1', PXGG_BROWSER_DIR: paths.outputDir },
      enabled: true,
      builtin: true
    })
  ]
}

export function mcpServerFromCatalog(entry: McpCatalogEntry, env: Record<string, string> = {}): McpServerInfo {
  return normalizeMcpServer({
    id: entry.id,
    name: entry.name,
    transport: entry.transport,
    command: entry.command ?? [],
    url: entry.url ?? '',
    env,
    enabled: true,
    updatedAt: Date.now()
  })
}

/** Formato que o motor (OpenCode 4.3) lê em opencode.json > mcp.servers. */
export type EngineMcpEntry = Record<string, unknown>

export function toEngineMcpEntry(server: McpServerInfo): EngineMcpEntry {
  const entry: EngineMcpEntry = { type: server.transport, enabled: server.enabled }
  if (server.transport === 'local') {
    entry.command = [...server.command]
    if (Object.keys(server.env).length) entry.environment = { ...server.env }
    return entry
  }
  entry.url = server.url
  if (Object.keys(server.headers).length) entry.headers = { ...server.headers }
  return entry
}

/**
 * Junta os servidores ativos do PXGG com os que já existiam no ficheiro de
 * configuração. Os do PXGG ficam sempre por cima; o resto (servidores do
 * Gambiarra, por exemplo) é preservado. Servidores desligados são removidos
 * para o motor não os arrancar.
 */
export function mergeEngineMcpServers(
  current: unknown,
  servers: McpServerInfo[],
  managedIds: string[] = []
): Record<string, EngineMcpEntry> {
  const base =
    current && typeof current === 'object' && !Array.isArray(current)
      ? { ...(current as Record<string, EngineMcpEntry>) }
      : {}
  // IDs que a app já geriu, mesmo que o servidor tenha sido removido. Sem
  // isto, remover um servidor deixava a entrada antiga no ficheiro do motor e
  // as ferramentas continuavam disponíveis.
  for (const id of managedIds) delete base[id]
  for (const server of servers) {
    // O motor 4.3 ignora "enabled: false" e liga o servidor na mesma. Para
    // desligar de verdade, a entrada tem de sair do ficheiro; o estado
    // desligado fica guardado no mcp.json do PXGG.
    delete base[server.id]
    if (server.enabled) base[server.id] = toEngineMcpEntry(server)
  }
  return base
}

export function mcpStatusFromEngine(value: unknown): { status: McpStatus; error: string | null } {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const status = typeof raw.status === 'string' ? raw.status : ''
  const error = typeof raw.error === 'string' ? raw.error.slice(0, 300) : null
  if (status === 'connected') return { status: 'connected', error: null }
  if (status === 'pending') return { status: 'pending', error }
  if (status === 'disabled') return { status: 'disabled', error }
  if (status === 'failed') return { status: 'failed', error: error ?? 'O motor não conseguiu ligar a este servidor.' }
  return { status: 'pending', error }
}

export const MCP_ROBLOX_HINT =
  'Reinicia o Roblox Studio depois de ligar o servidor e confirma que o plugin Roblox Studio MCP mostra «Connected».'