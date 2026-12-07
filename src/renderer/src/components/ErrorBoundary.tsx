import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const message = `${error.message}\n${error.stack ?? ''}\n${info.componentStack ?? ''}`
    console.error('[renderer] crash', message)
    window.oc?.diagnostics.log(message)
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="crash-screen" role="alert">
        <div className="crash-card">
          <span className="crash-kicker">PXGG Agent</span>
          <h1>Alguma coisa falhou no interface.</h1>
          <p>
            A conversa continua guardada. Recarrega o interface; se o problema persistir, exporta o
            diagnóstico nas Definições para nos ajudar a corrigir.
          </p>
          <pre>{this.state.error.message}</pre>
          <div className="crash-actions">
            <button className="btn-primary" type="button" onClick={() => window.location.reload()}>
              Recarregar interface
            </button>
            <button
              className="btn-ghost"
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(this.state.error?.stack ?? this.state.error?.message ?? '')
              }}
            >
              Copiar erro
            </button>
          </div>
        </div>
      </div>
    )
  }
}
