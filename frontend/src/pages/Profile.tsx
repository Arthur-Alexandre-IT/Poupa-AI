/** Perfil: dados da conta, senha, meta de economia e vínculo com o Telegram. */
import { FormEvent, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import CategoriesCard from '../components/CategoriesCard'
import AISettingsCard from '../components/AISettingsCard'
import CardsCard from '../components/CardsCard'

export default function Profile() {
  const { user, refresh, logout } = useAuth()
  const now = new Date()

  const [name, setName] = useState(user?.name ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [password, setPassword] = useState('')
  const [profileMsg, setProfileMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const [goalPercent, setGoalPercent] = useState('10')
  const [goalMsg, setGoalMsg] = useState('')

  const [linkCode, setLinkCode] = useState<string | null>(null)

  useEffect(() => {
    api.summary(now.getFullYear(), now.getMonth() + 1)
      .then((s) => setGoalPercent(String(s.goal_percent)))
      .catch(console.error)
  }, [])

  async function saveProfile(e: FormEvent) {
    e.preventDefault()
    setProfileMsg(null)
    try {
      await api.updateProfile({
        name: name || undefined,
        email: email || undefined,
        password: password || undefined,
      })
      setPassword('')
      await refresh()
      setProfileMsg({ ok: true, text: '✅ Perfil atualizado!' })
    } catch (err) {
      setProfileMsg({ ok: false, text: err instanceof Error ? err.message : 'Erro ao salvar' })
    }
  }

  async function saveGoal(e: FormEvent) {
    e.preventDefault()
    setGoalMsg('')
    try {
      await api.upsertGoal({
        year: now.getFullYear(),
        month: now.getMonth() + 1,
        target_percent: Number(goalPercent),
      })
      setGoalMsg('✅ Meta do mês atualizada!')
    } catch {
      setGoalMsg('Erro ao salvar a meta')
    }
  }

  async function generateLinkCode() {
    const { code } = await api.telegramLinkCode()
    setLinkCode(code)
  }

  return (
    <>
      <div className="page-header">
        <div style={{ flex: 1 }}>
          <h1>Perfil</h1>
          <div className="subtitle">Sua conta, meta de economia e integrações</div>
        </div>
        <button className="btn btn-danger" onClick={logout}>Sair da conta</button>
      </div>

      <div className="grid grid-2">
        <form className="card" onSubmit={saveProfile}
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h3>👤 Dados da conta</h3>
          <div className="field">
            <label>Nome</label>
            <input value={name} minLength={2} required
                   onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label>E-mail</label>
            <input type="email" value={email} required
                   onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field">
            <label>Nova senha (deixe vazio para manter)</label>
            <input type="password" minLength={8} placeholder="••••••••"
                   value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          {profileMsg && (
            <p style={{ margin: 0, fontSize: 13,
                        color: profileMsg.ok ? 'var(--good)' : 'var(--critical)' }}>
              {profileMsg.text}
            </p>
          )}
          <div>
            <button className="btn btn-primary" type="submit">Salvar alterações</button>
          </div>
        </form>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <form className="card" onSubmit={saveGoal}
                style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h3>🎯 Meta de economia</h3>
            <p className="subtitle" style={{ margin: 0 }}>
              Percentual da renda que você quer guardar por mês. O teto de gastos
              e os alertas do bot são calculados a partir dela — ex.: guardar 20%
              ⇒ teto de gastos = 80% da renda.
            </p>
            <div className="field">
              <label>Guardar por mês (% da renda)</label>
              <input type="number" min={0} max={100} step="0.5" required
                     value={goalPercent} onChange={(e) => setGoalPercent(e.target.value)} />
            </div>
            {goalMsg && <p style={{ margin: 0, fontSize: 13, color: 'var(--good)' }}>{goalMsg}</p>}
            <div>
              <button className="btn btn-primary" type="submit">Salvar meta do mês</button>
            </div>
          </form>

          <div className="card">
            <h3>📱 Telegram</h3>
            {user?.telegram_linked ? (
              <p className="subtitle" style={{ margin: '8px 0 0' }}>
                ✅ Conta vinculada — lance pelo celular com /gasto, /renda, /conta,
                /pagar, /teto e /saldo. O bot também envia os lembretes de vencimento.
              </p>
            ) : (
              <>
                <p className="subtitle">
                  Vincule para lançar gastos pelo celular e receber os alertas de
                  teto e de vencimento de contas.
                </p>
                {linkCode ? (
                  <p style={{ margin: 0 }}>
                    Envie ao bot: <code style={{ fontSize: 15, background: 'var(--surface-2)',
                                                 padding: '4px 8px', borderRadius: 6 }}>
                      /start {linkCode}
                    </code>
                  </p>
                ) : (
                  <button className="btn btn-primary" onClick={generateLinkCode}>
                    Gerar código de vínculo
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <AISettingsCard />
        <CategoriesCard />
        <CardsCard />
      </div>
    </>
  )
}
