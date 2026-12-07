import { useEffect, useRef, useState } from 'react'
import type { ToolCategory, ToolChip } from '../types'
import {
  IconBolt,
  IconBrain,
  IconCheck,
  IconChevronDown,
  IconClose,
  IconFolder,
  IconSearch,
  IconSparkle,
  IconTerminal
} from './Icons'

interface Props {
  tools: ToolChip[]
  reasoning: string
  streaming: boolean
}

function CategoryIcon({ category, size = 14 }: { category: ToolCategory; size?: number }): JSX.Element {
  switch (category) {
    case 'read':
      return <IconFolder size={size} />
    case 'write':
      return <IconSparkle size={size} />
    case 'exec':
      return <IconTerminal size={size} />
    case 'search':
      return <IconSearch size={size} />
    case 'web':
      return <IconBolt size={size} />
    case 'task':
      return <IconCheck size={size} />
    default:
      return <IconTerminal size={size} />
  }
}

function elapsed(t: ToolChip, now: number): string {
  const end = t.endedAt ?? now
  const ms = Math.max(0, end - t.startedAt)
  if (ms < 1000) return '<1s'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return `${m}m ${s % 60}s`
}

function since(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 1) return 'agora'
  if (s < 60) return `há ${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `há ${m}m ${s % 60}s`
  const h = Math.floor(m / 60)
  return `há ${h}h ${m % 60}m`
}

function ActionRow({ tool, now }: { tool: ToolChip; now: number }): JSX.Element {
  const [open, setOpen] = useState(false)
  const target = tool.target || tool.detail || tool.name
  const hasDetail = Boolean(tool.detail || tool.output || tool.error)

  return (
    <div className={`act-item ${tool.status}`}>
      <button
        type="button"
        className="act-row"
        onClick={() => hasDetail && setOpen((v) => !v)}
        aria-expanded={open}
        title={target}
      >
        <span className="act-icon"><CategoryIcon category={tool.category} /></span>
        <span className="act-main">
          <span className="act-label">{tool.label}</span>
          <span className="act-target">{target}</span>
        </span>
        <span className="act-meta">
          {tool.status === 'running' && <span className="act-spinner" aria-label="em andamento" />}
          {tool.status === 'done' && <IconCheck size={12} />}
          {tool.status === 'error' && <IconClose size={12} />}
          <time>{elapsed(tool, now)}</time>
          {hasDetail && <IconChevronDown size={12} className={`act-caret${open ? ' open' : ''}`} />}
        </span>
      </button>

      {open && (
        <div className="act-detail">
          {tool.detail && tool.detail !== target && (
            <div className="act-field">
              <span className="act-field-key">comando</span>
              <code>{tool.detail}</code>
            </div>
          )}
          {tool.target && (
            <div className="act-field">
              <span className="act-field-key">alvo</span>
              <code>{tool.target}</code>
            </div>
          )}
          {tool.output && (
            <div className="act-field">
              <span className="act-field-key">saída</span>
              <pre>{tool.output.slice(0, 1600)}</pre>
            </div>
          )}
          {tool.error && (
            <div className="act-field error">
              <span className="act-field-key">erro</span>
              <pre>{tool.error.slice(0, 1600)}</pre>
            </div>
          )}
          <div className="act-field">
            <span className="act-field-key">ferramenta</span>
            <code>{tool.name}</code>
          </div>
        </div>
      )}
    </div>
  )
}

export default function ThinkingPanel({ tools, reasoning, streaming }: Props): JSX.Element {
  const [open, setOpen] = useState(true)
  const [expandedThought, setExpandedThought] = useState(false)
  const [now, setNow] = useState(Date.now())
  const [startedAt] = useState(() => Date.now())
  const thoughtRef = useRef<HTMLDivElement>(null)
  const stepsRef = useRef<HTMLDivElement>(null)
  const followThought = useRef(true)
  const expandedOnce = useRef(false)

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    const el = thoughtRef.current
    if (!el) return
    if (expandedThought) {
      if (!expandedOnce.current) {
        el.scrollTop = 0
        expandedOnce.current = true
      }
      return
    }
    expandedOnce.current = false
    if (followThought.current) el.scrollTop = el.scrollHeight
  }, [reasoning, expandedThought])

  const onThoughtScroll = (): void => {
    const el = thoughtRef.current
    if (!el) return
    followThought.current = el.scrollHeight - el.scrollTop - el.clientHeight < 28
  }

  useEffect(() => {
    const el = stepsRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [tools.length])

  const running = tools.filter((t) => t.status === 'running')
  const errors = tools.filter((t) => t.status === 'error').length
  const active = running[running.length - 1] ?? tools[tools.length - 1]
  const state = running.length
    ? 'Trabalhando'
    : streaming
      ? 'Finalizando'
      : tools.length
        ? 'Revisando'
        : 'Pensando'
  const sub = running.length
    ? `${active.label}${active.target ? ` · ${active.target}` : ''}`
    : streaming
      ? 'Escrevendo a resposta final…'
      : tools.length
        ? 'Revisando o resultado…'
        : 'Interpretando o pedido…'
  const longThought = reasoning.length > 320

  return (
    <section className="thinking" aria-label="Pensamento do agente">
      <button
        type="button"
        className="thinking-head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="thinking-orb" aria-hidden="true" />
        <span className="thinking-heading">
          <span className="thinking-state">
            {state}
            <span className="thinking-time">{since(now - startedAt)}</span>
          </span>
          <span className="thinking-sub" title={sub}>{sub}</span>
        </span>
        <span className="thinking-meta" title={`${tools.length} passos${errors ? `, ${errors} com erro` : ''}`}>
          {tools.length ? `${tools.length} ${tools.length === 1 ? 'passo' : 'passos'}` : 'iniciando'}
          {errors > 0 && <i className="thinking-error-dot" />}
        </span>
        <IconChevronDown size={15} className={`thinking-caret${open ? ' open' : ''}`} />
      </button>

      {open && (
        <div className="thinking-body">
          {reasoning ? (
            <div className={`thinking-thought${expandedThought ? ' expanded' : ''}`}>
              <div className="thinking-thought-head">
                <IconBrain size={12} />
                <span>raciocínio</span>
                {longThought && (
                  <button
                    type="button"
                    onClick={() => setExpandedThought((v) => !v)}
                    aria-expanded={expandedThought}
                  >
                    {expandedThought ? 'recolher' : 'expandir'}
                  </button>
                )}
              </div>
              <div className="thinking-thought-text" ref={thoughtRef} onScroll={onThoughtScroll}>
                {reasoning}
              </div>
            </div>
          ) : !tools.length ? (
            <div className="thinking-placeholder">
              <span className="act-spinner" aria-hidden="true" />
              <span>Lendo o pedido e planejando…</span>
            </div>
          ) : null}

          {tools.length > 0 && (
            <div className="thinking-steps" ref={stepsRef}>
              {tools.map((t) => <ActionRow key={t.id} tool={t} now={now} />)}
            </div>
          )}

          {reasoning && !tools.length && (
            <div className="thinking-typing">
              <span className="act-spinner" aria-hidden="true" />
              <span>{streaming ? 'Escrevendo a resposta final…' : 'preparando o primeiro passo…'}</span>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
