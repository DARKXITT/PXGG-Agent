import { app, BrowserWindow, ipcMain, safeStorage } from "electron"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createClient, type Session, type User } from "@supabase/supabase-js"
import { PXGG_SITE_URL, type AuthReason, type AuthResetResult, type AuthResult, type AuthSnapshot, type AuthUser } from "../shared/auth"
import type { DiagnosticCheck } from "../shared/diagnostics"

const SUPABASE_URL = process.env.PXGG_SUPABASE_URL ?? "https://rsujhjupkhuinyzfdhoc.supabase.co"
const SUPABASE_ANON_KEY =
  process.env.PXGG_SUPABASE_ANON_KEY ??
  "sb_publishable_dAcMgaTchlaGnRoyzu2IAg_8-dlQz22"

const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false
  }
})

interface StoredSession {
  refreshToken: string
  email: string
}

interface AccountProfile {
  accountId?: number
  username?: string
  displayName?: string
  avatarUrl?: string
  role?: string
}

interface AccessCheck extends AccountProfile {
  allowed: boolean
  reason?: AuthReason
  message?: string
}

interface AccountRow {
  account_id?: number | string | null
  username?: string | null
  display_name?: string | null
  avatar_url?: string | null
  role?: string | null
  authorized?: boolean | null
  can_access_pxgg_agent?: boolean | null
}

class AccessCheckError extends Error {
  readonly reason: AuthReason

  constructor(reason: AuthReason, message: string) {
    super(message)
    this.name = "AccessCheckError"
    this.reason = reason
  }
}

let currentSession: Session | null = null
let currentSnapshot: AuthSnapshot = { status: "anonymous", allowed: false, user: null }
let attemptedRestore = false
let restorePromise: Promise<AuthSnapshot> | null = null
let refreshPromise: Promise<AuthSnapshot> | null = null
let registered = false

function storePath(): string {
  return join(app.getPath("userData"), "account-session.json")
}

function writeStoredSession(session: Session): void {
  if (!session.refresh_token) return
  const payload = JSON.stringify({
    refreshToken: session.refresh_token,
    email: session.user.email ?? ""
  } satisfies StoredSession)
  if (!safeStorage.isEncryptionAvailable()) {
    console.warn("[auth] safeStorage indisponível; a sessão não será persistida")
    return
  }
  const data = safeStorage.encryptString(payload).toString("base64")
  try {
    writeFileSync(storePath(), JSON.stringify({ v: 1, encrypted: true, data }), { mode: 0o600 })
  } catch (error) {
    console.error("[auth] não foi possível guardar a sessão", error)
  }
}

function readStoredSession(): StoredSession | null {
  const path = storePath()
  if (!existsSync(path)) return null
  try {
    const wrapper = JSON.parse(readFileSync(path, "utf8")) as {
      encrypted?: boolean
      data?: string
    }
    if (!wrapper.data || wrapper.encrypted !== true) return null
    const raw = safeStorage.decryptString(Buffer.from(wrapper.data, "base64"))
    const parsed = JSON.parse(raw) as StoredSession
    return typeof parsed.refreshToken === "string" ? parsed : null
  } catch (error) {
    console.error("[auth] sessão local inválida", error)
    return null
  }
}

function clearStoredSession(): void {
  try {
    rmSync(storePath(), { force: true })
  } catch (error) {
    console.error("[auth] não foi possível limpar a sessão", error)
  }
}

function displayName(session: Session, profile: AccountProfile): string {
  if (profile.displayName?.trim()) return profile.displayName.trim()
  if (profile.username?.trim()) return profile.username.trim()
  const meta = session.user.user_metadata as Record<string, unknown> | undefined
  const fromMeta = typeof meta?.full_name === "string" ? meta.full_name : typeof meta?.name === "string" ? meta.name : ""
  if (fromMeta.trim()) return fromMeta.trim()
  return session.user.email?.split("@")[0] ?? "Conta"
}

