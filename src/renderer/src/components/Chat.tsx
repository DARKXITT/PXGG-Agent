import {
  isValidElement,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Attachment, ChatMode, Message, ToolChip, TurnSummary } from '../types'
import { visibleUserText } from '../hidden'
import ThinkingPanel from './ThinkingPanel'
import TurnDetails from './TurnDetails'
import logo from '../assets/logo.png'
import {
  IconBolt,
  IconCheck,
  IconChevronDown,
  IconClose,
  IconCopy,
  IconDownload,
  IconFile,
  IconImage,
  IconSearch,
  IconSparkle
} from './Icons'

interface Props {
  messages: Message[]
  streamingText: string
  reasoning: string
  tools: ToolChip[]
  busy: boolean
  emptyHint: string
  mode: ChatMode
  projectName?: string
  imageModelLabel?: string
  onSuggestion?: (text: string) => void
  suggestions?: string[]
  hasOlder?: boolean
  loadingOlder?: boolean
  onLoadOlder?: () => void
  turnSummary?: TurnSummary | null
}

function formatTime(ts?: number): string {
  if (!ts) return ''
  return new Date(ts).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })
}

function asDataUrl(mime: string, data: string): string {
  return data.startsWith('data:') ? data : `data:${mime};base64,${data}`
}

function download(uri: string, name: string): void {
  const a = document.createElement('a')
  a.href = uri
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
}

function AttachmentGrid({ items }: { items: Attachment[] }): JSX.Element {
  return (
    <div className="msg-attachments">
      {items.map((item) =>
        item.kind === 'image' || item.mime.startsWith('image/') ? (
          <a className="msg-attachment" key={item.id} href={item.uri} target="_blank" rel="noreferrer" title={item.name}>
            <img src={item.uri} alt={item.name} />
          </a>
        ) : (
          <a className="msg-file" key={item.id} href={item.uri} download={item.name} title={item.name}>
            <IconFile size={16} />
            <span>{item.name}</span>
          </a>
        )
      )}
    </div>
  )
}

