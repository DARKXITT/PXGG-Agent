/**
 * Limpa artefactos regeneráveis: saídas do electron-vite/electron-builder e caches do tsc.
 * Nunca toca em src/, resources/, installers/ nem em node_modules/.
 */
import { existsSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

const root = process.cwd()
const removidos = []

for (const pasta of ['out', 'release']) {
  const caminho = join(root, pasta)
  if (!existsSync(caminho)) continue
  await rm(caminho, { recursive: true, force: true })
  removidos.push(`${pasta}/`)
}

for (const entrada of await readdir(root)) {
  if (!entrada.endsWith('.tsbuildinfo')) continue
  await rm(join(root, entrada), { force: true })
  removidos.push(entrada)
}

console.log(removidos.length > 0 ? `Limpo: ${removidos.join(', ')}` : 'Nada para limpar.')
