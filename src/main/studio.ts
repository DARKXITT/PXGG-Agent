import { app } from 'electron'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

function studioFile(): string {
  return join(app.getPath('userData'), 'pxgg-studio.json')
}

export async function loadStudioSessions(): Promise<unknown[]> {
  try {
    const raw = JSON.parse(await readFile(studioFile(), 'utf8')) as unknown
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

export async function saveStudioSessions(sessions: unknown): Promise<void> {
  if (!Array.isArray(sessions)) throw new Error('Formato inválido do estúdio')
  const file = studioFile()
  await mkdir(dirname(file), { recursive: true })
  const temp = file + '.tmp'
  await writeFile(temp, JSON.stringify(sessions), 'utf8')
  await rename(temp, file)
}
