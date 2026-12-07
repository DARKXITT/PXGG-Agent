import { useEffect, useState, type MouseEvent } from 'react'
import logo from '../assets/logo-mark.png'
import {
  IconClose,
  IconGridPlus,
  IconGrip,
  IconMaximize,
  IconMenu,
  IconMinus,
  IconPlus,
  IconRestore,
  IconSearch,
  IconSettings
} from './Icons'

interface Props {
  title: string
  version?: string
  sidebarCollapsed: boolean
  onToggleSidebar: () => void
  onNewWindow: () => void
  onPickDirectory: () => void
  onOpenPalette: () => void
  onOpenSettings: () => void
}

export default function TitleBar({
  title,
  version,
  sidebarCollapsed,
  onToggleSidebar,
  onNewWindow,
  onPickDirectory,
  onOpenPalette,
  onOpenSettings
}: Props): JSX.Element {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    let alive = true
    void window.oc.win
      .isMaximized()
      .then((v) => {
        if (alive) setMaximized(v)
      })
      .catch(() => undefined)
    const off = window.oc.win.onMaximized((v) => setMaximized(v))
    return () => {
      alive = false
      off()
    }
  }, [])

  const onDoubleClick = (e: MouseEvent<HTMLElement>): void => {
    const target = e.target as HTMLElement
    if (target.closest('button, .titlebar-tab')) return
    window.oc.win.toggleMaximize()
  }

  return (
    <header className="titlebar" onDoubleClick={onDoubleClick}>
      <div className="titlebar-left">
        <button
          className={`titlebar-btn${sidebarCollapsed ? '' : ' is-on'}`}
          type="button"
          title={sidebarCollapsed ? 'Mostrar barra lateral' : 'Ocultar barra lateral'}
          aria-label={sidebarCollapsed ? 'Mostrar barra lateral' : 'Ocultar barra lateral'}
          onClick={onToggleSidebar}
        >
          <IconMenu size={16} />
        </button>

        <button
          className="titlebar-btn"
          type="button"
          title="Abrir projeto"
          aria-label="Abrir projeto"
          onClick={onPickDirectory}
        >
          <IconGridPlus size={16} />
        </button>

        <button
          className="titlebar-btn"
          type="button"
          title="Abrir paleta de comandos (Ctrl+K)"
          aria-label="Abrir paleta de comandos"
          onClick={onOpenPalette}
        >
          <IconSearch size={15} />
        </button>

        <button
          className="titlebar-btn"
          type="button"
          title="Definições (Ctrl+,)"
          aria-label="Definições"
          onClick={onOpenSettings}
        >
          <IconSettings size={15} />
        </button>

        <div className="titlebar-tab" title={title}>
          <img className="titlebar-tab-icon" src={logo} alt="" />
          <span className="titlebar-tab-label">{title}</span>
          <span className="titlebar-tab-grip"><IconGrip size={12} /></span>
        </div>

        <button
          className="titlebar-btn titlebar-plus"
          type="button"
          title="Nova janela"
          aria-label="Nova janela"
          onClick={onNewWindow}
        >
          <IconPlus size={17} />
        </button>
      </div>

      <div className="titlebar-version" title="Versão do motor OpenCode">
        {version ? `motor v${version}` : ''}
      </div>

      <div className="titlebar-controls">
        <button
          className="win-btn"
          type="button"
          title="Minimizar"
          aria-label="Minimizar"
          onClick={() => window.oc.win.minimize()}
        >
          <IconMinus size={15} />
        </button>
        <button
          className="win-btn"
          type="button"
          title={maximized ? 'Restaurar' : 'Maximizar'}
          aria-label={maximized ? 'Restaurar' : 'Maximizar'}
          onClick={() => window.oc.win.toggleMaximize()}
        >
          {maximized ? <IconRestore size={14} /> : <IconMaximize size={14} />}
        </button>
        <button
          className="win-btn close"
          type="button"
          title="Fechar"
          aria-label="Fechar"
          onClick={() => window.oc.win.close()}
        >
          <IconClose size={15} />
        </button>
      </div>
    </header>
  )
}