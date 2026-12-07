import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import AuthGate from './AuthGate'
import ErrorBoundary from './components/ErrorBoundary'
import './styles.css'
import './image-studio.css'

function report(value: unknown): void {
  const text = value instanceof Error ? `${value.message}\n${value.stack ?? ''}` : String(value)
  console.error('[renderer]', text)
  window.oc?.diagnostics.log(text)
}

window.addEventListener('error', (event) => report(event.error ?? event.message))
window.addEventListener('unhandledrejection', (event) => report(event.reason))

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
  <ErrorBoundary>
    <AuthGate>
      <App />
    </AuthGate>
  </ErrorBoundary>
  </React.StrictMode>
)
