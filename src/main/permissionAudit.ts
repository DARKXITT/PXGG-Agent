import { app } from 'electron'
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PermissionAuditEntry } from '../shared/diagnostics'

const MAX_BYTES = 512 * 1024
const KEEP_LINES = 400

export function permissionLogPath(): string {
  return join(app.getPath('userData'), 'permissions.log')
}

export function recordPermission(entry: Omit<PermissionAuditEntry, 'at'>): void {
  const path = permissionLogPath()
  const line = JSON.stringify({ at: Date.now(), ...entry })
  try {
    mkdirSync(app.getPath('userData'), { recursive: true })
    if (existsSync(path) && statSync(path).size > MAX_BYTES) {
      const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean).slice(-KEEP_LINES)
      writeFileSync(path, `${lines.join('\n')}\n`, 'utf8')
    }
    appendFileSync(path, `${line}\n`, 'utf8')
  } catch (error) {
    console.warn('[permission] falha ao gravar auditoria', String(error).slice(0, 200))
  }
}

export function readPermissionAudit(limit = 12): PermissionAuditEntry[] {
  const path = permissionLogPath()
  if (!existsSync(path)) return []
  try {
    return readFileSync(path, 'utf8')
      .split('\n')
      .filter(Boolean)
      .slice(-Math.max(1, Math.min(100, limit)))
      .map((line) => {
        try {
          return JSON.parse(line) as PermissionAuditEntry
        } catch {
          return null
        }
      })
      .filter((entry): entry is PermissionAuditEntry => Boolean(entry))
      .reverse()
  } catch {
    return []
  }
}