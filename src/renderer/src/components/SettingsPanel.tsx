import { useEffect, useState } from 'react'
import { PERMISSION_MODES, type AppSettings, type PermissionMode } from '../../../shared/settings'
import {
  DEFAULT_PROVIDER_CONTEXT,
  DEFAULT_PROVIDER_OUTPUT,
  normalizeProviderModels,
  normalizeVisionModels,
  type CustomProviderInfo,
  type CustomProviderTestResult
} from '../../../shared/providers'
import type { UpdateCheck } from '../../../shared/diagnostics'
import type { ModelInfo } from '../types'
import {
  IconActivity,
  IconClose,
  IconEdit,
  IconPlus,
  IconRefresh,
  IconSettings,
  IconShield,
  IconTrash
} from './Icons'

interface Props {
  settings: AppSettings
  models: ModelInfo[]
  appVersion?: string
  engineVersion?: string
  onClose: () => void
  onSave: (patch: Partial<AppSettings>) => Promise<void>
  onProvidersChanged?: () => void | Promise<void>
  onDiagnostics: () => void
}

interface ProviderDraft {
  id: string
  name: string
  baseURL: string
  key: string
  models: string
  visionModels: string[]
  context: string
  output: string
}

const EMPTY_PROVIDER: ProviderDraft = {
  id: '',
  name: '',
  baseURL: '',
  key: '',
  models: '',
  visionModels: [],
  context: String(DEFAULT_PROVIDER_CONTEXT),
  output: String(DEFAULT_PROVIDER_OUTPUT)
}

function providerErrorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error:\s*/i, '').trim().slice(0, 320) || 'Não foi possível guardar o provedor.'
}

