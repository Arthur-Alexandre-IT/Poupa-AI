/** Cadastro/edição de uma compra planejada: preço, categoria, quando pretendo
 *  comprar, parcelamento, prioridade e se pretende usar o cofre. */
import { FormEvent, useEffect, useState } from 'react'
import Modal from './Modal'
import { api, brl, Category, Priority, PurchasePlan } from '../lib/api'
import { useToast } from '../context/ToastContext'

interface Props {
  plan: PurchasePlan | null      // null = criação
  categories: Category[]
  onClose: () => void
  onSaved: () => void
}

export default function PurchasePlanModal({ plan, categories, onClose, onSaved }: Props) {
  const [name, setName] = useState(plan?.name ?? '')
  const [amount, setAmount] = useState(plan ? String(plan.amount) : '')
  const [categoryId, setCategoryId] = useState<number | ''>(plan?.category_id ?? '')
  const [targetDate, setTargetDate] = useState(
    plan?.target_date ?? new Date().toISOString().slice(0, 10),
  )
  const [splitting, setSplitting] = useState((plan?.installments ?? 1) > 1)
  const [installments, setInstallments] = useState(String(plan?.installments ?? 2))
  const [priority, setPriority] = useState<Priority>(plan?.priority ?? 'media')
  const [useVault, setUseVault] = useState(plan?.use_vault ?? false)
  const [notes, setNotes] = useState(plan?.notes ?? '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const toast = useToast()

  // Desmarcar o parcelamento volta o plano para "à vista"
  useEffect(() => { if (!splitting) setInstallments('2') }, [splitting])

  const total = Number(amount.replace(',', '.')) || 0
  const n = splitting ? Math.max(Number(installments) || 1, 1) : 1
  const perMonth = n > 1 ? total / n : total

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setSaving(true)
    const payload = {
      name,
      amount: total,
      category_id: categoryId === '' ? null : categoryId,
      target_date: targetDate,
      installments: n,
      priority,
      use_vault: useVault,
      notes: notes.trim() || null,
    }
    try {
      if (plan) await api.updatePurchasePlan(plan.id, payload)
      else await api.createPurchasePlan(payload)
      toast.success(plan ? `"${name}" atualizado` : `"${name}" adicionado à lista`)
      onSaved()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={plan ? '✏️ Editar compra planejada' : '🛒 Nova compra planejada'}
           onClose={onClose}
           footer={
             <>
               <button className="btn" onClick={onClose}>Cancelar</button>
               <button className="btn btn-primary" form="plan-form" disabled={saving}>
                 {saving ? 'Salvando…' : plan ? 'Salvar alterações' : 'Adicionar à lista'}
               </button>
             </>
           }>
      <form id="plan-form" onSubmit={handleSubmit} className="modal-body" style={{ gap: 14 }}>
        <div className="field">
          <label>O que você quer comprar</label>
          <input placeholder="Ex: Notebook novo" required value={name}
                 onChange={(e) => setName(e.target.value)} autoFocus />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="field">
            <label>Preço total (R$)</label>
            <input type="number" step="0.01" min="0.01" required value={amount}
                   onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="field">
            <label>Categoria</label>
            <select value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value === '' ? '' : Number(e.target.value))}>
              <option value="">🔧 Outros (padrão)</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="field">
            <label>Quando pretendo comprar</label>
            <input type="date" required value={targetDate}
                   onChange={(e) => setTargetDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Prioridade</label>
            <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              <option value="alta">▲ Alta</option>
              <option value="media">– Média</option>
              <option value="baixa">▽ Baixa</option>
            </select>
          </div>
        </div>

        <div className="switch-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>Vou parcelar</div>
            <div className="hint">
              As parcelas se espalham pelos meses a partir da data de compra
            </div>
          </div>
          <input type="checkbox" checked={splitting}
                 onChange={(e) => setSplitting(e.target.checked)} />
        </div>

        {splitting && (
          <div className="field">
            <label>Número de parcelas</label>
            <input type="number" min={2} max={60} required value={installments}
                   onChange={(e) => setInstallments(e.target.value)} />
            {total > 0 && (
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                {n}× de {brl(perMonth)} — a última absorve os centavos
              </span>
            )}
          </div>
        )}

        <div className="switch-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>🏦 Pretendo usar o cofre</div>
            <div className="hint">
              Marque se a ideia é tirar da reserva em vez de pagar com a renda do mês
            </div>
          </div>
          <input type="checkbox" checked={useVault}
                 onChange={(e) => setUseVault(e.target.checked)} />
        </div>

        <div className="field">
          <label>Observações (opcional)</label>
          <input placeholder="Ex: esperar a Black Friday" value={notes}
                 onChange={(e) => setNotes(e.target.value)} />
        </div>

        {error && <p style={{ color: 'var(--critical)', margin: 0, fontSize: 13 }}>{error}</p>}
      </form>
    </Modal>
  )
}
