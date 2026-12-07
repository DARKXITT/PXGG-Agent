import type { ModelInfo, ModelRef } from './types'
import { HIDDEN_RESUME_END, HIDDEN_RESUME_START } from './hidden'

/** Limite em percentagem a partir do qual a app compacta sozinha. */
export const AUTO_COMPACT_PERCENT = 80

/** Abaixo disto nunca vale a pena tentar compactar. */
const MIN_COMPACT_TOKENS = 512

/** Abaixo disto um modelo alternativo não serve para resumir o contexto. */
const MIN_COMPACT_CONTEXT = 32_000

export function shouldAutoCompact(used: number, limit: number): boolean {
  if (!Number.isFinite(used) || !Number.isFinite(limit)) return false
  if (limit <= 0 || used < MIN_COMPACT_TOKENS) return false
  return used >= Math.ceil(limit * (AUTO_COMPACT_PERCENT / 100))
}

export function isSameModel(
  a: ModelRef | ModelInfo | null | undefined,
  b: ModelRef | ModelInfo | null | undefined
): boolean {
  return Boolean(a && b && a.id === b.id && a.providerID === b.providerID)
}

const RETRYABLE_COMPACTION_ERRORS = [
  /free[ _-]?usage[ _-]?limit/i,
  /free[ _-]?limit/i,
  /rate[ _-]?limit/i,
  /too many requests/i,
  /\b(?:401|403|410|429)\b/,
  /deprecated/i,
  /model[^.]*?(?:not found|unavailable|does not exist)/i,
  /compaction summary[^.]*?blocked/i,
  /summary[^.]*?(?:blocked|rejected|moderation)/i,
  /no available (?:model|provider)/i,
  /provider[^.]*?(?:unavailable|overloaded)/i,
  /provider blocked the response/i,
  /content[ _-]?filter/i,
  /context[ _-]?(?:length|window)[^.]*?(?:exceed|too long|maximum|overflow)/i,
  /cooling/i,
  /timed? ?out/i
]

function errorText(value: unknown, depth = 0): string {
  if (!value || depth > 4) return ''
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.message
  if (typeof value !== 'object') return String(value)
  const record = value as Record<string, unknown>
  const parts: string[] = []
  for (const key of ['message', 'type', 'reason', 'error', 'data', 'cause']) {
    const part = record[key]
    if (typeof part === 'string') parts.push(part)
    else if (part && typeof part === 'object') parts.push(errorText(part, depth + 1))
  }
  return parts.filter(Boolean).join(' ')
}

/**
 * Erros que valem a pena repetir noutro modelo. O motor pode responder com
 * um objeto estruturado, uma string ou um Error; todos são normalizados.
 */
export function isRetryableCompactionError(error: unknown): boolean {
  const text = errorText(error)
  return Boolean(text) && RETRYABLE_COMPACTION_ERRORS.some((pattern) => pattern.test(text))
}

/**
 * Erros que significam "o turno parou porque o contexto já não caberia".
 *
 * Não inclui "Provider blocked the response": esse texto é genérico e também
 * aparece quando o limite gratuito acaba ou quando o filtro de conteúdo atua.
 * Tratá-lo como contexto cheio fazia a app compactar e reenviar o turno em
 * ciclo, gastando ainda mais quota. A recuperação só arranca com um sinal
 * explícito de contexto/tokens.
 */
const CONTEXT_RECOVERY_PATTERNS = [
  /context[ _-]?(?:length|window)[^.]*?(?:exceed|too long|maximum|overflow|limit)/i,
  /context[ _-]?overflow/i,
  /maximum context/i,
  /too many tokens/i,
  /prompt (?:is )?too long/i,
  /request (?:is )?too large/i,
  /input[^.]*?too (?:long|large)/i,
  /token limit[^.]*?(?:exceed|reach)/i,
  /exceeds?[^.]*?(?:context|token)/i,
  /contexto (?:cheio|demasiado|excedido)/i
]

export function isContextRecoveryError(error: unknown): boolean {
  const text = errorText(error)
  return Boolean(text) && CONTEXT_RECOVERY_PATTERNS.some((pattern) => pattern.test(text))
}

const PROVIDER_LIMIT_PATTERNS = [
  /free[ _-]?usage[ _-]?limit/i,
  /free[ _-]?limit/i,
  /usage[ _-]?limit/i,
  /quota/i,
  /\b429\b/,
  /too many requests/i,
  /rate[ _-]?limit/i,
  /agent_needs_key/i,
  /without an api key/i,
  /requires? (?:an )?api key/i
]

/** Limite/quota/chave em falta: não adianta repetir o mesmo turno. */
export function isProviderLimitError(error: unknown): boolean {
  const text = errorText(error)
  return Boolean(text) && PROVIDER_LIMIT_PATTERNS.some((pattern) => pattern.test(text))
}

export interface RecoverySnapshot {
  text?: string
  reasoning?: string
  tools?: { label: string; target?: string }[]
}

function clip(value: string | undefined, limit: number): string {
  const text = (value ?? '').trim()
  if (!text) return ''
  return text.length > limit ? text.slice(-limit) : text
}

export interface RecoveryOptions {
  /** O histórico já foi resumido: o turno ainda não tinha começado. */
  fresh?: boolean
}

