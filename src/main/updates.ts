import { app, BrowserWindow, net } from 'electron'
import { autoUpdater } from 'electron-updater'
import { appendRotatingLog } from './logFile'
import type { UpdateCheck } from '../shared/diagnostics'
import { getSettings } from './settings'

const GITHUB = { owner: 'DARKXITT', repo: 'PXGG-Agent' }
const DOWNLOAD_PAGE = `https://github.com/${GITHUB.owner}/${GITHUB.repo}/releases/latest/download`
const INSTALLER_NAME = 'PXGG-Agent-Setup.exe'
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

let configuredFeed = ''
let lastUpdate: UpdateCheck | null = null
let eventsBound = false
let checking = false
let timer: ReturnType<typeof setInterval> | null = null

function currentVersion(): string {
  return app.getVersion()
}

function broadcast(update: UpdateCheck): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('updates:changed', update)
  }
}

function publish(update: UpdateCheck): UpdateCheck {
  lastUpdate = update
  broadcast(update)
  return update
}

function bindEvents(): void {
  if (eventsBound) return
  eventsBound = true
  autoUpdater.logger = null
  autoUpdater.on('download-progress', (progress) => {
    const percent = Math.max(0, Math.min(100, Math.round(progress.percent || 0)))
    publish({
      state: 'downloading',
      currentVersion: currentVersion(),
      ...(lastUpdate?.latestVersion ? { latestVersion: lastUpdate.latestVersion } : {}),
      progress: percent,
      message: `A descarregar a atualização: ${percent}%`
    })
  })
  autoUpdater.on('update-downloaded', (info) => {
    publish({
      state: 'downloaded',
      currentVersion: currentVersion(),
      latestVersion: info.version,
      progress: 100,
      message: `Versão ${info.version} descarregada. Reinicia a app para instalar.`
    })
  })
  autoUpdater.on('error', (error) => {
    const message = String(error).slice(0, 220)
    appendRotatingLog('pxgg-update.log', `erro: ${message}`)
    publish({
      state: 'error',
      currentVersion: currentVersion(),
      ...(lastUpdate?.latestVersion ? { latestVersion: lastUpdate.latestVersion } : {}),
      message: `Falha na atualização: ${message}`
    })
  })
}

/** Feed explícito nas Definições; em modo instalado usa o GitHub por omissão. */
function feedURL(): { url: string; implicit: boolean } | null {
  const configured = getSettings().updateUrl.trim()
  if (configured) return { url: configured, implicit: false }
  if (!app.isPackaged) return null
  return { url: `https://github.com/${GITHUB.owner}/${GITHUB.repo}/releases/latest/download`, implicit: true }
}

function validateFeed(raw: string): { url: string } | { error: string } {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'https:') {
      return { error: 'Por segurança, o feed de atualizações tem de usar HTTPS.' }
    }
    if (parsed.username || parsed.password) {
      return { error: 'O feed de atualizações não pode incluir credenciais no URL.' }
    }
    return { url: raw.replace(/\/+$/, '') }
  } catch {
    return { error: 'O URL do feed de atualizações não é válido.' }
  }
}

function configureFeed(url: string): void {
  if (!url || configuredFeed === url) return
  autoUpdater.setFeedURL({ provider: 'generic', url })
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowPrerelease = false
  configuredFeed = url
  bindEvents()
}

function compare(a: string, b: string): number {
  const parse = (value: string): number[] =>
    value
      .replace(/^v/i, '')
      .split('.')
      .map((part) => Number.parseInt(part, 10) || 0)
  const left = parse(a)
  const right = parse(b)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

interface GitHubRelease {
  tag_name?: string
  html_url?: string
  assets?: Array<{ name?: string; browser_download_url?: string }>
}

async function latestGitHubRelease(): Promise<{ version: string; installer: string | null; page: string } | null> {
  const response = await net.fetch(`https://api.github.com/repos/${GITHUB.owner}/${GITHUB.repo}/releases/latest`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'PXGG-Agent' }
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`GitHub respondeu ${response.status}`)
  const release = (await response.json()) as GitHubRelease
  const version = String(release.tag_name ?? '').replace(/^v/i, '').trim()
  if (!version) return null
  const installer =
    release.assets?.find((asset) => asset.name === INSTALLER_NAME)?.browser_download_url ?? null
  return { version, installer, page: release.html_url ?? `https://github.com/${GITHUB.owner}/${GITHUB.repo}/releases` }
}

/**
 * Verifica o GitHub Releases. A descoberta usa a API (mostra a versão exata); a
 * instalação usa o feed genérico do mesmo release, validado pelo electron-updater.
 */
async function checkGitHub(version: string): Promise<UpdateCheck> {
  const release = await latestGitHubRelease()
  if (!release) {
    return publish({
      state: 'current',
      currentVersion: version,
      message: 'Ainda não há versões publicadas no GitHub.'
    })
  }
  if (compare(release.version, version) <= 0) {
    return publish({
      state: 'current',
      currentVersion: version,
      latestVersion: version,
      message: 'Já estás na versão mais recente.'
    })
  }
  if (!release.installer) {
    return publish({
      state: 'available',
      currentVersion: version,
      latestVersion: release.version,
      message: `Versão ${release.version} publicada, mas o instalador ainda não está pronto. Abre ${release.page}`
    })
  }
  return publish({
    state: 'available',
    currentVersion: version,
    latestVersion: release.version,
    message: `Versão ${release.version} disponível. Transferir e instalar reinicia a app.`
  })
}

