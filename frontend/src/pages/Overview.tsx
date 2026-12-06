/** Página inicial: resumo do mês, ações rápidas, teto de gastos,
 *  próximos vencimentos e últimos lançamentos. */
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  api, brl, BillInstance, Category, Expense, Income, MonthSummary,
} from '../lib/api'
import { useAuth } from '../context/AuthContext'
import ExpenseModal from '../components/ExpenseModal'
import IncomeModal from '../components/IncomeModal'
import VaultModal from '../components/VaultModal'
import BudgetsCard from '../components/BudgetsCard'
import InvoicesCard from '../components/InvoicesCard'
import { StatsSkeleton } from '../components/Loading'
import { useToast } from '../context/ToastContext'

export default function Overview() {
  const { user } = useAuth()
  const now = new Date()
  const year = now.getFullYear()
  const month = now.getMonth() + 1

  const [summary, setSummary] = useState<MonthSummary | null>(null)
  const [bills, setBills] = useState<BillInstance[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [incomes, setIncomes] = useState<Income[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [modal, setModal] = useState<'expense' | 'income' | 'vault' | null>(null)
  const [vaultKind, setVaultKind] = useState<'deposito' | 'saque'>('deposito')
  const [refreshKey, setRefreshKey] = useState(0)
  const [loading, setLoading] = useState(true)
  const toast = useToast()

  const reload = () => {
    Promise.all([
      api.summary(year, month).then(setSummary),
      api.bills(year, month).then(setBills),
      api.expenses(year, month).then(setExpenses),
      api.incomes(year, month).then(setIncomes),
    ])
      .catch((err) => toast.error(
        err instanceof Error ? err.message : 'Não consegui carregar o resumo'))
      .finally(() => setLoading(false))
    setRefreshKey((k) => k + 1)
  }

  useEffect(reload, [])
  useEffect(() => { api.categories().then(setCategories).catch(console.error) }, [])

  const catById = useMemo(
    () => Object.fromEntries(categories.map((c) => [c.id, c])),
    [categories],
  )

  // Últimos lançamentos: gastos + rendas mesclados por data
  const recent = useMemo(() => {
    const g = expenses.map((e) => ({
      id: e.id, kind: 'gasto' as const, date: e.date, amount: e.amount,
      title: e.description || catById[e.category_id]?.name || 'Gasto',
      icon: catById[e.category_id]?.icon ?? '💸',
    }))
    const r = incomes.map((i) => ({
      id: i.id, kind: 'renda' as const, date: i.date, amount: i.amount,
      title: i.description || (i.type === 'fixa' ? 'Salário' : 'Renda extra'),
      icon: '💰',
    }))
    return [...g, ...r].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6)
  }, [expenses, incomes, catById])

  const today = now.toISOString().slice(0, 10)
  const upcoming = bills.filter((b) => !b.paid).slice(0, 5)

  const capUsed = summary?.cap_used_percent ?? 0
  const capClass = capUsed >= 100 ? 'over' : capUsed >= 90 ? 'warn' : ''

  const greeting = now.getHours() < 12 ? 'Bom dia' : now.getHours() < 18 ? 'Boa tarde' : 'Boa noite'
  const monthLabel = now.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })

  return (
    <>
      <div className="page-header">
        <div style={{ flex: 1, minWidth: 200 }}>
          <h1>{greeting}, {user?.name?.split(' ')[0]} 👋</h1>
          <div className="subtitle" style={{ textTransform: 'capitalize' }}>{monthLabel}</div>
        </div>
        <button className="btn btn-primary" onClick={() => setModal('expense')}>+ Gasto</button>
        <button className="btn" onClick={() => setModal('income')}>+ Renda</button>
        <button className="btn"
                onClick={() => { setVaultKind('deposito'); setModal('vault') }}>
          🔒 Guardar
        </button>
        <button className="btn"
                title="Registrar uso da reserva"
                onClick={() => { setVaultKind('saque'); setModal('vault') }}>
          🏦 Tirar
        </button>
      </div>

      {loading && !summary && <StatsSkeleton count={4} />}

      {summary && (
        <div className="grid" style={{ gap: 16 }}>
          {/* Teto de gastos em destaque */}
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
              <h3 style={{ flex: 1 }}>Teto de gastos do mês</h3>
              {capUsed >= 100 ? <span className="badge badge-critical">🚨 Teto atingido</span>
                : capUsed >= 90 ? <span className="badge badge-warning">⚠️ Faltam menos de 10%</span>
                : <span className="badge badge-good">✅ Dentro do limite</span>}
            </div>
            <p className="subtitle">
              Meta: guardar {summary.goal_percent}% da renda → limite de gastos ={' '}
              {100 - summary.goal_percent}% ({brl(summary.spending_cap)})
            </p>
            <div className={`progress ${capClass}`}>
              <div style={{ width: `${Math.min(capUsed, 100)}%` }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8,
                          fontSize: 12.5, color: 'var(--text-muted)' }}>
              <span>{brl(summary.total_expenses)} gastos ({capUsed.toFixed(0)}%)</span>
              <span>Disponível: {brl(Math.max(summary.spending_cap - summary.total_expenses, 0))}</span>
            </div>
          </div>

          {/* Indicadores */}
          <div className="grid grid-stats">
            <div className="card">
              <div className="stat-label">Renda do mês</div>
              <div className="stat-value">{brl(summary.total_income)}</div>
            </div>
            <div className="card">
              <div className="stat-label">Gastos do mês</div>
              <div className="stat-value">{brl(summary.total_expenses)}</div>
            </div>
            <div className="card">
              <div className="stat-label">Saldo</div>
              <div className="stat-value"
                   style={{ color: summary.balance >= 0 ? 'var(--good)' : 'var(--critical)' }}>
                {brl(summary.balance)}
              </div>
            </div>
            <div className="card">
              <div className="stat-label">Guardado no cofre</div>
              <div className="stat-value">{brl(summary.total_saved)}</div>
              <div className="stat-delta" style={{ color: summary.goal_reached ? 'var(--good)' : 'var(--warning)' }}>
                {summary.goal_reached ? '✅ Meta atingida' : `Meta: ${brl(summary.goal_amount)}`}
              </div>
            </div>
            <div className="card">
              <div className="stat-label">🛡️ Custo de sobrevivência</div>
              <div className="stat-value">{brl(summary.survival_total)}</div>
              <div className="stat-delta" style={{ color: 'var(--text-muted)' }}>
                Gastos e contas essenciais — o que não dá para cortar
              </div>
            </div>
          </div>

          <BudgetsCard year={year} month={month} refreshKey={refreshKey} />

          {/* Duas colunas: vencimentos + últimos lançamentos */}
          <div className="grid grid-2">
            <div className="card">
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <h3 style={{ flex: 1 }}>📌 Próximos vencimentos</h3>
                <Link to="/contas" className="btn btn-ghost btn-sm">Ver todas</Link>
              </div>
              <p className="subtitle">O bot do Telegram avisa no dia e na véspera</p>
              {upcoming.length === 0 ? (
                <div className="empty-state">Nenhuma conta pendente neste mês 🎉</div>
              ) : upcoming.map((b) => {
                const overdue = b.due < today
                const dueToday = b.due === today
                return (
                  <div key={b.id} className="item-row">
                    <div className="item-icon">{overdue ? '🔴' : dueToday ? '⏰' : '🟡'}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="item-title">{b.name}{b.recurring ? ' 🔁' : ''}</div>
                      <div className="item-sub">
                        {overdue ? 'Venceu em ' : dueToday ? 'Vence hoje — ' : 'Vence em '}
                        {new Date(b.due + 'T00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}
                      </div>
                    </div>
                    <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{brl(b.amount)}</strong>
                    <button className="btn btn-sm" onClick={async () => { await api.payBill(b.id); reload() }}>
                      Pagar
                    </button>
                  </div>
                )
              })}
            </div>

            <div className="card">
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <h3 style={{ flex: 1 }}>🕐 Últimos lançamentos</h3>
                <Link to="/lancamentos" className="btn btn-ghost btn-sm">Ver todos</Link>
              </div>
              <p className="subtitle">Gastos e rendas mais recentes do mês</p>
              {recent.length === 0 ? (
                <div className="empty-state">
                  Nada lançado ainda — use “+ Gasto” acima ou o bot do Telegram
                </div>
              ) : recent.map((t) => (
                <div key={t.kind + t.id} className="item-row">
                  <div className="item-icon">{t.icon}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="item-title">{t.title}</div>
                    <div className="item-sub">
                      {new Date(t.date + 'T00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}
                    </div>
                  </div>
                  <strong style={{
                    fontVariantNumeric: 'tabular-nums',
                    color: t.kind === 'renda' ? 'var(--good)' : 'var(--text-primary)',
                  }}>
                    {t.kind === 'renda' ? '+' : '−'} {brl(t.amount)}
                  </strong>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <InvoicesCard year={year} month={month} refreshKey={refreshKey} />

      {modal === 'expense' && <ExpenseModal onClose={() => setModal(null)} onSaved={reload} />}
      {modal === 'income' && <IncomeModal onClose={() => setModal(null)} onSaved={reload} />}
      {modal === 'vault' && (
        <VaultModal onClose={() => setModal(null)} onSaved={reload}
                    initialKind={vaultKind} suggested={summary?.goal_amount} />
      )}
    </>
  )
}