function toUser(session: Session, profile: AccountProfile = {}): AuthUser {
  return {
    id: session.user.id,
    email: session.user.email ?? "sem-email",
    name: displayName(session, profile),
    ...(profile.username ? { username: profile.username } : {}),
    ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
    ...(profile.role ? { role: profile.role } : {}),
    ...(typeof profile.accountId === "number" ? { accountId: profile.accountId } : {})
  }
}

function deniedSnapshot(session: Session, reason: AuthReason, message: string, profile: AccountProfile = {}): AuthSnapshot {
  return {
    status: "denied",
    allowed: false,
    user: toUser(session, profile),
    reason,
    message
  }
}

function anonymousSnapshot(message?: string, reason?: AuthReason): AuthSnapshot {
  return {
    status: "anonymous",
    allowed: false,
    user: null,
    ...(reason ? { reason } : {}),
    ...(message ? { message } : {})
  }
}

function authenticatedSnapshot(session: Session, profile: AccountProfile = {}): AuthSnapshot {
  return {
    status: "authenticated",
    allowed: true,
    user: toUser(session, profile)
  }
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message
    return typeof message === "string" ? message : ""
  }
  return ""
}

function classifyAccessError(error: unknown): AuthReason {
  const text = errorText(error).toLowerCase()
  if (text.includes("can_access_pxgg_agent") || text.includes("does not exist") || text.includes("schema cache")) {
    return "schema"
  }
  if (text.includes("failed to fetch") || text.includes("fetch failed") || text.includes("network") || text.includes("load failed")) {
    return "network"
  }
  return "unknown"
}

function accessErrorMessage(reason: AuthReason): string {
  if (reason === "schema") {
    return "O site ainda não disponibilizou a permissão can_access_pxgg_agent. Aplica a migração no Supabase e tenta novamente."
  }
  if (reason === "network") {
    return "Não foi possível validar a conta. Verifica a ligação à internet e tenta novamente."
  }
  return "Não foi possível validar o acesso ao PXGG Agent."
}

function reasonMessage(reason: AuthReason): string {
  switch (reason) {
    case "not_authorized":
      return "A tua conta não está autorizada a usar o app. Pede acesso ao administrador."
    case "agent_not_allowed":
      return "A tua conta pode usar o app, mas não tem acesso à categoria PXGG Agent."
    case "no_account":
      return "Não existe um registo de acesso para esta conta. Pede ao administrador para criar ou autorizar o acesso."
    case "email_unconfirmed":
      return "Confirma o teu email no site antes de entrar."
    case "invalid_credentials":
      return "Email ou palavra-passe incorretos."
    case "session_expired":
      return "A sessão expirou. Entra novamente."
    default:
      return "Não foi possível validar o acesso."
  }
}

function cleanProfileText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const text = value.trim()
  return text || undefined
}

function profileFromRow(row: AccountRow | null): AccountProfile {
  if (!row) return {}
  const profile: AccountProfile = {}
  const rawId = row.account_id
  const accountId = typeof rawId === "number" ? rawId : typeof rawId === "string" && /^\d+$/.test(rawId) ? Number(rawId) : undefined
  if (typeof accountId === "number" && Number.isSafeInteger(accountId)) profile.accountId = accountId
  const username = cleanProfileText(row.username)
  const displayName = cleanProfileText(row.display_name)
  const avatarUrl = cleanProfileText(row.avatar_url)
  const role = cleanProfileText(row.role)
  if (username) profile.username = username
  if (displayName) profile.displayName = displayName
  if (avatarUrl) profile.avatarUrl = avatarUrl
  if (role) profile.role = role
  return profile
}

function accessCheckFromRow(row: AccountRow | null): AccessCheck {
  const profile = profileFromRow(row)
  if (!row) return { allowed: false, reason: "no_account", message: reasonMessage("no_account") }
  if (row.authorized !== true) {
    return { ...profile, allowed: false, reason: "not_authorized", message: reasonMessage("not_authorized") }
  }
  if (row.can_access_pxgg_agent !== true) {
    return { ...profile, allowed: false, reason: "agent_not_allowed", message: reasonMessage("agent_not_allowed") }
  }
  return { ...profile, allowed: true }
}