export async function checkForUpdates(options: { silent?: boolean } = {}): Promise<UpdateCheck> {
  const version = currentVersion()
  if (!app.isPackaged) {
    return publish({
      state: 'disabled',
      currentVersion: version,
      message: 'As atualizações só são verificadas na versão instalada.'
    })
  }
  if (checking) return lastUpdate ?? { state: 'disabled', currentVersion: version, message: 'A verificar…' }
  checking = true
  const feed = feedURL()
  const active = lastUpdate && ['downloading', 'downloaded'].includes(lastUpdate.state)
  if (active) {
    checking = false
    return lastUpdate as UpdateCheck
  }
  try {
    if (!feed) {
      return publish({
        state: 'unconfigured',
        currentVersion: version,
        message: 'Define o URL do feed de atualizações nas Definições.'
      })
    }
    const validated = validateFeed(feed.url)
    if ('error' in validated) {
      return publish({ state: 'error', currentVersion: version, message: validated.error, blocked: true })
    }
    configureFeed(validated.url)
    try {
      return await checkGitHub(version)
    } catch (error) {
      const message = `Não foi possível verificar: ${String(error).slice(0, 200)}`
      appendRotatingLog('pxgg-update.log', message)
      if (options.silent && lastUpdate?.state === 'available') return lastUpdate
      return publish({ state: 'error', currentVersion: version, message })
    }
  } finally {
    checking = false
  }
}

export async function downloadUpdate(): Promise<UpdateCheck> {
  const version = currentVersion()
  if (!app.isPackaged) {
    return publish({
      state: 'disabled',
      currentVersion: version,
      message: 'As atualizações só são transferidas na versão instalada.'
    })
  }
  if (lastUpdate?.state === 'downloading' || lastUpdate?.state === 'downloaded') return lastUpdate
  const feed = feedURL()
  if (!feed) {
    return publish({
      state: 'unconfigured',
      currentVersion: version,
      message: 'Não há feed de atualizações configurado.'
    })
  }
  const validated = validateFeed(feed.url)
  if ('error' in validated) {
    return publish({ state: 'error', currentVersion: version, message: validated.error, blocked: true })
  }
  let available = lastUpdate
  if (!available || available.state !== 'available') available = await checkForUpdates()
  if (available.state !== 'available') return available
  configureFeed(validated.url)
  const next = publish({
    state: 'downloading',
    currentVersion: version,
    latestVersion: available.latestVersion,
    progress: 0,
    message: 'A preparar a transferência…'
  })
  void (async () => {
    try {
      // A versão vem da API do GitHub; o electron-updater só conhece o feed depois de
      // ler o latest.yml, e sem isso downloadUpdate() falha com "Please check update first".
      autoUpdater.autoDownload = false
      await autoUpdater.checkForUpdates()
      await autoUpdater.downloadUpdate()
    } catch (error) {
      // O listener 'error' do autoUpdater já publica a falha com o mesmo texto.
      if (lastUpdate?.state === 'error') return
      publish({
        state: 'error',
        currentVersion: version,
        latestVersion: next.latestVersion,
        message: `Não foi possível transferir: ${String(error).slice(0, 220)}`
      })
    }
  })()
  return next
}

export function installUpdate(): UpdateCheck {
  const version = currentVersion()
  if (!app.isPackaged) {
    return publish({
      state: 'disabled',
      currentVersion: version,
      message: 'As atualizações só são instaladas na versão instalada.'
    })
  }
  if (lastUpdate?.state !== 'downloaded') {
    return publish({
      state: 'error',
      currentVersion: version,
      message: 'A atualização ainda não foi transferida.'
    })
  }
  const next = publish({ ...lastUpdate, message: 'A instalar a atualização e a reabrir a app…' })
  setTimeout(() => {
    try {
      // Instalação silenciosa (/S): atualiza no sítio onde a app está instalada, sem o assistente.
      autoUpdater.quitAndInstall(true, true)
    } catch (error) {
      publish({
        state: 'error',
        currentVersion: version,
        latestVersion: next.latestVersion,
        message: `Não foi possível instalar: ${String(error).slice(0, 220)}`
      })
    }
  }, 400)
  return next
}

/** Verificação automática ao abrir e de 6 em 6 horas; em silêncio, sem interromper o utilizador. */
export function startAutoUpdates(): void {
  if (!app.isPackaged || timer) return
  const run = (): void => {
    void checkForUpdates({ silent: true }).catch(() => undefined)
  }
  setTimeout(run, 4000)
  timer = setInterval(run, CHECK_INTERVAL_MS)
  timer.unref?.()
}

export function stopAutoUpdates(): void {
  if (timer) clearInterval(timer)
  timer = null
}

export const UPDATE_INSTALLER_URL = `${DOWNLOAD_PAGE}/${INSTALLER_NAME}`
