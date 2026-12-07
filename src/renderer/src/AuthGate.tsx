import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import logo from "./assets/logo.png"
import mark from "./assets/logo-mark.png"
import { PXGG_SITE_URL, type AuthSnapshot, type AuthUser } from "../../shared/auth"
import "./auth.css"

interface AuthContextValue {
  user: AuthUser
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error("useAuth fora do AuthGate")
  return value
}

function AuthTitleBar(): JSX.Element {
  return (
    <header className="auth-titlebar">
      <div className="auth-titlebar-brand">
        <img src={mark} alt="" />
        <strong>PXGG AGENT</strong>
        <span>ACESSO</span>
      </div>
      <div className="auth-window-actions">
        <button type="button" title="Minimizar" aria-label="Minimizar" onClick={() => window.oc.win.minimize()}>
          <span>−</span>
        </button>
        <button type="button" className="auth-window-close" title="Fechar" aria-label="Fechar" onClick={() => window.oc.win.close()}>
          <span>×</span>
        </button>
      </div>
    </header>
  )
}

function AuthLayout({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div className="auth-screen">
      <AuthTitleBar />
      <main className="auth-main">
        <section className="auth-copy">
          <div className="auth-kicker"><span /> CONTA VERIFICADA</div>
          <div className="auth-logo-wrap"><img src={logo} alt="PXGG Agent" /></div>
          <h1>O teu workbench.<br /><em>Com acesso validado.</em></h1>
          <p className="auth-lead">
            Entra com a mesma conta do site. A permissão da categoria PXGG Agent é verificada
            antes de abrir as tuas conversas e projetos.
          </p>
        </section>
        <section className="auth-card">{children}</section>
      </main>
      <footer className="auth-footer">
        <span>PXGG Agent · acesso restrito</span>
      </footer>
    </div>
  )
}

function Checking(): JSX.Element {
  return (
    <div className="auth-card-body auth-centered">
      <div className="auth-spinner" />
      <h2>A verificar acesso</h2>
      <p>A validar a tua sessão e a permissão PXGG Agent.</p>
    </div>
  )
}

function Denied({ snapshot, busy, onSignOut }: { snapshot: AuthSnapshot; busy: boolean; onSignOut: () => Promise<void> }): JSX.Element {
  return (
    <div className="auth-card-body">
      <div className="auth-status-icon denied">×</div>
      <div className="auth-eyebrow">ACESSO NÃO LIBERADO</div>
      <h2>Esta conta não pode abrir o Agent.</h2>
      <p className="auth-message">{snapshot.message ?? "A tua conta não tem permissão para a categoria PXGG Agent."}</p>
      {snapshot.user?.email && <div className="auth-email-chip">{snapshot.user.email}</div>}
      <button type="button" className="auth-primary" onClick={() => void onSignOut()} disabled={busy}>
        {busy ? "A sair…" : "Tentar com outra conta"}
      </button>
      <button type="button" className="auth-secondary" onClick={() => void window.oc.openExternal(PXGG_SITE_URL)}>
        Abrir o site para pedir acesso
      </button>
    </div>
  )
}

function BootError({ snapshot, busy, onRetry, onSignOut }: { snapshot: AuthSnapshot; busy: boolean; onRetry: () => Promise<void>; onSignOut: () => Promise<void> }): JSX.Element {
  return (
    <div className="auth-card-body">
      <div className="auth-status-icon warning">!</div>
      <div className="auth-eyebrow">NÃO FOI POSSÍVEL VALIDAR</div>
      <h2>Falta um passo na ligação.</h2>
      <p className="auth-message">{snapshot.message ?? "Não foi possível contactar o serviço de contas."}</p>
      <button type="button" className="auth-primary" onClick={() => void onRetry()} disabled={busy}>
        {busy ? "A tentar…" : "Tentar novamente"}
      </button>
      <button type="button" className="auth-secondary" onClick={() => void onSignOut()} disabled={busy}>
        Entrar com outra conta
      </button>
    </div>
  )
}

