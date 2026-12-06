/** Modal de renda — criação e edição (fixa = salário / extra = venda, freela...). */
import { FormEvent, useState } from 'react'
import Modal from './Modal'
import { api, Income } from '../lib/api'
import { useToast } from '../context/ToastContext'

interface Props {
  income?: Income            // presente = modo edição
  onClose: () => void
  onSaved: () => void
}

export default function IncomeModal({ income, onClose, onSaved }: Props) {
  const editing = !!income
  const [amount, setAmount] = useState(income ? String(income.amount) : '')
  const [type, setType] = useState<'fixa' | 'extra'>(income?.type ?? 'extra')
  const [description, setDescription] = useState(income?.description ?? '')
  const [date, setDate] = useState(income?.date ?? new Date().toISOString().slice(0, 10))
  const [recurring, setRecurring] = useState(income?.recurring ?? false)
  const [recurringDay, setRecurringDay] = useState(
    String(income?.recurring_day ?? (Number((income?.date ?? '').slice(8, 10)) || 5)),
  )
  const [recurringUntil, setRecurringUntil] = useState(
    income?.recurring_until ? income.recurring_until.slice(0, 7) : '',
  )
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const toast = useToast()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const payload = {
        type, amount: Number(amount),
        description: description || undefined, date,
        recurring,
        recurring_day: recurring ? Number(recurringDay) : null,
        recurring_until: recurring && recurringUntil ? `${recurringUntil}-01` : null,
      }
      if (editing) await api.updateIncome(income!.id, payload)
      else await api.createIncome(payload)
      toast.success(
        recurring
          ? `Renda recorrente ${editing ? 'atualizada' : 'criada'} — vale todo mês`
          : `Renda ${editing ? 'atualizada' : 'lançada'}`,
      )
      onSaved()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar')
      setSaving(false)
    }
  }

  return (
    <Modal title={editing ? '✏️ Editar renda' : '💰 Nova renda'} onClose={onClose}
           footer={
             <>
               <button className="btn" onClick={onClose}>Cancelar</button>
               <button className="btn btn-primary" form="income-form" disabled={saving}>
                 {saving ? 'Salvando…' : editing ? 'Salvar alterações' : 'Adicionar renda'}
               </button>
             </>
           }>
      <form id="income-form" onSubmit={handleSubmit} className="modal-body" style={{ gap: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="field">
            <label>Valor (R$)</label>
            <input type="number" step="0.01" min="0.01" placeholder="0,00" required
                   value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          </div>
          <div className="field">
            <label>Tipo</label>
            <select value={type} onChange={(e) => setType(e.target.value as 'fixa' | 'extra')}>
              <option value="extra">Extra (venda, freela…)</option>
              <option value="fixa">Fixa (salário)</option>
            </select>
          </div>
        </div>
        <div className="field">
          <label>Descrição</label>
          <input placeholder="Ex: Salário do mês" value={description}
                 onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="field">
          <label>{recurring ? 'A partir de' : 'Data'}</label>
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </div>

        <div className="switch-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>🔁 Se repete todo mês</div>
            <div className="hint">
              Salário e afins: lança uma vez e conta em todos os meses seguintes
            </div>
          </div>
          <input type="checkbox" checked={recurring}
                 onChange={(e) => setRecurring(e.target.checked)} />
        </div>

        {recurring && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field">
              <label>Dia do mês</label>
              <input type="number" min={1} max={31} required value={recurringDay}
                     onChange={(e) => setRecurringDay(e.target.value)} />
            </div>
            <div className="field">
              <label>Repetir até (opcional)</label>
              <input type="month" value={recurringUntil}
                     onChange={(e) => setRecurringUntil(e.target.value)} />
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Vazio = para sempre
              </span>
            </div>
          </div>
        )}

        {editing && income?.recurring && (
          <p className="badge badge-warning"
             style={{ whiteSpace: 'normal', lineHeight: 1.4, margin: 0 }}>
            ⚠️ Esta renda é a mesma em todos os meses — editar aqui muda todos.
          </p>
        )}

        {error && <p style={{ color: 'var(--critical)', margin: 0, fontSize: 13 }}>{error}</p>}
      </form>
    </Modal>
  )
}
