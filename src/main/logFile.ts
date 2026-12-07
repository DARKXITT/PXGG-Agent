import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const MAX_LOG_BYTES = 1_000_000

export function logFilePath(name: string): string {
  return join(tmpdir(), name)
}

/** Acrescenta uma linha ao log, rodando o ficheiro quando passa de 1 MB. */
export function appendRotatingLog(name: string, line: string): void {
  const file = logFilePath(name)
  try {
    mkdirSync(dirname(file), { recursive: true })
    if (existsSync(file) && statSync(file).size > MAX_LOG_BYTES) {
      renameSync(file, `${file}.1`)
    }
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`)
  } catch {
    // Um log indisponível nunca deve derrubar a app.
  }
}
