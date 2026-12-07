import { useEffect, useMemo, useRef, useState } from 'react'
import { IconBolt, IconClose, IconSearch } from './Icons'

export interface CommandItem {
  id: string
  label: string
  description?: string
  shortcut?: string
  disabled?: boolean
  run: () => void
}

interface Props {
  commands: CommandItem[]
  onClose: () => void
}

export default function CommandPalette({ commands, onClose }: Props): JSX.Element {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return commands
    return commands.filter((command) =>
      `${command.label} ${command.description ?? ''}`.toLocaleLowerCase().includes(needle)
    )
  }, [commands, query])

  useEffect(() => {
    setIndex(0)
  }, [query])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  useEffect(() => {
    const active = listRef.current?.querySelector('[data-active="true"]')
    active?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const run = (command: CommandItem | undefined): void => {
    if (!command || command.disabled) return
    onClose()
    command.run()
  }

  return (
    <div
      className="command-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="command-palette" role="dialog" aria-modal="true" aria-label="Paleta de comandos">
        <div className="command-search">
          <IconSearch size={15} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setIndex((value) => (filtered.length ? (value + 1) % filtered.length : 0))
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                setIndex((value) => (filtered.length ? (value - 1 + filtered.length) % filtered.length : 0))
              } else if (event.key === 'Enter') {
                event.preventDefault()
                run(filtered[index])
              }
            }}
            placeholder="Digite um comando…"
            aria-label="Procurar comando"
          />
          <kbd>Esc</kbd>
          <button type="button" className="command-close" onClick={onClose} aria-label="Fechar paleta">
            <IconClose size={14} />
          </button>
        </div>

        <div className="command-list" ref={listRef} role="listbox">
          {filtered.length ? (
            filtered.map((command, itemIndex) => (
              <button
                key={command.id}
                type="button"
                role="option"
                aria-selected={itemIndex === index}
                data-active={itemIndex === index}
                className={`command-item${itemIndex === index ? ' active' : ''}${command.disabled ? ' disabled' : ''}`}
                onMouseEnter={() => setIndex(itemIndex)}
                onClick={() => run(command)}
                disabled={command.disabled}
              >
                <span className="command-icon"><IconBolt size={13} /></span>
                <span className="command-copy">
                  <strong>{command.label}</strong>
                  {command.description && <small>{command.description}</small>}
                </span>
                {command.shortcut && <kbd>{command.shortcut}</kbd>}
              </button>
            ))
          ) : (
            <div className="command-empty">Nenhum comando encontrado.</div>
          )}
        </div>

        <footer className="command-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> navegar</span>
          <span><kbd>Enter</kbd> executar</span>
          <span><kbd>Esc</kbd> fechar</span>
        </footer>
      </section>
    </div>
  )
}