function canRetryWithoutProfileColumns(error: unknown, attempt: number): boolean {
  if (attempt >= 2) return false
  const text = errorText(error).toLowerCase()
  if (text.includes("can_access_pxgg_agent") || text.includes("permission denied")) return false
  if (text.includes("display_name") || text.includes("avatar_url") || text.includes("username") || text.includes("account_id")) return true
  return text.includes("schema cache")
}

async function checkAccess(user: User): Promise<AccessCheck> {
  // O perfil vem da mesma linha de app_accounts que o site usa. Tentamos ler
  // primeiro nome, avatar e handle; se a base ainda tiver o esquema antigo,
  // continuamos apenas com as colunas de permissão para não bloquear o acesso.
  const selects = [
    "account_id, username, role, authorized, can_access_pxgg_agent, display_name, avatar_url",
    "account_id, username, role, authorized, can_access_pxgg_agent",
    "role, authorized, can_access_pxgg_agent"
  ]
  let data: AccountRow | null = null
  let queryError: unknown = null

  for (let attempt = 0; attempt < selects.length; attempt += 1) {
    const result = await client
      .from("app_accounts")
      .select(selects[attempt])
      .eq("auth_user_id", user.id)
      .maybeSingle()
    if (!result.error) {
      data = result.data as AccountRow | null
      queryError = null
      break
    }
    queryError = result.error
    if (!canRetryWithoutProfileColumns(result.error, attempt)) break
  }

  if (queryError) {
    const reason = classifyAccessError(queryError)
    if (reason === "schema" || reason === "network") {
      throw new AccessCheckError(reason, accessErrorMessage(reason))
    }
    return { allowed: false, reason: "unknown", message: accessErrorMessage("unknown") }
  }

  return accessCheckFromRow(data)
}

function notifyAuthChanged(snapshot: AuthSnapshot): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("auth:changed", snapshot)
  }
}

function setAuthenticated(session: Session, access: AccessCheck): AuthSnapshot {
  currentSession = session
  currentSnapshot = authenticatedSnapshot(session, access)
  writeStoredSession(session)
  notifyAuthChanged(currentSnapshot)
  return currentSnapshot
}

function setDenied(session: Session, access: AccessCheck): AuthSnapshot {
  currentSession = null
  currentSnapshot = deniedSnapshot(
    session,
    access.reason ?? "unknown",
    access.message ?? reasonMessage(access.reason ?? "unknown"),
    access
  )
  clearStoredSession()
  notifyAuthChanged(currentSnapshot)
  return currentSnapshot
}

async function signOutLocal(): Promise<void> {
  currentSession = null
  currentSnapshot = anonymousSnapshot()
  clearStoredSession()
  notifyAuthChanged(currentSnapshot)
  try {
    await client.auth.signOut()
  } catch {
    // A sessão local já foi removida.
  }
}

async function restoreInternal(): Promise<AuthSnapshot> {
  const stored = readStoredSession()
  if (!stored) return anonymousSnapshot()
  try {
    const { data, error } = await client.auth.refreshSession({ refresh_token: stored.refreshToken })
    if (error || !data.session || !data.user) {
      const reason = classifyAccessError(error)
      if (reason === "network") {
        return anonymousSnapshot(accessErrorMessage("network"), "network")
      }
      clearStoredSession()
      return anonymousSnapshot(reasonMessage("session_expired"), "session_expired")
    }

    currentSession = data.session
    // O refresh token roda a cada uso. Guardamos já a versão nova para não
    // perder a sessão se a validação de acesso falhar por rede.
    writeStoredSession(data.session)
    const access = await checkAccess(data.user)
    if (!access.allowed && (access.reason === "not_authorized" || access.reason === "agent_not_allowed" || access.reason === "no_account")) {
      return setDenied(data.session, access)
    }
    if (!access.allowed) {
      throw new AccessCheckError(access.reason ?? "unknown", access.message ?? accessErrorMessage("unknown"))
    }
    return setAuthenticated(data.session, access)
  } catch (error) {
    if (error instanceof AccessCheckError) {
      if (error.reason === "network") {
        return anonymousSnapshot(error.message, "network")
      }
      return anonymousSnapshot(error.message, error.reason)
    }
    const text = errorText(error)
    if (/invalid refresh token|refresh token not found|invalid_grant/i.test(text)) {
      clearStoredSession()
      return anonymousSnapshot(reasonMessage("session_expired"), "session_expired")
    }
    return anonymousSnapshot(accessErrorMessage(classifyAccessError(error)), classifyAccessError(error))
  }
}

