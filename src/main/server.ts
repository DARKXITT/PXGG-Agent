import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { app } from 'electron'
import { TEXT_IMAGE_GUARD_PLUGIN } from './pxggPlugin'
import { disableAutoJailbreak } from './engineCompat'
import { appendRotatingLog } from './logFile'

export interface ServiceState {
  id: string
  version: string
  url: string
  pid: number
  password: string
}

export interface ServerHandle {
  url: string
  password: string
  directory: string
  xdgRoot: string
  managed: boolean
  process?: ChildProcessWithoutNullStreams
}

export interface EngineStatus {
  running: boolean
  managed: boolean
  url: string | null
  pid: number | null
  restarts: number
  autoRestarts: number
  lastExitCode: number | null
  lastExitAt: number | null
}

const CLI_NAMES = ['opencode-cli.exe', 'opencode-cli']

/** Locate the OpenCode/Gambiarra engine binary. */
export function findCli(): string | null {
  const candidates: string[] = []

  if (process.env.OC_CLI_PATH) candidates.push(process.env.OC_CLI_PATH)

  // Packaged: resources/resources/opencode-cli.exe
  const resRoot = process.resourcesPath ?? join(app.getAppPath(), 'resources')
  for (const name of CLI_NAMES) {
    candidates.push(join(resRoot, 'resources', name))
    candidates.push(join(resRoot, name))
  }

  // Dev: <project>/resources/opencode-cli.exe
  for (const name of CLI_NAMES) candidates.push(join(app.getAppPath(), 'resources', name))

  // Installed Gambiarra / OpenCode desktop
  const localAppData = process.env.LOCALAPPDATA
  if (localAppData) {
    const g = join(localAppData, 'Programs', 'GambiarraCode', 'desktop-pkg', 'resources')
    for (const name of CLI_NAMES) candidates.push(join(g, name))
  }

  for (const c of candidates) {
    if (c && existsSync(c)) return c
  }
  return null
}

/** XDG roots to probe for a running OpenCode service, most-specific first. */
function candidateXdgRoots(): string[] {
  const roots: string[] = []
  if (process.env.PXGG_XDG) roots.push(process.env.PXGG_XDG)

  const roaming = process.env.APPDATA
  if (roaming) {
    roots.push(join(roaming, 'ai.larpcode.desktop.dev', 'xdg'))
    roots.push(join(roaming, 'opencode', 'xdg'))
  }

  roots.push(join(app.getPath('userData'), 'xdg'))
  return roots
}

function hasEngineDatabase(root: string): boolean {
  return existsSync(join(root, 'data', 'opencode', 'opencode-local.db'))
}

/**
 * O Agent compartilha o motor com o Gambiarra/OpenCode. Se já existir uma
 * instalação com base de dados, arrancamos o serviço nessa raiz para manter
 * projetos, sessões e credenciais; só usamos a raiz privada do app quando
 * ainda não há nada para preservar.
 */
function managedXdgRoot(): string {
  if (process.env.PXGG_XDG) return process.env.PXGG_XDG
  return candidateXdgRoots().find(hasEngineDatabase) ?? join(app.getPath('userData'), 'xdg')
}

/**
 * Instala/atualiza o guardião de imagens históricas no motor. O plugin só
 * atua no pedido enviado ao modelo; não altera mensagens guardadas e não
 * muda o modelo escolhido pelo utilizador.
 */
function installTextImageGuard(xdgRoot: string): void {
  try {
    const dir = join(xdgRoot, 'config', 'opencode', 'plugins')
    const file = join(dir, 'pxgg-text-image-guard.js')
    mkdirSync(dir, { recursive: true })
    const current = existsSync(file) ? readFileSync(file, 'utf8') : ''
    if (current !== TEXT_IMAGE_GUARD_PLUGIN) writeFileSync(file, TEXT_IMAGE_GUARD_PLUGIN, 'utf8')
  } catch (error) {
    console.error('[pxgg] failed to install history image guard', error)
  }
}

/**
 * Prepara uma raiz XDG antes de a usar. Além do guardião de imagens, desliga
 * o perfil "autoJb"/abliterated que o motor Gambiarra possa ter deixado
 * ligado; essa persona é injetada no pedido e faz os fornecedores com filtro
 * bloquear até uma simples saudação. Isto não altera o modelo nem as
 * credenciais e é seguro repetir em cada arranque.
 */
