import { useEffect, useRef, useState } from 'react'
import type { AuthUser } from '../../../shared/auth'
import { useAuth } from '../AuthGate'
import type { ProjectInfo, SessionInfo } from '../types'
import logo from '../assets/logo-mark.png'
import {
  IconArchive,
  IconChat,
  IconChevronDown,
  IconEdit,
  IconFolderOpen,
  IconImage,
  IconPin,
  IconPlug,
  IconPlus,
  IconSearch,
  IconSparkle,
  IconTrash
} from './Icons'

interface Props {
  collapsed?: boolean
  projects: ProjectInfo[]
  directory: string | null
  sessions: SessionInfo[]
  currentSessionId: string | null
  workingSessionId?: string | null
  onPickDirectory: () => void
  onSelectDirectory: (dir: string) => void
  onNewChat: () => void
  onNewChatInProject: (dir: string) => void
  onSelectSession: (id: string) => void
  onDeleteSession: (id: string) => void
  onRenameSession: (id: string, title: string) => void
  onOpenMcp: () => void
}

interface ProjectGroup {
  key: string
  name: string
  directory: string | null
  sessions: SessionInfo[]
  special?: 'studio' | 'none'
}

const PINNED_KEY = 'pxgg:sessions:pinned'
const ARCHIVED_KEY = 'pxgg:sessions:archived'
const EXPANDED_KEY = 'pxgg:projects:expanded'

function baseName(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? p
}

function normalizeDir(p: string | null | undefined): string {
  return (p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLocaleLowerCase('pt-PT')
}

function accountInitials(name: string | undefined, email: string): string {
  const source = (name || email || '?').trim()
  const parts = source.split(/[\s._-]+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return source.slice(0, 2).toUpperCase()
}

function safeAvatarUrl(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' ? url.toString() : undefined
  } catch {
    return undefined
  }
}

function accountHandle(username: string | undefined): string | undefined {
  const handle = username?.trim().replace(/^@+/, '')
  return handle ? `@${handle}` : undefined
}

function AccountAvatar({ user }: { user: AuthUser }): JSX.Element {
  const src = safeAvatarUrl(user.avatarUrl)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [src])

  return (
    <span className="side-account-avatar" title={`${user.email} · ${user.role === 'admin' ? 'Administrador' : 'Membro'}`}>
      {src && !failed ? (
        <img
          src={src}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        accountInitials(user.name || user.username, user.email)
      )}
    </span>
  )
}

function readIds(key: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function writeIds(key: string, ids: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify([...new Set(ids)].slice(-1000)))
  } catch {
    // ignore
  }
}

function readExpanded(): Record<string, boolean> {
  try {
    const raw = JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? '{}') as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    return Object.fromEntries(
      Object.entries(raw as Record<string, unknown>).filter(
        (entry): entry is [string, boolean] => typeof entry[1] === 'boolean'
      )
    )
  } catch {
    return {}
  }
}

