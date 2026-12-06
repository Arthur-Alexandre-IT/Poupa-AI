/** Avisos de sucesso/erro no canto da tela.
 *
 * Antes, salvar ou excluir não dava retorno nenhum — a lista só se atualizava e
 * o usuário ficava sem saber se deu certo. O toast some sozinho; erro fica mais
 * tempo, porque quem errou precisa ler.
 */
import {
  createContext, ReactNode, useCallback, useContext, useMemo, useRef, useState,
} from 'react'

type ToastKind = 'success' | 'error' | 'info'

interface Toast {
  id: number
  kind: ToastKind
  message: string
  action?: { label: string; run: () => void }
}

interface ToastApi {
  success: (message: string, action?: Toast['action']) => void
  error: (message: string) => void
  info: (message: string) => void
}

const ToastContext = createContext<ToastApi | null>(null)

const DURATION: Record<ToastKind, number> = {
  success: 3200,
  info: 3800,
  error: 6000,
}

const ICON: Record<ToastKind, string> = {
  success: '✅',
  error: '⚠️',
  info: 'ℹ️',
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(1)

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const push = useCallback((kind: ToastKind, message: string,
                            action?: Toast['action']) => {
    const id = nextId.current++
    setToasts((prev) => [...prev.slice(-2), { id, kind, message, action }])
    window.setTimeout(() => dismiss(id), DURATION[kind])
  }, [dismiss])

  const api = useMemo<ToastApi>(() => ({
    success: (message, action) => push('success', message, action),
    error: (message) => push('error', message),
    info: (message) => push('info', message),
  }), [push])

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            <span aria-hidden="true">{ICON[t.kind]}</span>
            <span style={{ flex: 1 }}>{t.message}</span>
            {t.action && (
              <button className="btn btn-ghost btn-sm"
                      onClick={() => { t.action!.run(); dismiss(t.id) }}>
                {t.action.label}
              </button>
            )}
            <button className="btn btn-ghost btn-sm" aria-label="Fechar aviso"
                    onClick={() => dismiss(t.id)}>✕</button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast precisa estar dentro de <ToastProvider>')
  return ctx
}
