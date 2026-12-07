import { app } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, mkdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  VisionImageInput,
  VisionImageResult,
  VisionReadRequest
} from '../shared/vision'
import { OCR_SCRIPT } from './ocrScript'
import { appendRotatingLog } from './logFile'

const MAX_IMAGES = 4
const MAX_IMAGE_BYTES = 12 * 1024 * 1024
const OCR_TIMEOUT_MS = 30_000
const VISION_TIMEOUT_MS = 90_000
const VISION_URL = 'https://net.beaverai.org/v1/chat/completions'
const VISION_MODEL = 'blue/DeepSeek-V4.1-Flash'
const SCRIPT_WITH_BOM = `\uFEFF${OCR_SCRIPT}`

const VISION_INSTRUCTIONS = [
  'És o módulo de visão de um agente de código. O modelo principal não consegue ver imagens,',
  'por isso a tua descrição é a única forma de ele saber o que está na imagem.',
  'Descreve a imagem com precisão e completude:',
  '- Transcreve TODO o texto visível, exatamente, incluindo código, comandos, erros, nomes de',
  '  ficheiros e etiquetas. Preserva quebras de linha e indentação quando possível.',
  '- Descreve o layout, janelas, botões, cores, gráficos, objetos, pessoas e detalhes relevantes.',
  '- Se for uma captura de ecrã, diz que aplicação ou página parece ser.',
  'Responde apenas com a descrição, sem introdução.'
].join('\n')

const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp'
}

interface ParsedImage {
  mime: string
  extension: string
  buffer: Buffer
  dataUrl: string
  name: string
}

interface OcrOutcome {
  text: string
  error?: string
}

class VisionBridgeError extends Error {
  readonly retryAfter?: number

  constructor(message: string, retryAfter?: number) {
    super(message)
    this.name = 'VisionBridgeError'
    this.retryAfter = retryAfter
  }
}

function log(message: string): void {
  try {
    appendRotatingLog('pxgg-vision.log', message)
  } catch {
    /* o log nunca pode impedir a leitura da imagem */
  }
}

function cleanText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\r\n/g, '\n').replace(/\u0000/g, '').replace(/^\uFEFF/, '').trim()
}

function parseDataUrl(input: VisionImageInput, index: number): ParsedImage {
  const uri = typeof input?.uri === 'string' ? input.uri.trim() : ''
  const match = /^data:(image\/(?:png|jpe?g|webp|gif|bmp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(uri)
  if (!match) throw new Error('Formato de imagem não suportado. Usa PNG, JPEG, WebP, GIF ou BMP.')
  const mime = match[1].toLowerCase().replace('image/jpg', 'image/jpeg')
  const extension = MIME_EXTENSIONS[mime]
  if (!extension) throw new Error('Formato de imagem não suportado.')
  const base64 = match[2].replace(/\s+/g, '')
  const buffer = Buffer.from(base64, 'base64')
  if (!buffer.length) throw new Error('A imagem está vazia.')
  if (buffer.length > MAX_IMAGE_BYTES) throw new Error('A imagem é demasiado grande (máximo 12 MB).')
  const fallback = `imagem-${index + 1}.${extension}`
  const rawName = typeof input?.name === 'string' ? input.name.trim() : ''
  const name = (rawName || fallback).slice(0, 120)
  return { mime, extension, buffer, dataUrl: `data:${mime};base64,${base64}`, name }
}

async function ensureOcrScript(): Promise<string> {
  const dir = join(app.getPath('userData'), 'vision')
  const file = join(dir, 'ocr.ps1')
  await mkdir(dir, { recursive: true })
  let current = ''
  try {
    current = await readFile(file, 'utf8')
  } catch {
    current = ''
  }
  if (current !== SCRIPT_WITH_BOM) await writeFile(file, SCRIPT_WITH_BOM, 'utf8')
  return file
}

function powershellPath(): string {
  const root = process.env.SystemRoot || 'C:\\Windows'
  return join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

async function runOcr(script: string, imagePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(
      powershellPath(),
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        script,
        '-Path',
        imagePath
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (error: Error | null, value = ''): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(value)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(new Error('O OCR do Windows demorou demasiado.'))
    }, OCR_TIMEOUT_MS)
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
      if (stdout.length > 4_000_000) {
        child.kill()
        finish(new Error('O OCR devolveu texto demasiado longo.'))
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-8000)
    })
    child.on('error', (error) => finish(error))
    child.on('close', (code) => {
      if (code === 0) {
        finish(null, cleanText(stdout))
        return
      }
      const detail = cleanText(stderr).split('\n').slice(-3).join(' ').slice(0, 300)
      finish(new Error(detail || `O OCR terminou com o código ${code ?? '?'}.`))
    })
  })
}

function ocrIsRich(text: string): boolean {
  if (!text) return false
  const lines = text.split('\n').filter((line) => line.trim().length > 0).length
  return text.length >= 600 || lines >= 20
}