/**
 * Prompt escondido que retoma o trabalho depois de uma compactação de
 * emergência. Tal como o checkpoint de pausa, começa com HIDDEN_RESUME_START
 * para o utilizador não ver uma mensagem artificial na conversa.
 */
export function buildContextRecoveryPrompt(
  task: string,
  snapshot: RecoverySnapshot = {},
  options: RecoveryOptions = {}
): string {
  const intro = options.fresh
    ? 'Continuação automática: o histórico já foi compactado pela aplicação e o teu trabalho não chegou a começar.'
    : 'Continuação automática: o contexto encheu e a aplicação compactou o histórico.'
  const outro = options.fresh
    ? 'Começa agora a tarefa original a partir deste contexto compactado. Não digas que estás a retomar; faz o trabalho e verifica o resultado.'
    : 'Retoma exatamente do ponto em que paraste. Não repitas o que já está concluído; conclui o resto da tarefa original e verifica o resultado.'
  const tools = (snapshot.tools ?? [])
    .slice(-8)
    .map((tool) => `- ${tool.label}${tool.target ? ` (${tool.target})` : ''}`)
    .join('\n')
  const parts = [
    intro,
    clip(task, 4000) ? `Tarefa original: ${clip(task, 4000)}` : '',
    outro,
    clip(snapshot.reasoning, 5000)
      ? `Raciocínio recente antes da paragem:\n${clip(snapshot.reasoning, 5000)}`
      : '',
    clip(snapshot.text, 7000)
      ? `Resposta parcial antes da paragem:\n${clip(snapshot.text, 7000)}`
      : '',
    tools ? `Ferramentas em andamento antes da paragem:\n${tools}` : ''
  ].filter(Boolean)
  return `${HIDDEN_RESUME_START}\n${parts.join('\n\n')}\n${HIDDEN_RESUME_END}`
}

function isFreeModel(model: ModelInfo): boolean {
  const cost = model.cost
  if (!cost) return false
  // Motor 4.3: lista de entradas de preço (input/output por milhão).
  if (Array.isArray(cost)) {
    if (cost.length === 0) return false
    return cost.every(
      (entry) =>
        typeof entry?.input === 'number' &&
        typeof entry?.output === 'number' &&
        entry.input <= 0 &&
        entry.output <= 0
    )
  }
  // Formato antigo: objeto com text.input/output.
  const input = cost.text?.input?.price
  const output = cost.text?.output?.price
  return typeof input === 'number' && typeof output === 'number' && input <= 0 && output <= 0
}

/**
 * Modelos free que a app já conhece como alternativas úteis. Ficam à frente
 * da lista porque o motor tende a repetir a cadeia deepseek → mimo →
 * big-pickle → beam-free; esta última já foi retirada.
 */
const PREFERRED_FREE_MODELS = [
  'seaglass-alpha-free',
  'nemotron-3.5-super-vl-free',
  'hy4-flash-free',
  'mimo-v2.6-flash-free',
  'iceman-free',
  'flint-40b-free'
]

function priority(model: ModelInfo): number {
  const index = PREFERRED_FREE_MODELS.indexOf(model.id)
  return index < 0 ? PREFERRED_FREE_MODELS.length : index
}

/**
 * Escolhe um modelo free do mesmo fornecedor para uma nova tentativa de
 * compactação. Nunca devolve o modelo atual, um modelo já tentado, um
 * modelo deprecated ou um modelo com contexto insuficiente.
 */
export function pickCompactionFallback(
  models: ModelInfo[],
  current: ModelRef | null | undefined,
  attempted: (ModelRef | ModelInfo)[],
  contextLimit = 0
): ModelInfo | null {
  const tried = new Set(attempted.map((item) => item.providerID + '/' + item.id))
  if (current) tried.add(current.providerID + '/' + current.id)
  const minimum = Math.max(
    MIN_COMPACT_CONTEXT,
    Number.isFinite(contextLimit) && contextLimit > 0 ? contextLimit : 0
  )
  return (
    models
      .filter(
        (model) =>
          model.status !== 'deprecated' &&
          model.status !== 'disabled' &&
          (!current || model.providerID === current.providerID) &&
          !tried.has(model.providerID + '/' + model.id) &&
          isFreeModel(model) &&
          (model.limit?.context ?? 0) >= minimum
      )
      .sort(
        (a, b) =>
          priority(a) - priority(b) ||
          (b.limit?.context ?? 0) - (a.limit?.context ?? 0)
      )[0] ?? null
  )
}

/**
 * Escolhe por que modelo a compactação deve começar. A seaglass é o modelo
 * free mais estável para resumos com 1M de contexto e evita gastar minutos
 * a repetir um modelo principal que o fornecedor está a bloquear. Se ela
 * não existir, mantém o modelo atual ou cai para outro free compatível.
 */
export function pickCompactionStarter(
  models: ModelInfo[],
  current: ModelRef | null | undefined,
  contextLimit = 0
): ModelInfo | null {
  const currentModel = current
    ? models.find((item) => isSameModel(item, current)) ?? null
    : null
  const currentUsable =
    !!currentModel &&
    currentModel.status !== 'deprecated' &&
    currentModel.status !== 'disabled'
  if (currentUsable && currentModel.id === PREFERRED_FREE_MODELS[0]) {
    return currentModel
  }
  return (
    pickCompactionFallback(models, current, [], contextLimit) ??
    (currentUsable ? currentModel : null)
  )
}