function restoreSession(): Promise<AuthSnapshot> {
  if (restorePromise) return restorePromise
  restorePromise = restoreInternal()
    .then((next) => {
      // Se a validação falhou antes de haver sessão (por exemplo, sem rede),
      // guardamos o motivo para o ecrã de erro poder mostrar a mensagem certa.
      if (!currentSession && next.status !== "authenticated") currentSnapshot = next
      return next
    })
    .finally(() => {
      restorePromise = null
    })
  return restorePromise
}

export async function getSnapshot(): Promise<AuthSnapshot> {
  if (!attemptedRestore) {
    attemptedRestore = true
    return restoreSession()
  }
  if (restorePromise) return restorePromise
  return currentSnapshot
}

function loginError(message: string, reason: AuthReason): AuthResult {
  return {
    ok: false,
    snapshot: anonymousSnapshot(message, reason),
    error: message
  }
}

export async function login(email: string, password: string): Promise<AuthResult> {
  const cleanEmail = email.trim().toLowerCase()
  if (!cleanEmail || !password) {
    return loginError("Preenche o email e a palavra-passe.", "invalid_credentials")
  }
  attemptedRestore = true
  try {
    await client.auth.signOut()
  } catch {
    // sem sessão anterior
  }
  const { data, error } = await client.auth.signInWithPassword({ email: cleanEmail, password })
  if (error || !data.session || !data.user) {
    const text = errorText(error).toLowerCase()
    const reason: AuthReason = text.includes("not confirmed")
      ? "email_unconfirmed"
      : text.includes("invalid login") || text.includes("invalid credentials")
        ? "invalid_credentials"
        : "unknown"
    return loginError(reason === "unknown" ? "Não foi possível entrar. Tenta novamente." : reasonMessage(reason), reason)
  }

  currentSession = data.session
  try {
    const access = await checkAccess(data.user)
    if (!access.allowed) {
      const snapshot = setDenied(data.session, access)
      try {
        await client.auth.signOut()
      } catch {
        // ignora
      }
      return { ok: false, snapshot, error: access.message }
    }
    return { ok: true, snapshot: setAuthenticated(data.session, access) }
  } catch (error) {
    const reason = error instanceof AccessCheckError ? error.reason : classifyAccessError(error)
    const message = error instanceof AccessCheckError ? error.message : accessErrorMessage(reason)
    try {
      await client.auth.signOut()
    } catch {
      // ignora
    }
    currentSession = null
    clearStoredSession()
    return loginError(message, reason)
  }
}

