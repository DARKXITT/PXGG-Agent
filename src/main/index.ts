import { app, BrowserWindow, crashReporter, ipcMain, Menu, nativeImage, screen, shell, dialog, Tray } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { server } from './server'
import { jailbreaks, type JailbreakConfig } from './jailbreak'
import { loadStudioSessions, saveStudioSessions } from './studio'
import { registerAuthIpc } from './auth'
import { disposePresence, updatePresence } from './presence'
import { getSettings, setSettings } from './settings'
import { runDiagnostics } from './diagnostics'
import { exportDiagnostics, openLogs } from './diagnosticsExport'
import { checkForUpdates, downloadUpdate, installUpdate, startAutoUpdates } from './updates'
import { appendRotatingLog } from './logFile'
import type { DiagnosticsReport } from '../shared/diagnostics'
import { notifyTurn, setTaskbarProgress } from './notifications'
import { recordPermission } from './permissionAudit'
import {
  listCustomProviders,
  removeCustomProvider,
  removeCustomProviderKey,
  saveCustomProvider,
  syncCustomProviders,
  testCustomProvider
} from './providers'
import {
  installMcpCatalogEntry,
  listMcpServers,
  removeMcpServer,
  saveMcpServer,
  syncMcpServers,
  toggleMcpServer
} from './mcp'
import { isReadOnlyAction } from '../shared/settings'
import { readImages } from './imageReader'
import type { VisionReadRequest } from '../shared/vision'
import type { PresenceState } from '../shared/presence'

const windows = new Set<BrowserWindow>()
const autoApprovedPermissions = new Set<string>()
const rendererRecoveries = new Map<number, number>()
let eventAbort: AbortController | null = null
let runMarkerPath = ''
let tray: Tray | null = null
let closeHintShown = false
let quitting = false
let quitFlushStarted = false

crashReporter.start({ productName: 'PXGG Agent', companyName: 'PXGG', uploadToServer: false, compress: false })

function logLifecycle(message: string): void {
  appendRotatingLog('pxgg-app.log', `[lifecycle] ${message}`)
}

logLifecycle(
  `start pid=${process.pid} version=${app.getVersion()} packaged=${app.isPackaged} cwd=${process.cwd()}`
)

// Um fecho abrupto (crash nativo, OOM, gestor de processos) não deixa log de
// erros. O batimento permite ver se o processo parou de responder antes de
// desaparecer e qual era o consumo de memória nesse momento.
setInterval(() => {
  const memory = process.memoryUsage()
  logLifecycle(
    `alive rss=${Math.round(memory.rss / 1024 / 1024)}MB heap=${Math.round(memory.heapUsed / 1024 / 1024)}MB windows=${windows.size}`
  )
}, 60000).unref()

process.on('exit', (code) => {
  appendRotatingLog('pxgg-app.log', `[lifecycle] process exit code=${code ?? 'null'}`)
})

app.on('child-process-gone', (_event, details) => {
  logLifecycle(
    `child-process-gone type=${details.type} reason=${details.reason} exitCode=${details.exitCode ?? 'null'} service=${details.serviceName ?? '-'}`
  )
})

app.on('render-process-gone', (_event, webContents, details) => {
  logLifecycle(
    `render-process-gone reason=${details.reason} exitCode=${details.exitCode ?? 'null'} url=${webContents.getURL()}`
  )
  if (details.reason === 'clean-exit' || webContents.isDestroyed()) return
  const attempts = rendererRecoveries.get(webContents.id) ?? 0
  if (attempts >= 3) {
    logLifecycle(`renderer recovery limit reached id=${webContents.id}`)
    return
  }
  rendererRecoveries.set(webContents.id, attempts + 1)
  logLifecycle(`renderer reloading after crash id=${webContents.id} attempt=${attempts + 1}`)
  setTimeout(() => {
    if (!webContents.isDestroyed()) webContents.reload()
  }, 1000)
})

