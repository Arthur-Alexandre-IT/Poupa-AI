/** Contas a pagar: vencimentos do mês, recorrência, prioridade, essencial,
 *  quitação com desfazer e edição. */
import { FormEvent, useEffect, useState } from 'react'
import { api, brl, BillInstance, Category, MONTHS, Priority } from '../lib/api'
import Modal from '../components/Modal'
import ConfirmModal from '../components/ConfirmModal'
import { EssentialMark, PriorityBadge } from '../components/badges'
import { downloadCsv } from '../lib/csv'
import { TableSkeleton } from '../components/Loading'
import { useToast } from '../context/ToastContext'

const PRIORITY_ORDER: Record<string, number> = { alta: 0, media: 1, baixa: 2 }

export default function Bills() {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [bills, setBills] = useState<BillInstance[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<BillInstance | null>(null)
  const [confirmBill, setConfirmBill] = useState<BillInstance | null>(null)
  const [loading, setLoading] = useState(true)
  const toast = useToast()

  // Filtros e ordenação
  const [search, setSearch] = useState('')
  const [filterStatus, setFilterStatus] = useState<'' | 'pendente' | 'paga' | 'vencida'>('')
  const [filterPriority, setFilterPriority] = useState<'' | Priority>('')
  const [filterEssential, setFilterEssential] = useState<'' | 'sim' | 'nao'>('')
  const [sortBy, setSortBy] = useState<'vencimento' | 'prioridade' | 'valor' | 'nome'>('vencimento')

  // Formulário (criação e edição)
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [categoryId, setCategoryId] = useState<number | ''>('')
  const [recurring, setRecurring] = useState(true)
  const [recurringUntil, setRecurringUntil] = useState('')   // 'AAAA-MM' | ''
  const [essential, setEssential] = useState(false)
  const [priority, setPriority] = useState<Priority>('media')
  const [dueDay, setDueDay] = useState('10')
  const [dueDate, setDueDate] = useState('')
  const [error, setError] = useState('')

  const reload = () => {
    api.bills(year, month).then(setBills)
      .catch((err) => toast.error(
        err instanceof Error ? err.message : 'Não consegui carregar as contas'))
      .finally(() => setLoading(false))
  }

  useEffect(reload, [year, month])
  useEffect(() => { api.categories().then(setCategories).catch(console.error) }, [])

  function openCreate() {
    setEditing(null)
    setName(''); setAmount(''); setCategoryId('')
    setRecurring(true); setRecurringUntil('')
    setEssential(false); setPriority('media')
    setDueDay('10'); setDueDate(''); setError('')
    setShowModal(true)
  }

  function openEdit(b: BillInstance) {
    setEditing(b)
    setName(b.name); setAmount(String(b.amount))
    setCategoryId(b.category_id ?? '')
    setRecurring(b.recurring)
    setRecurringUntil(b.recurring_until ? b.recurring_until.slice(0, 7) : '')
    setEssential(b.essential); setPriority(b.priority)
    setDueDay(String(new Date(b.due + 'T00:00').getDate()))
    setDueDate(b.due); setError('')
    setShowModal(true)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const payload = {
      name, amount: Number(amount),
      category_id: categoryId === '' ? null : categoryId,
      recurring, essential, priority,
      recurring_until: recurring && recurringUntil ? `${recurringUntil}-01` : null,
      due_day: recurring ? Number(dueDay) : null,
      due_date: recurring ? null : dueDate,
    }
    try {
      if (editing) await api.updateBill(editing.id, payload)
      else await api.createBill(payload)
      toast.success(editing ? `"${name}" atualizada` : `"${name}" cadastrada`)
      setShowModal(false)
      reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar')
    }
  }

  const today = new Date().toISOString().slice(0, 10)
  const pendingTotal = bills.filter((b) => !b.paid).reduce((s, b) => s + b.amount, 0)
  const essentialTotal = bills.filter((b) => b.essential).reduce((s, b) => s + b.amount, 0)

  const q = search.trim().toLowerCase()
  const visible = bills
    .filter((b) => !q || b.name.toLowerCase().includes(q))
    .filter((b) => {
      if (filterStatus === '') return true
      if (filterStatus === 'paga') return b.paid
      if (filterStatus === 'vencida') return !b.paid && b.due < today
      return !b.paid // pendente = qualquer não paga
    })
    .filter((b) => filterPriority === '' || b.priority === filterPriority)
    .filter((b) => filterEssential === '' || b.essential === (filterEssential === 'sim'))
    .sort((a, b) => {
      if (sortBy === 'prioridade') {
        return (PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])
          || a.due.localeCompare(b.due)
      }
      if (sortBy === 'valor') return b.amount - a.amount
      if (sortBy === 'nome') return a.name.localeCompare(b.name, 'pt-BR')
      return a.due.localeCompare(b.due)
    })

  const statusBadge = (b: BillInstance) =>
    b.paid ? <span className="badge badge-good">✅ Paga</span>
    : b.due < today ? <span className="badge badge-critical">🔴 Vencida</span>
    : b.due === today ? <span className="badge badge-warning">⏰ Vence hoje</span>
    : <span className="badge badge-neutral">🟡 A vencer</span>

  return (
    <>
      <div className="page-header">
        <div style={{ flex: 1, minWidth: 200 }}>
          <h1>Contas</h1>
          <div className="subtitle">
            Pendente no mês: <strong>{brl(pendingTotal)}</strong> ·{' '}
            Essenciais: <strong>{brl(essentialTotal)}</strong> ·{' '}
            o bot avisa no dia e na véspera
          </div>
        </div>
        <select value={month} onChange={(e) => setMonth(Number(e.target.value))} style={{ width: 'auto' }}>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 'auto' }}>
          {[year - 1, year, year + 1].map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <button className="btn"
                onClick={() => downloadCsv(
                  `contas-${year}-${String(month).padStart(2, '0')}.csv`,
                  [['Conta', 'Vencimento', 'Recorrência', 'Até', 'Prioridade',
                    'Essencial', 'Status', 'Valor'],
                   ...visible.map((b) => [
                     b.name,
                     new Date(b.due + 'T00:00').toLocaleDateString('pt-BR'),
                     b.recurring ? 'mensal' : 'única',
                     b.recurring_until
                       ? `${b.recurring_until.slice(5, 7)}/${b.recurring_until.slice(0, 4)}` : '',
                     b.priority,
                     b.essential ? 'sim' : 'não',
                     b.paid ? 'paga' : 'pendente',
                     b.amount.toFixed(2).replace('.', ','),
                   ])],
                )}>
          ⬇ CSV
        </button>
        <button className="btn btn-primary" onClick={openCreate}>+ Nova conta</button>
      </div>

      <div className="card">
        {/* Filtros: busca por nome, status, prioridade, essencial e ordem */}
        <div className="filter-bar">
          <input type="search" placeholder="🔎 Pesquisar conta por nome…"
                 value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={filterStatus} aria-label="Status"
                  onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}>
            <option value="">Status: todas</option>
            <option value="pendente">🟡 Pendentes</option>
            <option value="vencida">🔴 Vencidas</option>
            <option value="paga">✅ Pagas</option>
          </select>
          <select value={filterPriority} aria-label="Prioridade"
                  onChange={(e) => setFilterPriority(e.target.value as typeof filterPriority)}>
            <option value="">Prioridade: todas</option>
            <option value="alta">▲ Alta</option>
            <option value="media">– Média</option>
            <option value="baixa">▽ Baixa</option>
          </select>
          <select value={filterEssential} aria-label="Essencial"
                  onChange={(e) => setFilterEssential(e.target.value as typeof filterEssential)}>
            <option value="">Essencial: todas</option>
            <option value="sim">🛡️ Só essenciais</option>
            <option value="nao">Só não essenciais</option>
          </select>
          <select value={sortBy} aria-label="Ordenar"
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
            <option value="vencimento">Ordenar: vencimento</option>
            <option value="prioridade">Ordenar: prioridade</option>
            <option value="valor">Ordenar: maior valor</option>
            <option value="nome">Ordenar: nome (A–Z)</option>
          </select>
          {(q || filterStatus || filterPriority || filterEssential) && (
            <button className="btn btn-ghost btn-sm"
                    onClick={() => { setSearch(''); setFilterStatus('')
                                     setFilterPriority(''); setFilterEssential('') }}>
              ✕ Limpar filtros
            </button>
          )}
        </div>

        {loading && bills.length === 0 ? (
          <TableSkeleton rows={4} />
        ) : bills.length === 0 ? (
          <div className="empty-state">
            Nenhuma conta neste mês.<br />
            Cadastre aqui ou pelo bot: <code>/conta 99.90 12 Internet</code>
          </div>
        ) : visible.length === 0 ? (
          <div className="empty-state">Nenhuma conta corresponde aos filtros</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Conta</th><th>Vencimento</th><th>Prioridade</th>
                  <th>Essencial</th><th>Status</th>
                  <th className="num">Valor</th><th />
                </tr>
              </thead>
              <tbody>
                {visible.map((b) => (
                  <tr key={b.id}>
                    <td style={{ fontWeight: 600 }}>
                      {b.name}
                      {b.recurring && <span title="Recorrente (todo mês)"> 🔁</span>}
                      {b.recurring && b.recurring_until && (
                        <div style={{ fontSize: 11.5, fontWeight: 500,
                                      color: 'var(--text-muted)' }}>
                          até {b.recurring_until.slice(5, 7)}/{b.recurring_until.slice(0, 4)}
                        </div>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {new Date(b.due + 'T00:00').toLocaleDateString('pt-BR')}
                    </td>
                    <td><PriorityBadge priority={b.priority} /></td>
                    <td><EssentialMark essential={b.essential} /></td>
                    <td>{statusBadge(b)}</td>
                    <td className="num">{brl(b.amount)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {b.paid ? (
                        <button className="btn btn-sm"
                                title="Desfazer o pagamento deste mês (remove o gasto gerado)"
                                onClick={async () => {
                                  await api.unpayBill(b.id)
                                  toast.info(`Pagamento de "${b.name}" desfeito`)
                                  reload()
                                }}>
                          ↩ Desfazer
                        </button>
                      ) : (
                        <button className="btn btn-sm"
                                onClick={async () => {
                                  try {
                                    await api.payBill(b.id)
                                    toast.success(`"${b.name}" paga — gasto lançado`)
                                    reload()
                                  } catch (err) {
                                    toast.error(err instanceof Error
                                      ? err.message : 'Erro ao pagar')
                                  }
                                }}>
                          Pagar
                        </button>
                      )}{' '}
                      <button className="btn btn-sm" title="Editar" onClick={() => openEdit(b)}>
                        ✏️
                      </button>{' '}
                      <button className="btn btn-danger btn-sm"
                              onClick={() => setConfirmBill(b)}>
                        Excluir
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showModal && (
        <Modal title={editing ? '✏️ Editar conta' : '📌 Nova conta'}
               onClose={() => setShowModal(false)}
               footer={
                 <>
                   <button className="btn" onClick={() => setShowModal(false)}>Cancelar</button>
                   <button className="btn btn-primary" form="bill-form">
                     {editing ? 'Salvar alterações' : 'Salvar conta'}
                   </button>
                 </>
               }>
          <form id="bill-form" onSubmit={handleSubmit} className="modal-body" style={{ gap: 14 }}>
            <div className="field">
              <label>Nome da conta</label>
              <input placeholder="Ex: Internet" required value={name}
                     onChange={(e) => setName(e.target.value)} autoFocus />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="field">
                <label>Valor (R$)</label>
                <input type="number" step="0.01" min="0.01" required value={amount}
                       onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div className="field">
                <label>Categoria</label>
                <select value={categoryId}
                        onChange={(e) => setCategoryId(e.target.value === '' ? '' : Number(e.target.value))}>
                  <option value="">💳 Financeiro (padrão)</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
                </select>
              </div>
            </div>
            <div className="field">
              <label>Prioridade</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                <option value="alta">▲ Alta</option>
                <option value="media">– Média</option>
                <option value="baixa">▽ Baixa</option>
              </select>
            </div>
            <div className="switch-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>🛡️ Conta essencial</div>
                <div className="hint">
                  Necessária para sobreviver — soma no custo de sobrevivência do Início
                </div>
              </div>
              <input type="checkbox" checked={essential}
                     onChange={(e) => setEssential(e.target.checked)} />
            </div>
            <div className="switch-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>Conta recorrente</div>
                <div className="hint">Fica pré-cadastrada em todos os meses seguintes</div>
              </div>
              <input type="checkbox" checked={recurring}
                     onChange={(e) => setRecurring(e.target.checked)} />
            </div>
            {recurring ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="field">
                  <label>Dia do vencimento (todo mês)</label>
                  <input type="number" min={1} max={31} required value={dueDay}
                         onChange={(e) => setDueDay(e.target.value)} />
                </div>
                <div className="field">
                  <label>Repetir até (opcional)</label>
                  <input type="month" value={recurringUntil}
                         onChange={(e) => setRecurringUntil(e.target.value)} />
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    Vazio = para sempre. Ex: 2026-11 ⇒ última cobrança em novembro
                  </span>
                </div>
              </div>
            ) : (
              <div className="field">
                <label>Data do vencimento</label>
                <input type="date" required value={dueDate}
                       onChange={(e) => setDueDate(e.target.value)} />
              </div>
            )}
            {error && <p style={{ color: 'var(--critical)', margin: 0, fontSize: 13 }}>{error}</p>}
          </form>
        </Modal>
      )}

      {confirmBill && (
        <ConfirmModal
          message={`Quer mesmo excluir a conta "${confirmBill.name}" (${brl(confirmBill.amount)})?`}
          onClose={() => setConfirmBill(null)}
          onConfirm={async () => {
            await api.deleteBill(confirmBill.id)
            toast.success(`Conta "${confirmBill.name}" excluída`)
            reload()
          }}
        />
      )}
    </>
  )
}