export async function requestPasswordReset(email: string): Promise<AuthResetResult> {
  const cleanEmail = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: "Indica um email válido." }
  }
  try {
    const { error } = await client.auth.resetPasswordForEmail(cleanEmail, {
      // O site já trata o link de recuperação e mostra o formulário de nova
      // palavra-passe. Usar a origem (sem barra final) coincide com o
      // redirectTo que o próprio site envia.
      redirectTo: new URL(PXGG_SITE_URL).origin
    })
    if (!error) return { ok: true }
    const text = errorText(error)
    if (/email rate limit exceeded/i.test(text)) {
      return {
        ok: false,
        error: "A Supabase atingiu o limite de emails por hora. Tenta mais tarde ou usa o link anterior."
      }
    }
    const wait = /after (\d+) seconds?/i.exec(text)
    if (wait) {
      return { ok: false, error: `Espera ${wait[1]} segundos antes de pedir outro link.` }
    }
    if (/rate limit|too many|security purposes/i.test(text)) {
      return { ok: false, error: "A Supabase limitou temporariamente os pedidos. Tenta novamente mais tarde." }
    }
    if (/invalid.*email|email.*invalid/i.test(text)) {
      return { ok: false, error: "Indica um email válido." }
    }
    return { ok: false, error: "Não foi possível enviar o pedido. Tenta novamente." }
  } catch {
    return { ok: false, error: "Não foi possível contactar o serviço de contas. Verifica a ligação." }
  }
}

async function refreshInternal(): Promise<AuthSnapshot> {
  // Sem sessão em memória mas com refresh token guardado, o botão de tentar
  // novamente pode recuperar a sessão sem pedir a palavra-passe outra vez.
  if (!currentSession) return restoreSession()
  try {
    const expiresAt = currentSession.expires_at ?? 0
    const now = Math.floor(Date.now() / 1000)
    if (!expiresAt || expiresAt < now + 90) {
      const { data, error } = await client.auth.refreshSession({
        refresh_token: currentSession.refresh_token
      })
      if (error || !data.session || !data.user) {
        const reason = classifyAccessError(error)
        if (reason === "network") {
          return { ...currentSnapshot, message: accessErrorMessage("network") }
        }
        await signOutLocal()
        return anonymousSnapshot(reasonMessage("session_expired"), "session_expired")
      }
      currentSession = data.session
      writeStoredSession(currentSession)
    }

    const user = currentSession.user
    const access = await checkAccess(user)
    if (!access.allowed) {
      const session = currentSession
      setDenied(session, access)
      try {
        await client.auth.signOut()
      } catch {
        // ignora
      }
      return currentSnapshot
    }
    return setAuthenticated(currentSession, access)
  } catch (error) {
    if (error instanceof AccessCheckError) {
      if (error.reason === "network" && currentSnapshot.status === "authenticated") {
        return { ...currentSnapshot, message: error.message }
      }
      if (error.reason === "schema") {
        setDenied(currentSession, { allowed: false, reason: "schema", message: error.message })
        return currentSnapshot
      }
      return anonymousSnapshot(error.message, error.reason)
    }
    if (currentSnapshot.status === "authenticated") {
      return { ...currentSnapshot, message: accessErrorMessage(classifyAccessError(error)) }
    }
    return anonymousSnapshot(accessErrorMessage(classifyAccessError(error)), classifyAccessError(error))
  }
}

export function refresh(): Promise<AuthSnapshot> {
  if (refreshPromise) return refreshPromise
  refreshPromise = refreshInternal().finally(() => {
    refreshPromise = null
  })
  return refreshPromise
}

export async function logout(): Promise<AuthSnapshot> {
  attemptedRestore = true
  await signOutLocal()
  return currentSnapshot
}


function diagnosticCheck(id: string, label: string, status: DiagnosticCheck['status'], detail: string): DiagnosticCheck {
  return { id, label, status, detail }
}

