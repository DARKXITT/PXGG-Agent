import { useEffect, useMemo, useState } from 'react'
import {
  MCP_CATALOG,
  MCP_ROBLOX_HINT,
  MCP_ROBLOX_ID,
  commandToLine,
  mcpSlug,
  splitCommandLine,
  validateMcpServer,
  normalizeMcpServer,
  type McpCatalogEntry,
  type McpServerInfo,
  type McpServerState
} from '../../../shared/mcp'
import {
  IconClose,
  IconEdit,
  IconPlus,
  IconRefresh,
  IconSparkle,
  IconTrash
} from './Icons'

interface Props {
  onClose: () => void
}

interface Draft {
  id: string
  name: string
  transport: 'local' | 'remote'
  command: string
  url: string
  env: string
  headers: string
  editing: boolean
}

const EMPTY_DRAFT: Draft = {
  id: '',
  name: '',
  transport: 'local',
  command: '',
  url: '',
  env: '',
  headers: '',
  editing: false
}

const STATUS_LABEL: Record<McpServerState['status'], string> = {
  connected: 'Ligado',
  pending: 'A ligar',
  failed: 'Falhou',
  disabled: 'Desligado'
}

function pairsToText(pairs: Record<string, string>): string {
  return Object.entries(pairs)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')
}

function textToPairs(value: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of value.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const index = trimmed.indexOf('=')
    const key = (index >= 0 ? trimmed.slice(0, index) : trimmed).trim()
    const entry = index >= 0 ? trimmed.slice(index + 1).trim() : ''
    if (key) out[key] = entry
  }
  return out
}

function statusTone(status: McpServerState['status']): 'ok' | 'warn' | 'error' {
  if (status === 'connected') return 'ok'
  if (status === 'failed') return 'error'
  return 'warn'
}

function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error:\s*(invoking remote method[^:]*:\s*)?/i, '').trim().slice(0, 320) ||
    'Não foi possível falar com o motor.'
}