function prepareXdgRoot(xdgRoot: string): void {
  installTextImageGuard(xdgRoot)
  try {
    if (disableAutoJailbreak(xdgRoot)) {
      appendRotatingLog(
        'pxgg-engine.log',
        '[compat] perfil autoJb/abliterated desativado (causa de provider.content-filter)'
      )
    }
  } catch (error) {
    appendRotatingLog(
      'pxgg-engine.log',
      `[compat] não foi possível desativar autoJb: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

function readState(xdgRoot: string): ServiceState | null {
  const file = join(xdgRoot, 'state', 'opencode', 'service-local.json')
  try {
    if (!existsSync(file)) return null
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<ServiceState>
    if (!raw.url || !raw.password) return null
    return raw as ServiceState
  } catch {
    return null
  }
}

function basicAuth(password: string): string {
  return 'Basic ' + Buffer.from(`opencode:${password}`).toString('base64')
}

async function ping(url: string, password: string, timeoutMs = 4000): Promise<boolean> {
  try {
    const res = await fetch(`${url}/api/info`, {
      headers: { authorization: basicAuth(password) },
      signal: AbortSignal.timeout(timeoutMs)
    })
    return res.ok
  } catch {
    return false
  }
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address()
      const port = typeof address === 'object' && address ? address.port : 0
      srv.close(() => resolve(port))
    })
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function waitForState(xdgRoot: string, ms = 20000): Promise<ServiceState | null> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const state = readState(xdgRoot)
    if (state && state.url) {
      if (await ping(state.url, state.password)) return state
    }
    await sleep(300)
  }
  return null
}

export class OpenCodeServer {
  private handle: ServerHandle | null = null
  private starting: Promise<ServerHandle> | null = null
  private disposed = false
  private stopping = false
  private lastExitCode: number | null = null
  private lastExitAt: number | null = null
  private restarts = 0
  private autoRestarts = 0
  private restartTimer: NodeJS.Timeout | null = null
  private stabilityTimer: NodeJS.Timeout | null = null

  get current(): ServerHandle | null {
    return this.handle
  }

  get status(): EngineStatus {
    return {
      running: Boolean(this.handle),
      managed: this.handle?.managed ?? false,
      url: this.handle?.url ?? null,
      pid: this.handle?.process?.pid ?? null,
      restarts: this.restarts,
      autoRestarts: this.autoRestarts,
      lastExitCode: this.lastExitCode,
      lastExitAt: this.lastExitAt
    }
  }

  async ensure(): Promise<ServerHandle> {
    if (this.handle) return this.handle
    if (this.starting) return this.starting
    this.starting = this.doEnsure()
    try {
      this.handle = await this.starting
      return this.handle
    } finally {
      this.starting = null
    }
  }

  private async doEnsure(): Promise<ServerHandle> {
    // 1) Reuse any healthy running service.
    for (const root of candidateXdgRoots()) {
      const state = readState(root)
      if (state && (await ping(state.url, state.password))) {
        prepareXdgRoot(root)
        return {
          url: state.url,
          password: state.password,
          directory: process.cwd(),
          xdgRoot: root,
          managed: false
        }
      }
    }

    // 2) Spawn our own.
    const cli = findCli()
    if (!cli) throw new Error('OpenCode engine binary not found. Run `npm run setup-cli` or set OC_CLI_PATH.')

    const xdgRoot = managedXdgRoot()
    mkdirSync(join(xdgRoot, 'data'), { recursive: true })
    mkdirSync(join(xdgRoot, 'config'), { recursive: true })
    mkdirSync(join(xdgRoot, 'cache'), { recursive: true })
    mkdirSync(join(xdgRoot, 'state'), { recursive: true })
    prepareXdgRoot(xdgRoot)

    const port = await freePort()
    const child = spawn(
      cli,
      // O motor 4.3 só publica o service-local.json (que o arranque lê para
      // descobrir URL/password) quando corre em modo --service. Sem esta flag
      // o processo abre a porta mas o app fica à espera do ficheiro e falha.
      ['serve', '--service', '--port', String(port), '--hostname', '127.0.0.1'],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          XDG_DATA_HOME: join(xdgRoot, 'data'),
          XDG_CONFIG_HOME: join(xdgRoot, 'config'),
          XDG_CACHE_HOME: join(xdgRoot, 'cache'),
          XDG_STATE_HOME: join(xdgRoot, 'state'),
          // O binário Gambiarra ativa Discord Rich Presence por omissão. O
          // Agent é uma app de trabalho e não deve publicar atividade na conta
          // Discord do utilizador; o override fica só no processo do motor.
          LARPCODE_RICH_PRESENCE: '0'
        },
        windowsHide: true
      }
    )

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString().trim()
      if (text) appendRotatingLog('pxgg-engine.log', `[stdout] ${text.slice(0, 4000)}`)
    })
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString().trim()
      if (text) {
        appendRotatingLog('pxgg-engine.log', `[stderr] ${text.slice(0, 4000)}`)
        console.error('[opencode]', text)
      }
    })
    child.on('error', (error) => {
      appendRotatingLog(
        'pxgg-engine.log',
        `[error] ${error instanceof Error ? error.stack ?? error.message : String(error)}`
      )
      if (this.handle?.process === child) this.handle = null
      if (!this.disposed && !this.stopping) this.scheduleAutoRestart()
    })
    child.on('exit', (code, signal) => {
      this.lastExitCode = code
      this.lastExitAt = Date.now()
      appendRotatingLog(
        'pxgg-engine.log',
        `[exit] code=${code ?? 'null'} signal=${signal ?? 'null'}`
      )
      console.error('[opencode] exited', code, signal)
      if (this.handle?.process === child) this.handle = null
      if (!this.disposed && !this.stopping) this.scheduleAutoRestart()
    })

    const state = await waitForState(xdgRoot, 25000)
    if (!state) {
      child.kill()
      throw new Error('OpenCode server did not become ready in time.')
    }

    return {
      url: state.url || `http://127.0.0.1:${port}`,
      password: state.password,
      directory: process.cwd(),
      xdgRoot,
      managed: true,
      process: child
    }
  }

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal
  ): Promise<T> {
    const handle = await this.ensure()
    const headers: Record<string, string> = { authorization: basicAuth(handle.password) }
    if (body !== undefined) headers['content-type'] = 'application/json'

    const res = await fetch(`${handle.url}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal
    })
    const text = await res.text()
    let data: unknown = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = text
      }
    }
    if (!res.ok) {
      const msg = typeof data === 'string' ? data : JSON.stringify(data)
      throw new Error(`${method} ${path} -> ${res.status}: ${msg}`)
    }
    return data as T
  }

  /** Subscribe to the server's SSE event stream; reconnects until aborted. */
  async subscribeEvents(onEvent: (event: unknown) => void, signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        const handle = await this.ensure()
        const res = await fetch(`${handle.url}/api/event`, {
          headers: { authorization: basicAuth(handle.password), accept: 'text/event-stream' },
          signal
        })
        if (!res.ok || !res.body) throw new Error(`event stream ${res.status}`)
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let idx: number
          while ((idx = buffer.indexOf('\n\n')) !== -1) {
            const chunk = buffer.slice(0, idx)
            buffer = buffer.slice(idx + 2)
            const dataLines = chunk
              .split('\n')
              .filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5).trim())
            if (!dataLines.length) continue
            const payload = dataLines.join('\n')
            try {
              onEvent(JSON.parse(payload))
            } catch {
              /* heartbeat / non-json */
            }
          }
        }
      } catch (err) {
        if (signal.aborted) return
        console.error('[events] stream error', err)
      }
      if (signal.aborted) return
      await sleep(1000)
    }
  }

  private scheduleAutoRestart(): void {
    if (this.disposed || this.restartTimer) return
    if (this.autoRestarts >= 1) return
    this.autoRestarts += 1
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      void this.ensure()
        .then(() => {
          appendRotatingLog('pxgg-engine.log', '[recovery] motor reiniciado automaticamente')
          if (this.stabilityTimer) clearTimeout(this.stabilityTimer)
          this.stabilityTimer = setTimeout(() => {
            this.autoRestarts = 0
            this.stabilityTimer = null
          }, 30000)
        })
        .catch((error) => {
          appendRotatingLog(
            'pxgg-engine.log',
            `[recovery] falhou o reinício automático: ${error instanceof Error ? error.message : String(error)}`
          )
        })
    }, 1500)
  }

  private async stopManagedProcess(): Promise<void> {
    const current = this.handle
    this.handle = null
    if (!current?.managed || !current.process) return
    const child = current.process
    this.stopping = true
    if (child.exitCode === null) {
      await new Promise<void>((resolve) => {
        let settled = false
        const finish = (): void => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(finish, 5000)
        child.once('exit', finish)
        try {
          child.kill()
        } catch {
          finish()
        }
      })
    }
    this.stopping = false
  }

  async restart(): Promise<ServerHandle> {
    this.disposed = false
    this.autoRestarts = 0
    this.restarts += 1
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    if (this.stabilityTimer) {
      clearTimeout(this.stabilityTimer)
      this.stabilityTimer = null
    }
    await this.stopManagedProcess()
    const handle = await this.ensure()
    appendRotatingLog('pxgg-engine.log', `[recovery] motor reiniciado manualmente em ${handle.url}`)
    return handle
  }

  dispose(): void {
    this.disposed = true
    this.stopping = true
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    if (this.stabilityTimer) {
      clearTimeout(this.stabilityTimer)
      this.stabilityTimer = null
    }
    if (this.handle?.managed && this.handle.process) {
      this.handle.process.kill()
    }
    this.handle = null
  }
}

export const server = new OpenCodeServer()

/** Debug helper: list candidate xdg roots (used by the settings panel). */
export function xdgRoots(): { root: string; state: ServiceState | null }[] {
  return candidateXdgRoots().map((root) => ({ root, state: readState(root) }))
}
