/** Uma imagem anexada pelo compositor, sempre como data: URL. */
export interface VisionImageInput {
  uri: string
  name?: string
}

export type VisionReadSource = 'ocr' | 'description' | 'mixed' | 'none'

export interface VisionImageResult {
  name: string
  /** Texto pronto a entregar ao modelo escolhido. */
  text: string
  source: VisionReadSource
  /** Aviso curto quando só foi possível recuperar parte do conteúdo. */
  warning?: string
}

export interface VisionReadRequest {
  images: VisionImageInput[]
  /** Autoriza enviar imagens ao leitor de visão gratuita quando o OCR não chega. */
  allowRemote: boolean
}