export default function McpPanel({ onClose }: Props): JSX.Element {
  const [servers, setServers] = useState<McpServerState[]>([])
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<'servers' | 'catalog'>('servers')
  const [query, setQuery] = useState('')

  const load = (): void => {
    window.oc.mcp
      .list()
      .then((list) => setServers(list ?? []))
      .catch((e) => setError(errorText(e)))
  }

  useEffect(load, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  // O motor liga os servidores em segundo plano; enquanto houver algum em
  // espera voltamos a pedir o estado.
  useEffect(() => {
    if (!servers.some((s) => s.status === 'pending')) return
    const timer = setTimeout(load, 2500)
    return () => clearTimeout(timer)
  }, [servers])

  const installed = useMemo(() => new Set(servers.map((s) => s.id)), [servers])

  const run = async (key: string, action: () => Promise<McpServerState[]>, message?: string): Promise<void> => {
    setBusy(key)
    setError(null)
    setNotice(null)
    try {
      const list = await action()
      setServers(list ?? [])
      if (message) setNotice(message)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(null)
    }
  }

  const editServer = (server: McpServerState): void => {
    setTab('servers')
    setDraft({
      id: server.id,
      name: server.name,
      transport: server.transport,
      command: commandToLine(server.command),
      url: server.url,
      env: pairsToText(server.env),
      headers: pairsToText(server.headers),
      editing: true
    })
    setError(null)
    setNotice(null)
  }

  const submit = async (): Promise<void> => {
    const id = draft.editing ? draft.id : mcpSlug(draft.name) || mcpSlug(draft.command)
    const server: McpServerInfo = normalizeMcpServer({
      id,
      name: draft.name || draft.command || draft.url,
      transport: draft.transport,
      command: splitCommandLine(draft.command),
      url: draft.url,
      env: textToPairs(draft.env),
      headers: textToPairs(draft.headers),
      enabled: servers.find((s) => s.id === id)?.enabled ?? true,
      updatedAt: Date.now()
    })
    const problem = validateMcpServer(server)
    if (!server.id) {
      setError('Dá um nome ao servidor (letras, números e hífenes).')
      return
    }
    if (problem) {
      setError(problem)
      return
    }
    await run(
      'save',
      () => window.oc.mcp.save(server),
      draft.editing ? 'Servidor atualizado.' : 'Servidor adicionado. O agente já tem as ferramentas dele.'
    )
    setDraft(EMPTY_DRAFT)
  }

  const install = async (entry: McpCatalogEntry): Promise<void> => {
    if (entry.env?.length) {
      setDraft({
        id: entry.id,
        name: entry.name,
        transport: entry.transport,
        command: commandToLine(entry.command ?? []),
        url: entry.url ?? '',
        env: entry.env.map((key) => key + '=').join('\n'),
        headers: '',
        editing: false
      })
      setTab('servers')
      setNotice('Preenche ' + entry.env.join(', ') + ' e confirma em Adicionar.')
      setError(null)
      return
    }
    await run(
      entry.id,
      () => window.oc.mcp.install(entry.id),
      entry.id === MCP_ROBLOX_ID
        ? 'Roblox Studio adicionado. A ligar ao motor…'
        : `${entry.name} adicionado. A ligar…`
    )
    setTab('servers')
  }

  const visibleCatalog = MCP_CATALOG.filter((entry) => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return `${entry.name} ${entry.summary} ${entry.category}`.toLowerCase().includes(q)
  })
  const categories = [...new Set(visibleCatalog.map((entry) => entry.category))]

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="settings-panel mcp-panel" role="dialog" aria-modal="true" aria-label="MCP">
        <header className="modal-head">
          <span className="modal-title"><IconSparkle size={16} /> MCP</span>
          <button className="modal-close" type="button" onClick={onClose} aria-label="Fechar MCP">
            <IconClose size={15} />
          </button>
        </header>

        <div className="mcp-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'servers'}
            className={tab === 'servers' ? 'active' : ''}
            onClick={() => setTab('servers')}
          >
            Os meus servidores
            <span className="mcp-tab-count">{servers.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'catalog'}
            className={tab === 'catalog' ? 'active' : ''}
            onClick={() => setTab('catalog')}
          >
            Loja
          </button>
          <button type="button" className="mcp-refresh" title="Atualizar estado" onClick={load}>
            <IconRefresh size={14} />
          </button>
        </div>

        <div className="settings-body">
          {(error || notice) && (
            <p className={`settings-note ${error ? 'error' : ''}`}>{error ?? notice}</p>
          )}

          {tab === 'servers' && (
            <>
              <section className="settings-section">
                <div className="settings-section-head">
                  <span><IconSparkle size={14} /> Servidores ligados</span>
                  <small>
                    Cada servidor dá ferramentas novas ao agente. Ficam guardados no motor e
                    ligam-se sozinhos ao abrir a app.
                  </small>
                </div>

                {servers.length === 0 && (
                  <div className="mcp-empty">
                    <p className="settings-note">
                      Ainda não tens servidores. A Loja já traz o Roblox Studio e outras
                      ferramentas prontas a ligar.
                    </p>
                    <button type="button" className="btn-primary" onClick={() => setTab('catalog')}>
                      Abrir loja
                    </button>
                  </div>
                )}

                <div className="mcp-list">
                  {servers.map((server) => (
                    <div className="mcp-item" key={server.id}>
                      <div className="mcp-item-head">
                        <strong>{server.name}</strong>
                        <span className={`mcp-badge ${statusTone(server.status)}`}>
                          {STATUS_LABEL[server.status]}
                        </span>
                      </div>
                      <small className="mcp-item-detail">
                        {server.transport === 'local' ? commandToLine(server.command) : server.url}
                      </small>
                      {server.error && <small className="settings-note error">{server.error}</small>}
                      {server.id === MCP_ROBLOX_ID && (
                        <small className="mcp-item-detail">{MCP_ROBLOX_HINT}</small>
                      )}
                      {server.builtin && (
                        <small className="mcp-item-detail">
                          Embutido no PXGG. Podes ativar ou desativar, mas não editar.
                        </small>
                      )}
                      <div className="mcp-item-actions">
                        <label className="mcp-switch">
                          <input
                            type="checkbox"
                            checked={server.enabled}
                            onChange={(event) =>
                              void run(server.id, () =>
                                window.oc.mcp.toggle(server.id, event.target.checked)
                              )
                            }
                          />
                          <span>Ativo</span>
                        </label>
                        {!server.builtin && (
                          <>
                            <button
                              className="custom-provider-action"
                              type="button"
                              title="Editar"
                              onClick={() => editServer(server)}
                            >
                              <IconEdit size={13} />
                            </button>
                            <button
                              className="custom-provider-action danger"
                              type="button"
                              title="Remover"
                              disabled={busy === server.id}
                              onClick={() =>
                                void run(server.id, () => window.oc.mcp.remove(server.id), 'Servidor removido.')
                              }
                            >
                              <IconTrash size={13} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="settings-section">
                <div className="settings-section-head">
                  <span><IconPlus size={14} /> {draft.editing ? 'Editar servidor' : 'Adicionar servidor'}</span>
                  <small>
                    Local (stdio): um comando arranca o servidor. Remoto HTTP: um URL e, se
                    precisar, um header de autorização.
                  </small>
                </div>
                <div className="custom-provider-form">
                  <div className="settings-row">
                    <input
                      className="settings-input"
                      placeholder="Nome, por exemplo Roblox Studio"
                      value={draft.name}
                      maxLength={60}
                      disabled={draft.editing}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    />
                    <select
                      className="settings-select mcp-transport"
                      value={draft.transport}
                      onChange={(e) =>
                        setDraft({ ...draft, transport: e.target.value as Draft['transport'] })
                      }
                    >
                      <option value="local">Local</option>
                      <option value="remote">Remoto</option>
                    </select>
                  </div>
                  {draft.transport === 'local' ? (
                    <>
                      <input
                        className="settings-input"
                        placeholder="npx -y pacote-mcp@latest"
                        value={draft.command}
                        spellCheck={false}
                        onChange={(e) => setDraft({ ...draft, command: e.target.value })}
                      />
                      <textarea
                        className="settings-input settings-textarea"
                        placeholder="Variáveis de ambiente, uma por linha: CHAVE=valor"
                        value={draft.env}
                        spellCheck={false}
                        onChange={(e) => setDraft({ ...draft, env: e.target.value })}
                      />
                    </>
                  ) : (
                    <>
                      <input
                        className="settings-input"
                        placeholder="https://exemplo.com/mcp"
                        value={draft.url}
                        spellCheck={false}
                        onChange={(e) => setDraft({ ...draft, url: e.target.value })}
                      />
                      <textarea
                        className="settings-input settings-textarea"
                        placeholder="Headers, um por linha: Authorization=Bearer token"
                        value={draft.headers}
                        spellCheck={false}
                        onChange={(e) => setDraft({ ...draft, headers: e.target.value })}
                      />
                    </>
                  )}
                  <div className="custom-provider-form-actions">
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={busy === 'save'}
                      onClick={() => void submit()}
                    >
                      {draft.editing ? 'Guardar' : 'Adicionar'}
                    </button>
                    {draft.editing && (
                      <button type="button" className="btn-ghost" onClick={() => setDraft(EMPTY_DRAFT)}>
                        Cancelar edição
                      </button>
                    )}
                  </div>
                </div>
              </section>
            </>
          )}

          {tab === 'catalog' && (
            <>
              <input
                className="settings-input"
                placeholder="Procurar servidores MCP…"
                value={query}
                spellCheck={false}
                onChange={(e) => setQuery(e.target.value)}
              />
              {categories.map((category) => (
                <section className="settings-section" key={category}>
                  <div className="settings-section-head">
                    <span>{category}</span>
                  </div>
                  {visibleCatalog
                    .filter((entry) => entry.category === category)
                    .map((entry) => {
                      const done = installed.has(entry.id)
                      return (
                        <div className="mcp-card" key={entry.id}>
                          <div className="mcp-card-head">
                            <strong>{entry.name}</strong>
                            {done && <span className="mcp-badge ok">Adicionado</span>}
                          </div>
                          <p className="mcp-card-summary">{entry.summary}</p>
                          <small className="mcp-item-detail">{entry.detail}</small>
                          {entry.env?.length ? (
                            <small className="mcp-item-detail">
                              Variáveis: {entry.env.join(', ')} — pedidas ao clicar em Adicionar.
                            </small>
                          ) : null}
                          <div className="mcp-item-actions">
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={busy === entry.id}
                              onClick={() => void install(entry)}
                            >
                              {done ? 'Readicionar' : 'Adicionar'}
                            </button>
                            {entry.docs && (
                              <button
                                type="button"
                                className="btn-ghost"
                                onClick={() => void window.oc.openExternal(entry.docs as string)}
                              >
                                Documentação
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                </section>
              ))}
              <p className="settings-note">
                Já existe um servidor com o nome? O motor usa o do PXGG. Servidores que outro
                cliente (Gambiarra, por exemplo) tenha configurado continuam a funcionar.
              </p>
            </>
          )}
        </div>

        <footer className="modal-foot">
          <span className="settings-version">
            {servers.filter((s) => s.enabled && s.status === 'connected').length} de {servers.length} ligados
          </span>
          <div className="modal-actions">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setTab(tab === 'catalog' ? 'servers' : 'catalog')}
            >
              {tab === 'catalog' ? 'Os meus servidores' : 'Ver loja'}
            </button>
            <button type="button" className="btn-primary" onClick={onClose}>Fechar</button>
          </div>
        </footer>
      </section>
    </div>
  )
}