async function timedFetch(url: string, init: RequestInit, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export async function diagnoseSupabase(): Promise<DiagnosticCheck[]> {
  const checks: DiagnosticCheck[] = []
  try {
    const health = await timedFetch(`${SUPABASE_URL}/auth/v1/health`, {
      headers: { apikey: SUPABASE_ANON_KEY }
    })
    checks.push(
      diagnosticCheck(
        'supabase-health',
        'Supabase acessível',
        health.ok ? 'ok' : 'fail',
        health.ok ? new URL(SUPABASE_URL).host : `HTTP ${health.status}`
      )
    )
  } catch (error) {
    checks.push(diagnosticCheck('supabase-health', 'Supabase acessível', 'fail', String(error).slice(0, 220)))
  }

  const session = currentSession
  if (!session) {
    checks.push(diagnosticCheck('supabase-session', 'Sessão autenticada', 'warn', 'Sem sessão ativa.'))
    return checks
  }

  const headers = {
    apikey: SUPABASE_ANON_KEY,
    authorization: `Bearer ${session.access_token}`
  }
  try {
    const response = await timedFetch(
      `${SUPABASE_URL}/rest/v1/app_accounts?select=auth_user_id,authorized,can_access_pxgg_agent&limit=1`,
      { headers }
    )
    if (response.ok) {
      checks.push(diagnosticCheck('supabase-schema', 'Tabela app_accounts', 'ok', 'Colunas de acesso presentes.'))
    } else {
      const text = await response.text()
      const missing = response.status === 404 || /PGRST|does not exist|schema cache/i.test(text)
      checks.push(
        diagnosticCheck(
          'supabase-schema',
          'Tabela app_accounts',
          missing ? 'fail' : 'warn',
          missing ? 'Tabela ou colunas em falta. Aplica a migração do PXGG Agent.' : `HTTP ${response.status}`
        )
      )
    }
  } catch (error) {
    checks.push(diagnosticCheck('supabase-schema', 'Tabela app_accounts', 'fail', String(error).slice(0, 220)))
  }

  try {
    // O OpenAPI em /rest/v1/ passou a exigir uma secret key; com a chave
    // publishable responde 401 e já não serve para descobrir RPCs. Chamamos a
    // função com argumentos nulos: sem sessão devolve not_signed_in e, com
    // sessão, para antes de qualquer escrita. Isto prova que a RPC existe,
    // está exposta e tem EXECUTE para o utilizador autenticado.
    const response = await timedFetch(`${SUPABASE_URL}/rest/v1/rpc/set_pxgg_agent_access`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ p_auth_user_id: null, p_allowed: false })
    })
    const text = await response.text()
    let payload: { success?: unknown; error?: unknown } | null = null
    try {
      payload = JSON.parse(text) as { success?: unknown; error?: unknown }
    } catch {
      payload = null
    }
    const code = typeof payload?.error === 'string' ? payload.error : ''
    const guarded = ['not_signed_in', 'not_admin', 'account_not_found', 'cannot_change_self'].includes(code)
    if (response.ok && (payload?.success === true || guarded)) {
      checks.push(
        diagnosticCheck(
          'supabase-rpc',
          'RPC set_pxgg_agent_access',
          'ok',
          'Função exposta e protegida por administrador.'
        )
      )
    } else if (response.status === 404 || code === 'PGRST202') {
      checks.push(
        diagnosticCheck(
          'supabase-rpc',
          'RPC set_pxgg_agent_access',
          'warn',
          'Função em falta. Aplica a migração do PXGG Agent.'
        )
      )
    } else {
      checks.push(
        diagnosticCheck(
          'supabase-rpc',
          'RPC set_pxgg_agent_access',
          'warn',
          `Não foi possível confirmar a função (HTTP ${response.status}${code ? ` · ${code.slice(0, 40)}` : ''}).`
        )
      )
    }
  } catch (error) {
    checks.push(diagnosticCheck('supabase-rpc', 'RPC set_pxgg_agent_access', 'warn', String(error).slice(0, 220)))
  }

  return checks
}

export function registerAuthIpc(): void {
  if (registered) return
  registered = true
  ipcMain.handle("auth:snapshot", () => getSnapshot())
  ipcMain.handle("auth:login", (_event, payload: { email?: unknown; password?: unknown }) => {
    const email = typeof payload?.email === "string" ? payload.email : ""
    const password = typeof payload?.password === "string" ? payload.password : ""
    return login(email, password)
  })
  ipcMain.handle("auth:reset-password", (_event, payload: { email?: unknown }) => {
    const email = typeof payload?.email === "string" ? payload.email : ""
    return requestPasswordReset(email)
  })
  ipcMain.handle("auth:logout", () => logout())
  ipcMain.handle("auth:refresh", () => refresh())
}
