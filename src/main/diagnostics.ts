import { app } from 'electron'
import { existsSync } from 'node:fs'
import type { DiagnosticCheck, DiagnosticsReport } from '../shared/diagnostics'
import { diagnoseSupabase } from './auth'
import { server } from './server'
import { getSettings, settingsFilePath } from './settings'
import { permissionLogPath, readPermissionAudit } from './permissionAudit'
import { checkForUpdates } from './updates'
import { appendRotatingLog, logFilePath } from './logFile'

function check(id: string, label: string, status: DiagnosticCheck['status'], detail: string): DiagnosticCheck {
  return { id, label, status, detail }
}

export async function runDiagnostics(): Promise<DiagnosticsReport> {
  const checks: DiagnosticCheck[] = []

  checks.push(...(await diagnoseSupabase()))

  try {
    const info = await server.request<{ data?: { version?: string; pid?: number } }>('GET', '/api/info')
    checks.push(
      check(
        'engine',
        'Motor OpenCode',
        'ok',
        info?.data?.version ? `v${info.data.version}` : 'A responder.'
      )
    )
    const status = server.status
    checks.push(
      check(
        'engine-process',
        'Processo do motor',
        status.running ? 'ok' : 'warn',
        status.running
          ? `${status.managed ? 'Gerido pelo app' : 'Serviço externo'} · PID ${status.pid ?? 'desconhecido'} · reinícios ${status.restarts}`
          : `Sem processo ativo${status.lastExitAt ? ` · última saída ${new Date(status.lastExitAt).toLocaleString('pt-PT')} (código ${status.lastExitCode ?? 'n/d'})` : ''}`
      )
    )
  } catch (error) {
    appendRotatingLog('pxgg-app.log', `diagnóstico do motor falhou: ${String(error).slice(0, 500)}`)
    checks.push(check('engine', 'Motor OpenCode', 'fail', String(error).slice(0, 240)))
  }
  checks.push(
    check(
      'logs',
      'Registos',
      existsSync(logFilePath('pxgg-plugin.log')) || existsSync(logFilePath('pxgg-app.log'))
        ? 'ok'
        : 'warn',
      logFilePath('pxgg-app.log')
    )
  )

  try {
    const models = await server.request<{ data?: unknown[] }>('GET', '/api/model')
    const count = Array.isArray(models?.data) ? models.data.length : 0
    checks.push(check('models', 'Catálogo de modelos', count ? 'ok' : 'warn', `${count} modelos disponíveis.`))
  } catch (error) {
    checks.push(check('models', 'Catálogo de modelos', 'warn', String(error).slice(0, 240)))
  }

  try {
    const sessions = await server.request<{ data?: unknown[] }>('GET', '/api/session?limit=1')
    const count = Array.isArray(sessions?.data) ? sessions.data.length : 0
    checks.push(check('sessions', 'Sessões do motor', 'ok', count ? 'API de sessões a responder.' : 'API responde; sem sessões.'))
  } catch (error) {
    checks.push(check('sessions', 'Sessões do motor', 'warn', String(error).slice(0, 240)))
  }

  const settingsFile = settingsFilePath()
  checks.push(
    check(
      'settings',
      'Definições locais',
      existsSync(settingsFile) ? 'ok' : 'warn',
      existsSync(settingsFile) ? settingsFile : 'Ainda não foram guardadas; usam-se as predefinições.'
    )
  )

  const settings = getSettings()
  checks.push(
    check(
      'permissions',
      'Política de permissões',
      'ok',
      settings.permissionMode === 'auto'
        ? 'Automático: todas as ferramentas são autorizadas.'
        : settings.permissionMode === 'read-only'
          ? 'Leitura automática; escrita e shell pedem confirmação.'
          : 'Perguntar sempre.'
    )
  )

  const update = await checkForUpdates({ silent: true })
  checks.push(
    check(
      'updates',
      'Atualizações',
      update.state === 'available' ? 'warn' : update.state === 'error' ? 'warn' : 'ok',
      update.message
    )
  )

  const permissionFile = permissionLogPath()
  checks.push(
    check(
      'permission-audit',
      'Auditoria de permissões',
      existsSync(permissionFile) ? 'ok' : 'warn',
      existsSync(permissionFile) ? permissionFile : 'Ainda não há decisões registadas.'
    )
  )

  return {
    generatedAt: Date.now(),
    appVersion: app.getVersion(),
    checks,
    permissions: readPermissionAudit(12)
  }
}