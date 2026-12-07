import { formatTokens } from '../context'
import { IconBrain, IconImage } from './Icons'
import type { ChatMode } from '../types'

interface Props {
  mode: ChatMode
  used: number
  limit: number
  compacting: boolean
  disabled: boolean
  compacted?: boolean
  onCompact: () => void
  imageModel?: string
  imageCount?: number
}

export default function ContextWindow({
  mode,
  used,
  limit,
  compacting,
  disabled,
  compacted,
  onCompact,
  imageModel,
  imageCount = 0
}: Props): JSX.Element {
  if (mode === 'image') {
    return (
      <aside className="context-window is-image" aria-label="Janela de contexto do estúdio de imagens">
        <div className="context-window-head">
          <span className="context-window-title">
            <IconImage size={12} />
            Context Window
          </span>
          <span className="context-window-zone">estúdio</span>
        </div>
        <div className="context-window-body is-image">
          <div className="context-window-image-copy">
            <b>Sem janela de tokens</b>
            <small>Só o prompt desta geração.</small>
          </div>
          <div className="context-window-image-meta">
            <span title={imageModel}>{imageModel ?? 'Modelo de imagem'}</span>
            <span>{imageCount} {imageCount === 1 ? 'imagem' : 'imagens'}</span>
          </div>
        </div>
      </aside>
    )
  }

  const pct = limit > 0 ? Math.round((used / limit) * 100) : 0
  const clamped = Math.max(0, Math.min(100, pct))
  const warning = pct >= 80
  const noLimit = limit <= 0

  return (
    <aside
      className={`context-window${warning ? ' is-warning' : ''}${compacted ? ' is-compacted' : ''}`}
      aria-label="Janela de contexto do modelo"
    >
      <div className="context-window-head">
        <span className="context-window-title">
          <IconBrain size={12} />
          Context Window
        </span>
        {!noLimit && (
 <span className="context-window-zone" title="Compactação automática aos 80% da janela">
 auto 80%
 </span>
 )}
 {compacted && <span className="context-badge">compactado</span>}
      </div>
      <div className="context-window-body">
        <div
          className="context-window-value"
          title={noLimit ? 'O modelo não informou o limite de contexto' : `${used.toLocaleString('pt-PT')} / ${limit.toLocaleString('pt-PT')} tokens`}
        >
          {noLimit ? (
            <span>limite indisponível</span>
          ) : (
            <>
              <b>{pct}%</b>
              <em>·</em>
              <span>{formatTokens(used)}/{formatTokens(limit)}</span>
            </>
          )}
        </div>
        <button
          type="button"
          className="context-compact"
          onClick={onCompact}
          disabled={disabled || compacting || noLimit || used <= 0}
          title="Resumir o histórico para liberar espaço na janela de contexto"
          aria-label="Compactar contexto"
        >
          {compacting ? 'Compactando…' : 'Compactar'}
        </button>
      </div>
      <div
        className="context-meter"
        role="progressbar"
        aria-label="Uso da janela de contexto"
        aria-valuemin={0}
        aria-valuemax={limit > 0 ? limit : 0}
        aria-valuenow={limit > 0 ? Math.min(used, limit) : 0}
        aria-valuetext={noLimit ? 'limite indisponível' : `${formatTokens(used)} de ${formatTokens(limit)} tokens`}
      >
        <i style={{ width: `${clamped}%` }} />
      </div>
    </aside>
  )
}
