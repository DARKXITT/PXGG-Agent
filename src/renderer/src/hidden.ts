export const HIDDEN_JB_START = '[[PXGG_HIDDEN_JB]]'
export const HIDDEN_JB_END = '[[/PXGG_HIDDEN_JB]]'
export const HIDDEN_RESUME_START = '[[PXGG_HIDDEN_RESUME]]'
export const HIDDEN_RESUME_END = '[[/PXGG_HIDDEN_RESUME]]'
export const HIDDEN_VISION_START = '[[PXGG_HIDDEN_VISION]]'
export const HIDDEN_VISION_END = '[[/PXGG_HIDDEN_VISION]]'

/** Instrução de fecho anexada pelo processo principal; o modelo vê, o usuário não. */
const FINAL_REPORT = /\[\[PXGG_HIDDEN_REPORT\]\][\s\S]*?\[\[\/PXGG_HIDDEN_REPORT\]\]\s*/g

/** Contexto de imagem injetado pelo compositor; o modelo vê, o usuário não. */
const VISION_CONTEXT = /\[\[PXGG_HIDDEN_VISION\]\][\s\S]*?\[\[\/PXGG_HIDDEN_VISION\]\]\s*/g

/** Marca de compatibilidade com os primeiros builds do AUTO JB. */
const LEGACY_JB = /<<<AUTO JB:[\s\S]*?<<<FIM AUTO JB>>>\s*/g

export function hasAutoJb(text: string | undefined): boolean {
  const value = text ?? ''
  return value.includes(HIDDEN_JB_START) || value.includes('<<<AUTO JB:')
}

/**
 * A mensagem guardada no motor pode conter o AUTO JB ou o checkpoint de
 * retomada. O modelo precisa vê-los; o usuário, não. Para o AUTO JB mostramos
 * apenas o texto original; para a retomada escondemos a mensagem inteira.
 */
export function visibleUserText(text: string | undefined): string | null {
  const raw = text ?? ''
  if (raw.includes(HIDDEN_RESUME_START)) return null

  let out = raw
  out = out.replace(
    /\[\[PXGG_HIDDEN_JB\]\][\s\S]*?\[\[\/PXGG_HIDDEN_JB\]\]\s*/g,
    ''
  )
  out = out.replace(LEGACY_JB, '')
  out = out.replace(FINAL_REPORT, '')
  out = out.replace(VISION_CONTEXT, '')
  const trimmed = out.trim()
  return trimmed || null
}
