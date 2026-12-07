import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  DEFAULT_APP_SETTINGS,
  mergeSettings,
  normalizeSettings,
  type AppSettings
} from '../shared/settings'

let cached: AppSettings | null = null

export function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function read(): AppSettings {
  const path = settingsPath()
  if (!existsSync(path)) return { ...DEFAULT_APP_SETTINGS }
  try {
    return normalizeSettings(JSON.parse(readFileSync(path, 'utf8')))
  } catch (error) {
    console.warn('[settings] ficheiro inválido; a usar predefinições', String(error).slice(0, 200))
    return { ...DEFAULT_APP_SETTINGS }
  }
}

export function getSettings(): AppSettings {
  if (!cached) cached = read()
  return cached
}

export function setSettings(patch: unknown): AppSettings {
  const next = mergeSettings(getSettings(), patch)
  const path = settingsPath()
  const temp = `${path}.tmp`
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  renameSync(temp, path)
  cached = next
  return next
}

export function settingsFilePath(): string {
  return settingsPath()
}