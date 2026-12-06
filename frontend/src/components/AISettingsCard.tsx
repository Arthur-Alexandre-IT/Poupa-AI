/** Conexão com a IA do usuário (BYOK): provedor, chave, modelo e o
 *  system prompt que especializa a IA em finanças (editável). */
import { FormEvent, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, AISettings } from '../lib/api'
import ConfirmModal from './ConfirmModal'

export default function AISettingsCard() {
  const [settings, setSettings] = useState<AISettings | null>(null)
  const [provider, setProvider] = useState<'anthropic' | 'gemini' | 'openai'>('anthropic')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')
  const [prompt, setPrompt] = useState('')
  const [showPrompt, setShowPrompt] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)

  useEffect(() => {
    api.aiSettings().then((s) => {
      setSettings(s)
      if (s.provider) setProvider(s.provider)
      setModel(s.model ?? '')
      setPrompt(s.system_prompt)
    }).catch(console.error)
  }, [])

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    setMsg(null)
    setSaving(true)
    try {
      const s = await api.updateAISettings({
        provider,
        api_key: apiKey || null,
        model: model || null,
        system_prompt: prompt || null,
      })
      setSettings(s)
      setApiKey('')
      setMsg({ ok: true, text: '✅ IA conectada e configurada!' })
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Erro ao salvar' })
    } finally {
      setSaving(false)
    }
  }

  async function handleDisconnect() {
    await api.disconnectAI()
    const s = await api.aiSettings()
    setSettings(s)
    setPrompt(s.system_prompt)
    setModel('')
    setMsg(null)
  }

  if (!settings) return <div className="card"><h3>✨ Inteligência Artificial</h3></div>

  const placeholderModel = settings.default_models[provider] ?? ''

  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <h3 style={{ flex: 1 }}>✨ Inteligência Artificial</h3>
        {settings.connected
          ? <span className="badge badge-good">Conectada · {settings.api_key_hint}</span>
          : <span className="badge badge-neutral">Não conectada</span>}
      </div>
      <p className="subtitle">
        Conecte sua própria IA (a chave é sua). Ela é especializada em finanças
        pelo system prompt abaixo e recebe seus dados para dar conselhos no{' '}
        <Link to="/assistente">Assistente</Link>.
      </p>

      <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="field">
            <label>Provedor</label>
            <select value={provider}
                    onChange={(e) => setProvider(e.target.value as typeof provider)}>
              <option value="anthropic">Claude (Anthropic)</option>
              <option value="gemini">Gemini (Google)</option>
              <option value="openai">OpenAI</option>
            </select>
          </div>
          <div className="field">
            <label>Modelo (opcional)</label>
            <input placeholder={placeholderModel} value={model}
                   onChange={(e) => setModel(e.target.value)} />
          </div>
        </div>

        <div className="field">
          <label>
            Chave de API {settings.connected && '(deixe vazio para manter a atual)'}
          </label>
          <input type="password" placeholder="sk-..." value={apiKey}
                 required={!settings.connected}
                 onChange={(e) => setApiKey(e.target.value)} />
        </div>

        <div>
          <button type="button" className="btn btn-ghost btn-sm"
                  onClick={() => setShowPrompt(!showPrompt)}>
            {showPrompt ? '▾' : '▸'} System prompt (especialização em finanças)
          </button>
          {showPrompt && (
            <div className="field" style={{ marginTop: 8 }}>
              <textarea rows={10} value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }} />
              <div>
                <button type="button" className="btn btn-ghost btn-sm"
                        onClick={() => setPrompt(settings.default_system_prompt)}>
                  ↺ Restaurar prompt padrão
                </button>
              </div>
            </div>
          )}
        </div>

        {msg && (
          <p style={{ margin: 0, fontSize: 13,
                      color: msg.ok ? 'var(--good)' : 'var(--critical)' }}>
            {msg.text}
          </p>
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-primary" type="submit" disabled={saving}>
            {saving ? 'Salvando…' : settings.connected ? 'Salvar alterações' : 'Conectar IA'}
          </button>
          {settings.connected && (
            <button type="button" className="btn btn-danger"
                    onClick={() => setConfirmDisconnect(true)}>
              Desconectar
            </button>
          )}
        </div>
      </form>

      {confirmDisconnect && (
        <ConfirmModal
          title="⚠️ Desconectar IA"
          message="Quer mesmo desconectar a IA? Sua chave de API será removida."
          confirmLabel="Sim, desconectar"
          onClose={() => setConfirmDisconnect(false)}
          onConfirm={handleDisconnect}
        />
      )}
    </div>
  )
}
