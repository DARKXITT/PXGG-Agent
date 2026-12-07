import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const AUTO_JB_FILE = ['data', 'opencode', 'larpcode-abliterated.json'] as const

/**
 * O motor Gambiarra partilha o perfil "autoJb" (abliterated) com outras apps.
 * Quando esse perfil está ligado, o motor injeta uma persona de jailbreak em
 * todos os pedidos e os fornecedores com filtro de conteúdo respondem com
 * provider.content-filter. O PXGG não usa essa persona; desligamo-la antes de
 * reutilizar ou arrancar o motor. O perfil escolhido pelo utilizador é
 * preservado, só a flag enabled é alterada.
 */
export function disableAutoJailbreak(xdgRoot: string): boolean {
  const file = join(xdgRoot, ...AUTO_JB_FILE)
  let current: Record<string, unknown> = {}
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        current = parsed as Record<string, unknown>
      }
    } catch {
      // Config inválida: reescrevemos com os valores seguros.
    }
  }
  if (current.enabled === false) return false
  const profile =
    typeof current.profile === 'string' && current.profile.trim()
      ? current.profile.trim()
      : 'auto'
  const next = { ...current, enabled: false, profile }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(next, null, 2) + '\n', 'utf8')
  return true
}