export default function SettingsPanel({
  settings,
  models,
  appVersion,
  engineVersion,
  onClose,
  onSave,
  onProvidersChanged,
  onDiagnostics
}: Props): JSX.Element {
  const [draft, setDraft] = useState<AppSettings>(settings)
  const [saving, setSaving] = useState(false)
  const [checking, setChecking] = useState(false)
  const [update, setUpdate] = useState<UpdateCheck | null>(null)
  const [customProviders, setCustomProviders] = useState<CustomProviderInfo[]>([])
  const [providerDraft, setProviderDraft] = useState<ProviderDraft>(EMPTY_PROVIDER)
  const [providerBusy, setProviderBusy] = useState(false)
  const [providerError, setProviderError] = useState<string | null>(null)
  const [providerNotice, setProviderNotice] = useState<string | null>(null)
  const [providerTest, setProviderTest] = useState<CustomProviderTestResult | null>(null)
  const [showKey, setShowKey] = useState(false)

  useEffect(() => setDraft(settings), [settings])

  useEffect(() => {
    let active = true
    window.oc.customProviders
      .list()
      .then((list) => {
        if (active) setCustomProviders(list)
      })
      .catch((error) => {
        if (active) setProviderError(providerErrorText(error))
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    return window.oc.updates.onChanged((value) => setUpdate(value))
  }, [])

  // A verificação automática corre em segundo plano; reflete aqui o resultado sem
  // interromper nada quando não há versão nova.
  useEffect(() => {
    let active = true
    window.oc.updates
      .check(true)
      .then((value) => {
        if (active && value.state !== 'disabled') setUpdate(value)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const modelValue = draft.defaultModel
    ? `${draft.defaultModel.providerID}/${draft.defaultModel.id}`
    : ''

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await onSave(draft)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const resetProviderForm = (): void => {
    setProviderDraft(EMPTY_PROVIDER)
    setProviderError(null)
    setProviderTest(null)
    setShowKey(false)
  }

  const editProvider = (provider: CustomProviderInfo): void => {
    setProviderDraft({
      id: provider.id,
      name: provider.name,
      baseURL: provider.baseURL,
      key: '',
      models: provider.models.join('\n'),
      visionModels: provider.visionModels ?? [],
      context: String(provider.context),
      output: String(provider.output)
    })
    setProviderError(null)
    setProviderNotice(null)
    setProviderTest(null)
    setShowKey(false)
  }

  const providerModels = normalizeProviderModels(providerDraft.models)
  const editingProvider = customProviders.find((provider) => provider.id === providerDraft.id) ?? null
  const hasStoredKey = Boolean(editingProvider?.hasKey)

  const toggleVisionModel = (modelID: string): void => {
    const selected = providerDraft.visionModels.includes(modelID)
    setProviderDraft({
      ...providerDraft,
      visionModels: selected
        ? providerDraft.visionModels.filter((id) => id !== modelID)
        : [...providerDraft.visionModels, modelID]
    })
  }

  const testProvider = async (): Promise<void> => {
    const baseURL = providerDraft.baseURL.trim()
    setProviderError(null)
    setProviderNotice(null)
    setProviderTest(null)
    if (!baseURL) {
      setProviderError('Indica o Base URL do provedor.')
      return
    }
    setProviderBusy(true)
    try {
      const result = await window.oc.customProviders.test({
        baseURL,
        ...(providerDraft.key.trim() ? { key: providerDraft.key.trim() } : {})
      })
      setProviderTest(result)
      if (result.ok && result.models.length === 0) {
        setProviderNotice('A ligação respondeu, mas não anunciou modelos. Podes escrevê-los à mão.')
      }
    } catch (error) {
      setProviderError(providerErrorText(error))
    } finally {
      setProviderBusy(false)
    }
  }

  const importTestedModels = (): void => {
    if (!providerTest?.models.length) return
    const current = normalizeProviderModels(providerDraft.models).join('\n')
    if (current && current !== providerTest.models.join('\n')) {
      if (!window.confirm('Substituir a lista de modelos pela lista devolvida pelo provedor?')) return
    }
    setProviderDraft({
      ...providerDraft,
      models: providerTest.models.join('\n'),
      visionModels: providerDraft.visionModels.filter((id) => providerTest.models.includes(id))
    })
    setProviderNotice('Modelos importados. Revê quais aceitam imagens antes de guardar.')
  }

  const removeStoredKey = async (): Promise<void> => {
    if (!providerDraft.id) return
    if (!window.confirm('Remover a chave guardada deste provedor? O provedor e os modelos mantêm-se.')) {
      return
    }
    setProviderBusy(true)
    setProviderError(null)
    setProviderNotice(null)
    try {
      setCustomProviders(await window.oc.customProviders.removeKey(providerDraft.id))
      setProviderNotice('Chave removida. O provedor continua configurado.')
      await onProvidersChanged?.()
    } catch (error) {
      setProviderError(providerErrorText(error))
    } finally {
      setProviderBusy(false)
    }
  }

  const choosePermissionMode = (mode: PermissionMode): void => {
    if (mode === 'auto' && draft.permissionMode !== 'auto') {
      const ok = window.confirm(
        'O modo Automático autoriza todas as ferramentas, incluindo escrita, shell e remoção, sem te perguntar. Ativa-o só se confiares no trabalho em curso. Queres continuar?'
      )
      if (!ok) return
    }
    setDraft({ ...draft, permissionMode: mode })
  }

  const submitProvider = async (): Promise<void> => {
    const name = providerDraft.name.trim()
    const models = normalizeProviderModels(providerDraft.models)
    setProviderError(null)
    setProviderNotice(null)
    if (!name) {
      setProviderError('Dá um nome ao provedor.')
      return
    }
    if (!models.length) {
      setProviderError('Indica pelo menos um modelo, um por linha.')
      return
    }
    if (!providerDraft.baseURL.trim()) {
      setProviderError('Indica o Base URL do provedor.')
      return
    }
    setProviderBusy(true)
    try {
      const next = await window.oc.customProviders.save({
        ...(providerDraft.id ? { id: providerDraft.id } : {}),
        name,
        baseURL: providerDraft.baseURL.trim(),
        models,
        visionModels: normalizeVisionModels(providerDraft.visionModels, models),
        context: Number(providerDraft.context) || DEFAULT_PROVIDER_CONTEXT,
        output: Number(providerDraft.output) || DEFAULT_PROVIDER_OUTPUT,
        ...(providerDraft.key.trim() ? { key: providerDraft.key.trim() } : {})
      })
      setCustomProviders(next)
      setProviderDraft(EMPTY_PROVIDER)
      setProviderTest(null)
      setShowKey(false)
      setProviderNotice(
        providerDraft.id
          ? 'Provedor atualizado. Os modelos já estão no seletor.'
          : 'Provedor adicionado. Escolhe o modelo no seletor.'
      )
      await onProvidersChanged?.()
    } catch (error) {
      setProviderError(providerErrorText(error))
    } finally {
      setProviderBusy(false)
    }
  }

  const removeProvider = async (provider: CustomProviderInfo): Promise<void> => {
    if (!window.confirm(`Remover o provedor ${provider.name}? A chave guardada neste computador também é apagada.`)) {
      return
    }
    setProviderBusy(true)
    setProviderError(null)
    setProviderNotice(null)
    try {
      setCustomProviders(await window.oc.customProviders.remove(provider.id))
      if (providerDraft.id === provider.id) {
        setProviderDraft(EMPTY_PROVIDER)
        setProviderTest(null)
        setShowKey(false)
      }
      setProviderNotice('Provedor removido.')
      await onProvidersChanged?.()
    } catch (error) {
      setProviderError(providerErrorText(error))
    } finally {
      setProviderBusy(false)
    }
  }

  const checkUpdates = async (): Promise<void> => {
    setChecking(true)
    try {
      await onSave(draft)
      setUpdate(await window.oc.updates.check())
    } catch (error) {
      setUpdate({
        state: 'error',
        currentVersion: appVersion ?? '',
        message: String(error).slice(0, 240)
      })
    } finally {
      setChecking(false)
    }
  }

  const downloadUpdate = async (): Promise<void> => {
    setChecking(true)
    try {
      setUpdate(await window.oc.updates.download())
    } catch (error) {
      setUpdate({
        state: 'error',
        currentVersion: appVersion ?? '',
        message: String(error).slice(0, 240)
      })
    } finally {
      setChecking(false)
    }
  }

  const installUpdate = async (): Promise<void> => {
    setUpdate(await window.oc.updates.install())
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="settings-panel" role="dialog" aria-modal="true" aria-label="Definições">
        <header className="modal-head">
          <span className="modal-title"><IconSettings size={16} /> Definições</span>
          <button className="modal-close" type="button" onClick={onClose} aria-label="Fechar definições">
            <IconClose size={15} />
          </button>
        </header>

        <div className="settings-body">
          <section className="settings-section">
            <div className="settings-section-head">
              <span><IconShield size={14} /> Permissões de ferramentas</span>
              <small>Como o agente reage a leitura, escrita e shell.</small>
            </div>
            <div className="permission-modes">
              {PERMISSION_MODES.map((mode) => (
                <label
                  key={mode.id}
                  className={`permission-mode${draft.permissionMode === mode.id ? ' active' : ''}`}
                >
                  <input
                    type="radio"
                    name="permission-mode"
                    value={mode.id}
                    checked={draft.permissionMode === mode.id}
                    onChange={() => choosePermissionMode(mode.id)}
                  />
                  <span>
                    <strong>{mode.label}</strong>
                    <small>{mode.detail}</small>
                  </span>
                </label>
              ))}
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <span>Modelo predefinido</span>
              <small>Aplicado quando abres uma conversa nova.</small>
            </div>
            <select
              className="settings-select"
              value={modelValue}
              onChange={(event) => {
                const value = event.target.value
                if (!value) {
                  setDraft({ ...draft, defaultModel: null })
                  return
                }
                const [providerID, ...rest] = value.split('/')
                setDraft({
                  ...draft,
                  defaultModel: { providerID, id: rest.join('/'), variant: null }
                })
              }}
            >
              <option value="">Escolher automaticamente</option>
              {models.map((model) => (
                <option key={`${model.providerID}/${model.id}`} value={`${model.providerID}/${model.id}`}>
                  {model.name} · {model.providerID}
                </option>
              ))}
            </select>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <span><IconPlus size={14} /> Provedores personalizados</span>
              <small>
                Adiciona um provedor OpenAI-compatible com a tua chave e o teu Base URL. Cada
                pessoa usa a sua própria chave; nada é partilhado com outros utilizadores.
              </small>
            </div>

            {customProviders.length > 0 && (
              <div className="custom-provider-list">
                {customProviders.map((provider) => (
                  <div className="custom-provider-item" key={provider.id}>
                    <div className="custom-provider-copy">
                      <strong>{provider.name}</strong>
                      <small>{provider.baseURL}</small>
                      <small>
                  {provider.models
                    .map((modelID) =>
                      provider.visionModels?.includes(modelID) ? `${modelID} (visão)` : modelID
                    )
                    .join(' · ')}
                </small>
                    </div>
                    <span className={`custom-provider-key ${provider.hasKey ? 'ok' : 'warn'}`}>
                      {provider.hasKey ? 'Chave guardada' : 'Sem chave'}
                    </span>
                    <button
                      className="custom-provider-action"
                      type="button"
                      title={`Editar ${provider.name}`}
                      aria-label={`Editar ${provider.name}`}
                      onClick={() => editProvider(provider)}
                      disabled={providerBusy}
                    >
                      <IconEdit size={13} />
                    </button>
                    <button
                      className="custom-provider-action danger"
                      type="button"
                      title={`Remover ${provider.name}`}
                      aria-label={`Remover ${provider.name}`}
                      onClick={() => void removeProvider(provider)}
                      disabled={providerBusy}
                    >
                      <IconTrash size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className={`custom-provider-form${providerDraft.id ? ' editing' : ''}`}>
              {providerDraft.id && (
                <small className="custom-provider-editing">
                  A editar <strong>{providerDraft.name}</strong>. Deixa a chave vazia para manteres a atual.
                </small>
              )}
              <div className="settings-row">
                <input
                  className="settings-input"
                  value={providerDraft.name}
                  onChange={(event) => setProviderDraft({ ...providerDraft, name: event.target.value })}
                  placeholder="Nome (ex.: BeaverAI)"
                  maxLength={60}
                  spellCheck={false}
                />
                <input
                  className="settings-input"
                  value={providerDraft.baseURL}
                  onChange={(event) => setProviderDraft({ ...providerDraft, baseURL: event.target.value })}
                  placeholder="Base URL (ex.: https://net.beaverai.org/v1)"
                  spellCheck={false}
                />
              </div>
              <input
                className="settings-input"
                type={showKey ? 'text' : 'password'}
                value={providerDraft.key}
                onChange={(event) => setProviderDraft({ ...providerDraft, key: event.target.value })}
                placeholder={providerDraft.id ? 'Nova API key (opcional)' : 'API key (opcional)'}
                autoComplete="off"
                spellCheck={false}
              />
              <div className="settings-row">
            <button
              className="btn-ghost"
              type="button"
              onClick={() => setShowKey((value) => !value)}
              disabled={providerBusy}
            >
              {showKey ? 'Ocultar chave' : 'Mostrar chave'}
            </button>
            {providerDraft.id && hasStoredKey && (
              <button
                className="btn-ghost danger"
                type="button"
                onClick={() => void removeStoredKey()}
                disabled={providerBusy}
              >
                Remover chave guardada
              </button>
            )}
          </div>
          {providerDraft.id && !hasStoredKey && (
            <p className="settings-note warn">
              Este provedor não tem chave guardada. Indica uma para os pedidos autenticados.
            </p>
          )}
          <textarea
                className="settings-input settings-textarea"
                value={providerDraft.models}
                onChange={(event) => setProviderDraft({ ...providerDraft, models: event.target.value })}
                placeholder={'Modelos, um por linha (ex.: blue/DeepSeek-V4.1-Flash)'}
                rows={2}
                spellCheck={false}
              />
              <div className="settings-row">
                <input
                  className="settings-input"
                  type="number"
                  value={providerDraft.context}
                  onChange={(event) => setProviderDraft({ ...providerDraft, context: event.target.value })}
                  placeholder="Contexto (tokens)"
                  min={4096}
                  max={2000000}
                  title="Janela de contexto em tokens"
                />
                <input
                  className="settings-input"
                  type="number"
                  value={providerDraft.output}
                  onChange={(event) => setProviderDraft({ ...providerDraft, output: event.target.value })}
                  placeholder="Saída máxima (tokens)"
                  min={1024}
                  max={262144}
                  title="Máximo de tokens na resposta"
                />
              </div>
              {providerModels.length > 0 && (
            <div className="custom-provider-vision">
              <span className="custom-provider-vision-title">Modelos com visão</span>
              <div className="custom-provider-vision-list">
                {providerModels.map((modelID) => (
                  <label key={modelID} className="custom-provider-vision-item">
                    <input
                      type="checkbox"
                      checked={providerDraft.visionModels.includes(modelID)}
                      onChange={() => toggleVisionModel(modelID)}
                    />
                    <span>{modelID}</span>
                  </label>
                ))}
              </div>
              <small className="settings-note">
                Marca os modelos que aceitam imagens. Os restantes ficam limitados a texto.
              </small>
            </div>
          )}
          <div className="custom-provider-form-actions">
            <button
              className="btn-ghost"
              type="button"
              onClick={() => void testProvider()}
              disabled={providerBusy || !providerDraft.baseURL.trim()}
            >
              Testar ligação
            </button>
            {providerTest?.ok && providerTest.models.length > 0 && (
              <button className="btn-ghost" type="button" onClick={importTestedModels} disabled={providerBusy}>
                Importar {providerTest.models.length} modelos
              </button>
            )}
                <button
                  className="btn-primary"
                  type="button"
                  onClick={() => void submitProvider()}
                  disabled={providerBusy}
                >
                  {providerBusy ? 'A guardar…' : providerDraft.id ? 'Guardar alterações' : 'Adicionar provedor'}
                </button>
                {providerDraft.id && (
                  <button className="btn-ghost" type="button" onClick={resetProviderForm} disabled={providerBusy}>
                    Cancelar
                  </button>
                )}
                {providerNotice && <span className="settings-note">{providerNotice}</span>}
              </div>
              {providerError && <p className="settings-note error">{providerError}</p>}
          {providerTest && (
            <p className={`settings-note ${providerTest.ok ? '' : 'error'}`}>
              {providerTest.message}
              {providerTest.ok && providerTest.insecure ? ' A ligação usa HTTP sem TLS; para produção usa HTTPS.' : ''}
            </p>
          )}
              <p className="settings-note">
                A chave fica guardada no motor local deste computador e não é enviada para o PXGG.
                Para o BeaverAI, cria uma conta em net.beaverai.org/account e cola aqui a chave
                <code> bn-…</code>.
              </p>
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <span>Conversas</span>
              <small>Controla o que acontece quando trocas de conversa a meio de um turno.</small>
            </div>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={draft.singleChatAtOnce}
                onChange={(event) => setDraft({ ...draft, singleChatAtOnce: event.target.checked })}
              />
              <span>Só uma conversa de cada vez</span>
            </label>
            <p className="settings-note">
              Ligado, o turno da conversa anterior é interrompido antes de abrires ou criares
              outra. Desliga para deixar vários chats a trabalhar em paralelo — cada um continua
              em segundo plano até voltares a ele.
            </p>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <span>Imagens</span>
              <small>Como o PXGG lê imagens quando o modelo escolhido não vê imagens.</small>
            </div>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={draft.freeVision}
                onChange={(event) => setDraft({ ...draft, freeVision: event.target.checked })}
              />
              <span>Ler imagens com OCR e leitor de visão gratuito</span>
            </label>
            <p className="settings-note">
              O texto de capturas de ecrã é reconhecido localmente pelo OCR do Windows. Quando
              não há texto suficiente (por exemplo, uma fotografia), a imagem é enviada ao
              leitor de visão gratuito BeaverAI para gerar uma descrição. Desliga esta opção
              para nunca enviares imagens para fora; nesse caso só o OCR local é usado.
            </p>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <span>Notificações</span>
              <small>Avisar quando um turno termina com a janela em segundo plano.</small>
            </div>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={draft.notifyOnFinish}
                onChange={(event) => setDraft({ ...draft, notifyOnFinish: event.target.checked })}
              />
              <span>Notificação nativa ao concluir</span>
            </label>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <span>Janela</span>
              <small>Escolhe o que acontece ao fechar a janela principal.</small>
            </div>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={draft.closeToTray}
                onChange={(event) => setDraft({ ...draft, closeToTray: event.target.checked })}
              />
              <span>Fechar para a bandeja</span>
            </label>
            <p className="settings-note">
              Com esta opção ligada, o × esconde a janela e mantém o motor e as conversas
              ativos. Usa o ícone do PXGG Agent na bandeja do sistema para voltar a abrir
              ou sair por completo.
            </p>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <span>Atualizações</span>
              <small>Versões novas chegam pelos GitHub Releases de DARKXITT/PXGG-Agent.</small>
            </div>
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={draft.autoUpdate}
                onChange={(event) => setDraft({ ...draft, autoUpdate: event.target.checked })}
              />
              <span>Procurar atualizações automaticamente</span>
            </label>
            <p className="settings-note">
              Com esta opção ligada, o PXGG Agent consulta o GitHub ao abrir e de 6 em 6
              horas. Só te avisa quando há uma versão nova; nada é transferido nem
              instalado sem o teu clique.
            </p>
            <div className="settings-row">
              <input
                className="settings-input"
                value={draft.updateUrl}
                onChange={(event) => setDraft({ ...draft, updateUrl: event.target.value })}
                placeholder="Opcional: outro feed genérico (pasta com o latest.yml)"
                spellCheck={false}
              />
              <button type="button" className="btn-ghost" onClick={() => void checkUpdates()} disabled={checking}>
                <IconRefresh size={14} />
                {checking ? 'A verificar…' : 'Verificar'}
              </button>
            </div>
            {update?.state === 'available' && (
            <button type="button" className="btn-primary" onClick={() => void downloadUpdate()} disabled={checking}>
              Transferir atualização
            </button>
          )}
          {update?.state === 'downloading' && (
            <div className="update-progress">
              <progress max={100} value={update.progress ?? 0} />
              <small>{update.progress ?? 0}%</small>
            </div>
          )}
          {update?.state === 'downloaded' && (
            <button type="button" className="btn-primary" onClick={() => void installUpdate()} disabled={checking}>
              Reiniciar e instalar
            </button>
          )}
          {update && (
              <p className={`settings-note ${update.state === 'error' ? ' error' : update.state === 'available' ? ' warn' : ''}`}>
                {update.message}
              </p>
            )}
          </section>

          <button type="button" className="settings-diagnostics" onClick={onDiagnostics}>
            <IconActivity size={15} />
            <span>
              <strong>Diagnóstico do sistema</strong>
              <small>Supabase, motor, modelos, permissões e atualizações.</small>
            </span>
          </button>
        </div>

        <footer className="modal-foot">
          <span className="settings-version">
            PXGG Agent {appVersion ? `v${appVersion}` : ''}
            {engineVersion ? ` · motor v${engineVersion}` : ''}
          </span>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={onClose}>Cancelar</button>
            <button type="button" className="btn-primary" onClick={() => void save()} disabled={saving}>
              {saving ? 'A guardar…' : 'Guardar'}
            </button>
          </div>
        </footer>
      </section>
    </div>
  )
}