// Erros que escapam a uma Promise ou a um handler não devem deixar a janela
// em branco sem rasto. Ficam no log rotativo para o diagnóstico exportar.
process.on('uncaughtException', (error) => {
  appendRotatingLog('pxgg-app.log', `uncaughtException: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  console.error('[main] uncaughtException', error)
})
process.on('unhandledRejection', (reason) => {
  appendRotatingLog('pxgg-app.log', `unhandledRejection: ${reason instanceof Error ? reason.stack ?? reason.message : String(reason)}`)
  console.error('[main] unhandledRejection', reason)
})

// Duas instâncias a renovar o mesmo refresh token invalidam a sessão uma da
// outra no Supabase. Uma única instância mantém também o motor e a base
// locais sem escritores concorrentes.
if (!app.requestSingleInstanceLock()) {
  // Sair antes de abrir o motor. Sem este retorno imediato a segunda
  // instância chega a arrancar um motor e uma janela antes de fechar.
  logLifecycle('duplicate instance, exiting')
  process.exit(0)
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
}

function windowIcon(): string | undefined {
  const candidates = [
    join(process.resourcesPath ?? '', 'resources', 'icon.png'),
    join(app.getAppPath(), 'resources', 'icon.png'),
    join(__dirname, '../../build/icon.png')
  ]
  return candidates.find((candidate) => candidate.length > 0 && existsSync(candidate))
}

function showApplicationWindows(): void {
  const all = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed())
  if (all.length === 0) {
    createWindow()
    return
  }
  for (const win of all) {
    if (win.isMinimized()) win.restore()
    win.show()
  }
  const focused = all[all.length - 1]
  if (focused) focused.focus()
}

function createTray(): void {
  if (tray) return
  const icon = windowIcon()
  if (!icon) {
    logLifecycle('tray unavailable: no icon')
    return
  }
  try {
    const image = nativeImage.createFromPath(icon)
    if (image.isEmpty()) {
      logLifecycle(`tray unavailable: empty icon ${icon}`)
      return
    }
    tray = new Tray(image)
    tray.setToolTip('PXGG Agent')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Abrir PXGG Agent', click: () => showApplicationWindows() },
        { label: 'Nova janela', click: () => createWindow(true) },
        { type: 'separator' },
        { label: 'Sair', click: () => app.quit() }
      ])
    )
    tray.on('click', () => showApplicationWindows())
    tray.on('double-click', () => showApplicationWindows())
    logLifecycle('tray ready')
  } catch (error) {
    logLifecycle(`tray error: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function createWindow(fresh = false): BrowserWindow {
  const icon = windowIcon()
  const win = new BrowserWindow({
    ...(icon ? { icon } : {}),
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    frame: false,
    thickFrame: true,
    roundedCorners: true,
    hasShadow: true,
    backgroundColor: '#080b10',
    autoHideMenuBar: true,
    title: 'PXGG Agent',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  // Uma janela nova não pode nascer exatamente sobre a atual: o usuário
  // precisa ver que outra janela foi criada. Aplicamos um cascade curto e
  // mantemos dentro da área útil do monitor.
  if (fresh) {
    const focused = BrowserWindow.getFocusedWindow()
    if (focused && focused !== win) {
      const bounds = focused.getBounds()
      const area = screen.getDisplayMatching(bounds).workArea
      const x = Math.min(bounds.x + 36, area.x + area.width - 520)
      const y = Math.min(bounds.y + 36, area.y + area.height - 320)
      win.setPosition(Math.max(area.x, x), Math.max(area.y, y))
    }
  }

  windows.add(win)
  win.on('ready-to-show', () => {
    win.show()
    win.focus()
  })
  win.on('close', (event) => {
    logLifecycle(`window close id=${win.id} destroyed=${win.isDestroyed()} quitting=${quitting}`)
    if (quitting || !getSettings().closeToTray || !tray) return
    event.preventDefault()
    win.hide()
    logLifecycle(`window hidden to tray id=${win.id}`)
    if (!closeHintShown) {
      closeHintShown = true
      try {
        tray.displayBalloon({
          title: 'PXGG Agent continua ativo',
          content: 'A app ficou na bandeja. Clica no ícone para voltar a abrir. Para sair, usa o menu da bandeja e escolhe Sair.'
        })
      } catch (error) {
        logLifecycle(`tray balloon error: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  })
  win.on('closed', () => {
    logLifecycle(`window closed id=${win.id} remaining=${windows.size - 1}`)
    windows.delete(win)
  })
  win.on('maximize', () => win.webContents.send('win:maximized', true))
  win.on('unmaximize', () => win.webContents.send('win:maximized', false))
  win.on('unresponsive', () => logLifecycle(`window unresponsive id=${win.id}`))
  win.on('responsive', () => logLifecycle(`window responsive id=${win.id}`))
  win.on('session-end', () => {
    quitting = true
    logLifecycle(`window session-end id=${win.id}`)
  })

  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) logLifecycle(`renderer console level=${level} ${message} (${sourceId}:${line})`)
  })
  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    logLifecycle(`preload error path=${preloadPath} error=${error.stack ?? error.message}`)
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'] + (fresh ? '?fresh=1' : ''))
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), fresh ? { query: { fresh: '1' } } : undefined)
  }
  return win
}

function startEventStream(): void {
  if (eventAbort) return
  eventAbort = new AbortController()
  server
    .subscribeEvents(
      (event) => {
        // O motor bloqueia a ferramenta até receber uma resposta. Respondemos
        // no processo main para o turno nunca ficar preso à espera do renderer.
        const permission = event as {
          type?: string
          data?: { id?: string; sessionID?: string; action?: string; resources?: string[] }
        }
        if (permission.type === 'permission.asked') {
          const requestID = permission.data?.id
          const sessionID = permission.data?.sessionID
          const action = permission.data?.action
          const settings = getSettings()
          const auto =
            settings.permissionMode === 'auto' ||
            (settings.permissionMode === 'read-only' && isReadOnlyAction(action))
          if (requestID && sessionID && auto) {
            if (autoApprovedPermissions.has(requestID)) return
            autoApprovedPermissions.add(requestID)
            void server
              .request('POST', `/api/session/${sessionID}/permission/${requestID}/reply`, {
                decision: 'once'
              })
              .then(() => {
                recordPermission({
                  sessionID,
                  requestID,
                  action: typeof action === 'string' ? action : 'unknown',
                  decision: 'once',
                  mode: settings.permissionMode,
                  automatic: true
                })
              })
              .catch((error) => {
                console.warn('[permission] não foi possível autorizar', String(error).slice(0, 240))
                for (const win of windows) {
                  if (!win.isDestroyed()) win.webContents.send('oc:event', event)
                }
              })
            return
          }
        }
        for (const win of windows) {
          if (!win.isDestroyed()) win.webContents.send('oc:event', event)
        }
      },
      eventAbort.signal
    )
    .catch((err) => console.error('[events] fatal', err))
}

function enc(v: string): string {
  return encodeURIComponent(v)
}

// Instrução invisível que garante um fecho útil em todos os turnos. O texto
// fica marcado para o renderer escondê-lo da bolha do usuário.
const FINAL_REPORT_START = '[[PXGG_HIDDEN_REPORT]]'
const FINAL_REPORT_END = '[[/PXGG_HIDDEN_REPORT]]'
const FINAL_REPORT_INSTRUCTION = `${FINAL_REPORT_START}
Quando concluíres o trabalho, envie sempre uma mensagem final em português. Diga claramente que está concluído e resuma o que fez: o que alteraste, adicionaste ou removeste, que ficheiros ou áreas foram afetados e como validou. Se algo falhar ou ficou pendente, diga o que é. Nunca termine o turno apenas com ferramentas, raciocínio ou silêncio. Formate a mensagem final em Markdown válido: usa **negrito**, listas com "-" e blocos de código cercados por \`\`\`. Sempre que entregares um prompt, comando, configuração ou texto para o utilizador copiar, coloca o conteúdo completo dentro de um bloco \`\`\`text (ou com a linguagem correta), sem aspas à volta e sem escrever o prompt como parágrafo solto. Dentro do bloco, escreve texto simples e legível: sem negritos nem crases, com títulos em maiúsculas, parágrafos curtos e listas com "-".
${FINAL_REPORT_END}`

function withFinalReport(text: string): string {
  if (!text.trim() || text.includes(FINAL_REPORT_START)) return text
  return `${text}\n\n${FINAL_REPORT_INSTRUCTION}`
}

interface GenerateImagePayload {
  jobID?: string
  model?: { providerID: string; id: string }
  prompt: string
  images?: { data: string; mime: string; name?: string }[]
  n?: number
  aspect?: string
  resolution?: string
}

interface GeneratedImagePayload {
  type: string
  data: string
  mime: string
  name: string
}

interface ImageJobResult {
  images: GeneratedImagePayload[]
  warning?: string
  aborted?: boolean
}

const IMAGE_POLLINATIONS_URL = 'https://image.pollinations.ai/prompt'
const IMAGE_POLLINATIONS_GEN_URL = 'https://gen.pollinations.ai/image'

/**
 * A rota clássica é gratuita, mas hoje só entrega o backend Sana. O Grok
 * Imagine 2.0 de verdade fica na rota paga (gen.pollinations.ai) e precisa de
 * uma chave. Quem tiver a chave define POLLINATIONS_API_KEY e o app troca de
 * rota sozinho; sem chave, o estúdio continua funcionando no plano gratuito.
 */
function pollinationsKey(): string | null {
  const key = (process.env.POLLINATIONS_API_KEY ?? process.env.POLLINATIONS_KEY ?? '').trim()
  return key || null
}
/**
 * Modelos aceitos pela API clássica do Pollinations. Grok Imagine 2.0 é o
 * padrão do estúdio; qualquer id desconhecido cai para o flux no servidor.
 */
const POLLINATION_MODELS = new Set([
  'grok-imagine-image-2.0',
  'grok-imagine-image',
  'grok-imagine-image-pro',
  'flux',
  'zimage',
  'gptimage',
  'gptimage-large',
  'gpt-image-2',
  'klein',
  'nanobanana',
  'nanobanana-2'
])

function extensionForMime(mime: string): string {
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif'
  }
  return map[mime] ?? 'jpg'
}

function dimensionsFor(
  aspect: string | undefined,
  resolution: string | undefined
): { width: number; height: number } {
  const side = resolution === '4K' ? 2048 : resolution === '2K' ? 2048 : 1024
  const ratios: Record<string, [number, number]> = {
    '1:1': [1, 1],
    '16:9': [16, 9],
    '9:16': [9, 16],
    '4:3': [4, 3],
    '3:4': [3, 4]
  }
  const [w, h] = ratios[aspect ?? '1:1'] ?? [1, 1]
  // "1K/2K" é o lado maior: 16:9 em 2K vira 2048x1152, não 3641x2048
  // (o Pollinations limita as dimensões e devolveria outro enquadramento).
  return {
    width: w >= h ? side : Math.round((side * w) / h),
    height: h >= w ? side : Math.round((side * h) / w)
  }
}

function pollinationsModel(modelID: string | undefined): string {
  const id = (modelID ?? '').trim().toLowerCase()
  if (POLLINATION_MODELS.has(id)) return id
  const tail = id.split('/').filter(Boolean).pop() ?? ''
  if (POLLINATION_MODELS.has(tail)) return tail
  return 'flux'
}

function abortError(): Error {
  const error = new Error('Geração pausada')
  error.name = 'AbortError'
  return error
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    let timer: ReturnType<typeof setTimeout>
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortError())
    }
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function withTimeout(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(180_000)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

async function generateWithPollinations(
  payload: GenerateImagePayload,
  signal?: AbortSignal
): Promise<ImageJobResult> {
  const { width, height } = dimensionsFor(payload.aspect, payload.resolution)
  const model = pollinationsModel(payload.model?.id)
  const count = Math.max(1, Math.min(4, Math.trunc(payload.n ?? 1)))
  const references = (payload.images ?? [])
    .filter((item) => item.mime.startsWith('image/'))
    .map((item) => `inspiração de referência: ${item.name ?? 'imagem anexada'}`)
  const prompt = [payload.prompt.trim(), ...references].filter(Boolean).join('\n')
  const slug = model.replace(/[^a-z0-9.-]+/gi, '-')
  const apiKey = pollinationsKey()
  const images: GeneratedImagePayload[] = []

  for (let index = 0; index < count; index += 1) {
    if (signal?.aborted) throw abortError()
    const seed = Math.floor(Math.random() * 2_147_483_647)
    const url = apiKey
      ? `${IMAGE_POLLINATIONS_GEN_URL}/${enc(prompt)}` +
        `?width=${width}&height=${height}&model=${enc(model)}&seed=${seed}`
      : `${IMAGE_POLLINATIONS_URL}/${enc(prompt)}` +
        `?width=${width}&height=${height}&model=${enc(model)}` +
        `&nologo=true&seed=${seed}&enhance=true`

    let attempt = 0
    for (;;) {
      if (signal?.aborted) throw abortError()
      let response: Response
      try {
        response = await fetch(url, {
          signal: withTimeout(signal),
          ...(apiKey ? { headers: { authorization: `Bearer ${apiKey}` } } : {})
        })
      } catch (error) {
        if (signal?.aborted) throw abortError()
        throw new Error(
          `Não consegui falar com o Pollinations: ${error instanceof Error ? error.message : String(error)}`
        )
      }

      const body = Buffer.from(await response.arrayBuffer())
      if (signal?.aborted) throw abortError()
      const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim()
      // Só aceita resposta que é realmente imagem: um 200 com HTML (proxy,
      // página de erro) viraria <img> quebrada na interface.
      if (response.ok && body.length && contentType.startsWith('image/')) {
        images.push({
          type: 'image',
          data: body.toString('base64'),
          mime: contentType,
          name: `${slug}-${Date.now()}-${index + 1}.${extensionForMime(contentType)}`
        })
        break
      }

      const detail = body.toString('utf8').slice(0, 300)
      const retrySeconds = /retry after (\d+)s/i.exec(detail)
      // 402/429 = cota gratuita; 5xx = API clássica sobrecarregada. Os dois
      // merecem nova tentativa, porque são passageiros.
      const retryable =
        response.status === 402 ||
        response.status === 429 ||
        response.status >= 500 ||
        /free_limit|rate.?limit|unavailable|overload/i.test(detail)

      // O plano gratuito entrega 1 imagem a cada 45s. Se já temos alguma,
      // devolvemos o que foi gerado em vez de perder tudo.
      if (retryable && images.length > 0) {
        return {
          images,
          warning: `Foram geradas ${images.length} de ${count} imagens: o provedor gratuito limita a 1 imagem a cada 45s. Tenta de novo em instantes ou reduza a quantidade.`
        }
      }

      if (retryable && attempt < 2) {
        const suggested = Number(retrySeconds?.[1] ?? (response.status >= 500 ? 8 : 20))
        const waitMs = Math.min(Math.max(suggested + 1, 6), 60) * 1000
        await sleep(waitMs, signal)
        attempt += 1
        continue
      }

      throw new Error(
        response.status === 402 || response.status === 429
          ? apiKey
            ? 'O Pollinations recusou a geração (HTTP 402/429). Verifica o saldo da chave ou tenta novamente em instantes.'
            : 'Limite gratuito do Pollinations atingido (1 imagem a cada 45s). Tenta de novo em instantes ou reduza a quantidade.'
          : response.status >= 500
            ? 'O Pollinations está sobrecarregado agora (HTTP ' + response.status + '). Tenta de novo em alguns instantes.'
            : `Pollinations falhou: HTTP ${response.status} ${detail}`
      )
    }
  }

  return { images }
}

const imageControllers = new Map<string, AbortController>()
let studioSaveChain: Promise<void> = Promise.resolve()

function registerIpc(): void {
  registerAuthIpc()
  ipcMain.on('win:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })
  ipcMain.on('win:toggle-maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on('win:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })
  ipcMain.handle('win:is-maximized', (event) =>
    BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false
  )
  ipcMain.on('win:new-window', () => {
    createWindow(true)
  })

  ipcMain.handle('oc:bootstrap', async () => {
    const handle = await server.ensure()
    // Os provedores personalizados vivem no opencode.json. Sincronizamos
    // antes de a UI pedir o catálogo para os modelos já aparecerem no arranque.
    await syncCustomProviders().catch((error) => {
      console.error('[providers] sync falhou', String(error).slice(0, 240))
    })
    // Os servidores MCP geridos pela app vivem no mesmo ficheiro; repõem-se a
    // cada arranque para o motor voltar a ligá-los sem depender de estado.
    await syncMcpServers().catch((error) => {
      console.error('[mcp] sync falhou', String(error).slice(0, 240))
    })
    startEventStream()
    const info = await server.request('GET', '/api/info')
    console.log('[pxgg] bootstrap ok', { url: handle.url, managed: handle.managed, directory: handle.directory })
    return {
      info,
      appVersion: app.getVersion(),
      service: { url: handle.url, managed: handle.managed, directory: handle.directory }
    }
  })

  ipcMain.handle('oc:models', (_e, directory?: string) =>
    server.request('GET', `/api/model${directory ? `?directory=${enc(directory)}` : ''}`)
  )

  ipcMain.handle('oc:providers', (_e, directory?: string) =>
    server.request('GET', `/api/provider${directory ? `?directory=${enc(directory)}` : ''}`)
  )

  ipcMain.handle('oc:agents', (_e, directory?: string) =>
    server.request('GET', `/api/agent${directory ? `?directory=${enc(directory)}` : ''}`)
  )

  // O motor guarda projetos recentes mesmo depois de a pasta desaparecer.
  // Não os mostramos no seletor: escolher um caminho inexistente só dava erro.
  ipcMain.handle('oc:projects', async () => {
    const data = await server.request<Array<{ canonical?: unknown }>>('GET', '/api/project')
    return Array.isArray(data)
      ? data.filter((item) => typeof item?.canonical === 'string' && existsSync(item.canonical))
      : data
  })

  ipcMain.handle('oc:sessions', (_e, directory?: string) =>
    server.request('GET', `/api/session${directory ? `?directory=${enc(directory)}` : ''}`)
  )

  ipcMain.handle(
    'oc:sessionCreate',
    (_e, payload: { directory: string; title?: string; model?: unknown; agent?: string }) =>
      server.request('POST', '/api/session', {
        title: payload.title,
        model: payload.model,
        agent: payload.agent,
        location: { directory: payload.directory }
      })
  )

  // A sessão pode ter mais de 200 mensagens. Pedir a página em ordem
  // ascendente devolve as mais antigas e esconde justamente a resposta final;
  // buscamos as mais recentes e invertemos no renderer para exibir em ordem.
  ipcMain.handle('oc:sessionMessages', (_e, sessionID: string) =>
    server.request('GET', `/api/session/${sessionID}/message?order=desc&limit=200`)
  )

  // A compactação pode estar fora da página recente. Consultar só o tipo
  // compaction evita baixar o histórico inteiro para saber se ela existe.
  ipcMain.handle('oc:sessionCompaction', (_e, sessionID: string) =>
    server.request(
      'GET',
      `/api/session/${sessionID}/message?type=compaction&order=desc&limit=1`
    )
  )

  ipcMain.handle(
    'oc:sessionMessagesBefore',
    (_e, payload: { sessionID: string; cursor: string }) =>
      server.request(
        'GET',
        `/api/session/${payload.sessionID}/message?cursor=${enc(payload.cursor)}&limit=200`
      )
  )

  // Consulta uma mensagem específica. A lista da sessão pode ser truncada em
  // históricos longos; a compactação precisa acompanhar o ID admitido.
  ipcMain.handle(
    'oc:sessionMessage',
    (_e, payload: { sessionID: string; messageID: string }) =>
      server.request(
        'GET',
        `/api/session/${payload.sessionID}/message/${payload.messageID}`
      )
  )

  // Contexto ativo (mensagens depois da última compactação). É a fonte correta
  // para a janela depois de compactar, quando o histórico completo ainda
  // carrega a medição antiga.
  ipcMain.handle('oc:sessionContext', (_e, sessionID: string) =>
    server.request('GET', `/api/session/${sessionID}/context`)
  )

  ipcMain.handle(
    'oc:sessionPrompt',
    (
      _e,
      payload: {
        sessionID: string
        text: string
        files?: { uri: string; name?: string; description?: string }[]
      }
    ) =>
      server.request('POST', `/api/session/${payload.sessionID}/prompt`, {
        text: withFinalReport(payload.text),
        ...(payload.files?.length ? { files: payload.files } : {})
      })
  )

  ipcMain.handle(
    'oc:generateImage',
    async (_e, payload: GenerateImagePayload): Promise<ImageJobResult> => {
      const controller = new AbortController()
      const jobID = payload.jobID
      if (jobID) {
        imageControllers.get(jobID)?.abort()
        imageControllers.set(jobID, controller)
      }

      try {
        const model = payload.model ?? { providerID: 'pollinations', id: 'grok-imagine-image-2.0' }
        if (model.providerID === 'pollinations') {
          return await generateWithPollinations(payload, controller.signal)
        }

        try {
          if (controller.signal.aborted) throw abortError()
          const result = await server.request<{
            data?: {
              images?: { type: string; data: string; mime: string; name?: string }[]
            }
          }>('POST', '/api/experimental/generate/image', {
            model,
            prompt: payload.prompt,
            ...(payload.images?.length ? { images: payload.images } : {}),
            ...(payload.n ? { n: payload.n } : {}),
            ...(payload.aspect ? { aspect: payload.aspect } : {}),
            ...(payload.resolution ? { resolution: payload.resolution } : {})
          })
          if (controller.signal.aborted) throw abortError()
          const images = result?.data?.images ?? []
          if (!images.length) return await generateWithPollinations(payload, controller.signal)
          return {
            images: images.map((image) => ({
              type: image.type,
              data: image.data,
              mime: image.mime,
              name: image.name ?? `imagem-${Date.now()}.${image.mime.split('/')[1] ?? 'png'}`
            }))
          }
        } catch (error) {
          if (controller.signal.aborted) throw abortError()
          console.warn('[image] provider sem credencial ativa; usando Pollinations', String(error).slice(0, 200))
          return await generateWithPollinations(payload, controller.signal)
        }
      } catch (error) {
        // Pausar/parar cancela o fetch de propósito; não é uma falha do app.
        if (controller.signal.aborted) return { images: [], aborted: true }
        throw error
      } finally {
        if (jobID && imageControllers.get(jobID) === controller) imageControllers.delete(jobID)
      }
    }
  )

  ipcMain.handle('oc:imageAbort', (_e, jobID: string) => {
    imageControllers.get(jobID)?.abort()
    imageControllers.delete(jobID)
    return true
  })

  ipcMain.handle('oc:sessionModel', (_e, payload: { sessionID: string; model: unknown }) =>
    server.request('POST', `/api/session/${payload.sessionID}/model`, { model: payload.model })
  )

  ipcMain.handle('pxgg:mcp:list', (_e, directory?: string) => listMcpServers(directory))
  ipcMain.handle('pxgg:mcp:save', (_e, input: unknown) => saveMcpServer(input))
  ipcMain.handle('pxgg:mcp:remove', (_e, id: string) => removeMcpServer(id))
  ipcMain.handle('pxgg:mcp:toggle', (_e, payload: { id: string; enabled: boolean }) =>
    toggleMcpServer(payload.id, payload.enabled)
  )
  ipcMain.handle(
    'pxgg:mcp:install',
    (_e, payload: { id: string; env?: Record<string, string> }) =>
      installMcpCatalogEntry(payload.id, payload.env ?? {})
  )

  ipcMain.handle('oc:sessionAgent', (_e, payload: { sessionID: string; agent: string }) =>
    server.request('POST', `/api/session/${payload.sessionID}/agent`, { agent: payload.agent })
  )

  ipcMain.handle('oc:sessionAbort', (_e, sessionID: string) =>
    server.request('POST', `/api/session/${sessionID}/interrupt`, {})
  )

  // Permite a UI confirmar que o turno ficou mesmo idle depois de um
  // interrupt. Sem isto, uma troca rápida podia iniciar outro chat antes de o
  // motor terminar de parar o anterior.
  ipcMain.handle('oc:sessionStatus', (_e, sessionID: string) =>
    server.request('GET', `/api/session/${sessionID}`)
  )

  // O motor pede autorização para ferramentas sensíveis (por exemplo ler
  // .env). Sem uma resposta, a execução fica eternamente "Pensando".
  ipcMain.handle('oc:sessionPermissions', (_e, sessionID: string) =>
    server.request('GET', `/api/session/${sessionID}/permission`)
  )

  ipcMain.handle(
    'oc:sessionPermissionReply',
    async (
      _e,
      payload: {
        sessionID: string
        requestID: string
        action?: string
        decision?: 'once' | 'always' | 'reject'
      }
    ) => {
      const decision = payload.decision ?? 'once'
      const result = await server.request(
        'POST',
        `/api/session/${payload.sessionID}/permission/${payload.requestID}/reply`,
        { decision }
      )
      recordPermission({
        sessionID: payload.sessionID,
        requestID: payload.requestID,
        action: typeof payload.action === 'string' ? payload.action : 'unknown',
        decision,
        mode: getSettings().permissionMode,
        automatic: false
      })
      return result
    }
  )

  ipcMain.handle('oc:sessionDelete', (_e, sessionID: string) =>
    server.request('DELETE', `/api/session/${sessionID}`)
  )

  ipcMain.handle(
    'oc:sessionRename',
    (_e, payload: { sessionID: string; title: string }) =>
      server.request('PATCH', `/api/session/${payload.sessionID}`, {
        title: payload.title.trim()
      })
  )

  ipcMain.handle('oc:sessionCompact', (_e, sessionID: string) =>
    server.request('POST', `/api/session/${sessionID}/compact`, {})
  )

  // Exportação usada pela compactação local de emergência. O sanitize evita
// transportar imagens/base64 para o renderer quando o modelo não compactou.
ipcMain.handle('oc:sessionExport', (_e, sessionID: string) =>
 server.request(
 'GET',
 `/api/experimental/session/${sessionID}/export?sanitize=true`
 )
)

ipcMain.handle(
 'oc:sessionImport',
 (_e, payload: { info: unknown; messages: unknown[] }) => {
 if (
 !payload ||
 typeof payload.info !== 'object' ||
 !payload.info ||
 !Array.isArray(payload.messages)
 ) {
 throw new Error('Transcrição de compactação inválida.')
 }
 return server.request('POST', '/api/experimental/session/import', {
 info: payload.info,
 messages: payload.messages
 })
 }
)

ipcMain.handle('studio:load', () => loadStudioSessions())
  ipcMain.handle('studio:save', (_e, sessions: unknown) => {
    // O renderer guarda em rajada (mensagem, pausa, definições). Serializar
    // evita duas escritas concorrentes no mesmo ficheiro temporário.
    studioSaveChain = studioSaveChain
      .catch(() => undefined)
      .then(() => saveStudioSessions(sessions))
    return studioSaveChain
  })

  ipcMain.handle('oc:pickDirectory', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    if (result.canceled || !result.filePaths.length) return null
    return result.filePaths[0]
  })

  ipcMain.handle('oc:openExternal', (_e, url: string) => shell.openExternal(url))

  ipcMain.handle(
    'oc:exportMarkdown',
    async (event, payload: { title?: string; markdown: string }) => {
      if (!payload || typeof payload.markdown !== 'string') {
        throw new Error('Conteúdo de exportação inválido.')
      }
      const safeName =
        (payload.title || 'conversa')
          .replace(/[\\/:*?"<>|]/g, '-')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 70) || 'conversa'
      const win = BrowserWindow.fromWebContents(event.sender)
      const options = {
        title: 'Exportar conversa',
        defaultPath: join(app.getPath('documents'), `${safeName}.md`),
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      }
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return null
      const target = result.filePath.toLowerCase().endsWith('.md')
        ? result.filePath
        : `${result.filePath}.md`
      await writeFile(target, payload.markdown, 'utf8')
      return target
    }
  )

  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:set', (_e, patch: unknown) => setSettings(patch))
  ipcMain.handle('pxgg:images:read', (_e, request: VisionReadRequest) => readImages(request))

  ipcMain.handle('pxgg:providers:list', () => listCustomProviders())
  ipcMain.handle('pxgg:providers:save', (_e, input: unknown) =>
    saveCustomProvider(input as Parameters<typeof saveCustomProvider>[0])
  )
  ipcMain.handle('pxgg:providers:remove', (_e, id: string) => removeCustomProvider(id))
  ipcMain.handle('pxgg:providers:removeKey', (_e, id: string) => removeCustomProviderKey(id))
  ipcMain.handle('oc:restartEngine', async () => {
    const handle = await server.restart()
    return { data: { url: handle.url, managed: handle.managed } }
  })
  ipcMain.handle('pxgg:providers:test', (_e, input: unknown) =>
    testCustomProvider(input as Parameters<typeof testCustomProvider>[0])
  )
  ipcMain.handle('diagnostics:run', () => runDiagnostics())
  ipcMain.handle('diagnostics:export', (_e, report: DiagnosticsReport) => exportDiagnostics(report))
  ipcMain.handle('diagnostics:openLogs', () => openLogs())
  ipcMain.on('diagnostics:log', (_e, message: unknown) => {
    if (typeof message !== 'string' || !message.trim()) return
    appendRotatingLog('pxgg-app.log', `[renderer] ${message.slice(0, 12000)}`)
  })
  ipcMain.handle('updates:check', (_e, silent?: unknown) => checkForUpdates({ silent: silent === true }))
  ipcMain.handle('updates:download', () => downloadUpdate())
  ipcMain.handle('updates:install', () => installUpdate())
  ipcMain.on('notify:turn', (_e, payload: unknown) => {
    if (!payload || typeof payload !== 'object') return
    const value = payload as { title?: unknown; body?: unknown }
    notifyTurn({
      title: typeof value.title === 'string' ? value.title : undefined,
      body: typeof value.body === 'string' ? value.body : undefined
    })
  })
  ipcMain.on('notify:progress', (_e, value: unknown) => setTaskbarProgress(value))

  ipcMain.handle('jb:state', () => jailbreaks.state())
  ipcMain.handle('jb:config', (_e, patch: unknown) =>
    jailbreaks.setConfig(patch as Partial<JailbreakConfig>)
  )
  ipcMain.handle('jb:validate', () => jailbreaks.validate())
  ipcMain.handle('jb:sync', () => jailbreaks.sync())
  ipcMain.handle('jb:addLocal', (_e, input: unknown) =>
    jailbreaks.addLocal(input as { name: string; content: string; description?: string })
  )
  ipcMain.handle('jb:removeLocal', (_e, id: string) => jailbreaks.removeLocal(id))
  ipcMain.handle('jb:setActive', (_e, id: string | null) => jailbreaks.setActive(id))
  ipcMain.handle('jb:content', (_e, id: string) => jailbreaks.content(id))
  ipcMain.handle('jb:compose', (_e, input: unknown) =>
    jailbreaks.compose(input as { sessionID: string; text: string; already?: boolean })
  )
  ipcMain.handle('jb:forgetSession', (_e, sessionID: string) => jailbreaks.forgetSession(sessionID))
}

function registerPresenceIpc(): void {
  ipcMain.on('presence:update', (_event, state: unknown) => {
    if (!state || typeof state !== 'object') return
    const value = state as PresenceState
    updatePresence({
      project: typeof value.project === 'string' ? value.project : null,
      session: typeof value.session === 'string' ? value.session : null,
      busy: value.busy === true
    })
  })
}

app.whenReady().then(() => {
  // Um fecho abrupto não deixa "before-quit"/"will-quit" no log. O marcador
  // persistente permite reconhecer na abertura seguinte que a execução
  // anterior desapareceu sem encerramento limpo.
  runMarkerPath = join(app.getPath('userData'), 'run-state.json')
  try {
    if (existsSync(runMarkerPath)) {
      const previous = JSON.parse(readFileSync(runMarkerPath, 'utf8')) as {
        clean?: boolean
        pid?: number
        startedAt?: number
        endedAt?: number
      }
      if (previous.clean === false) {
        logLifecycle(
          `previous run ended unclean pid=${previous.pid ?? '?'} started=${previous.startedAt ?? '?'}`
        )
      }
    }
    writeFileSync(
      runMarkerPath,
      JSON.stringify({ clean: false, pid: process.pid, startedAt: Date.now(), version: app.getVersion() }),
      'utf8'
    )
  } catch (error) {
    logLifecycle(`run marker error: ${error instanceof Error ? error.message : String(error)}`)
  }

  registerIpc()
  registerPresenceIpc()
  updatePresence({})
  createWindow()
  createTray()
  startAutoUpdates()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  logLifecycle(`window-all-closed quitting=${quitting}`)
  if (!quitting && tray && getSettings().closeToTray) {
    logLifecycle('all windows closed, recreating window')
    setTimeout(() => {
      if (!quitting && BrowserWindow.getAllWindows().length === 0) createWindow()
    }, 200)
    return
  }
  eventAbort?.abort()
  eventAbort = null
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', (event) => {
  logLifecycle(`before-quit quitting=${quitting} flushStarted=${quitFlushStarted}`)
  // O estúdio salva de forma assíncrona. Se o usuário fechar logo depois de
  // pausar, esperamos a fila de escrita terminar para o checkpoint não sumir.
  if (quitFlushStarted) return
  event.preventDefault()
  quitting = true
  quitFlushStarted = true
  eventAbort?.abort()
  eventAbort = null
  const flush = Promise.race([
    studioSaveChain.catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 1500))
  ])
  void flush.finally(() => {
    logLifecycle('quit flush complete')
    disposePresence()
    server.dispose()
    app.quit()
  })
})

app.on('will-quit', () => {
  logLifecycle('will-quit')
  tray?.destroy()
  tray = null
  if (runMarkerPath) {
    try {
      writeFileSync(
        runMarkerPath,
        JSON.stringify({ clean: true, pid: process.pid, endedAt: Date.now() }),
        'utf8'
      )
    } catch (error) {
      logLifecycle(`run marker error: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
})