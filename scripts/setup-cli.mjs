// Copies the OpenCode engine binary into ./resources so the packaged app
// can spawn it. Safe to run repeatedly.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..')
const resDir = join(root, 'resources')
mkdirSync(resDir, { recursive: true })

const targets = ['opencode-cli.exe', 'opencode-cli']

const candidates = [
  process.env.OC_CLI_PATH,
  process.env.LOCALAPPDATA &&
    join(process.env.LOCALAPPDATA, 'Programs', 'GambiarraCode', 'desktop-pkg', 'resources'),
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'opencode', 'resources')
].filter(Boolean)

let copied = false
for (const dir of candidates) {
  for (const name of targets) {
    const src = join(dir, name)
    if (existsSync(src)) {
      const dest = join(resDir, name)
      copyFileSync(src, dest)
      const versionFile = join(dir, 'opencode-cli.version')
      if (existsSync(versionFile)) {
        copyFileSync(versionFile, join(resDir, 'opencode-cli.version'))
      }
      console.log(`copied ${src} -> ${dest}`)
      copied = true
      break
    }
  }
  if (copied) break
}

if (!copied) {
  console.warn(
    'No OpenCode engine binary found. Set OC_CLI_PATH or install Gambiarra/OpenCode desktop.\n' +
      'The app will also try to reuse a running background service automatically.'
  )
  process.exitCode = 0
}
