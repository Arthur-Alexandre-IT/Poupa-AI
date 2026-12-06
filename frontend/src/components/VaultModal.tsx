/** Movimento do cofre: guardar na reserva ou tirar dela.
 *
 * O saque existe porque antes o saldo só subia — quem usasse a reserva não
 * tinha como registrar, e o app seguia achando que o dinheiro estava lá.
 */
import { FormEvent, useEffect, useState } from 'react'
import Modal from './Modal'
import { api, brl, VaultKind } from '../lib/api'
import { useToast } from '../context/ToastContext'

interface Props {
  onClose: () => void
  onSaved: () => void
  suggested?: number        // sugestão: valor da meta do mês
  initialKind?: VaultKind
}

export default function VaultModal({ onClose, onSaved, suggested,
                                     initialKind = 'deposito' }: Props) {
  const [kind, setKind] = useState<VaultKind>(initialKind)
  const [amount, setAmount] = useState(
    initialKind === 'deposito' && suggested ? suggested.toFixed(2) : '',
  )
  const [description, setDescription] = useState('')
  const [balance, setBalance] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const toast = useToast()

  // Saldo à vista para o usuário não sacar no escuro
  useEffect(() => {
    api.vault().then((v) => setBalance(v.balance)).catch(() => setBalance(null))
  }, [])

  const value = Number(amount.replace(',', '.')) || 0
  const withdrawing = kind === 'saque'
  const tooMuch = withdrawing && balance !== null && value > balance

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      await api.createVaultDeposit({
        amount: value, kind, description: description || undefined,
      })
      toast.success(withdrawing
        ? `Saque de ${brl(value)} registrado no cofre`
        : `${brl(value)} guardados no cofre`)
      onSaved()
      onClose()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao salvar'
      setError(message)
      setSaving(false)
    }
  }

  return (
    <Modal title={withdrawing ? '🏦 Tirar do cofre' : '🔒 Guardar no cofre'}
           onClose={onClose}
           footer={
             <>
               <button className="btn" onClick={onClose}>Cancelar</button>
               <button className="btn btn-primary" form="vault-form"
                       disabled={saving || tooMuch || value <= 0}>
                 {saving ? 'Salvando…' : withdrawing ? 'Registrar saque' : 'Guardar'}
               </button>
             </>
           }>
      <form id="vault-form" onSubmit={handleSubmit} className="modal-body" style={{ gap: 14 }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button"
                  className={`btn btn-sm${!withdrawing ? ' btn-primary' : ''}`}
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={() => setKind('deposito')}>
            ↓ Guardar
          </button>
          <button type="button"
                  className={`btn btn-sm${withdrawing ? ' btn-primary' : ''}`}
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={() => setKind('saque')}>
            ↑ Tirar
          </button>
        </div>

        {balance !== null && (
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
            Saldo do cofre hoje: <strong>{brl(balance)}</strong>
          </p>
        )}

        <div className="field">
          <label>Valor (R$)</label>
          <input type="number" step="0.01" min="0.01" placeholder="0,00" required
                 value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          {tooMuch && (
            <span style={{ fontSize: 11.5, color: 'var(--critical)' }}>
              Maior que o saldo disponível ({brl(balance!)})
            </span>
          )}
        </div>

        {!withdrawing && suggested !== undefined && suggested > 0 && (
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
            💡 Sugestão: sua meta do mês é guardar {brl(suggested)}
          </p>
        )}

        <div className="field">
          <label>Descrição</label>
          <input placeholder={withdrawing ? 'Ex: emergência, conserto do carro…'
                                          : 'Ex: Poupança, CDB…'}
                 value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>

        {error && <p style={{ color: 'var(--critical)', margin: 0, fontSize: 13 }}>{error}</p>}
      </form>
    </Modal>
  )
}
