/** Destino do link enviado por e-mail: escolhe a nova senha e volta ao login. */
import { FormEvent, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'

export default function ResetPassword() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (password !== confirm) {
      setError('As duas senhas não são iguais')
      return
    }
    setLoading(true)
    try {
      await api.resetPassword(token, password)
      setDone(true)
      // Deixa a confirmação na tela antes de mandar para o login
      setTimeout(() => navigate('/login'), 2500)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro inesperado')
      setLoading(false)
    }
  }

  return (
    <div className="login-page">
      <div className="card login-card"
           style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ textAlign: 'center', marginBottom: 8 }}>
          <div style={{ fontSize: 40 }}>🔑</div>
          <h2 style={{ fontSize: 20 }}>Nova senha</h2>
          <p className="subtitle" style={{ margin: '4px 0 0' }}>
            Escolha a senha que você vai usar a partir de agora
          </p>
        </div>

        {!token ? (
          <>
            <p className="badge badge-critical"
               style={{ whiteSpace: 'normal', lineHeight: 1.45, margin: 0 }}>
              ⚠️ Link sem token. Abra o link do e-mail inteiro, sem cortar.
            </p>
            <Link to="/login" className="btn btn-ghost"
                  style={{ justifyContent: 'center' }}>
              ← Voltar para o login
            </Link>
          </>
        ) : done ? (
          <>
            <p className="badge badge-good"
               style={{ whiteSpace: 'normal', lineHeight: 1.45, margin: 0 }}>
              ✅ Senha alterada. Redirecionando para o login…
            </p>
            <Link to="/login" className="btn btn-primary"
                  style={{ justifyContent: 'center' }}>
              Ir para o login agora
            </Link>
          </>
        ) : (
          <form onSubmit={handleSubmit}
                style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="field">
              <label>Nova senha</label>
              <input type="password" placeholder="Mínimo 8 caracteres" required
                     minLength={8} value={password} autoFocus
                     onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="field">
              <label>Repita a nova senha</label>
              <input type="password" placeholder="Digite de novo" required minLength={8}
                     value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>

            {error && (
              <p style={{ color: 'var(--critical)', margin: 0, fontSize: 13 }}>{error}</p>
            )}

            <button className="btn btn-primary" type="submit" disabled={loading}
                    style={{ justifyContent: 'center', padding: '11px 14px' }}>
              {loading ? 'Salvando…' : 'Salvar nova senha'}
            </button>
            <Link to="/login" className="btn btn-ghost"
                  style={{ justifyContent: 'center' }}>
              ← Voltar para o login
            </Link>
          </form>
        )}
      </div>
    </div>
  )
}
