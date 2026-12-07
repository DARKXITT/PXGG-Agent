export interface CustomProvider {
  id: string
  name: string
  baseURL: string
  models: string[]
  /** Modelos que aceitam imagens. Os restantes ficam só texto. */
  visionModels: string[]
  context: number
  output: number
}

export interface CustomProviderInfo extends CustomProvider {
  hasKey: boolean
}

export interface CustomProviderInput {
  id?: string
  name: string
  baseURL: string
  models: string | string[]
  visionModels?: string | string[]
  context?: number
  output?: number
  key?: string
}

export interface CustomProviderTestInput {
  baseURL: string
  key?: string
}

export interface CustomProviderTestResult {
  ok: boolean
  message: string
  models: string[]
  latencyMs?: number
  insecure: boolean
}

export const DEFAULT_PROVIDER_CONTEXT = 131072
export const DEFAULT_PROVIDER_OUTPUT = 32768

export function normalizeProviderModels(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\n,]+/) : []
  const seen = new Set<string>()
  const models: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const id = item.trim().slice(0, 200)
    if (!id || seen.has(id)) continue
    seen.add(id)
    models.push(id)
    if (models.length >= 100) break
  }
  return models
}

export function normalizeVisionModels(value: unknown, models: string[]): string[] {
  const allowed = new Set(models)
  const seen = new Set<string>()
  const selected: string[] = []
  for (const id of normalizeProviderModels(value)) {
    if (!allowed.has(id) || seen.has(id)) continue
    seen.add(id)
    selected.push(id)
  }
  return selected
}

export function providerSlug(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42)
  return slug || 'provider'
}

export function clampProviderLimit(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.round(parsed), min), max)
}
