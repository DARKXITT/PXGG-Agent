import type { ImageModelOption, ModelRef } from './types'

/**
 * Estúdio de imagens: catálogo próprio, separado dos modelos de texto/código.
 * O padrão é o Grok Imagine Image 2.0 (xAI), pedido ao Pollinations. Sem
 * POLLINATIONS_API_KEY a rota gratuita atende pelo backend Sana; com a chave,
 * o processo principal usa a rota paga, que serve o modelo real.
 */
export const IMAGE_MODEL: ModelRef = {
  id: 'grok-imagine-image-2.0',
  providerID: 'pollinations'
}

export const IMAGE_MODELS: ImageModelOption[] = [
  {
    id: 'grok-imagine-image-2.0',
    label: 'Grok Imagine 2.0',
    providerID: 'pollinations',
    hint: 'xAI · 1K/2K'
  },
  {
    id: 'grok-imagine-image',
    label: 'Grok Imagine',
    providerID: 'pollinations',
    hint: 'xAI · rápido'
  },
  {
    id: 'grok-imagine-image-pro',
    label: 'Grok Imagine Pro',
    providerID: 'pollinations',
    hint: 'xAI · detalhe'
  },
  { id: 'flux', label: 'Flux', providerID: 'pollinations', hint: 'equilíbrio' },
  { id: 'gpt-image-2', label: 'GPT Image 2', providerID: 'pollinations', hint: 'OpenAI' },
  { id: 'nanobanana-2', label: 'Nano Banana 2', providerID: 'pollinations', hint: 'Google' },
  { id: 'zimage', label: 'Z-Image', providerID: 'pollinations', hint: 'rápido' },
  { id: 'gptimage', label: 'GPT Image', providerID: 'pollinations', hint: 'clássico' },
  { id: 'klein', label: 'Klein', providerID: 'pollinations', hint: 'estilizado' }
]

export const IMAGE_ASPECTS = ['1:1', '16:9', '9:16', '4:3', '3:4'] as const
export const IMAGE_RESOLUTIONS = ['1K', '2K'] as const
export const IMAGE_COUNTS = [1, 2, 4] as const

export function imageModelLabel(id: string | null | undefined): string {
  if (!id) return IMAGE_MODELS[0].label
  return IMAGE_MODELS.find((model) => model.id === id)?.label ?? id
}
