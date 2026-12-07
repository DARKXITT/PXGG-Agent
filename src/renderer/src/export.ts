import type { Message, MessageContent, TurnSummary } from './types'
import { visibleUserText } from './hidden'

interface ExportInput {
  title: string
  directory?: string | null
  model?: string | null
  agent?: string | null
  messages: Message[]
  summary?: TurnSummary | null
}

interface ToolExport {
  name: string
  category: string
  target?: string
  status?: string
  output?: string
  error?: string
}

interface ToolState {
  input?: Record<string, unknown>
  output?: string
  status?: string
  title?: string
  error?: string
}

function first(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value
  }
  return undefined
}

function categoryFor(name: string): string {
  const value = name.toLowerCase()
  if (/(^|[^a-z])(read|cat|view|open)([^a-z]|$)/.test(value)) return 'Lido'
  if (/(write|edit|create|patch|apply|replace|insert|writefile|update)/.test(value)) return 'Alterado'
  if (/(bash|shell|exec|command|run|terminal|powershell|cmd)/.test(value)) return 'Comando'
  if (/(grep|glob|search|find|list|ls|rg)/.test(value)) return 'Busca'
  if (/(webfetch|websearch|fetch|http|browse|scrape)/.test(value)) return 'Web'
  if (/(task|todo|plan|agent|subagent)/.test(value)) return 'Tarefa'
  return 'Ferramenta'
}

function assistantText(message: Message): string {
  const parts = (message.content ?? [])
    .filter((part) => part.type === 'text' && Boolean(part.text?.trim()))
    .map((part) => part.text as string)
  if (parts.length) return parts.join('\n\n')
  return message.text?.trim() ?? ''
}

function toolFromPart(part: MessageContent): ToolExport | null {
  if (part.type !== 'tool') return null
  const state = (part.state ?? {}) as ToolState
  const input = state.input ?? {}
  const name = first(part.name, (part as MessageContent & { tool?: string }).tool) ?? 'tool'
  const target = first(
    input.filePath as string,
    input.path as string,
    input.file as string,
    input.command as string,
    input.pattern as string,
    input.query as string,
    input.url as string,
    state.title
  )
  return {
    name,
    category: categoryFor(name),
    target,
    status: state.status,
    output: state.output,
    error: state.error
  }
}

function toolsOf(messages: Message[]): ToolExport[] {
  const result: ToolExport[] = []
  for (const message of messages) {
    if (message.type !== 'assistant') continue
    for (const part of message.content ?? []) {
      const tool = toolFromPart(part)
      if (tool) result.push(tool)
    }
  }
  return result
}

function unique(values: string[]): string[] {
  const seen = new Set<string>()
  return values.filter((value) => {
    const key = value.replace(/\\/g, '/').toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function isValidation(tool: ToolExport): boolean {
  if (tool.category !== 'Comando') return false
  return /(test|typecheck|lint|build|validate|verify|check|tsc|vitest|jest|playwright|npm run|pnpm|yarn)/i.test(
    tool.target ?? ''
  )
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) + '\n… (truncado)' : value
}

function timeOf(message: Message): string {
  const ts = message.time?.created
  return ts ? new Date(ts).toLocaleString('pt-PT') : ''
}

export function buildConversationMarkdown(input: ExportInput): string {
  const tools = toolsOf(input.messages)
  const readFiles = unique(
    tools.filter((tool) => tool.category === 'Lido' && tool.target).map((tool) => tool.target as string)
  )
  const changedFiles = unique(
    tools.filter((tool) => tool.category === 'Alterado' && tool.target).map((tool) => tool.target as string)
  )
  const validations = tools.filter(isValidation)
  const lines: string[] = []

  lines.push(`# ${input.title || 'Conversa'}`, '')
  lines.push(`- **Projeto:** ${input.directory || 'não informado'}`)
  if (input.model) lines.push(`- **Modelo:** ${input.model}`)
  if (input.agent) lines.push(`- **Agente:** ${input.agent}`)
  lines.push(`- **Exportado em:** ${new Date().toLocaleString('pt-PT')}`)
  lines.push(`- **Mensagens:** ${input.messages.length}`, '')

  lines.push('## Resumo', '')
  lines.push(`- Arquivos lidos: ${readFiles.length}`)
  lines.push(`- Arquivos alterados: ${changedFiles.length}`)
  lines.push(`- Validações executadas: ${validations.length}`)
  if (input.summary) {
    lines.push(`- Último turno: ${input.summary.status} em ${Math.round(input.summary.durationMs / 1000)}s`)
  }
  lines.push('')

  if (readFiles.length || changedFiles.length) {
    lines.push('## Arquivos', '')
    if (readFiles.length) {
      lines.push('### Lidos', '')
      lines.push(...readFiles.map((file) => `- \`${file}\``), '')
    }
    if (changedFiles.length) {
      lines.push('### Alterados', '')
      lines.push(...changedFiles.map((file) => `- \`${file}\``), '')
    }
  }

  if (validations.length) {
    lines.push('## Validações', '')
    for (const tool of validations) {
      lines.push(`- \`${tool.target ?? tool.name}\` — ${tool.status ?? 'executada'}`)
    }
    lines.push('')
  }

  lines.push('## Conversa', '')
  for (const message of input.messages) {
    if (message.type === 'user') {
      const text = visibleUserText(message.text) ?? ''
      if (!text && !message.attachments?.length) continue
      lines.push(`### Tu · ${timeOf(message)}`, '')
      if (text) lines.push(text, '')
      if (message.attachments?.length) {
        lines.push(`**Anexos:** ${message.attachments.map((item) => item.name).join(', ')}`, '')
      }
      continue
    }

    if (message.type === 'assistant') {
      const text = assistantText(message)
      const messageTools = (message.content ?? [])
        .map(toolFromPart)
        .filter((tool): tool is ToolExport => Boolean(tool))
      if (!text && !messageTools.length) continue
      lines.push(`### PXGG Agent · ${timeOf(message)}`, '')
      if (text) lines.push(text, '')
      if (messageTools.length) {
        lines.push('#### Ferramentas', '')
        for (const tool of messageTools) {
          lines.push(
            `- \`${tool.name}\`${tool.target ? ` — \`${tool.target}\`` : ''}${tool.status ? ` — ${tool.status}` : ''}`
          )
          if (tool.error) lines.push('', `  > erro: ${truncate(tool.error, 500).replace(/\n/g, ' ')}`, '')
        }
        lines.push('')
      }
      continue
    }

    if (message.type === 'image') {
      lines.push(`### Estúdio de imagens · ${timeOf(message)}`, '')
      if (message.text) lines.push(`**Prompt:** ${message.text}`, '')
      if (message.attachments?.length) {
        lines.push(`**Imagens:** ${message.attachments.map((item) => item.name).join(', ')}`, '')
      }
      continue
    }

    if (message.type === 'compaction') {
      lines.push(`### Contexto compactado · ${timeOf(message)}`, '')
      if (message.summary) lines.push('> ' + message.summary.split('\n').join('\n> '), '')
    }
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}
