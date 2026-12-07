/**
 * Plugin do motor: remove imagens do pedido enviado ao modelo. Imagens antigas
 * saem de modelos só de texto; referências de mídia que o motor não consegue
 * ler (media:<hash>, caminhos) saem sempre, inclusive na compactação. Não
 * altera mensagens guardadas nem troca o modelo escolhido.
 */
export const TEXT_IMAGE_GUARD_PLUGIN = String.raw`import { appendFileSync, existsSync, renameSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const LOG = join(tmpdir(), 'pxgg-plugin.log')
const MAX_LOG_BYTES = 1_000_000
const NOTE = '[imagem antiga omitida: o modelo atual so aceita texto]'
let guarded = 0

function log(...args) {
  try {
if (existsSync(LOG) && statSync(LOG).size > MAX_LOG_BYTES) renameSync(LOG, LOG + '.1')
appendFileSync(LOG, new Date().toISOString() + ' ' + args.join(' ') + '\n')
} catch {}
}

function mimeOf(part) {
  if (!part || typeof part !== 'object') return ''
  return (part.mime || part.mediaType || part.media_type || part.source?.media_type || part.source?.mediaType || part.media?.mediaType || part.media?.media_type || part.media?.mime || part.image?.mediaType || part.file?.mime || '')
}

// Referencia de media que o motor não consegue abrir (ex.: media:<hash>).
// Anexos do utilizador chegam sem "type", apenas com mime/source/uri.
function mediaUri(part) {
  if (!part || typeof part !== 'object') return ''
  const values = [part.uri, part.url, part.path]
  if (part.source && typeof part.source === 'object') {
    values.push(part.source.uri, part.source.url, part.source.path)
  }
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function unreadableMedia(part) {
  if (!part || typeof part !== 'object') return false
  const uri = mediaUri(part)
  if (!uri || /^(data:|https?:\/\/)/i.test(uri)) return false
  if (part.type === 'file' || part.type === 'image' || part.type === 'media') return true
  const mime = String(mimeOf(part)).toLowerCase()
  if (mime.startsWith('image/') || mime === 'application/pdf') return true
  if (part.source && typeof part.source === 'object') return true
  return false
}

function imagePart(part) {
  if (!part || typeof part !== 'object') return false
  if (unreadableMedia(part)) return true
  const mime = String(mimeOf(part)).toLowerCase()
  if (mime.startsWith('image/')) return true
  return part.type === 'file' || part.type === 'image' || part.kind === 'image' || Boolean(part.media)
}

function stripImages(value, test, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (const item of value) stripImages(item, test, seen)
    for (let i = value.length - 1; i >= 0; i -= 1) {
      if (test(value[i])) value.splice(i, 1, { type: 'text', text: NOTE })
    }
    return
  }
  for (const key of Object.keys(value)) {
    if (key === 'parts' || key === 'content') {
      const arr = value[key]
      if (!Array.isArray(arr)) { stripImages(arr, test, seen); continue }
      for (const item of arr) stripImages(item, test, seen)
      for (let i = arr.length - 1; i >= 0; i -= 1) {
        if (test(arr[i])) arr.splice(i, 1, { type: 'text', text: NOTE })
      }
      continue
    }
    stripImages(value[key], test, seen)
  }
}

function countImages(value, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return 0
  seen.add(value)
  if (Array.isArray(value)) return value.reduce((n, item) => n + countImages(item, seen), 0)
  let n = imagePart(value) ? 1 : 0
  for (const key of Object.keys(value)) n += countImages(value[key], seen)
  return n
}

function roleOf(message) {
  return message?.role || message?.info?.role || ''
}

function lastUserIndex(messages) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (roleOf(messages[i]) === 'user') return i
  }
  return -1
}

function hasUnreadable(value, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.some((item) => hasUnreadable(item, seen))
  if (unreadableMedia(value)) return true
  for (const key of Object.keys(value)) {
    if (hasUnreadable(value[key], seen)) return true
  }
  return false
}

function guardMessages(event, messages) {
  const before = countImages(messages)
  if (before === 0) return
  const current = lastUserIndex(messages)
  // O motor 4.3 guarda a imagem atual em objetos de Media com comportamento
  // próprio. structuredClone transforma-os em objetos simples e o fornecedor
  // rejeita-os com "Media strings must be..." antes de a imagem ser lida.
  // Por isso só clonamos as mensagens que realmente precisam de limpeza e
  // deixamos a mensagem atual intacta quando as suas imagens são válidas.
  const clone = messages.map((message, index) => {
    if (index === current && !hasUnreadable(message)) return message
    const copy = structuredClone(message)
    stripImages(copy, imagePart)
    return copy
  })
  event.messages = clone
  const after = countImages(clone)
  guarded += 1
  if (guarded <= 8) log('guard', event?.model?.providerID, event?.model?.id, 'messages', messages.length, 'current', current, 'images', before, '->', after)
}

export default {
  id: 'pxgg.text-image-guard',
  async setup(ctx) {
    const apply = (event, hook) => {
      if (Array.isArray(event?.messages)) guardMessages(event, event.messages)
      // A compactação resume todo o histórico: remove qualquer imagem do evento,
      // mesmo que venha noutro formato que não o array messages.
      if (hook === 'compaction' && countImages(event) > 0) {
        const before = countImages(event)
        stripImages(event, imagePart)
        log('compaction guard', 'images', before, '->', countImages(event))
      }
    }
    await ctx.session.hook('context', (event) => apply(event, 'context'))
    await ctx.session.hook('compaction', (event) => apply(event, 'compaction'))
    await ctx.session.hook('generate', (event) => apply(event, 'generate'))
    log('history image guard ready')
  }
}
`
