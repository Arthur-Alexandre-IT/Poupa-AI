/** Modal de gasto — criação e edição.
 *  Criando: o toggle "conta recorrente" transforma em conta a pagar.
 *  Editando: altera o gasto existente (inclusive status, essencial e prioridade).
 */
import { FormEvent, useEffect, useState } from 'react'
import Modal from './Modal'

import { api, Category, CreditCard, Expense, Priority } from '../lib/api'
import { useToast } from '../context/ToastContext'

interface Props {
  expense?: Expense          // presente = modo edição
  onClose: () => void
  onSaved: () => void
}

export default function ExpenseModal({ expense, onClose, onSaved }: Props) {
  const editing = !!expense
  const [categories, setCategories] = useState<Category[]>([])
  const [amount, setAmount] = useState(expense ? String(expense.amount) : '')
  const [categoryId, setCategoryId] = useState<number | ''>(expense?.category_id ?? '')
  const [description, setDescription] = useState(expense?.description ?? '')
  const [essential, setEssential] = useState(expense?.essential ?? false)
  const [priority, setPriority] = useState<Priority>(expense?.priority ?? 'media')
  const [recurring, setRecurring] = useState(false)
  const [recurringUntil, setRecurringUntil] = useState('')  // 'AAAA-MM' | ''
  const [installed, setInstalled] = useState(false)         // compra parcelada
  const [installments, setInstallments] = useState('2')
  const [dueDay, setDueDay] = useState('10')
  const [date, setDate] = useState(expense?.date ?? new Date().toISOString().slice(0, 10))
  const [status, setStatus] = useState<'pago' | 'pendente'>(expense?.status ?? 'pago')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const toast = useToast()
  const [cards, setCards] = useState<CreditCard[]>([])
  const [cardId, setCardId] = useState<string>(expense?.card_id ?? '')

  useEffect(() => {
    api.categories().then(setCategories).catch(console.error)
    api.cards().then(setCards).catch(console.error)
  }, [])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (categoryId === '') { setError('Escolha uma categoria'); return }
    setSaving(true)
    setError('')
    try {
      if (editing) {
        await api.updateExpense(expense!.id, {
          category_id: categoryId,
          amount: Number(amount),
          description: description || undefined,
          status, essential, priority, date,
          card_id: cardId || null,
        })
      } else if (recurring) {
        await api.createBill({
          name: description || 'Conta',
          amount: Number(amount),
          category_id: categoryId,
          recurring: true,
          recurring_until: recurringUntil ? `${recurringUntil}-01` : null,
          essential, priority,
          due_day: Number(dueDay),
          due_date: null,
        })
      } else if (installed && Number(installments) >= 2) {
        // Parcelado: divide o TOTAL em N meses (centavos que sobram vão
        // para a última parcela); 1ª com o status escolhido, demais pendentes
        const n = Math.min(48, Math.max(2, Number(installments)))
        const total = Math.round(Number(amount) * 100)
        const base = Math.floor(total / n)
        const start = new Date(date + 'T00:00')
        const baseDesc = description || `Compra em ${n}x`
        const rows = Array.from({ length: n }, (_, i) => {
          const cents = i === n - 1 ? total - base * (n - 1) : base
          const d = new Date(start.getFullYear(), start.getMonth() + i, 1)
          const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
          d.setDate(Math.min(start.getDate(), lastDay))
          return {
            category_id: categoryId as number,
            card_id: cardId || null,
            amount: cents / 100,
            description: `${baseDesc} (${i + 1}/${n})`,
            status: i === 0 ? status : 'pendente',
            essential, priority,
            date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
          }
        })
        await api.bulkCreateExpenses(rows)
      } else {
        await api.createExpense({
          category_id: categoryId,
          amount: Number(amount),
          description: description || undefined,
          status, essential, priority, date,
          card_id: cardId || null,
        })
      }
      toast.success(editing ? 'Gasto atualizado'
        : installed && Number(installments) >= 2
          ? `Compra parcelada em ${installments}x lançada`
          : 'Gasto lançado')
      onSaved()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar')
      setSaving(false)
    }
  }

  return (
    <Modal title={editing ? '✏️ Editar gasto' : '💸 Novo gasto'} onClose={onClose}
           footer={
             <>
               <button className="btn" onClick={onClose}>Cancelar</button>
               <button className="btn btn-primary" form="expense-form" disabled={saving}>
                 {saving ? 'Salvando…'
                   : editing ? 'Salvar alterações'
                   : recurring ? 'Cadastrar conta' : 'Adicionar gasto'}
               </button>
             </>
           }>
      <form id="expense-form" onSubmit={handleSubmit} className="modal-body" style={{ gap: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="field">
            <label>Valor (R$)</label>
            <input type="number" step="0.01" min="0.01" placeholder="0,00" required
                   value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          </div>
          <div className="field">
            <label>Categoria</label>
            <select required value={categoryId}
                    onChange={(e) => setCategoryId(Number(e.target.value))}>
              <option value="" disabled>Selecione…</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="field">
          <label>Descrição</label>
          <input placeholder="Ex: Almoço no centro" value={description}
                 onChange={(e) => setDescription(e.target.value)}
                 required={!editing && recurring} />
        </div>

        {cards.length > 0 && (
          <div className="field">
            <label>Forma de pagamento</label>
            <select value={cardId} onChange={(e) => setCardId(e.target.value)}>
              <option value="">💵 Dinheiro / débito / pix</option>
              {cards.map((c) => (
                <option key={c.id} value={c.id}>💳 {c.name}</option>
              ))}
            </select>
            {cardId && (
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Entra na fatura do cartão — o gasto continua contando no mês da compra
              </span>
            )}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="field">
            <label>Prioridade</label>
            <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              <option value="alta">▲ Alta</option>
              <option value="media">– Média</option>
              <option value="baixa">▽ Baixa</option>
            </select>
          </div>
          <div className="field">
            <label>Status</label>
            <select value={status} disabled={!editing && recurring}
                    onChange={(e) => setStatus(e.target.value as 'pago' | 'pendente')}>
              <option value="pago">✅ Pago</option>
              <option value="pendente">⏳ Pendente</option>
            </select>
          </div>
        </div>

        <div className="switch-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>🛡️ Gasto essencial</div>
            <div className="hint">
              Necessário para sobreviver (aluguel, mercado…) — soma no custo de
              sobrevivência da página inicial
            </div>
          </div>
          <input type="checkbox" checked={essential}
                 onChange={(e) => setEssential(e.target.checked)} />
        </div>

        {!editing && (
          <div className="switch-row">
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>Conta recorrente</div>
              <div className="hint">Repete todo mês — o bot avisa no vencimento e na véspera</div>
            </div>
            <input type="checkbox" checked={recurring}
                   onChange={(e) => { setRecurring(e.target.checked)
                                      if (e.target.checked) setInstalled(false) }} />
          </div>
        )}

        {!editing && !recurring && (
          <div className="switch-row">
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>💳 Compra parcelada</div>
              <div className="hint">
                Divide o valor TOTAL em parcelas mensais — as futuras entram como pendentes
              </div>
            </div>
            <input type="checkbox" checked={installed}
                   onChange={(e) => setInstalled(e.target.checked)} />
          </div>
        )}

        {!editing && !recurring && installed && (
          <div className="field">
            <label>Número de parcelas</label>
            <input type="number" min={2} max={48} required value={installments}
                   onChange={(e) => setInstallments(e.target.value)} />
            {Number(amount) > 0 && Number(installments) >= 2 && (
              <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                {installments}× de{' '}
                {(Number(amount) / Number(installments)).toLocaleString('pt-BR',
                  { style: 'currency', currency: 'BRL' })}
                {' '}— a partir de {new Date(date + 'T00:00').toLocaleDateString('pt-BR')}
              </span>
            )}
          </div>
        )}

        {!editing && recurring ? (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field">
              <label>Dia do vencimento</label>
              <input type="number" min={1} max={31} required value={dueDay}
                     onChange={(e) => setDueDay(e.target.value)} />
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
        ) : (
          <div className="field">
            <label>Data</label>
            <input type="date" required value={date}
                   onChange={(e) => setDate(e.target.value)} />
          </div>
        )}

        {error && <p style={{ color: 'var(--critical)', margin: 0, fontSize: 13 }}>{error}</p>}
      </form>
    </Modal>
  )
}
