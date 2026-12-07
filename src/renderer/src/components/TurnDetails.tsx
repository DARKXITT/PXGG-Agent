import { useEffect, useRef } from 'react'
import type { TurnSummary, TurnTool, ToolCategory } from '../types'
import {
  IconBolt,
  IconCheck,
  IconClock,
  IconClose,
  IconFile,
  IconFolder,
  IconSearch,
  IconSparkle,
  IconTerminal
} from './Icons'

interface Props {
  summary: TurnSummary
  onClose: () => void
}

function duration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 1) return '<1s'
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`
}

function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })
}

function shortPath(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

function stepTime(tool: TurnTool, fallback: number): string {
  return duration(Math.max(0, (tool.endedAt ?? fallback) - tool.startedAt))
}

function CategoryIcon({ category }: { category: ToolCategory }): JSX.Element {
  switch (category) {
    case 'read':
      return <IconFolder size={13} />
    case 'write':
      return <IconSparkle size={13} />
    case 'exec':
      return <IconTerminal size={13} />
    case 'search':
      return <IconSearch size={13} />
    case 'web':
      return <IconBolt size={13} />
    default:
      return <IconFile size={13} />
  }
}

function uniqueFiles(tools: TurnTool[], category: 'read' | 'write'): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const tool of tools) {
    if (tool.category !== category || !tool.target) continue
    const key = tool.target.replace(/\\/g, '/').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(tool.target)
  }
  return result
}

function isValidation(tool: TurnTool): boolean {
  if (tool.category !== 'exec') return false
  return /(test|typecheck|lint|build|validate|verify|check|tsc|vitest|jest|playwright|npm run|pnpm|yarn)/i.test(
    `${tool.target ?? ''} ${tool.detail ?? ''}`
  )
}

function groupedTools(tools: TurnTool[]): { key: string; label: string; name: string; count: number; errors: number }[] {
  const map = new Map<string, { key: string; label: string; name: string; count: number; errors: number }>()
  for (const tool of tools) {
    const key = `${tool.name}:${tool.category}`
    const current = map.get(key)
    if (current) {
      current.count += 1
      if (tool.status === 'error') current.errors += 1
    } else {
      map.set(key, {
        key,
        label: tool.label,
        name: tool.name,
        count: 1,
        errors: tool.status === 'error' ? 1 : 0
      })
    }
  }
  return [...map.values()]
}

export default function TurnDetails({ summary, onClose }: Props): JSX.Element {
  const closeRef = useRef<HTMLButtonElement>(null)
  const readFiles = uniqueFiles(summary.tools, 'read')
  const changedFiles = uniqueFiles(summary.tools, 'write')
  const validations = summary.tools.filter(isValidation)
  const groups = groupedTools(summary.tools)
  const steps = [...summary.tools].sort((a, b) => a.startedAt - b.startedAt)

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  return (
    <div
      className="turn-detail-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="turn-detail" role="dialog" aria-modal="true" aria-label="Detalhes do turno">
        <header className="turn-detail-head">
          <div className="turn-detail-title">
            <span className={`turn-detail-status ${summary.status}`} />
            <div>
              <strong>Detalhes do turno</strong>
              <span>
                {summary.status === 'success'
                  ? 'Concluído'
                  : summary.status === 'interrupted'
                    ? 'Interrompido'
                    : 'Falhou'}{' '}
                · {duration(summary.durationMs)} · {summary.toolCount}{' '}
                {summary.toolCount === 1 ? 'ferramenta' : 'ferramentas'}
              </span>
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="turn-detail-close"
            onClick={onClose}
            title="Fechar detalhes (Esc)"
            aria-label="Fechar detalhes"
          >
            <IconClose size={15} />
          </button>
        </header>

        <div className="turn-detail-time">
          <IconClock size={13} />
          <span>
            início {clock(summary.startedAt)} · fim {clock(summary.finishedAt)}
          </span>
        </div>

        <div className="turn-detail-body">
          {summary.error && (
            <section className="turn-detail-section turn-detail-error">
              <h3>Motivo da falha</h3>
              <p>{summary.error}</p>
              <p className="turn-empty">
                Um bloqueio do fornecedor não é uma falha do Roblox/MCP. O PXGG desativa
                automaticamente o perfil abliterated (autoJb) que provoca este filtro. Se a
                conversa continuar bloqueada, abre uma conversa nova; só um erro HTTP 429 é
                limite de quota.
              </p>
            </section>
          )}
          <section className="turn-detail-section">
            <h3>Ferramentas usadas</h3>
            {groups.length ? (
              <div className="turn-usage">
                {groups.map((group) => (
                  <div key={group.key} className="turn-usage-item">
                    <span>{group.label}</span>
                    <code>{group.name}</code>
                    <b>×{group.count}</b>
                    {group.errors > 0 && <em>{group.errors} erro(s)</em>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="turn-empty">
                {summary.status === 'failed' && summary.error
                  ? 'A falha aconteceu antes de o agente usar ferramentas.'
                  : 'Nenhuma ferramenta foi usada neste turno.'}
              </p>
            )}
          </section>

          <section className="turn-detail-section">
            <h3>Arquivos</h3>
            <div className="turn-files">
              <div>
                <h4>Lidos <span>{readFiles.length}</span></h4>
                {readFiles.length ? (
                  <ul>
                    {readFiles.map((file) => (
                      <li key={file} title={file}>
                        <IconFolder size={12} />
                        <code>{shortPath(file)}</code>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="turn-empty">Nenhum ficheiro lido.</p>
                )}
              </div>
              <div>
                <h4>Alterados <span>{changedFiles.length}</span></h4>
                {changedFiles.length ? (
                  <ul>
                    {changedFiles.map((file) => (
                      <li key={file} title={file}>
                        <IconSparkle size={12} />
                        <code>{shortPath(file)}</code>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="turn-empty">Nenhum ficheiro alterado.</p>
                )}
              </div>
            </div>
          </section>

          <section className="turn-detail-section">
            <h3>Validações executadas</h3>
            {validations.length ? (
              <ul className="turn-validations">
                {validations.map((tool) => (
                  <li key={tool.id} className={tool.status}>
                    {tool.status === 'error' ? <IconClose size={12} /> : <IconCheck size={12} />}
                    <code title={tool.target || tool.detail}>{tool.target || tool.detail || tool.name}</code>
                    <span>{stepTime(tool, summary.finishedAt)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="turn-empty">Nenhuma validação detectada neste turno.</p>
            )}
          </section>

          <section className="turn-detail-section">
            <h3>Tempo por etapa</h3>
            {steps.length ? (
              <ol className="turn-steps">
                {steps.map((tool) => (
                  <li key={tool.id} className={tool.status}>
                    <span className="turn-step-icon">
                      <CategoryIcon category={tool.category} />
                    </span>
                    <span className="turn-step-main">
                      <span>{tool.label}</span>
                      <code title={tool.target || tool.detail}>{tool.target || tool.detail || tool.name}</code>
                    </span>
                    <time>{stepTime(tool, summary.finishedAt)}</time>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="turn-empty">Sem etapas registradas.</p>
            )}
          </section>
        </div>
      </section>
    </div>
  )
}
