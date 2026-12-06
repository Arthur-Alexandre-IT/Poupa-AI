/** Orçamento por categoria: barras de progresso do mês + modal para
 *  definir os limites. O bot alerta ao cruzar 90% e 100% de cada limite. */
import { useEffect, useState } from 'react'
import Modal from './Modal'
import { api, brl, BudgetItem, Category } from '../lib/api'

interface Props {
  year: number
  month: number
  refreshKey?: number   // muda quando um gasto é lançado, para recarregar
}

export default function BudgetsCard({ year, month, refreshKey }: Props) {
  const [items, setItems] = useState<BudgetItem[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [showConfig, setShowConfig] = useState(false)
  const [limits, setLimits] = useState<Record<number, string>>({})
  const [saving, setSaving] = useState(false)

  const load = () => { api.budgets(year, month).then(setItems).catch(console.error) }
  useEffect(load, [year, month, refreshKey])
  useEffect(() => { api.categories().then(setCategories).catch(console.error) }, [])

  function openConfig() {
    const map: Record<number, string> = {}
    for (const i of items) map[i.category_id] = String(i.monthly_limit)
    setLimits(map)
    setShowConfig(true)
  }

  async function saveConfig() {
    setSaving(true)
    try {
      for (const c of categories) {
        const raw = (limits[c.id] ?? '').trim()
        const before = items.find((i) => i.category_id === c.id)
        const value = raw === '' ? null : Number(raw.replace(',', '.'))
        const changed = (before && value !== before.monthly_limit)
          || (!before && value !== null)
        if (changed && (value === null || value > 0)) {
          await api.upsertBudget(c.id, value)
        }
      }
      setShowConfig(false)
      load()
    } finally {
      setSaving(false)
    }
  }

  const barClass = (p: number) => (p >= 100 ? 'over' : p >= 90 ? 'warn' : '')

  return (
    <div className="card full-width">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ flex: 1 }}>
          <h3>🎯 Orçamento por categoria</h3>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Limite mensal por categoria — o bot avisa ao passar de 90% e ao estourar
          </p>
        </div>
        <button className="btn" onClick={openConfig}>⚙ Definir orçamentos</button>
      </div>

      {items.length === 0 ? (
        <div className="empty-state">
          Nenhum orçamento definido — clique em "Definir orçamentos" para
          criar limites (ex: Alimentação R$ 600/mês)
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 14, marginTop: 16,
                      gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
          {items.map((i) => (
            <div key={i.category_id}>
              <div style={{ display: 'flex', justifyContent: 'space-between',
                            fontSize: 13, marginBottom: 5 }}>
                <span style={{ fontWeight: 600 }}>
                  {i.icon} {i.name}
                  {i.percent >= 100 && ' 🚨'}
                  {i.percent >= 90 && i.percent < 100 && ' ⚠️'}
                </span>
                <span style={{ color: 'var(--text-muted)' }}>
                  {brl(i.spent)} / {brl(i.monthly_limit)}
                </span>
              </div>
              <div className={`progress ${barClass(i.percent)}`}>
                <div style={{ width: `${Math.min(i.percent, 100)}%` }} />
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>
                {i.percent.toFixed(0)}% usado
                {i.percent < 100
                  ? ` · resta ${brl(i.monthly_limit - i.spent)}`
                  : ` · estourou ${brl(i.spent - i.monthly_limit)}`}
              </div>
            </div>
          ))}
        </div>
      )}

      {showConfig && (
        <Modal title="🎯 Definir orçamentos mensais" onClose={() => setShowConfig(false)}
               footer={
                 <>
                   <button className="btn" onClick={() => setShowConfig(false)}>Cancelar</button>
                   <button className="btn btn-primary" onClick={saveConfig} disabled={saving}>
                     {saving ? 'Salvando…' : 'Salvar orçamentos'}
                   </button>
                 </>
               }>
          <div className="modal-body" style={{ gap: 10 }}>
            <p className="subtitle" style={{ margin: 0 }}>
              Limite de gasto por mês em cada categoria. Vazio = sem limite.
            </p>
            {categories.map((c) => (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ flex: 1, fontSize: 14 }}>{c.icon} {c.name}</span>
                <input type="number" min="0.01" step="0.01" placeholder="sem limite"
                       value={limits[c.id] ?? ''}
                       onChange={(e) => setLimits({ ...limits, [c.id]: e.target.value })}
                       style={{ width: 140, textAlign: 'right' }} />
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  )
}
