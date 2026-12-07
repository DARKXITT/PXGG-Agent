import { useEffect, useRef, useState } from 'react'
import { IconBolt, IconCheck, IconClose, IconPlus, IconShield, IconTrash } from './Icons'
import type {
  JailbreakInfo,
  JailbreakState,
  JbSyncResult,
  JbValidateResult
} from '../types'

interface Props {
  state: JailbreakState | null
  onState: (state: JailbreakState) => void
  disabled?: boolean
}

const SOURCE_LABEL: Record<string, string> = {
  builtin: 'interno',
  local: 'local',
  marketplace: 'market'
}

export default function JailbreakPicker({ state, onState, disabled }: Props): JSX.Element {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [baseUrl, setBaseUrl] = useState('https://gambiarraapi.cloud')
  const [apiKey, setApiKey] = useState('')
  const [validateEndpoint, setValidateEndpoint] = useState('')
  const [listEndpoint, setListEndpoint] = useState('/api/jailbreaks')
  const [detailEndpoint, setDetailEndpoint] = useState('/api/jailbreaks/{id}')
  const [newName, setNewName] = useState('')
  const [newContent, setNewContent] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [previewText, setPreviewText] = useState('')
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open || !state) return
    setBaseUrl(state.config.baseUrl)
    setApiKey(state.config.apiKey)
    setValidateEndpoint(state.config.validateEndpoint)
    setListEndpoint(state.config.listEndpoint)
    setDetailEndpoint(state.config.detailEndpoint)
  }, [open, state?.config.baseUrl, state?.config.apiKey])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const active = state?.jailbreaks.find((jb) => jb.id === state.activeId) ?? null
  const config = state?.config

  const pushState = async (): Promise<void> => {
    onState((await window.oc.jb.state()) as JailbreakState)
  }

  const saveConfig = async (): Promise<void> => {
    await window.oc.jb.config({ baseUrl, apiKey, validateEndpoint, listEndpoint, detailEndpoint })
  }

  const handleValidate = async (): Promise<void> => {
    setBusy(true)
    setMessage('Validando chave…')
    try {
      await saveConfig()
      const res = (await window.oc.jb.validate()) as JbValidateResult
      setMessage(
        res.ok
          ? `Chave válida${res.endpoint ? ` · ${res.endpoint}` : ''}`
          : `Falha: ${res.error ?? 'chave rejeitada'}`
      )
      await pushState()
    } catch (e) {
      setMessage(`Falha: ${String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const handleSync = async (): Promise<void> => {
    setBusy(true)
    setMessage('Buscando JBs no marketplace…')
    try {
      await saveConfig()
      const res = (await window.oc.jb.sync()) as JbSyncResult
      setMessage(res.ok ? `${res.count} JBs sincronizados` : `Falha: ${res.error ?? 'sync'}`)
      await pushState()
    } catch (e) {
      setMessage(`Falha: ${String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const handleSetActive = async (id: string | null): Promise<void> => {
    try {
      onState((await window.oc.jb.setActive(id)) as JailbreakState)
      setMessage(id ? 'AUTO JB ativado' : 'AUTO JB desativado')
    } catch (e) {
      setMessage(`Falha: ${String(e)}`)
    }
  }

  const handleAddLocal = async (): Promise<void> => {
    if (!newName.trim() || !newContent.trim()) {
      setMessage('Preencha nome e conteúdo do JB')
      return
    }
    setBusy(true)
    try {
      onState(
        (await window.oc.jb.addLocal({
          name: newName,
          content: newContent
        })) as JailbreakState
      )
      setNewName('')
      setNewContent('')
      setMessage('JB local salvo')
    } catch (e) {
      setMessage(`Falha: ${String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const handleRemoveLocal = async (jb: JailbreakInfo): Promise<void> => {
    try {
      onState((await window.oc.jb.removeLocal(jb.id)) as JailbreakState)
      setMessage('JB local removido')
    } catch (e) {
      setMessage(`Falha: ${String(e)}`)
    }
  }

  const handlePreview = async (jb: JailbreakInfo): Promise<void> => {
    if (preview === jb.id) {
      setPreview(null)
      return
    }
    try {
      const content = (await window.oc.jb.content(jb.id)) as string
      setPreview(jb.id)
      setPreviewText(content)
    } catch (e) {
      setMessage(`Falha: ${String(e)}`)
    }
  }

  return (
    <div className="jb-picker" ref={boxRef}>
      <button
        className={`jb-trigger ${active ? 'active' : ''} ${open ? 'open' : ''}`}
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        title={
          active
            ? `AUTO JB ativo: ${active.name} — clique para gerir`
            : 'AUTO JB (opcional) — aplicar jailbreak à IA em uso'
        }
        aria-pressed={Boolean(active)}
      >
        <IconShield size={14} />
        <span>AUTO JB</span>
        {active ? <span className="jb-dot" aria-hidden="true" /> : null}
      </button>

      {open && (
        <>
          <div className="jb-backdrop" onClick={() => setOpen(false)} />
          <div className="jb-menu">
            <div className="jb-head">
              <div className="jb-head-icon"><IconShield size={17} /></div>
              <div className="jb-head-copy">
                <strong>AUTO JB</strong>
                <span>jailbreak aplicado à IA em uso</span>
              </div>
              <button className="jb-close" type="button" onClick={() => setOpen(false)} title="Fechar">
                <IconClose size={15} />
              </button>
            </div>

            <div className="jb-active">
              {active ? (
                <>
                  <span className="jb-active-tag"><IconCheck size={10} /> ativo</span>
                  <span className="jb-active-name">{active.name}</span>
                  <button type="button" onClick={() => void handleSetActive(null)}>
                    desativar
                  </button>
                </>
              ) : (
                <span className="jb-active-none"><IconBolt size={13} /> nenhum JB ativo</span>
              )}
            </div>

            <div className="jb-scroll">
              <section className="jb-section">
                <h4>Marketplace</h4>
                <div className="jb-field">
                  <label>Base URL</label>
                  <input
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://gambiarraapi.cloud"
                  />
                </div>
                <div className="jb-field">
                  <label>API key</label>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="chave do marketplace"
                    autoComplete="off"
                  />
                </div>
                <div className="jb-row">
                  <div className="jb-field">
                    <label>Validação (opcional)</label>
                    <input
                      value={validateEndpoint}
                      onChange={(e) => setValidateEndpoint(e.target.value)}
                      placeholder="/api/validate"
                    />
                  </div>
                  <div className="jb-field">
                    <label>Lista (opcional)</label>
                    <input
                      value={listEndpoint}
                      onChange={(e) => setListEndpoint(e.target.value)}
                      placeholder="/api/jailbreaks"
                    />
                  </div>
                </div>
                <div className="jb-field">
                  <label>Detalhe (opcional, use {'{id}'})</label>
                  <input
                    value={detailEndpoint}
                    onChange={(e) => setDetailEndpoint(e.target.value)}
                    placeholder="/api/jailbreaks/{id}"
                  />
                </div>
                <div className="jb-actions">
                  <button type="button" onClick={() => void handleValidate()} disabled={busy}>
                    <IconCheck size={13} /> Validar chave
                  </button>
                  <button type="button" onClick={() => void handleSync()} disabled={busy}>
                    <IconBolt size={13} /> Sincronizar
                  </button>
                </div>
                <div className="jb-status">
                  <span
                    className={`jb-key-state ${
                      config?.valid === true ? 'ok' : config?.valid === false ? 'bad' : ''
                    }`}
                  >
                    {config?.valid === true
                      ? 'chave válida'
                      : config?.valid === false
                        ? 'chave inválida'
                        : 'chave não validada'}
                  </span>
                  {state?.lastSync ? ` · sync ${new Date(state.lastSync).toLocaleString('pt-PT')}` : ''}
                </div>
              </section>

              <section className="jb-section">
                <h4>JBs disponíveis</h4>
                <div className="jb-list">
                  {(state?.jailbreaks ?? []).map((jb) => (
                    <div
                      key={jb.id}
                      className={`jb-item ${jb.id === state?.activeId ? 'active' : ''}`}
                    >
                      <button
                        className="jb-item-main"
                        type="button"
                        onClick={() => void handleSetActive(jb.id)}
                      >
                        <span className="jb-item-name">{jb.name}</span>
                        <span className="jb-item-desc">{jb.description ?? jb.category ?? jb.id}</span>
                      </button>
                      <div className="jb-item-side">
                        <span className="jb-badge">{SOURCE_LABEL[jb.source] ?? jb.source}</span>
                        <button type="button" onClick={() => void handlePreview(jb)} title="Ver conteúdo">
                          ver
                        </button>
                        {jb.source === 'local' && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveLocal(jb)}
                            title="Remover"
                          >
                            <IconTrash size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {!state?.jailbreaks.length && <div className="jb-empty">sem JBs disponíveis</div>}
                </div>
                {preview && (
                  <textarea className="jb-preview" readOnly value={previewText} rows={6} />
                )}
              </section>

              <section className="jb-section">
                <h4>JB local</h4>
                <div className="jb-field">
                  <label>Nome</label>
                  <input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="meu JB"
                  />
                </div>
                <div className="jb-field">
                  <label>Prompt / regra completa</label>
                  <textarea
                    value={newContent}
                    onChange={(e) => setNewContent(e.target.value)}
                    placeholder="cole aqui o JB completo"
                    rows={4}
                  />
                </div>
                <div className="jb-actions">
                  <button type="button" onClick={() => void handleAddLocal()} disabled={busy}>
                    <IconPlus size={13} /> Guardar JB local
                  </button>
                </div>
              </section>

              {message && <div className="jb-message">{message.trim()}</div>}
            </div>
          </div>
        </>
      )}
    </div>
  )
}