export default function AuthGate({ children }: { children: ReactNode }): JSX.Element {
  const [snapshot, setSnapshot] = useState<AuthSnapshot | null>(null)
  const [checking, setChecking] = useState(true)
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [bootError, setBootError] = useState(false)
  const [mode, setMode] = useState<"login" | "reset">("login")
  const [resetSent, setResetSent] = useState(false)
  const authEventReceived = useRef(false)

  useEffect(() => {
    let alive = true
    void window.oc.auth
      .snapshot()
      .then((next) => {
        if (!alive || authEventReceived.current) return
        setSnapshot(next)
        setChecking(false)
        if (next.status === "anonymous" && (next.reason === "network" || next.reason === "schema")) {
          setBootError(true)
        } else if (next.status === "anonymous" && next.message) {
          setFormError(next.message)
        }
      })
      .catch((error: unknown) => {
        if (!alive || authEventReceived.current) return
        setSnapshot({
          status: "anonymous",
          allowed: false,
          user: null,
          reason: "unknown",
          message: error instanceof Error ? error.message : "Não foi possível contactar o serviço de contas."
        })
        setBootError(true)
        setChecking(false)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    return window.oc.auth.onChanged((next) => {
      authEventReceived.current = true
      setSnapshot(next)
      setChecking(false)
      if (next.status === "authenticated") {
        setFormError(null)
        setBootError(false)
      } else if (next.status === "denied") {
        setPassword("")
        setBootError(false)
      } else if (next.message) {
        setFormError(next.message)
      }
    })
  }, [])

  useEffect(() => {
    if (snapshot?.status !== "authenticated" || !snapshot.allowed) return
    let cancelled = false
    const revalidate = async (): Promise<void> => {
      try {
        const next = await window.oc.auth.refresh()
        if (!cancelled && next.status !== "authenticated") setSnapshot(next)
      } catch {
        // Uma falha temporária não deve fechar a sessão aberta.
      }
    }
    const timer = window.setInterval(() => void revalidate(), 60000)
    window.addEventListener("focus", revalidate)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.removeEventListener("focus", revalidate)
    }
  }, [snapshot?.status, snapshot?.allowed])

  const signOut = async (): Promise<void> => {
    setBusy(true)
    try {
      const next = await window.oc.auth.logout()
      setSnapshot(next)
      setPassword("")
      setShowPassword(false)
      setFormError(null)
      setBootError(false)
    } finally {
      setBusy(false)
    }
  }

  const retry = async (): Promise<void> => {
    setBusy(true)
    setChecking(true)
    setBootError(false)
    try {
      const next = await window.oc.auth.refresh()
      setSnapshot(next)
      if (next.status === "anonymous" && (next.reason === "network" || next.reason === "schema")) {
        setBootError(true)
      }
    } finally {
      setChecking(false)
      setBusy(false)
    }
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setFormError(null)
    setBootError(false)
    try {
      const result = await window.oc.auth.login(email, password)
      setSnapshot(result.snapshot)
      if (result.snapshot.status === "denied") {
        setPassword("")
      } else if (result.ok && result.snapshot.allowed) {
        setPassword("")
      } else {
        setFormError(result.error ?? result.snapshot.message ?? "Não foi possível entrar.")
      }
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Não foi possível entrar.")
    } finally {
      setBusy(false)
    }
  }

  const submitReset = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setFormError(null)
    try {
      const result = await window.oc.auth.resetPassword(email)
      if (result.ok) {
        setResetSent(true)
        setPassword("")
      } else {
        setFormError(result.error ?? "Não foi possível enviar o pedido. Tenta novamente.")
      }
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Não foi possível enviar o pedido.")
    } finally {
      setBusy(false)
    }
  }

  const openReset = (): void => {
    setMode("reset")
    setResetSent(false)
    setFormError(null)
    setPassword("")
    setShowPassword(false)
  }

  const backToLogin = (): void => {
    setMode("login")
    setResetSent(false)
    setFormError(null)
  }

  const user = snapshot?.status === "authenticated" && snapshot.allowed ? snapshot.user : null
  const contextValue: AuthContextValue | null = user ? { user, signOut } : null

  if (checking) return <AuthLayout><Checking /></AuthLayout>

  if (contextValue) {
    return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>
  }

  if (snapshot?.status === "denied") {
    return <AuthLayout><Denied snapshot={snapshot} busy={busy} onSignOut={signOut} /></AuthLayout>
  }

  if (bootError && snapshot) {
    return <AuthLayout><BootError snapshot={snapshot} busy={busy} onRetry={retry} onSignOut={signOut} /></AuthLayout>
  }

  return (
    <AuthLayout>
      <div className="auth-card-body">
        <div className="auth-eyebrow">{mode === "reset" ? "RECUPERAR ACESSO" : "CONTA PXGG"}</div>
        <h2>{mode === "reset" ? "Redefinir palavra-passe" : "Entrar no Agent"}</h2>
        <p className="auth-subtitle">
          {mode === "reset"
            ? "Indica o email da tua conta. Vais receber um link do ModHub para escolher uma nova palavra-passe."
            : "Usa a mesma conta do site ModHub. Não é preciso criar outra."}
        </p>

        {mode === "reset" && resetSent ? (
          <>
            <div className="auth-success" role="status">
              Pedido enviado. Se existir uma conta com este email, o link de recuperação
              chega em alguns minutos. Verifica também o spam.
            </div>
            <button type="button" className="auth-primary" onClick={backToLogin}>
              Voltar a entrar
            </button>
          </>
        ) : (
          <form className="auth-form" onSubmit={(event) => void (mode === "reset" ? submitReset(event) : submit(event))}>
            <label>
              <span>Email</span>
              <input
                type="email"
                value={email}
                onChange={(event) => { setEmail(event.target.value); setFormError(null) }}
                placeholder="tu@exemplo.com"
                autoComplete="email"
                autoFocus
                required
                disabled={busy}
              />
            </label>
            {mode === "login" && (
              <label>
                <span>Palavra-passe</span>
                <div className="auth-password">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => { setPassword(event.target.value); setFormError(null) }}
                    placeholder="A tua palavra-passe"
                    autoComplete="current-password"
                    required
                    disabled={busy}
                  />
                  <button type="button" onClick={() => setShowPassword((value) => !value)} disabled={busy}>
                    {showPassword ? "ocultar" : "mostrar"}
                  </button>
                </div>
              </label>
            )}
            {formError && <div className="auth-error" role="alert">{formError}</div>}
            {mode === "reset" && (
              <button type="submit" className="auth-primary" disabled={busy || !email.trim()}>
                {busy ? "A enviar…" : "Enviar link de recuperação"}
                {!busy && <span>→</span>}
              </button>
            )}
            {mode === "login" && (
              <button type="submit" className="auth-primary" disabled={busy || !email.trim() || !password}>
                {busy ? "A entrar…" : "Entrar"}
                {!busy && <span>→</span>}
              </button>
            )}
          </form>
        )}

        {!(mode === "reset" && resetSent) && <div className="auth-links">
          {mode === "reset" ? (
            <button type="button" onClick={backToLogin}>
              Voltar a entrar
            </button>
          ) : (
            <>
              <button type="button" onClick={openReset}>
                Esqueci-me da palavra-passe
              </button>
              <span>·</span>
              <button type="button" onClick={() => void window.oc.openExternal(PXGG_SITE_URL)}>
                Criar conta no site
              </button>
            </>
          )}
        </div>}
        <p className="auth-fine">
          {mode === "reset"
            ? "O link abre o site do ModHub, onde defines a nova palavra-passe. A alteração passa a valer também no Agent."
            : "A autenticação é feita diretamente no Supabase do site. O PXGG Agent só guarda o token de renovação cifrado e a tua permissão de acesso."}
        </p>
      </div>
    </AuthLayout>
  )
}
