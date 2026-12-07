#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const PROJECT_REF = process.env.SUPABASE_PROJECT_REF || 'rsujhjupkhuinyzfdhoc'
const SUBJECT = 'Redefine a tua palavra-passe — PXGG'
const TEMPLATE_PATH = join(ROOT, 'supabase', 'email-templates', 'recovery.html')

function loadLocalEnv() {
  for (const name of ['.env.local', '.env']) {
    const path = join(ROOT, name)
    if (!existsSync(path)) continue
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
      if (!match) continue
      let value = match[2].trim()
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1)
      }
      if (!process.env[match[1]]) process.env[match[1]] = value
    }
  }
}

function safeMessage(value) {
  return String(value).replace(/sbp_[A-Za-z0-9_-]+/g, 'sbp_***').slice(0, 320)
}

async function patchAuthConfig(token, payload) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${PROJECT_REF}/config/auth`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000)
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    let code = ''
    try {
      code = JSON.parse(body)?.error?.code || ''
    } catch {
      // resposta não JSON; mantém a mensagem original
    }
    const error = new Error(`HTTP ${response.status}${body ? ` · ${safeMessage(body)}` : ''}`)
    error.code = code
    error.status = response.status
    throw error
  }
  return response
}

async function main() {
  loadLocalEnv()
  const token = process.env.SUPABASE_ACCESS_TOKEN
  if (!token && !process.argv.includes('--dry-run')) {
    console.error('Falta SUPABASE_ACCESS_TOKEN.')
    console.error('Cria um token em https://supabase.com/dashboard/account/tokens e define-o só nesta sessão:')
    console.error('  $env:SUPABASE_ACCESS_TOKEN="sbp_..."')
    console.error('  npm.cmd run auth:email')
    process.exit(1)
  }
  if (!existsSync(TEMPLATE_PATH)) {
    console.error(`Template em falta: ${TEMPLATE_PATH}`)
    process.exit(1)
  }
  const html = readFileSync(TEMPLATE_PATH, 'utf8')
  if (!html.includes('{{ .ConfirmationURL }}')) {
    console.error('O template não contém {{ .ConfirmationURL }}.')
    process.exit(1)
  }

  if (process.argv.includes('--dry-run')) {
    console.log(`Projeto: ${PROJECT_REF}`)
    console.log(`Assunto: ${SUBJECT}`)
    console.log(`Template: ${html.length} caracteres, variável ConfirmationURL presente.`)
    console.log('Dry-run: nada foi alterado.')
    return
  }

  await patchAuthConfig(token, {
    mailer_subjects_recovery: SUBJECT,
    mailer_templates_recovery_content: html
  })
  console.log('OK · assunto e corpo do email de recuperação atualizados.')

  // O nome do remetente só tem efeito visível quando existe SMTP próprio.
  // Tentamos separadamente para não bloquear o template se o campo for recusado.
  try {
    await patchAuthConfig(token, { smtp_sender_name: 'PXGG' })
    console.log('OK · nome do remetente definido para PXGG.')
  } catch (error) {
    console.warn(`Aviso · não foi possível definir o nome do remetente: ${safeMessage(error instanceof Error ? error.message : error)}`)
    console.warn('O assunto e o corpo ficaram atualizados. O endereço continua a ser o da Supabase até configurares SMTP próprio.')
  }
}

main().catch((error) => {
  const message = safeMessage(error instanceof Error ? error.message : error)
  if (error?.code === 'entitlement_required') {
    console.error('Bloqueado pela Supabase: este projeto está no plano free e usa o envio predefinido.')
    console.error('A Supabase não permite alterar assunto, corpo ou nome do remetente enquanto não houver SMTP próprio.')
    console.error('Configura SMTP em https://supabase.com/dashboard/project/' + PROJECT_REF + '/auth/smtp')
    console.error('Depois volta a correr: npm.cmd run auth:email')
    process.exit(1)
  }
  if (error?.status === 403) {
    console.error('Sem permissão: o token precisa de Project settings → Read and write (ou Auth → Read and write).')
    console.error(message)
    process.exit(1)
  }
  console.error(`Falhou: ${message}`)
  process.exit(1)
})
