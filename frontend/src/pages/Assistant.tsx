/** Assistente IA: chat com contexto financeiro real + análise completa.
 *  A IA é a do próprio usuário (chave configurada no Perfil). */
import { FormEvent, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, AIChatMessage, AISettings } from '../lib/api'

const PROVIDER_LABEL: Record<string, string> = {
  anthropic: 'Claude (Anthropic)',
  gemini: 'Gemini (Google)',
  openai: 'OpenAI',
}

const SUGGESTIONS = [
  'Onde estou gastando demais?',
  'Como posso economizar R$ 500 este mês?',
  'Vou bater minha meta de economia?',
  'Quais contas posso renegociar?',
]

export default function Assistant() {
  const [settings, setSettings] = useState<AISettings | null>(null)
  const [messages, setMessages] = useState<AIChatMessage[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => { api.aiSettings().then(setSettings).catch(console.error) }, [])
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages, busy])

  async function send(text: string) {
    if (!text.trim() || busy) return
    setError('')
    const next: AIChatMessage[] = [...messages, { role: 'user', content: text.trim() }]
    setMessages(next)
    setInput('')
    setBusy(true)
    try {
      const { reply } = await api.aiChat(next)
      setMessages([...next, { role: 'assistant', content: reply }])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao falar com a IA')
      setMessages(messages) // desfaz a mensagem não respondida
      setInput(text)
    } finally {
      setBusy(false)
    }
  }

  async function analyze() {
    if (busy) return
    setError('')
    setBusy(true)
    setMessages((m) => [...m, { role: 'user', content: '📊 Analise minhas finanças deste mês' }])
    try {
      const { reply } = await api.aiAnalyze()
      setMessages((m) => [...m, { role: 'assistant', content: reply }])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao analisar')
      setMessages((m) => m.slice(0, -1))
    } finally {
      setBusy(false)
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    send(input)
  }

  if (settings && !settings.connected) {
    return (
      <>
        <div className="page-header">
          <div>
            <h1>✨ Assistente IA</h1>
            <div className="subtitle">Análises e conselhos com base nos seus dados reais</div>
          </div>
        </div>
        <div className="card" style={{ textAlign: 'center', padding: 48 }}>
          <div style={{ fontSize: 44 }}>🔌</div>
          <h3 style={{ margin: '12px 0 6px' }}>Conecte sua IA para começar</h3>
          <p className="subtitle" style={{ maxWidth: 420, margin: '0 auto 20px' }}>
            Use sua própria chave do Claude, Gemini ou OpenAI. O sistema especializa
            a IA em finanças e dá acesso aos seus dados de renda, gastos, contas e
            metas para respostas contextualizadas.
          </p>
          <Link to="/perfil" className="btn btn-primary">Configurar no Perfil</Link>
        </div>
      </>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 76px)' }}>
      <div className="page-header" style={{ marginBottom: 12 }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <h1>✨ Assistente IA</h1>
          <div className="subtitle">
            {settings ? `${PROVIDER_LABEL[settings.provider!]} · com acesso aos seus dados` : '…'}
          </div>
        </div>
        <button className="btn btn-primary" onClick={analyze} disabled={busy}>
          📊 Analisar minhas finanças
        </button>
      </div>

      <div className="card" style={{ flex: 1, display: 'flex', flexDirection: 'column',
                                     minHeight: 0, padding: 0 }}>
        <div style={{ flex: 1, overflowY: 'auto', padding: 20,
                      display: 'flex', flexDirection: 'column', gap: 14 }}>
          {messages.length === 0 && (
            <div className="empty-state" style={{ margin: 'auto', maxWidth: 480 }}>
              <div style={{ fontSize: 36, marginBottom: 8 }}>💬</div>
              Pergunte qualquer coisa sobre suas finanças — a IA conhece sua renda,
              gastos, contas e metas deste mês.
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8,
                            justifyContent: 'center', marginTop: 16 }}>
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="btn btn-sm" onClick={() => send(s)}>{s}</button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => (
            <div key={i} style={{
              alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: '82%',
              background: m.role === 'user' ? 'var(--accent)' : 'var(--surface-2)',
              color: m.role === 'user' ? '#fff' : 'var(--text-primary)',
              borderRadius: m.role === 'user' ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
              padding: '10px 14px',
              whiteSpace: 'pre-wrap',
              fontSize: 14,
              lineHeight: 1.55,
            }}>
              {m.content}
            </div>
          ))}

          {busy && (
            <div style={{ alignSelf: 'flex-start', background: 'var(--surface-2)',
                          borderRadius: '14px 14px 14px 4px', padding: '10px 14px',
                          color: 'var(--text-muted)', fontSize: 14 }}>
              Pensando…
            </div>
          )}
          {error && <p style={{ color: 'var(--critical)', fontSize: 13, margin: 0 }}>⚠️ {error}</p>}
          <div ref={bottomRef} />
        </div>

        <form onSubmit={handleSubmit}
              style={{ display: 'flex', gap: 8, padding: 14,
                       borderTop: '1px solid var(--grid)' }}>
          <input placeholder="Pergunte sobre suas finanças…" value={input}
                 onChange={(e) => setInput(e.target.value)} disabled={busy}
                 style={{ flex: 1 }} />
          <button className="btn btn-primary" type="submit" disabled={busy || !input.trim()}>
            Enviar
          </button>
        </form>
      </div>
    </div>
  )
}
