import { FormEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'

type Mode = 'login' | 'register' | 'forgot'

export default function Login() {
  const [mode, setMode] = useState<Mode>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [sent, setSent] = useState('')      // aviso genérico do "esqueci a senha"
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()
  const { refresh } = useAuth()

  function switchTo(next: Mode) {
    setMode(next)
    setError('')
    setSent('')
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      if (mode === 'forgot') {
        const res = await api.forgotPassword(email)
        setSent(res.message)
        setLoading(false)
        return
      }
      if (mode === 'register') {
        await api.register(name, email, password)
      }
      await api.login(email, password)
      await refresh()
      navigate('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro inesperado')
      setLoading(false)
    }
  }

  const subtitle =
    mode === 'login' ? 'Entre para acompanhar suas finanças'
    : mode === 'register' ? 'Crie sua conta em segundos'
    : 'Informe seu e-mail e enviamos um link para criar uma nova senha'

  const submitLabel =
    loading ? 'Enviando…'
    : mode === 'login' ? 'Entrar'
    : mode === 'register' ? 'Cadastrar e entrar'
    : 'Enviar link de recuperação'

  return (
    <div className="login-page">
      <form className="card login-card" onSubmit={handleSubmit}
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ textAlign: 'center', marginBottom: 8 }}>
          <div style={{ fontSize: 40 }}>💰</div>
          <h2 style={{ fontSize: 20 }}>Finanças Pessoais</h2>
          <p className="subtitle" style={{ margin: '4px 0 0' }}>{subtitle}</p>
        </div>

        {mode === 'register' && (
          <div className="field">
            <label>Nome</label>
            <input placeholder="Seu nome" value={name} required minLength={2}
                   onChange={(e) => setName(e.target.value)} />
          </div>
        )}

        <div className="field">
          <label>E-mail</label>
          <input type="email" placeholder="voce@email.com" value={email} required
                 onChange={(e) => setEmail(e.target.value)} />
        </div>

        {mode !== 'forgot' && (
          <div className="field">
            <label>Senha</label>
            <input type="password" placeholder="Mínimo 8 caracteres" value={password}
                   required minLength={8} onChange={(e) => setPassword(e.target.value)} />
          </div>
        )}

        {error && <p style={{ color: 'var(--critical)', margin: 0, fontSize: 13 }}>{error}</p>}
        {sent && (
          <p className="badge badge-good"
             style={{ whiteSpace: 'normal', lineHeight: 1.45, margin: 0 }}>
            ✉️ {sent}
          </p>
        )}

        <button className="btn btn-primary" type="submit" disabled={loading}
                style={{ justifyContent: 'center', padding: '11px 14px' }}>
          {submitLabel}
        </button>

        {mode === 'login' && (
          <button type="button" className="btn btn-ghost btn-sm"
                  style={{ justifyContent: 'center' }}
                  onClick={() => switchTo('forgot')}>
            Esqueci minha senha
          </button>
        )}

        <button type="button" className="btn btn-ghost" style={{ justifyContent: 'center' }}
                onClick={() => switchTo(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? 'Não tem conta? Cadastre-se'
           : mode === 'register' ? 'Já tem conta? Entrar'
           : '← Voltar para o login'}
        </button>
      </form>
    </div>
  )
}
