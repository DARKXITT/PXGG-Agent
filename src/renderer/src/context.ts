import type { Message, TokenUsage } from './types'

function total(tokens: TokenUsage | undefined): number {
  if (!tokens) return 0
  return (
    (tokens.input ?? 0) +
    (tokens.cache?.read ?? 0) +
    (tokens.cache?.write ?? 0) +
    (tokens.output ?? 0) +
    (tokens.reasoning ?? 0)
  )
}

/**
 * O total cumulativo da sessão não serve como janela de contexto. A última
 * resposta (ou o último passo dela) carrega quantos tokens o modelo recebeu
 * naquela chamada; é essa a melhor medida do que está ocupando a janela.
 */
export function contextTokens(messages: Message[]): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (!message.tokens) continue
    if (message.type === 'compaction') {
      if (message.status !== 'completed') continue
      // Sem uma resposta depois do resumo, o tamanho do próprio resumo é a
      // melhor estimativa disponível. O input dessa chamada pertence ao
      // histórico antigo e não pode ser usado. As mensagens anteriores à
      // compactação também não fazem mais parte do contexto ativo.
      return message.tokens.output ?? 0
    }
    if (message.type === 'assistant') return total(message.tokens)
  }
  return 0
}

export function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 1_000_000) {
    const n = value / 1_000_000
    return (n >= 10 ? n.toFixed(0) : n.toFixed(1)).replace('.0', '').replace('.', ',') + 'M'
  }
  if (value >= 1_000) {
    const n = value / 1_000
    return (n >= 100 ? n.toFixed(0) : n.toFixed(1)).replace('.', ',') + 'k'
  }
  return String(Math.round(value))
}
