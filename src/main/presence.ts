import { connect, type Socket } from 'node:net'
import { PXGG_SITE_URL } from '../shared/auth'
import type { PresenceState } from '../shared/presence'

// Aplicação oficial registada no Portal do Desenvolvedor do Discord.
// O nome e o ícone do cartão vêm deste ID, não do texto enviado por RPC.
const CLIENT_ID = '1577054105988235356'
const ICON_URL =
  'https://cdn.discordapp.com/app-icons/1577054105988235356/e49c0e98ebe05999990ff85611a4faf8.png?size=512'
const STARTED_AT = Math.floor(Date.now() / 1000)

interface Activity {
  details: string
  state: string
  timestamps: { start: number }
  assets: {
    large_image: string
    large_text: string
    large_url: string
  }
  buttons: { label: string; url: string }[]
  instance: boolean
}

let socket: Socket | null = null
let connecting = false
let ready = false
let disposed = false
let retry: ReturnType<typeof setTimeout> | null = null
let incoming = Buffer.alloc(0)
let current: Activity | null = null

function pipePath(index: number): string {
  if (process.platform === 'win32') return `\\\\?\\pipe\\discord-ipc-${index}`
  const base = process.env['XDG_RUNTIME_DIR'] || process.env['TMPDIR'] || '/tmp'
  return `${base.replace(/\/$/, '')}/discord-ipc-${index}`
}

function clamp(value: string, max = 128): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function activityFor(state: PresenceState): Activity {
  const project = state.project?.trim()
  const session = state.session?.trim()
  const place = project
    ? `Projeto: ${project}${session && session !== project ? ` · ${session}` : ''}`
    : session
      ? `Sessão: ${session}`
      : 'PXGG Agent · Workbench'
  return {
    details: 'Dono: SIZZE · @.sizzehl_',
    state: clamp(place),
    timestamps: { start: STARTED_AT },
    assets: {
      large_image: ICON_URL,
      large_text: 'PXGG Agent',
      large_url: PXGG_SITE_URL
    },
    buttons: [{ label: 'Abrir PXGG Hub', url: PXGG_SITE_URL }],
    instance: false
  }
}

function writeFrame(op: number, payload: unknown): void {
  if (!socket || !socket.writable) return
  const json = Buffer.from(JSON.stringify(payload))
  const frame = Buffer.allocUnsafe(8 + json.length)
  frame.writeUInt32LE(op, 0)
  frame.writeUInt32LE(json.length, 4)
  json.copy(frame, 8)
  socket.write(frame)
}

function sendActivity(): void {
  if (!ready || !current) return
  writeFrame(1, {
    cmd: 'SET_ACTIVITY',
    args: { pid: process.pid, activity: current },
    nonce: `${Date.now()}-${Math.random().toString(16).slice(2)}`
  })
}

function scheduleRetry(): void {
  if (disposed || retry) return
  retry = setTimeout(() => {
    retry = null
    connectToDiscord()
  }, 10_000)
  retry.unref?.()
}

function handleMessage(op: number, payload: unknown): void {
  if (op !== 1) return
  const message = payload as { evt?: string; data?: { code?: number; message?: string } }
  if (message.evt === 'READY') {
    ready = true
    sendActivity()
    return
  }
  if (message.evt === 'ERROR') {
    console.warn('[presence] Discord recusou a atividade:', message.data?.message ?? message.data?.code)
  }
}

function handleData(chunk: Buffer): void {
  incoming = Buffer.concat([incoming, chunk])
  while (incoming.length >= 8) {
    const op = incoming.readUInt32LE(0)
    const length = incoming.readUInt32LE(4)
    if (incoming.length < 8 + length) return
    const raw = incoming.subarray(8, 8 + length).toString('utf8')
    incoming = incoming.subarray(8 + length)
    try {
      handleMessage(op, JSON.parse(raw))
    } catch (error) {
      console.warn('[presence] resposta inválida do Discord', error)
    }
  }
}

function resetConnection(): void {
  socket = null
  ready = false
  connecting = false
  incoming = Buffer.alloc(0)
  if (current) scheduleRetry()
}

function connectToDiscord(): void {
  if (disposed || connecting || socket) return
  connecting = true
  const attempt = (index: number): void => {
    if (disposed || index >= 10) {
      connecting = false
      scheduleRetry()
      return
    }
    const candidate = connect(pipePath(index))
    const onConnectError = (): void => {
      candidate.destroy()
      attempt(index + 1)
    }
    candidate.once('error', onConnectError)
    candidate.once('connect', () => {
      candidate.removeListener('error', onConnectError)
      if (disposed) {
        candidate.destroy()
        return
      }
      socket = candidate
      connecting = false
      ready = false
      incoming = Buffer.alloc(0)
      candidate.setNoDelay(true)
      candidate.on('data', handleData)
      candidate.on('error', (error) => {
        console.warn('[presence] erro de ligação:', error.message)
      })
      candidate.once('close', resetConnection)
      writeFrame(0, { v: 1, client_id: CLIENT_ID })
    })
  }
  attempt(0)
}

export function updatePresence(state: PresenceState): void {
  current = activityFor(state)
  if (ready) sendActivity()
  else connectToDiscord()
}

export function disposePresence(): void {
  disposed = true
  if (retry) {
    clearTimeout(retry)
    retry = null
  }
  if (ready) writeFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: null }, nonce: `quit-${Date.now()}` })
  socket?.end()
  socket = null
  ready = false
}