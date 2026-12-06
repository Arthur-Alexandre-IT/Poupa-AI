/** Lançamentos: gastos e rendas do mês em tabela, com filtro por categoria
 *  e exportação CSV. */
import { useEffect, useMemo, useState } from 'react'
import { api, brl, Category, Expense, Income, MONTHS, Priority } from '../lib/api'
import ExpenseModal from '../components/ExpenseModal'
import IncomeModal from '../components/IncomeModal'
import ImportModal from '../components/ImportModal'
import OfxImportModal from '../components/OfxImportModal'
import { TableSkeleton } from '../components/Loading'
import { useToast } from '../context/ToastContext'
import ConfirmModal from '../components/ConfirmModal'
import { EssentialMark, PriorityBadge } from '../components/badges'

type Tab = 'gastos' | 'rendas'
type SortBy = 'data' | 'valor' | 'prioridade'

const PRIORITY_ORDER: Record<string, number> = { alta: 0, media: 1, baixa: 2 }

export default function Transactions() {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [tab, setTab] = useState<Tab>('gastos')
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [incomes, setIncomes] = useState<Income[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  // Filtros e ordenação
  const [search, setSearch] = useState('')
  const [filterCat, setFilterCat] = useState<number | ''>('')
  const [filterStatus, setFilterStatus] = useState<'' | 'pago' | 'pendente'>('')
  const [filterPriority, setFilterPriority] = useState<'' | Priority>('')
  const [filterEssential, setFilterEssential] = useState<'' | 'sim' | 'nao'>('')
  const [sortBy, setSortBy] = useState<SortBy>('data')

  const [modal, setModal] = useState<'expense' | 'income' | null>(null)
  const [showImport, setShowImport] = useState(false)
  const [showOfx, setShowOfx] = useState(false)
  const [loading, setLoading] = useState(true)
  const toast = useToast()
  const [editExpense, setEditExpense] = useState<Expense | null>(null)
  const [editIncome, setEditIncome] = useState<Income | null>(null)
  const [confirmDelete, setConfirmDelete] =
    useState<{ kind: 'expense' | 'income'; id: string; label: string } | null>(null)

  // Reverter/marcar pago com um clique no badge de status
  async function toggleStatus(e: Expense) {
    await api.updateExpense(e.id, { status: e.status === 'pago' ? 'pendente' : 'pago' })
    reload()
  }

  const reload = () => {
    Promise.all([
      api.expenses(year, month).then(setExpenses),
      api.incomes(year, month).then(setIncomes),
    ])
      .catch((err) => toast.error(
        err instanceof Error ? err.message : 'Não consegui carregar os lançamentos'))
      .finally(() => setLoading(false))
  }

  useEffect(reload, [year, month])
  useEffect(() => { api.categories().then(setCategories).catch(console.error) }, [])

  const catById = useMemo(
    () => Object.fromEntries(categories.map((c) => [c.id, c])),
    [categories],
  )

  const q = search.trim().toLowerCase()

  const filteredExpenses = useMemo(() => {
    const list = expenses
      .filter((e) => filterCat === '' || e.category_id === filterCat)
      .filter((e) => filterStatus === '' || e.status === filterStatus)
      .filter((e) => filterPriority === '' || e.priority === filterPriority)
      .filter((e) => filterEssential === ''
        || e.essential === (filterEssential === 'sim'))
      .filter((e) => !q
        || (e.description ?? '').toLowerCase().includes(q)
        || (catById[e.category_id]?.name ?? '').toLowerCase().includes(q))
    return [...list].sort((a, b) => {
      if (sortBy === 'valor') return b.amount - a.amount
      if (sortBy === 'prioridade') {
        return (PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])
          || b.amount - a.amount
      }
      return b.date.localeCompare(a.date)
    })
  }, [expenses, filterCat, filterStatus, filterPriority, filterEssential, q, sortBy, catById])

  const filteredIncomes = useMemo(() => {
    const list = incomes.filter((i) => !q || (i.description ?? '').toLowerCase().includes(q))
    return [...list].sort((a, b) =>
      sortBy === 'valor' ? b.amount - a.amount : b.date.localeCompare(a.date))
  }, [incomes, q, sortBy])

  const fmtDate = (d: string) =>
    new Date(d + 'T00:00').toLocaleDateString('pt-BR')

  function exportCsv() {
    const rows = tab === 'gastos'
      ? [['Data', 'Categoria', 'Descrição', 'Status', 'Valor'],
         ...filteredExpenses.map((e) => [
           e.date, catById[e.category_id]?.name ?? '', e.description ?? '',
           e.status, e.amount.toFixed(2).replace('.', ','),
         ])]
      : [['Data', 'Tipo', 'Descrição', 'Valor'],
         ...filteredIncomes.map((i) => [
           i.date, i.type, i.description ?? '', i.amount.toFixed(2).replace('.', ','),
         ])]
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n')
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${tab}-${year}-${String(month).padStart(2, '0')}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const totalShown = tab === 'gastos'
    ? filteredExpenses.reduce((s, e) => s + e.amount, 0)
    : filteredIncomes.reduce((s, i) => s + i.amount, 0)

  return (
    <>
      <div className="page-header">
        <div style={{ flex: 1, minWidth: 200 }}>
          <h1>Lançamentos</h1>
          <div className="subtitle">Todos os gastos e rendas do período</div>
        </div>
        <select value={month} onChange={(e) => setMonth(Number(e.target.value))} style={{ width: 'auto' }}>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 'auto' }}>
          {[year - 2, year - 1, year, year + 1].map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <button className="btn" onClick={exportCsv}>⬇ CSV</button>
        <button className="btn" onClick={() => setShowImport(true)}>⬆ CSV</button>
        <button className="btn" onClick={() => setShowOfx(true)}>🏦 Extrato OFX</button>
        <button className="btn btn-primary"
                onClick={() => setModal(tab === 'gastos' ? 'expense' : 'income')}>
          + {tab === 'gastos' ? 'Gasto' : 'Renda'}
        </button>
      </div>

      <div className="card">
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className={`btn btn-sm${tab === 'gastos' ? ' btn-primary' : ''}`}
                  onClick={() => setTab('gastos')}>
            💸 Gastos ({expenses.length})
          </button>
          <button className={`btn btn-sm${tab === 'rendas' ? ' btn-primary' : ''}`}
                  onClick={() => setTab('rendas')}>
            💰 Rendas ({incomes.length})
          </button>
        </div>

        {/* Filtros: busca por nome, categoria, status, prioridade, essencial e ordem */}
        <div className="filter-bar">
          <input type="search" placeholder="🔎 Pesquisar por nome/descrição…"
                 value={search} onChange={(e) => setSearch(e.target.value)} />
          {tab === 'gastos' && (
            <>
              <select value={filterCat} aria-label="Categoria"
                      onChange={(e) => setFilterCat(e.target.value === '' ? '' : Number(e.target.value))}>
                <option value="">Categoria: todas</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
              </select>
              <select value={filterStatus} aria-label="Status"
                      onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}>
                <option value="">Status: todos</option>
                <option value="pago">✅ Pago</option>
                <option value="pendente">⏳ Pendente</option>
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
                <option value="">Essencial: todos</option>
                <option value="sim">🛡️ Só essenciais</option>
                <option value="nao">Só não essenciais</option>
              </select>
            </>
          )}
          <select value={sortBy} aria-label="Ordenar"
                  onChange={(e) => setSortBy(e.target.value as SortBy)}>
            <option value="data">Ordenar: mais recentes</option>
            <option value="valor">Ordenar: maior valor</option>
            {tab === 'gastos' && <option value="prioridade">Ordenar: prioridade</option>}
          </select>
          {(q || filterCat !== '' || filterStatus || filterPriority || filterEssential) && (
            <button className="btn btn-ghost btn-sm"
                    onClick={() => { setSearch(''); setFilterCat(''); setFilterStatus('')
                                     setFilterPriority(''); setFilterEssential('') }}>
              ✕ Limpar filtros
            </button>
          )}
        </div>

        {loading ? (
          <TableSkeleton rows={5} />
        ) : tab === 'gastos' ? (
          filteredExpenses.length === 0 ? (
            <div className="empty-state">Nenhum gasto neste período</div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Data</th><th>Categoria</th><th>Descrição</th>
                    <th>Prioridade</th><th>Essencial</th>
                    <th>Status</th><th className="num">Valor</th><th />
                  </tr>
                </thead>
                <tbody>
                  {filteredExpenses.map((e) => (
                    <tr key={e.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(e.date)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {catById[e.category_id]?.icon} {catById[e.category_id]?.name}
                      </td>
                      <td>{e.description ?? <span style={{ color: 'var(--text-muted)' }}>—</span>}</td>
                      <td><PriorityBadge priority={e.priority} /></td>
                      <td><EssentialMark essential={e.essential} /></td>
                      <td>
                        <button onClick={() => toggleStatus(e)}
                                title={e.status === 'pago'
                                  ? 'Clique para reverter para pendente'
                                  : 'Clique para marcar como pago'}
                                style={{ border: 'none', background: 'none',
                                         padding: 0, cursor: 'pointer', width: 'auto' }}>
                          {e.status === 'pago'
                            ? <span className="badge badge-good">Pago ⇄</span>
                            : <span className="badge badge-warning">Pendente ⇄</span>}
                        </button>
                      </td>
                      <td className="num">{brl(e.amount)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button className="btn btn-sm" title="Editar"
                                onClick={() => setEditExpense(e)}>
                          ✏️
                        </button>{' '}
                        <button className="btn btn-danger btn-sm"
                                onClick={() => setConfirmDelete({
                                  kind: 'expense', id: e.id,
                                  label: `${e.description ?? catById[e.category_id]?.name ?? 'gasto'} (${brl(e.amount)})`,
                                })}>
                          Excluir
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredIncomes.length === 0 ? (
          <div className="empty-state">Nenhuma renda neste período</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Data</th><th>Tipo</th><th>Descrição</th><th className="num">Valor</th><th /></tr>
              </thead>
              <tbody>
                {filteredIncomes.map((i) => (
                  <tr key={i.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(i.date)}</td>
                    <td>
                      <span className="badge badge-neutral">
                        {i.type === 'fixa' ? 'Fixa' : 'Extra'}
                      </span>
                      {i.recurring && (
                        <span title="Se repete todo mês — a mesma linha em todos"> 🔁</span>
                      )}
                    </td>
                    <td>
                      {i.description ?? <span style={{ color: 'var(--text-muted)' }}>—</span>}
                      {i.recurring && i.recurring_until && (
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          até {i.recurring_until.slice(5, 7)}/{i.recurring_until.slice(0, 4)}
                        </div>
                      )}
                    </td>
                    <td className="num" style={{ color: 'var(--good)' }}>+ {brl(i.amount)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="btn btn-sm" title="Editar"
                              onClick={() => setEditIncome(i)}>
                        ✏️
                      </button>{' '}
                      <button className="btn btn-danger btn-sm"
                              onClick={() => setConfirmDelete({
                                kind: 'income', id: i.id,
                                label: i.recurring
                                  ? `${i.description ?? 'renda'} (${brl(i.amount)}) — `
                                    + 'é recorrente, sai de TODOS os meses'
                                  : `${i.description ?? 'renda'} (${brl(i.amount)})`,
                              })}>
                        Excluir
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div style={{ textAlign: 'right', marginTop: 12, fontSize: 13.5,
                      color: 'var(--text-secondary)' }}>
          Total exibido: <strong>{brl(totalShown)}</strong>
        </div>
      </div>

      {modal === 'expense' && <ExpenseModal onClose={() => setModal(null)} onSaved={reload} />}
      {modal === 'income' && <IncomeModal onClose={() => setModal(null)} onSaved={reload} />}
      {editExpense && (
        <ExpenseModal expense={editExpense} onClose={() => setEditExpense(null)} onSaved={reload} />
      )}
      {editIncome && (
        <IncomeModal income={editIncome} onClose={() => setEditIncome(null)} onSaved={reload} />
      )}
      {showImport && (
        <ImportModal categories={categories}
                     onClose={() => setShowImport(false)} onImported={reload} />
      )}
      {showOfx && (
        <OfxImportModal categories={categories}
                        onClose={() => setShowOfx(false)} onImported={reload} />
      )}
      {confirmDelete && (
        <ConfirmModal
          message={`Quer mesmo excluir "${confirmDelete.label}"?`}
          onClose={() => setConfirmDelete(null)}
          onConfirm={async () => {
            try {
              if (confirmDelete.kind === 'expense') await api.deleteExpense(confirmDelete.id)
              else await api.deleteIncome(confirmDelete.id)
              toast.success(confirmDelete.kind === 'expense'
                ? 'Gasto excluído' : 'Renda excluída')
              reload()
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Erro ao excluir')
            }
          }}
        />
      )}
    </>
  )
}
