import { useState } from 'react'
import type { PermissionRequest } from '../types'
import { IconShield } from './Icons'

interface Props {
  request: PermissionRequest
  sessionTitle?: string
  pendingCount: number
  onDecision: (decision: 'once' | 'always' | 'reject') => Promise<void>
}

export default function PermissionPrompt({
  request,
  sessionTitle,
  pendingCount,
  onDecision
}: Props): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const answer = async (decision: 'once' | 'always' | 'reject'): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await onDecision(decision)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop permission-backdrop">
      <section className="permission-panel" role="dialog" aria-modal="true" aria-label="Permissão necessária">
        <header className="modal-head">
          <span className="modal-title"><IconShield size={16} /> Permissão necessária</span>
        </header>
        <div className="permission-body">
          <p>
            O agente quer executar <code>{request.action}</code>
            {sessionTitle ? <> na sessão <b>{sessionTitle}</b></> : null}.
          </p>
          {(request.resources?.length ?? 0) > 0 && (
            <div className="permission-resources">
              {request.resources?.slice(0, 8).map((resource) => (
                <code key={resource}>{resource}</code>
              ))}
            </div>
          )}
          <p className="permission-hint">
            «Uma vez» autoriza só esta operação. «Sempre» guarda a regra no motor para este tipo de pedido.
          </p>
          {pendingCount > 1 && <p className="settings-note warn">Há mais {pendingCount - 1} pedido(s) pendente(s).</p>}
          {error && <p className="settings-note error">{error}</p>}
        </div>
        <footer className="modal-foot">
          <span className="settings-version">Podes alterar a política nas Definições.</span>
          <div className="modal-actions">
            <button type="button" className="btn-ghost danger" onClick={() => void answer('reject')} disabled={busy}>
              Recusar
            </button>
            <button type="button" className="btn-ghost" onClick={() => void answer('always')} disabled={busy}>
              Sempre
            </button>
            <button type="button" className="btn-primary" onClick={() => void answer('once')} disabled={busy}>
              {busy ? 'A responder…' : 'Permitir uma vez'}
            </button>
          </div>
        </footer>
      </section>
    </div>
  )
}