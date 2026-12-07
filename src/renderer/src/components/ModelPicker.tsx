import { useEffect, useMemo, useState } from 'react'
import { formatTokens } from '../context'
import { IconCheck, IconChevronDown, IconCube, IconSearch } from './Icons'
import type { ModelInfo, ModelRef, ProviderInfo } from '../types'

interface Props {
  models: ModelInfo[]
  providers: ProviderInfo[]
  selected: ModelRef | null
  onSelect: (ref: ModelRef, model: ModelInfo) => void
}

const PROVIDER_ORDER = ['opencode', 'beaverai', 'pollinations']

export default function ModelPicker({ models, providers, selected, onSelect }: Props): JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [visionOnly, setVisionOnly] = useState(false)

  const providerName = (id: string): string =>
    providers.find((p) => p.id === id)?.name ?? id

  const grouped = useMemo(() => {
    const q = query.toLowerCase()
    const byProvider = new Map<string, ModelInfo[]>()
    for (const m of models) {
      if (q && !`${m.name} ${m.id}`.toLowerCase().includes(q)) continue
      if (visionOnly && !m.capabilities?.input?.includes('image')) continue
      const list = byProvider.get(m.providerID) ?? []
      list.push(m)
      byProvider.set(m.providerID, list)
    }
    const ids = [...byProvider.keys()].sort((a, b) => {
      const ia = PROVIDER_ORDER.indexOf(a)
      const ib = PROVIDER_ORDER.indexOf(b)
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
    })
    return ids.map((id) => ({
      id,
      name: providerName(id),
      models: byProvider.get(id)!.sort((a, b) => a.name.localeCompare(b.name))
    }))
  }, [models, providers, query, visionOnly])

  const current = selected
    ? models.find((m) => m.id === selected.id && m.providerID === selected.providerID)
    : null

  const close = (): void => {
    setOpen(false)
    setQuery('')
    setVisionOnly(false)
  }

  useEffect(() => {
    if (!open) return
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <div className="model-picker">
      <button
        className={`mp-trigger${open ? ' open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        type="button"
        title="Selecionar modelo"
      >
        <IconCube size={14} />
        <span className="mp-name">{current?.name ?? 'Selecionar modelo'}</span>
        <IconChevronDown size={12} className="mp-caret" />
      </button>

      {open && (
        <>
          <div className="mp-backdrop" onClick={close} />
          <div className="mp-menu">
            <div className="mp-search-wrap">
              <IconSearch size={14} />
              <input
                autoFocus
                className="mp-search"
                placeholder="Procurar modelo…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    close()
                  }
                  if (e.key === 'Enter') {
                    const first = grouped[0]?.models[0]
                    if (first) {
                      onSelect({ id: first.id, providerID: first.providerID }, first)
                      close()
                    }
                  }
                }}
              />
              <label className="mp-vision-filter" title="Mostrar só modelos que aceitam imagens">
              <input
                type="checkbox"
                checked={visionOnly}
                onChange={(event) => setVisionOnly(event.target.checked)}
              />
              <span>visão</span>
            </label>
            <kbd>esc</kbd>
            </div>
            <div className="mp-scroll">
              {grouped.map((group) => (
                <div key={group.id} className="mp-group">
                  <div className="mp-group-title">{group.name}</div>
                  {group.models.map((m) => {
                    const active = selected?.id === m.id && selected?.providerID === m.providerID
                    return (
                      <button
                        key={`${m.providerID}/${m.id}`}
                        type="button"
                        className={`mp-item${active ? ' active' : ''}`}
                        onClick={() => {
                          onSelect({ id: m.id, providerID: m.providerID }, m)
                          close()
                        }}
                      >
                        <span className="mp-item-icon"><IconCube size={13} /></span>
                        <span className="mp-item-name">{m.name}</span>
                        {m.limit?.context ? (
                          <span className="mp-limit" title="Janela de contexto do modelo">
                            {formatTokens(m.limit.context)}
                          </span>
                        ) : null}
                        {m.capabilities?.input?.includes('image') && (
              <span className="mp-badge vision" title="Aceita imagens">
                visão
              </span>
            )}
            <span className="mp-badge">{m.family ?? m.providerID}</span>
                        {active && <IconCheck size={14} className="mp-check" />}
                      </button>
                    )
                  })}
                </div>
              ))}
              {grouped.length === 0 && <div className="mp-empty">Nenhum modelo encontrado</div>}
            </div>
          </div>
        </>
      )}
    </div>
  )
}