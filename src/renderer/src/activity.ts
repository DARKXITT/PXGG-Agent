import type { ToolCategory, ToolChip } from './types'

const LABELS: Record<ToolCategory, string> = {
  read: 'Lendo',
  write: 'Editando',
  exec: 'Executando',
  search: 'Buscando',
  web: 'Consultando',
  task: 'Organizando',
  tool: 'Usando ferramenta'
}

function first(...vals: unknown[]): string | undefined {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v
  }
  return undefined
}

function categorize(name: string): ToolCategory {
  const n = name.toLowerCase()
  if (/(^|[^a-z])(read|cat|view|open)([^a-z]|$)/.test(n)) return 'read'
  if (/(write|edit|create|patch|apply|replace|insert|writefile|update)/.test(n)) return 'write'
  if (/(bash|shell|exec|command|run|terminal|powershell|cmd)/.test(n)) return 'exec'
  if (/(grep|glob|search|find|list|ls|rg)/.test(n)) return 'search'
  if (/(webfetch|websearch|fetch|http|browse|scrape)/.test(n)) return 'web'
  if (/(task|todo|plan|agent|subagent)/.test(n)) return 'task'
  return 'tool'
}

interface RawToolData {
  id?: string
  callID?: string
  name?: string
  tool?: string
  input?: Record<string, unknown>
  args?: Record<string, unknown>
  output?: string
  error?: string
  status?: string
  part?: {
    id?: string
    tool?: string
    state?: {
      input?: Record<string, unknown>
      output?: string
      status?: string
      title?: string
    }
  }
}

export function describeActivity(data: RawToolData): Omit<ToolChip, 'status' | 'startedAt'> & {
  movedPath?: string
} {
  const part = data?.part
  const input = data?.input ?? part?.state?.input ?? {}
  let name =
    first(data?.name, data?.tool, part?.tool, (input as Record<string, unknown>)?.name as string) ??
    ''
  let category = categorize(name)

  // Alguns eventos chegam sem o nome da ferramenta, só com o input. Nesse
  // caso o próprio conteúdo já diz o suficiente para o resumo do turno.
  const inp = input as Record<string, unknown>
  if (!name || name === 'tool') {
    const cmd = inp.command
    const filePath = first(inp.filePath as string, inp.path as string, inp.file as string)
    if (typeof cmd === 'string') {
      name = 'shell'
      category = 'exec'
    } else if (filePath) {
      name = /(write|edit|create|patch|apply|update)/i.test(String(inp.content ?? ''))
        ? 'edit'
        : 'read'
      category = name === 'edit' ? 'write' : 'read'
    } else if (inp.pattern || inp.glob) {
      name = 'search'
      category = 'search'
    } else if (inp.url || inp.query) {
      name = 'web'
      category = 'web'
    } else if (inp.description || inp.prompt) {
      name = 'task'
      category = 'task'
    }
  }
  if (!name) name = 'tool'

  // Refina a categoria pelo conteúdo do input quando o nome vem genérico.
  if (category === 'tool') {
    const filePath = first(inp.filePath as string, inp.path as string, inp.file as string)
    if (typeof inp.command === 'string') category = 'exec'
    else if (filePath) category = /(write|edit|create|patch|apply|update)/i.test(name) ? 'write' : 'read'
    else if (inp.pattern || inp.glob) category = 'search'
    else if (inp.url || inp.query) category = 'web'
  }
  const target = first(
    (input as Record<string, unknown>).filePath as string,
    (input as Record<string, unknown>).path as string,
    (input as Record<string, unknown>).file as string,
    (input as Record<string, unknown>).command as string,
    (input as Record<string, unknown>).pattern as string,
    (input as Record<string, unknown>).query as string,
    (input as Record<string, unknown>).url as string,
    (input as Record<string, unknown>).description as string,
    part?.state?.title
  )

  let detail: string | undefined
  const cmd = (input as Record<string, unknown>).command
  if (typeof cmd === 'string') detail = cmd
  else if (target) detail = target

  return {
    id: first(data?.id, data?.callID, part?.id) ?? crypto.randomUUID(),
    name,
    category,
    label: LABELS[category],
    target,
    detail,
    output: first(data?.output, part?.state?.output),
    error: first(data?.error),
    movedPath: (input as Record<string, unknown>).filePath as string | undefined
  }
}


