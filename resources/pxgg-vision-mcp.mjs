// Servidor MCP mínimo (stdio, sem dependências) que dá ao agente a capacidade
// de "ver" imagens: screenshots do Playwright, capturas de ecrã, mockups.
// Os modelos de texto do motor não recebem a imagem; este servidor pede a um
// modelo de visão gratuito uma descrição fiel e devolve-a como texto.
import { readFile, stat } from 'node:fs/promises'
import { extname, isAbsolute, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const VISION_URL = 'https://net.beaverai.org/v1/chat/completions'
const VISION_MODEL = 'blue/DeepSeek-V4.1-Flash'
const VISION_TIMEOUT_MS = 90_000
const MAX_BYTES = 12 * 1024 * 1024
const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
}

const INSTRUCTIONS = [
  'És o módulo de visão de um agente de código. O modelo principal não consegue ver imagens,',
  'por isso a tua descrição é a única forma de ele saber o que está na imagem.',
  'Descreve a imagem com precisão e completude:',
  '- Transcreve TODO o texto visível, exatamente, incluindo código, erros, mensagens, botões e etiquetas.',
  '- Descreve o layout, janelas, botões, cores, espaçamentos, estados (ativo, desativado, erro) e',
  '  qualquer problema visual evidente (texto cortado, sobreposição, elemento fora do sítio).',
  '- Se for uma captura de página ou aplicação, diz qual parece ser.',
  'Responde apenas com a descrição, sem introdução.'
].join('\n')

const TOOLS = [
  {
    name: 'analisar_imagem',
    description:
      'Analisa um ficheiro de imagem (PNG, JPEG, WebP, GIF ou BMP) e devolve uma descrição detalhada e o texto visível. ' +
      'Para testar uma página ou app: 1) abre-a com o navegador (ferramentas browser_*), 2) tira um screenshot com browser_take_screenshot ' +
      '(o caminho do ficheiro aparece na resposta), 3) analisa esse ficheiro aqui, 4) se houver problemas, corrige o código e repete.',
    inputSchema: {
      type: 'object',
      properties: {
        caminho: { type: 'string', description: 'Caminho absoluto (ou relativo ao projeto) do ficheiro de imagem.' },
        pergunta: {
          type: 'string',
          description: 'Opcional: o que queres verificar especificamente, por exemplo "o botão está visível?".'
        }
      },
      required: ['caminho'],
      additionalProperties: false
    }
  }
]

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } })
}

function toolText(text, isError = false) {
  return { content: [{ type: 'text', text }], isError }
}

async function describe(caminho, pergunta) {
  // Caminhos relativos podem vir do navegador (diretório de saída) ou do projeto.
  const candidates = isAbsolute(caminho)
    ? [caminho]
    : [resolve(process.cwd(), caminho), process.env.PXGG_BROWSER_DIR && resolve(process.env.PXGG_BROWSER_DIR, caminho)].filter(Boolean)
  let file = candidates[0]
  for (const candidate of candidates) {
    if ((await stat(candidate).catch(() => null))?.isFile()) {
      file = candidate
      break
    }
  }
  const mime = MIME[extname(file).toLowerCase()]
  if (!mime) throw new Error('Formato não suportado. Usa PNG, JPEG, WebP, GIF ou BMP.')
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) throw new Error(`Ficheiro não encontrado: ${file}`)
  if (info.size > MAX_BYTES) throw new Error('A imagem é demasiado grande (máximo 12 MB).')
  const base64 = (await readFile(file)).toString('base64')
  const question = typeof pergunta === 'string' && pergunta.trim() ? `\n\nPergunta específica: ${pergunta.trim()}` : ''
  const body = {
    model: VISION_MODEL,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: INSTRUCTIONS + question },
          { type: 'image_url', image_url: { url: `data:${mime};base64,${base64}` } }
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
  let response
  for (let attempt = 0; attempt < 2; attempt++) {
    response = await fetch(VISION_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'PXGG-Agent/1.0' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(VISION_TIMEOUT_MS)
    })
    const wait = Number(response.headers.get('retry-after') || 0)
    if (!(response.status === 429 && wait > 0 && wait <= 20)) break
    await new Promise((resolveWait) => setTimeout(resolveWait, wait * 1000))
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 300)
    throw new Error(
      response.status === 429
        ? 'O leitor de visão gratuito está ocupado. Tenta novamente daqui a pouco.'
        : `O leitor de visão gratuito respondeu HTTP ${response.status}${detail ? `: ${detail}` : '.'}`
    )
  }
  const data = await response.json().catch(() => null)
  const message = data?.choices?.[0]?.message
  const text = String(message?.content || message?.reasoning_content || '').trim()
  if (!text) throw new Error('O leitor de visão não devolveu uma descrição.')
  return text
}

async function callTool(name, args) {
  if (name !== 'analisar_imagem') return toolText(`Ferramenta desconhecida: ${name}`, true)
  if (!args || typeof args.caminho !== 'string' || !args.caminho.trim()) {
    return toolText('Indica o caminho da imagem em "caminho".', true)
  }
  try {
    return toolText(await describe(args.caminho.trim(), args.pergunta))
  } catch (error) {
    return toolText(error instanceof Error ? error.message : String(error), true)
  }
}

async function handle(message) {
  const { id, method, params } = message
  // Notificações não têm id e não recebem resposta.
  if (id === undefined) return
  if (method === 'initialize') {
    reply(id, {
      protocolVersion: params?.protocolVersion || '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'pxgg-vision', version: '1.0.0' }
    })
  } else if (method === 'ping') {
    reply(id, {})
  } else if (method === 'tools/list') {
    reply(id, { tools: TOOLS })
  } else if (method === 'tools/call') {
    reply(id, await callTool(params?.name, params?.arguments))
  } else {
    replyError(id, -32601, `Método não suportado: ${method}`)
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  handle(message).catch((error) => replyError(message.id ?? null, -32603, String(error?.message ?? error)))
})