function relativeTime(ts: number): string {
  const diff = Date.now() - ts
  if (diff < 60_000) return 'agora'
  const min = Math.floor(diff / 60_000)
  if (min < 60) return `${min} min`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${hours} h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days} d`
  return new Date(ts).toLocaleDateString('pt-PT', { day: '2-digit', month: 'short' })
}

export default function Sidebar({
  collapsed = false,
  projects,
  directory,
  sessions,
  currentSessionId,
  workingSessionId = null,
  onPickDirectory,
  onSelectDirectory,
  onNewChat,
  onNewChatInProject,
  onSelectSession,
  onDeleteSession,
  onRenameSession,
  onOpenMcp
}: Props): JSX.Element {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [query, setQuery] = useState('')
  const [pinned, setPinned] = useState<string[]>(() => readIds(PINNED_KEY))
  const [archived, setArchived] = useState<string[]>(() => readIds(ARCHIVED_KEY))
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => readExpanded())
  const [showArchived, setShowArchived] = useState(false)
  const renameRef = useRef<HTMLInputElement>(null)
  const skipBlur = useRef(false)
  const { user, signOut } = useAuth()

  useEffect(() => {
    if (!editingId) return
    requestAnimationFrame(() => {
      renameRef.current?.focus()
      renameRef.current?.select()
    })
  }, [editingId])

  const beginRename = (s: SessionInfo): void => {
    skipBlur.current = false
    setEditingId(s.id)
    setDraft(s.title || '')
  }

  const commitRename = (s: SessionInfo, fromBlur = false): void => {
    if (!fromBlur) skipBlur.current = true
    const title = draft.trim().slice(0, 120)
    setEditingId(null)
    if (title && title !== (s.title || '')) onRenameSession(s.id, title)
  }

  const togglePin = (id: string): void => {
    setPinned((prev) => {
      const next = prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id]
      writeIds(PINNED_KEY, next)
      return next
    })
  }

  const toggleArchive = (id: string): void => {
    setArchived((prev) => {
      const next = prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id]
      writeIds(ARCHIVED_KEY, next)
      return next
    })
  }

  const toggleExpanded = (key: string): void => {
    setExpanded((prev) => {
      const next = { ...prev, [key]: !(prev[key] ?? (key === normalizeDir(directory))) }
      try {
        localStorage.setItem(EXPANDED_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
  }

  const normalizedDirectory = normalizeDir(directory)
  const groupsByKey = new Map<string, ProjectGroup>()

  const addGroup = (group: ProjectGroup): ProjectGroup => {
    const existing = groupsByKey.get(group.key)
    if (existing) return existing
    groupsByKey.set(group.key, group)
    return group
  }

  for (const project of projects) {
    const key = normalizeDir(project.canonical)
    if (!key) continue
    addGroup({ key, name: baseName(project.canonical), directory: project.canonical, sessions: [] })
  }

  for (const session of sessions) {
    if (session.zone === 'image') {
      addGroup({
        key: '__studio',
        name: 'Estúdio de imagens',
        directory: null,
        sessions: [],
        special: 'studio'
      }).sessions.push(session)
      continue
    }
    const location = session.location?.directory
    if (!location) {
      addGroup({
        key: '__none',
        name: 'Sem projeto',
        directory: null,
        sessions: [],
        special: 'none'
      }).sessions.push(session)
      continue
    }
    const normalized = normalizeDir(location)
    const match = projects
      .filter((project) => {
        const root = normalizeDir(project.canonical)
        return root && (normalized === root || normalized.startsWith(`${root}/`))
      })
      .sort((a, b) => b.canonical.length - a.canonical.length)[0]
    if (match) {
      addGroup({
        key: normalizeDir(match.canonical),
        name: baseName(match.canonical),
        directory: match.canonical,
        sessions: []
      }).sessions.push(session)
    } else {
      addGroup({
        key: normalized,
        name: baseName(location),
        directory: location,
        sessions: []
      }).sessions.push(session)
    }
  }

  const normalizedQuery = query.trim().toLocaleLowerCase('pt-PT')
  const groups = [...groupsByKey.values()]
    .map((group) => ({
      ...group,
      sessions: group.sessions
        .filter((session) => showArchived || !archived.includes(session.id))
        .filter(
          (session) =>
            !normalizedQuery ||
            (session.title || '').toLocaleLowerCase('pt-PT').includes(normalizedQuery) ||
            session.id.toLocaleLowerCase('pt-PT').includes(normalizedQuery) ||
            group.name.toLocaleLowerCase('pt-PT').includes(normalizedQuery)
        )
        .sort((a, b) => {
          const aPinned = pinned.includes(a.id) ? 1 : 0
          const bPinned = pinned.includes(b.id) ? 1 : 0
          if (aPinned !== bPinned) return bPinned - aPinned
          return b.time.updated - a.time.updated
        })
    }))
    // Sem procura, escondemos projetos vazios que o motor criou sozinho.
    // O projeto aberto continua visível para se poder iniciar um chat nele.
    .filter(
      (group) =>
        group.sessions.length > 0 || (!!normalizedQuery && group.name.toLocaleLowerCase('pt-PT').includes(normalizedQuery)) || group.key === normalizedDirectory
    )
    .sort((a, b) => {
      const aActive = a.key === normalizedDirectory ? 1 : 0
      const bActive = b.key === normalizedDirectory ? 1 : 0
      if (aActive !== bActive) return bActive - aActive
      const aLatest = a.sessions[0]?.time.updated ?? 0
      const bLatest = b.sessions[0]?.time.updated ?? 0
      if (aLatest !== bLatest) return bLatest - aLatest
      return a.name.localeCompare(b.name, 'pt-PT')
    })

  const totalVisible = sessions.filter((session) => !archived.includes(session.id)).length
  const archivedCount = sessions.filter((session) => archived.includes(session.id)).length

  const handleSignOut = async (): Promise<void> => {
    setSigningOut(true)
    try {
      await signOut()
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <aside className={`sidebar${collapsed ? ' collapsed' : ''}`} aria-label="Projetos e sessões">
      <div className="brand">
        <img className="brand-logo" src={logo} alt="PXGG" />
        <div className="brand-text">
          <strong>PXGG</strong>
          <span>AGENT <b>·</b> workbench</span>
        </div>
      </div>

      <button className="btn-new" onClick={() => void onNewChat()} type="button">
        <IconPlus size={17} />
        <span>Novo chat</span>
        <kbd>+</kbd>
      </button>

      <label className="side-search">
        <IconSearch size={13} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Procurar chats ou projetos…"
          aria-label="Procurar chats ou projetos"
          spellCheck={false}
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} aria-label="Limpar procura">
            ×
          </button>
        )}
      </label>

      <div className="side-section side-sessions">
        <div className="side-label projects-label">
          <span>Projetos</span>
          <span className="projects-label-actions">
            <span className="side-count">{totalVisible}</span>
            <button
              type="button"
              className="side-label-btn"
              title="Abrir outra pasta como projeto"
              aria-label="Abrir outra pasta como projeto"
              onClick={onPickDirectory}
            >
              <IconFolderOpen size={13} />
            </button>
          </span>
        </div>

        <div className="project-list">
          {groups.map((group) => {
            const active = group.key === normalizedDirectory
            const open = normalizedQuery
              ? true
              : expanded[group.key] ?? (active || group.sessions.some((s) => pinned.includes(s.id)))
            return (
              <div className={`project-group${active ? ' active' : ''}`} key={group.key}>
                <div className="project-row">
                  <button
                    type="button"
                    className={`project-caret${open ? ' is-open' : ''}`}
                    aria-label={open ? 'Recolher projeto' : 'Expandir projeto'}
                    onClick={() => toggleExpanded(group.key)}
                  >
                    <IconChevronDown size={12} />
                  </button>
                  <button
                    type="button"
                    className="project-head"
                    title={group.directory ?? group.name}
                    onClick={() => {
                      if (group.directory && !active) onSelectDirectory(group.directory)
                      else toggleExpanded(group.key)
                    }}
                  >
                    <IconFolderOpen size={15} className="project-folder" />
                    <span className="project-name">{group.name}</span>
                    {group.sessions.length > 0 && (
                      <span className="project-count">{group.sessions.length}</span>
                    )}
                  </button>
                  {group.directory && (
                    <button
                      type="button"
                      className="project-add"
                      title={`Novo chat em ${group.name}`}
                      aria-label={`Novo chat em ${group.name}`}
                      onClick={() => void onNewChatInProject(group.directory!)}
                    >
                      <IconPlus size={13} />
                    </button>
                  )}
                </div>

                {open && (
                  <div className="project-sessions">
                    {group.sessions.map((s) => {
                      const working = s.id === workingSessionId
                      return (
                        <div
                          key={s.id}
                          className={`session-item${s.id === currentSessionId ? ' active' : ''}${s.paused ? ' paused' : ''}${archived.includes(s.id) ? ' archived' : ''}`}
                          onClick={() => {
                            if (editingId !== s.id) onSelectSession(s.id)
                          }}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              onSelectSession(s.id)
                            }
                          }}
                        >
                          <span className="session-icon">
                            {pinned.includes(s.id) ? (
                              <IconPin size={12} />
                            ) : s.zone === 'image' ? (
                              <IconImage size={13} />
                            ) : (
                              <IconChat size={13} />
                            )}
                          </span>
                          <span className="session-copy">
                            {editingId === s.id ? (
                              <input
                                ref={renameRef}
                                className="session-rename"
                                value={draft}
                                maxLength={120}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => setDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  e.stopPropagation()
                                  if (e.key === 'Enter') commitRename(s)
                                  if (e.key === 'Escape') {
                                    skipBlur.current = true
                                    setEditingId(null)
                                  }
                                }}
                                onBlur={() => {
                                  if (skipBlur.current) {
                                    skipBlur.current = false
                                    return
                                  }
                                  commitRename(s, true)
                                }}
                              />
                            ) : (
                              <>
                                <span className="session-title">{s.title || 'Nova conversa'}</span>
                                <span className={`session-meta${working ? ' working' : ''}`}>
                                  {working
                                    ? 'A trabalhar…'
                                    : s.paused
                                      ? 'Pausada'
                                      : relativeTime(s.time.updated)}
                                </span>
                              </>
                            )}
                          </span>
                          <span className="session-tools">
                            <button
                              className={`session-pin${pinned.includes(s.id) ? ' is-on' : ''}`}
                              type="button"
                              title={pinned.includes(s.id) ? 'Desafixar' : 'Fixar conversa'}
                              aria-label={pinned.includes(s.id) ? 'Desafixar' : 'Fixar conversa'}
                              onClick={(e) => {
                                e.stopPropagation()
                                togglePin(s.id)
                              }}
                            >
                              <IconPin size={12} />
                            </button>
                            <button
                              className={`session-archive${archived.includes(s.id) ? ' is-on' : ''}`}
                              type="button"
                              title={archived.includes(s.id) ? 'Desarquivar' : 'Arquivar conversa'}
                              aria-label={archived.includes(s.id) ? 'Desarquivar' : 'Arquivar conversa'}
                              onClick={(e) => {
                                e.stopPropagation()
                                toggleArchive(s.id)
                              }}
                            >
                              <IconArchive size={12} />
                            </button>
                            <button
                              className="session-edit"
                              type="button"
                              title="Renomear conversa"
                              aria-label="Renomear conversa"
                              onClick={(e) => {
                                e.stopPropagation()
                                beginRename(s)
                              }}
                            >
                              <IconEdit size={12} />
                            </button>
                            <button
                              className="session-del"
                              type="button"
                              title="Eliminar conversa"
                              aria-label="Eliminar conversa"
                              onClick={(e) => {
                                e.stopPropagation()
                                onDeleteSession(s.id)
                              }}
                            >
                              <IconTrash size={12} />
                            </button>
                          </span>
                        </div>
                      )
                    })}
                    {group.sessions.length === 0 && (
                      <div className="project-empty">Sem conversas</div>
                    )}
                  </div>
                )}
              </div>
            )
          })}

          {groups.length === 0 && (
            <div className="session-empty">
              <IconSparkle size={18} />
              <span>{query ? 'Nenhum chat encontrado' : 'Abre um projeto para começar'}</span>
            </div>
          )}

          {archivedCount > 0 && (
            <button
              type="button"
              className={`session-archived-toggle${showArchived ? ' is-on' : ''}`}
              onClick={() => setShowArchived((value) => !value)}
            >
              <IconArchive size={12} />
              {showArchived ? 'Ocultar arquivadas' : `Mostrar arquivadas (${archivedCount})`}
            </button>
          )}
        </div>
      </div>

      <button className="side-mcp" type="button" onClick={onOpenMcp} title="Ligar servidores MCP">
        <IconPlug size={15} />
        <span>Servidores MCP</span>
        <span className="side-mcp-hint">Roblox Studio</span>
      </button>

      <div className="side-account">
        <AccountAvatar user={user} />
        <span className="side-account-copy">
          <strong>{user.name || accountHandle(user.username) || user.email}</strong>
          <span title={user.email}>{accountHandle(user.username) || user.email}</span>
        </span>
        <button
          type="button"
          className="side-account-out"
          onClick={() => void handleSignOut()}
          disabled={signingOut}
          title="Sair da conta"
          aria-label="Sair da conta"
        >
          {signingOut ? '…' : 'Sair'}
        </button>
      </div>
    </aside>
  )
}