function GeneratedGrid({ items }: { items: Attachment[] }): JSX.Element {
  return (
    <div className="generated-grid">
      {items.map((item) => (
        <div className="generated-card" key={item.id}>
          <img src={asDataUrl(item.mime, item.uri)} alt={item.name} />
          <div className="generated-card-bar">
            <span>{item.name}</span>
            <button
              type="button"
              title="Baixar imagem"
              onClick={() => download(asDataUrl(item.mime, item.uri), item.name)}
            >
              <IconDownload size={13} />
              <span>baixar</span>
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

function CodeBlock({ lang, code }: { lang: string; code: string }): JSX.Element {
  const [copied, setCopied] = useState(false)

  const copy = (value: string): void => {
    if (!navigator.clipboard) return
    void navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1400)
      })
      .catch(() => undefined)
  }

  const wrap = /^(?:text|txt|markdown|md|prompt)$/i.test(lang.trim())

  return (
    <div className={`code-block${wrap ? ' code-block-wrap' : ''}`}>
      <div className="code-head">
        <span className="code-dots"><i /><i /><i /></span>
        <span className="code-lang">{lang || 'texto'}</span>
        <button
          className={`code-copy${copied ? ' copied' : ''}`}
          type="button"
          title="Copiar conteúdo"
          onClick={() => copy(code)}
        >
          {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
          <span>{copied ? 'copiado' : 'copiar'}</span>
        </button>
      </div>
      <pre className={`code${wrap ? ' code-wrap' : ''}`}><code>{code}</code></pre>
    </div>
  )
}

function nodeText(value: ReactNode): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.map(nodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(value)) return nodeText(value.props.children)
  return ''
}

function isPromptLabel(line: string): boolean {
  const value = line.replace(/\*\*/g, '').trim()
  if (!value || value.length > 180) return false
  if (!/^prompt(?:\s+para\b.*)?\s*:?$/i.test(value)) return false
  return value.endsWith(':') || /^prompt$/i.test(value)
}

function isPromptBoundary(line: string): boolean {
  const value = line.replace(/\*\*/g, '').trim()
  if (!value) return false
  if (/^#{1,6}\s/.test(value) || /^---+$/.test(value)) return true
  return /^(?:pend[êe]ncia|nota final|observa[çc][ãa]o final|liga[çc][ãa]o|valida[çc][ãa]o|ficheiros afetados)\b[^:]{0,80}:/i.test(
    value
  )
}

// Alguns modelos entregam o prompt como parágrafos soltos, sem cercas. Nesse
// caso envolvemos a parte do prompt num bloco "text" para ela aparecer no
// cartão destacado, pronta a copiar, sem engolir o fecho da mensagem.
function boxPromptSections(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let openFence: string | null = null

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const fence = line.match(/^\s*(`{3,}|~{3,})/)
    if (openFence) {
      if (fence && line.trimStart().startsWith(openFence)) openFence = null
      continue
    }
    if (fence) {
      openFence = fence[1]
      continue
    }
    if (!isPromptLabel(line)) continue

    let start = i + 1
    while (start < lines.length && !lines[start].trim()) start += 1
    if (start >= lines.length) continue
    if (/^\s*(`{3,}|~{3,})/.test(lines[start])) continue

    let end = lines.length
    let innerFence: string | null = null
    for (let j = start; j < lines.length; j += 1) {
      const current = lines[j]
      const currentFence = current.match(/^\s*(`{3,}|~{3,})/)
      if (innerFence) {
        if (currentFence && current.trimStart().startsWith(innerFence)) innerFence = null
        continue
      }
      if (currentFence) {
        innerFence = currentFence[1]
        continue
      }
      if (j > start && isPromptBoundary(current)) {
        end = j
        break
      }
    }

    let promptEnd = end
    while (promptEnd > start && !lines[promptEnd - 1].trim()) promptEnd -= 1
    const prompt = lines
      .slice(start, promptEnd)
      .join('\n')
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      .replace(/`([^`\n]+)`/g, '$1')
    if (!prompt.trim()) continue

    const longestRun = Math.max(0, ...(prompt.match(/`+/g) ?? []).map((run) => run.length))
    const fenceToken = '`'.repeat(Math.max(3, longestRun + 1))
    const before = lines.slice(0, i + 1).join('\n')
    const after = lines.slice(end).join('\n').replace(/^\n+/, '')
    return `${before}\n\n${fenceToken}text\n${prompt}\n${fenceToken}${after ? `\n\n${after}` : ''}`
  }

  return text
}

function MarkdownText({ text }: { text: string }): JSX.Element {
  const markdown = boxPromptSections(text)
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // O bloco cercado vira o cartão com cabeçalho, etiqueta e botão de
          // copiar. Assim prompts e trechos para copiar ficam destacados.
          pre({ children }) {
            const child = Array.isArray(children) ? children[0] : children
            if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
              const className = child.props.className ?? ''
              const lang = /language-([\w+-]+)/.exec(className)?.[1] ?? ''
              const code = nodeText(child.props.children).replace(/\n$/, '')
              return <CodeBlock lang={lang} code={code} />
            }
            return <pre>{children}</pre>
          },
          code({ className, children }) {
            return <code className={`md-inline-code${className ? ` ${className}` : ''}`}>{children}</code>
          },
          a({ href, children }) {
            const safeHref = href && /^(https?:|mailto:|#)/i.test(href) ? href : undefined
            const external = Boolean(safeHref && /^(https?:|mailto:)/i.test(safeHref))
            return (
              <a
                href={safeHref}
                target={external ? '_blank' : undefined}
                rel={external ? 'noreferrer' : undefined}
                onClick={(event) => {
                  if (!external || !safeHref) return
                  event.preventDefault()
                  void window.oc.openExternal(safeHref)
                }}
              >
                {children}
              </a>
            )
          },
          img({ src, alt }) {
            return <img className="md-image" src={src} alt={alt ?? ''} loading="lazy" />
          },
          table({ children }) {
            return (
              <div className="md-table">
                <table>{children}</table>
              </div>
            )
          }
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  )
}

function assistantText(message: Message): string {
  const parts = (message.content ?? [])
    .filter((c) => c.type === 'text' && Boolean(c.text?.trim()))
    .map((c) => c.text as string)
  if (parts.length) return parts.join('\n\n')
  return message.text?.trim() ?? ''
}

function AssistantContent({ text }: { text: string }): JSX.Element {
  return (
    <div className="assistant-content">
      <MarkdownText text={text} />
    </div>
  )
}

function searchableText(message: Message): string {
  if (message.type === 'user') return visibleUserText(message.text) ?? ''
  if (message.type === 'assistant') return assistantText(message)
  if (message.type === 'image') return message.text ?? ''
  return ''
}

function formatTurnDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`
}

function estimateMessageHeight(message: Message | undefined): number {
  if (!message) return 18
  const attachments = message.attachments?.length ?? 0
  if (message.type === 'user') {
    const text = visibleUserText(message.text) ?? ''
    const lines = Math.ceil(text.length / 84)
    return 62 + Math.min(320, lines * 17) + (attachments ? 112 : 0) + 18
  }
  if (message.type === 'assistant') {
    const text = assistantText(message)
    if (!text) return 18
    const lines = Math.ceil(text.length / 94)
    return 92 + Math.min(520, lines * 17) + 18
  }
  if (message.type === 'image') {
    return 250 + (attachments ? 210 : 0) + 18
  }
  if (message.type === 'compaction') {
    return 86 + 18
  }
  return 58
}

const TEXT_SUGGESTIONS = [
  'Explique este projeto em 3 linhas',
  'Encontre um bug no código',
  'Crie um script de teste'
]

const IMAGE_SUGGESTIONS = [
  'Um logo minimalista para um estúdio de jogos',
  'Uma paisagem cyberpunk ao amanhecer, 16:9',
  'Retrato cinematográfico com luz quente'
]

export default function Chat({
  messages,
  streamingText,
  reasoning,
  tools,
  busy,
  emptyHint,
  mode,
  projectName,
  imageModelLabel,
  onSuggestion,
  suggestions,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  turnSummary
}: Props): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const lastStream = useRef(0)
  const lastMessageCount = useRef(0)
  const pendingPrepend = useRef<{
    height: number
    top: number
    anchorID?: string
    anchorTop?: number
  } | null>(null)
  const skipAutoScroll = useRef(false)
  const pinnedToBottom = useRef(true)
  const jumpingToBottom = useRef(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const [showJump, setShowJump] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [hitIndex, setHitIndex] = useState(0)
  const [detailsOpen, setDetailsOpen] = useState(false)

  const searchMatches = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return []
    return messages
      .filter((message) => searchableText(message).toLocaleLowerCase().includes(needle))
      .map((message) => message.id)
  }, [messages, query])

  const activeHit =
    searchMatches.length > 0
      ? searchMatches[Math.min(hitIndex, searchMatches.length - 1)]
      : null
  const hitNumber = activeHit ? Math.min(hitIndex, searchMatches.length - 1) + 1 : 0

  const visibleRows = useMemo(
    () =>
      messages.filter((message) => {
        if (message.type === 'user') {
          return Boolean(visibleUserText(message.text)) || Boolean(message.attachments?.length)
        }
        if (message.type === 'assistant') return Boolean(assistantText(message))
        return message.type === 'image'
      }),
    [messages]
  )

  const virtualizer = useVirtualizer({
    count: visibleRows.length + 1,
    getScrollElement: () => ref.current,
    estimateSize: (index) =>
      index === 0 ? (hasOlder ? 44 : 0) : estimateMessageHeight(visibleRows[index - 1]),
    getItemKey: (index) => (index === 0 ? 'older' : visibleRows[index - 1]?.id ?? index),
    overscan: 10
  })

  const requestOlder = (): void => {
    const el = ref.current
    if (el) {
      const anchor = el.querySelector('.chat-virtual-row [data-mid]')
      pendingPrepend.current = {
        height: el.scrollHeight,
        top: el.scrollTop,
        anchorID: anchor?.getAttribute('data-mid') ?? undefined,
        anchorTop: anchor?.getBoundingClientRect().top
      }
    }
    skipAutoScroll.current = true
    onLoadOlder?.()
    window.setTimeout(() => {
      if (!pendingPrepend.current) return
      pendingPrepend.current = null
      skipAutoScroll.current = false
    }, 10000)
  }

  const onScroll = (): void => {
    const el = ref.current
    if (!el || jumpingToBottom.current) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    pinnedToBottom.current = atBottom
    setShowJump(!atBottom && messages.length > 0)
  }

  const jumpToBottom = (): void => {
    const el = ref.current
    if (!el) return
    jumpingToBottom.current = true
    pinnedToBottom.current = true
    setShowJump(false)
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    window.setTimeout(() => {
      jumpingToBottom.current = false
      pinnedToBottom.current = true
      el.scrollTop = el.scrollHeight
      setShowJump(false)
    }, 800)
  }

  const stepHit = (delta: number): void => {
    if (!searchMatches.length) return
    setHitIndex((index) => (index + delta + searchMatches.length) % searchMatches.length)
  }

  const closeSearch = (): void => {
    setSearchOpen(false)
    setQuery('')
    setHitIndex(0)
  }

  useLayoutEffect(() => {
    const el = ref.current
    const pending = pendingPrepend.current
    if (!el || !pending) return
    pendingPrepend.current = null
    el.scrollTop = pending.top + Math.max(0, el.scrollHeight - pending.height)
    // O efeito passivo que rola para o fim não pode desfazer esta posição.
    skipAutoScroll.current = true
    const anchorID = pending.anchorID
    const anchorTop = pending.anchorTop
    if (!anchorID || anchorTop === undefined) return
    const restore = (): void => {
      const anchor = [...el.querySelectorAll('[data-mid]')].find(
        (node) => node.getAttribute('data-mid') === anchorID
      )
      if (!anchor) return
      const drift = anchor.getBoundingClientRect().top - anchorTop
      if (Math.abs(drift) > 2) el.scrollTop += drift
    }
    requestAnimationFrame(() => {
      restore()
      requestAnimationFrame(restore)
    })
  }, [messages])

  useEffect(() => {
    if (skipAutoScroll.current) {
      skipAutoScroll.current = false
      return
    }
    const el = ref.current
    if (!el) return
    const streaming = streamingText.length > lastStream.current
    lastStream.current = streamingText.length
    const firstPage = lastMessageCount.current === 0 && messages.length > 0
    lastMessageCount.current = messages.length
    const last = messages[messages.length - 1]
    const forceBottom = last?.type === 'user' || firstPage
    if (!forceBottom && !pinnedToBottom.current) {
      setShowJump(messages.length > 0)
      return
    }
    pinnedToBottom.current = true
    el.scrollTo({ top: el.scrollHeight, behavior: 'auto' })
    setShowJump(false)
  }, [messages, streamingText, reasoning, tools, busy])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !pinnedToBottom.current || jumpingToBottom.current || pendingPrepend.current) return
    const bottom = el.scrollHeight - el.clientHeight
    if (Math.abs(el.scrollTop - bottom) > 2) el.scrollTop = bottom
  })

  useEffect(() => {
    const el = ref.current
    const thread = el?.firstElementChild
    if (!el || !thread) return
    const observer = new ResizeObserver(() => {
      if (!pinnedToBottom.current || jumpingToBottom.current || pendingPrepend.current) return
      el.scrollTop = el.scrollHeight
    })
    observer.observe(thread)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    setHitIndex(0)
  }, [query])

  useEffect(() => {
    const openSearch = (): void => setSearchOpen(true)
    window.addEventListener('pxgg:open-search', openSearch)
    return () => window.removeEventListener('pxgg:open-search', openSearch)
  }, [])

  useEffect(() => {
    if (!searchOpen) return
    searchInput.current?.focus()
  }, [searchOpen])

  useEffect(() => {
    if (!searchOpen || !activeHit) return
    const index = visibleRows.findIndex((message) => message.id === activeHit)
    if (index < 0) return
    pinnedToBottom.current = false
    const el = ref.current
    if (!el) return
    const jump = (): void => {
      const target = virtualizer.getOffsetForIndex(index + 1, 'center')
      if (!target) return
      el.scrollTop = Math.max(0, target[0])
    }
    jump()
    const timer = window.setTimeout(jump, 140)
    return () => window.clearTimeout(timer)
  }, [activeHit, searchOpen, visibleRows, virtualizer])

  useEffect(() => {
    if (!turnSummary) setDetailsOpen(false)
  }, [turnSummary])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && detailsOpen) {
        event.preventDefault()
        event.stopPropagation()
        setDetailsOpen(false)
        return
      }
      if (event.key === 'Escape' && searchOpen) {
        event.preventDefault()
        event.stopPropagation()
        closeSearch()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        setSearchOpen(true)
      }
    }
    // Capture para fechar os painéis antes que o Esc global pause o turno.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [searchOpen, detailsOpen])

  const renderMessage = (m: Message): JSX.Element | null => {
    if (m.type === 'user') {
      const userText = visibleUserText(m.text)
      if (!userText && !(m.attachments && m.attachments.length > 0)) return null
      return (
        <div
          data-mid={m.id}
          className={`bubble-row user${activeHit === m.id ? ' search-hit' : ''}`}
        >
          <div className="bubble user-bubble">
            <div className="msg-meta">
              <span className="msg-author">tu</span>
              {m.time?.created && <time>{formatTime(m.time.created)}</time>}
            </div>
            {userText && <div className="msg-text">{userText}</div>}
            {m.attachments && m.attachments.length > 0 && <AttachmentGrid items={m.attachments} />}
          </div>
        </div>
      )
    }
    if (m.type === 'image') {
      return (
        <div
          data-mid={m.id}
          className={`bubble-row assistant${activeHit === m.id ? ' search-hit' : ''}`}
        >
          <div className="assistant-avatar"><IconImage size={15} /></div>
          <div className="bubble assistant-bubble">
            <div className="msg-meta">
              <span className="msg-author">Estúdio de imagens</span>
              {m.agent && <span className="msg-agent">{m.agent}</span>}
              {m.time?.created && <time>{formatTime(m.time.created)}</time>}
            </div>
            {m.text && <div className="msg-text image-prompt">{m.text}</div>}
            {m.attachments && m.attachments.length > 0 && <GeneratedGrid items={m.attachments} />}
          </div>
        </div>
      )
    }
    if (m.type === 'assistant') {
      const text = assistantText(m)
      if (!text) return null
      return (
        <div
          data-mid={m.id}
          className={`bubble-row assistant${activeHit === m.id ? ' search-hit' : ''}`}
        >
          <div className="assistant-avatar"><IconSparkle size={15} /></div>
          <div className="bubble assistant-bubble">
            <div className="msg-meta">
              <span className="msg-author">PXGG Agent</span>
              {m.agent && <span className="msg-agent">{m.agent}</span>}
              {m.time?.created && <time>{formatTime(m.time.created)}</time>}
            </div>
            <AssistantContent text={text} />
          </div>
        </div>
      )
    }
    return null
  }

  return (
    <div className="chat-shell">
      <div className="chat" ref={ref} onScroll={onScroll}>
        <div className="chat-thread">
        {messages.length === 0 && !busy && (
          <div className="empty">
            <div className="empty-glow">
              <img className="hero-logo" src={logo} alt="PXGG" />
            </div>
            <div className="empty-eyebrow">
              <span className="live-dot" />
              {mode === 'image' ? 'estúdio de imagens pronto' : 'workbench pronto'}
            </div>
            <h1>{mode === 'image' ? 'Crie com o PXGG Agent' : 'Construa com o PXGG Agent'}</h1>
            <p>{emptyHint}</p>
            {mode === 'image' && imageModelLabel && (
              <div className="hero-model">
                <IconImage size={13} />
                <span>{imageModelLabel}</span>
              </div>
            )}
            {onSuggestion && (
              <div className="suggestions">
                {(mode === 'image' ? IMAGE_SUGGESTIONS : suggestions ?? TEXT_SUGGESTIONS).map((s) => (
                  <button key={s} type="button" onClick={() => onSuggestion(s)}>
                    <IconBolt size={13} />
                    {s}
                  </button>
                ))}
              </div>
            )}
            {projectName && mode === 'text' && <div className="empty-project">projeto <b>{projectName}</b></div>}
          </div>
        )}

        <div
          className="chat-virtual"
          style={{ height: `${virtualizer.getTotalSize()}px` }}
        >
          {virtualizer.getVirtualItems().map((row) => {
            const header = row.index === 0
            const message = header ? null : visibleRows[row.index - 1]
            return (
              <div
                key={row.key}
                ref={virtualizer.measureElement}
                data-index={row.index}
                className={`chat-virtual-row${header ? ' header' : ''}`}
                style={{ transform: `translateY(${row.start}px)` }}
              >
                {header ? (
                  hasOlder ? (
                    <div className="chat-older">
                      <button type="button" onClick={requestOlder} disabled={loadingOlder}>
                        {loadingOlder ? 'Carregando…' : 'Carregar mensagens anteriores'}
                      </button>
                    </div>
                  ) : null
                ) : message ? (
                  renderMessage(message)
                ) : null}
              </div>
            )
          })}
        </div>

        {busy && (mode === 'image' || streamingText) && (
          <div className="bubble-row assistant">
            <div className="assistant-avatar live">
              {mode === 'image' ? <IconImage size={15} /> : <IconSparkle size={15} />}
            </div>
            <div className="bubble assistant-bubble streaming" aria-live="polite">
              <div className="msg-meta">
                <span className="msg-author">{mode === 'image' ? 'Estúdio de imagens' : 'PXGG Agent'}</span>
                <span className="streaming-tag">{mode === 'image' ? 'gerando imagem' : 'gerando'}</span>
              </div>
              {mode === 'image' ? (
                <div className="typing"><i /><i /><i /></div>
              ) : (
                <MarkdownText text={streamingText} />
              )}
            </div>
          </div>
        )}

        {mode === 'text' && busy && (
          <ThinkingPanel tools={tools} reasoning={reasoning} streaming={Boolean(streamingText)} />
        )}

        {turnSummary && !busy && (
          <button
            type="button"
            className={`turn-summary ${turnSummary.status}`}
            onClick={() => setDetailsOpen(true)}
            aria-haspopup="dialog"
            title="Ver detalhes do turno"
          >
            <span className="turn-summary-dot" />
            <span className="turn-summary-label">
              {turnSummary.status === 'success'
                ? 'Concluído'
                : turnSummary.status === 'interrupted'
                  ? 'Interrompido'
                  : 'Falhou'}
            </span>
            <span className="turn-summary-meta">
              {formatTurnDuration(turnSummary.durationMs)}
              {turnSummary.toolCount > 0
                ? ` · ${turnSummary.toolCount} ${turnSummary.toolCount === 1 ? 'ferramenta' : 'ferramentas'}`
                : ''}
            </span>
            <span className="turn-summary-more">detalhes</span>
          </button>
        )}
      </div>
      </div>

      {messages.length > 0 && (
        <div className={`chat-search${searchOpen ? ' open' : ''}`}>
          {searchOpen ? (
            <div className="chat-search-panel">
              <IconSearch size={14} />
              <input
                ref={searchInput}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    stepHit(event.shiftKey ? -1 : 1)
                  }
                }}
                placeholder="Procurar nesta conversa"
                aria-label="Procurar nesta conversa"
              />
              <span className="chat-search-count">
                {query.trim()
                  ? searchMatches.length
                    ? `${hitNumber}/${searchMatches.length}`
                    : '0'
                  : '—'}
              </span>
              <button
                type="button"
                className="chat-search-step"
                onClick={() => stepHit(-1)}
                disabled={searchMatches.length < 2}
                title="Resultado anterior (Shift+Enter)"
                aria-label="Resultado anterior"
              >
                <IconChevronDown size={13} style={{ transform: 'rotate(180deg)' }} />
              </button>
              <button
                type="button"
                className="chat-search-step"
                onClick={() => stepHit(1)}
                disabled={searchMatches.length < 2}
                title="Próximo resultado (Enter)"
                aria-label="Próximo resultado"
              >
                <IconChevronDown size={13} />
              </button>
              <button
                type="button"
                className="chat-search-step close"
                onClick={closeSearch}
                title="Fechar procura (Esc)"
                aria-label="Fechar procura"
              >
                <IconClose size={13} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="chat-search-toggle"
              onClick={() => setSearchOpen(true)}
              title="Procurar nesta conversa (Ctrl+F)"
              aria-label="Procurar nesta conversa"
            >
              <IconSearch size={15} />
            </button>
          )}
        </div>
      )}

      {showJump && (
        <button type="button" className="chat-jump" onClick={jumpToBottom}>
          <IconChevronDown size={14} />
          <span>Ir para o fim</span>
        </button>
      )}

      {detailsOpen && turnSummary && (
        <TurnDetails summary={turnSummary} onClose={() => setDetailsOpen(false)} />
      )}
    </div>
  )
}