async function ocrDataUrl(image: ParsedImage): Promise<OcrOutcome> {
  const dir = join(app.getPath('temp'), 'pxgg-ocr')
  await mkdir(dir, { recursive: true })
  const file = join(dir, `${randomUUID()}.${image.extension}`)
  try {
    await writeFile(file, image.buffer)
    const script = await ensureOcrScript()
    const text = await runOcr(script, file)
    return { text }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log(`[ocr] falhou ${image.name}: ${message.slice(0, 300)}`)
    return { text: '', error: message }
  } finally {
    await unlink(file).catch(() => undefined)
  }
}

async function describeImage(image: ParsedImage): Promise<string> {
  const body = {
    model: VISION_MODEL,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: VISION_INSTRUCTIONS },
          { type: 'image_url', image_url: { url: image.dataUrl } }
        ]
      }
    ],
    // O nível keyless do BeaverNet corta a saída aos 512 tokens. Desligar o
    // "thinking" evita que o modelo gaste o limite a analisar e devolva
    // content: null.
    max_tokens: 512,
    temperature: 0.1,
    chat_template_kwargs: { enable_thinking: false }
  }

  const attempt = async (): Promise<Response> =>
    fetch(VISION_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': 'PXGG-Agent/1.0'
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(VISION_TIMEOUT_MS)
    })

  let response = await attempt()
  for (let retry = 0; retry < 2; retry += 1) {
    const retryAfter = Number(response.headers.get('retry-after') || 0)
    if (!(response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter <= 20)) {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000))
    response = await attempt()
  }

  if (!response.ok) {
    const detail = cleanText(await response.text().catch(() => '')).slice(0, 300)
    const wait = Number(response.headers.get('retry-after') || 0)
    if (response.status === 429) {
      throw new VisionBridgeError(
        wait > 0
          ? `O leitor de visão gratuita está ocupado. Tenta novamente em ${Math.ceil(wait)}s.`
          : 'O leitor de visão gratuita está ocupado. Tenta novamente daqui a pouco.',
        wait
      )
    }
    throw new VisionBridgeError(
      `O leitor de visão gratuita respondeu HTTP ${response.status}${detail ? `: ${detail}` : '.'}`, 0
    )
  }

  const data = (await response.json().catch(() => null)) as
    | {
        choices?: Array<{
          message?: { content?: unknown; reasoning_content?: unknown }
        }>
      }
    | null
  const message = data?.choices?.[0]?.message
  const content = cleanText(message?.content) || cleanText(message?.reasoning_content)
  if (!content) throw new VisionBridgeError('O leitor de visão não devolveu uma descrição.', 0)
  return content
}

async function readOne(input: VisionImageInput, index: number, allowRemote: boolean): Promise<VisionImageResult> {
  let image: ParsedImage
  try {
    image = parseDataUrl(input, index)
  } catch (error) {
    return {
      name: typeof input?.name === 'string' ? input.name : `imagem-${index + 1}`,
      source: 'none',
      text: '',
      warning: error instanceof Error ? error.message : String(error)
    }
  }

  const ocr = await ocrDataUrl(image)
  if (ocr.text && ocrIsRich(ocr.text)) {
    return { name: image.name, source: 'ocr', text: ocr.text }
  }

  if (!allowRemote) {
    if (ocr.text) {
      return {
        name: image.name,
        source: 'ocr',
        text: ocr.text,
        warning: 'O leitor de visão está desligado nas Definições; usei apenas o OCR local.'
      }
    }
    return {
      name: image.name,
      source: 'none',
      text: '',
      warning: 'Não encontrei texto legível e o leitor de visão está desligado nas Definições.'
    }
  }

  try {
    const description = await describeImage(image)
    if (ocr.text) {
      return {
        name: image.name,
        source: 'mixed',
        text: `Descrição visual:\n${description}\n\nTexto reconhecido (OCR):\n${ocr.text}`
      }
    }
    return { name: image.name, source: 'description', text: description }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log(`[vision] falhou ${image.name}: ${message.slice(0, 300)}`)
    if (ocr.text) {
      return {
        name: image.name,
        source: 'ocr',
        text: ocr.text,
        warning: `${message} Usei apenas o texto reconhecido localmente.`
      }
    }
    const ocrNote = ocr.error ? ` OCR local: ${ocr.error}` : ''
    return {
      name: image.name,
      source: 'none',
      text: '',
      warning: `${message}${ocrNote}`
    }
  }
}

export async function readImages(request: VisionReadRequest): Promise<VisionImageResult[]> {
  const images = Array.isArray(request?.images) ? request.images.slice(0, MAX_IMAGES) : []
  const allowRemote = request?.allowRemote === true
  const results: VisionImageResult[] = []
  for (let index = 0; index < images.length; index += 1) {
    results.push(await readOne(images[index], index, allowRemote))
  }
  return results
}
