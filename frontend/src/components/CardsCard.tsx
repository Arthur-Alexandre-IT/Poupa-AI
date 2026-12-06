/** Cadastro dos cartões de crédito: nome, dia de fechamento e de vencimento. */
import { FormEvent, useEffect, useState } from 'react'
import Modal from './Modal'
import ConfirmModal from './ConfirmModal'
import { api, brl, CreditCard } from '../lib/api'
import { useToast } from '../context/ToastContext'

export default function CardsCard() {
  const [cards, setCards] = useState<CreditCard[]>([])
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<CreditCard | null>(null)
  const [confirming, setConfirming] = useState<CreditCard | null>(null)
  const [name, setName] = useState('')
  const [closingDay, setClosingDay] = useState('25')
  const [dueDay, setDueDay] = useState('5')
  const [limit, setLimit] = useState('')
  const [error, setError] = useState('')
  const toast = useToast()

  const reload = () => { api.cards().then(setCards).catch(console.error) }
  useEffect(reload, [])

  function open(card: CreditCard | null) {
    setEditing(card)
    setName(card?.name ?? '')
    setClosingDay(String(card?.closing_day ?? 25))
    setDueDay(String(card?.due_day ?? 5))
    setLimit(card?.card_limit ? String(card.card_limit) : '')
    setError('')
    setShowModal(true)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const payload = {
      name,
      closing_day: Number(closingDay),
      due_day: Number(dueDay),
      card_limit: limit ? Number(limit.replace(',', '.')) : null,
    }
    try {
      if (editing) await api.updateCard(editing.id, payload)
      else await api.createCard(payload)
      toast.success(editing ? `Cartão "${name}" atualizado` : `Cartão "${name}" cadastrado`)
      setShowModal(false)
      reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar')
    }
  }

  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ flex: 1 }}>
          <h3>💳 Cartões de crédito</h3>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Para saber quanto sai no dia do vencimento, não só no dia da compra
          </p>
        </div>
        <button className="btn btn-sm" onClick={() => open(null)}>+ Cartão</button>
      </div>

      {cards.length === 0 ? (
        <div className="empty-state">
          Nenhum cartão cadastrado.<br />
          Cadastre para marcar gastos como pagos no cartão e ver a fatura.
        </div>
      ) : (
        <div style={{ marginTop: 12 }}>
          {cards.map((c) => (
            <div key={c.id} className="item-row">
              <div className="item-icon">💳</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="item-title">{c.name}</div>
                <div className="item-sub">
                  fecha dia {c.closing_day} · vence dia {c.due_day}
                  {c.card_limit && <> · limite {brl(c.card_limit)}</>}
                </div>
              </div>
              <button className="btn btn-sm" title="Editar" onClick={() => open(c)}>✏️</button>
              <button className="btn btn-danger btn-sm" onClick={() => setConfirming(c)}>
                Excluir
              </button>
            </div>
          ))}
        </div>
      )}

      {showModal && (
        <Modal title={editing ? '✏️ Editar cartão' : '💳 Novo cartão'}
               onClose={() => setShowModal(false)}
               footer={
                 <>
                   <button className="btn" onClick={() => setShowModal(false)}>Cancelar</button>
                   <button className="btn btn-primary" form="card-form">
                     {editing ? 'Salvar' : 'Cadastrar'}
                   </button>
                 </>
               }>
          <form id="card-form" onSubmit={handleSubmit} className="modal-body" style={{ gap: 14 }}>
            <div className="field">
              <label>Nome do cartão</label>
              <input placeholder="Ex: Nubank" required value={name} autoFocus
                     onChange={(e) => setName(e.target.value)} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="field">
                <label>Dia do fechamento</label>
                <input type="number" min={1} max={31} required value={closingDay}
                       onChange={(e) => setClosingDay(e.target.value)} />
              </div>
              <div className="field">
                <label>Dia do vencimento</label>
                <input type="number" min={1} max={31} required value={dueDay}
                       onChange={(e) => setDueDay(e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label>Limite (opcional)</label>
              <input type="number" step="0.01" min="0.01" placeholder="Sem limite definido"
                     value={limit} onChange={(e) => setLimit(e.target.value)} />
            </div>
            <p className="hint" style={{ margin: 0 }}>
              Compra feita depois do fechamento entra na fatura seguinte — é assim
              que o cálculo funciona aqui.
            </p>
            {error && <p style={{ color: 'var(--critical)', margin: 0, fontSize: 13 }}>{error}</p>}
          </form>
        </Modal>
      )}

      {confirming && (
        <ConfirmModal
          message={`Excluir o cartão "${confirming.name}"? Se já houver gastos ligados `
                   + 'a ele, o cartão só sai da lista — o histórico é preservado.'}
          onClose={() => setConfirming(null)}
          onConfirm={async () => {
            try {
              await api.deleteCard(confirming.id)
              toast.success(`Cartão "${confirming.name}" removido`)
              reload()
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Erro ao excluir')
            }
          }}
        />
      )}
    </div>
  )
}
