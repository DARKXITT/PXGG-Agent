import { dialog, shell } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import type { DiagnosticsReport } from '../shared/diagnostics'
import { logFilePath } from './logFile'

const LOG_NAMES = ['pxgg-app.log', 'pxgg-engine.log', 'pxgg-plugin.log']
const MAX_TAIL = 48_000

function tail(name: string): string {
  const file = logFilePath(name)
  if (!existsSync(file)) return 'Sem registo.'
  try {
    const text = readFileSync(file, 'utf8')
    return text.slice(-MAX_TAIL)
  } catch {
    return 'Não foi possível ler o registo.'
  }
}

function render(report: DiagnosticsReport): string {
  const lines: string[] = [
    '# Diagnóstico do PXGG Agent',
    '',
    `- Gerado em: ${new Date(report.generatedAt).toLocaleString('pt-PT')}`,
    `- Versão da app: ${report.appVersion}`,
    '',
    '## Verificações',
    ''
  ]
  for (const check of report.checks) {
    lines.push(`- **${check.status.toUpperCase()}** · ${check.label} — ${check.detail}`)
  }
  lines.push('', '## Decisões de permissão', '')
  if (report.permissions.length === 0) lines.push('Sem decisões registadas.')
  for (const entry of report.permissions) {
    lines.push(
      `- ${new Date(entry.at).toLocaleString('pt-PT')} · ${entry.decision} · ${entry.action} · ${entry.automatic ? 'automático' : 'manual'} · ${entry.mode}`
    )
  }
  for (const name of LOG_NAMES) {
    lines.push('', `## ${name}`, '', '```text', tail(name), '```')
  }
  return lines.join('\n') + '\n'
}

export async function exportDiagnostics(report: DiagnosticsReport): Promise<string | null> {
  const target = await dialog.showSaveDialog({
    title: 'Exportar diagnóstico',
    defaultPath: join(tmpdir(), `pxgg-diagnostico-${new Date().toISOString().slice(0, 10)}.md`),
    filters: [{ name: 'Markdown', extensions: ['md'] }]
  })
  if (target.canceled || !target.filePath) return null
  await writeFile(target.filePath, render(report), 'utf8')
  return target.filePath
}

export async function openLogs(): Promise<void> {
  await shell.openPath(tmpdir())
}
