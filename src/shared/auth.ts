export const PXGG_SITE_URL = 'https://modhub-tan.vercel.app/'

export type AuthStatus = 'anonymous' | 'authenticated' | 'denied'

export type AuthReason =
  | 'not_authorized'
  | 'agent_not_allowed'
  | 'no_account'
  | 'email_unconfirmed'
  | 'invalid_credentials'
  | 'session_expired'
  | 'network'
  | 'schema'
  | 'unknown'

export interface AuthUser {
  id: string
  email: string
  name?: string
  username?: string
  avatarUrl?: string
  role?: string
  accountId?: number
}

export interface AuthSnapshot {
  status: AuthStatus
  allowed: boolean
  user: AuthUser | null
  reason?: AuthReason
  message?: string
}

export interface AuthResult {
  ok: boolean
  snapshot: AuthSnapshot
  error?: string
}

export interface AuthResetResult {
  ok: boolean
  error?: string
}