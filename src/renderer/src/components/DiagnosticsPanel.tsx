import { useEffect } from 'react'
import type { DiagnosticsReport } from '../../../shared/diagnostics'
import { IconActivity, IconClose, IconRefresh } from './Icons'

interface Props {
  report: DiagnosticsReport | null
  loading: boolean
  error: string | null
  onRun: () => void
  onClose: () => void
  onRestartEngine: () => void
  restarting: boolean
  onExport: () => void
  exporting: boolean
  onOpenLogs: () => void
}

const LABELS = { ok: 'ok', warn: 'atenção', fail: 'falha' } as const

export default function DiagnosticsPanel({
  report,
  loading,
  error,
  onRun,
  onClose,
  onRestartEngine,
  restarting,
  onExport,
  exporting,
  onOpenLogs
}: Props): JSX.Element {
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

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="diagnostics-panel" role="dialog" aria-modal="true" aria-label="Diagnóstico">
        <header className="modal-head">
          <span className="modal-title"><IconActivity size={16} /> Diagnóstico</span>
          <button className="modal-close" type="button" onClick={onClose} aria-label="Fechar diagnóstico">
            <IconClose size={15} />
          </button>
        </header>
        <div className="diagnostics-body">
          {error && <p className="settings-note error">{error}</p>}
          {!report && !loading && !error && (
            <p className="diagnostics-empty">Corre os testes para ver o estado do Supabase, motor e permissões.</p>
          )}
          {report?.checks.map((check) => (
            <div className="diag-row" key={check.id}>
              <span className={`diag-status ${check.status}`}>{LABELS[check.status]}</span>
              <span className="diag-copy">
                <strong>{check.label}</strong>
                <small>{check.detail}</small>
              </span>
            </div>
          ))}
          {report && report.permissions.length > 0 && (
            <section className="diag-audit">
              <h3>Decisões recentes</h3>
              {report.permissions.map((entry) => (
                <div className="diag-audit-row" key={`${entry.requestID}-${entry.at}`}>
                  <code>{entry.action}</code>
                  <span className={entry.decision === 'reject' ? 'rejected' : ''}>
                    {entry.decision === 'reject' ? 'recusado' : entry.decision === 'always' ? 'sempre' : 'uma vez'}
                  </span>
                  <small>
                    {entry.automatic ? 'automático' : 'manual'} · {new Date(entry.at).toLocaleTimeString('pt-PT')}
                  </small>
                </div>
              ))}
            </section>
          )}
          {report && (
            <p className="diag-meta">
              PXGG Agent v{report.appVersion} · {new Date(report.generatedAt).toLocaleString('pt-PT')}
            </p>
          )}
        </div>
        <footer className="modal-foot">
          <span className="settings-version">Os detalhes não incluem chaves nem palavra-passes.</span>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={onOpenLogs}>Ver registos</button>
        <button type="button" className="btn-ghost" onClick={onExport} disabled={!report || exporting}>
          {exporting ? 'A exportar…' : 'Exportar diagnóstico'}
        </button>
        <button type="button" className="btn-ghost" onClick={onRestartEngine} disabled={restarting}>
          <IconRefresh size={14} /> {restarting ? 'A reiniciar…' : 'Reiniciar motor'}
        </button>
        <button type="button" className="btn-ghost" onClick={onClose}>Fechar</button>
            <button type="button" className="btn-primary" onClick={onRun} disabled={loading}>
              <IconRefresh size={14} /> {loading ? 'A testar…' : 'Correr testes'}
            </button>
          </div>
        </footer>
      </section>
    </div>
  )
}