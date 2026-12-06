/** Planejador de Compras: o que pretendo comprar no futuro, quanto custa,
 *  quando, em quantas parcelas — e o que isso faz com a renda, o custo de
 *  sobrevivência e o cofre. */
import { useEffect, useMemo, useState } from 'react'
import {
  api, brl, Category, MONTHS, Priority, PurchaseImpact, PurchasePlan, PlanStatus,
} from '../lib/api'
import PurchasePlanModal from '../components/PurchasePlanModal'
import ImpactTimeline from '../components/ImpactTimeline'
import ConfirmModal from '../components/ConfirmModal'
import { PriorityBadge, VerdictBadge } from '../components/badges'
import { downloadCsv } from '../lib/csv'
import { TableSkeleton } from '../components/Loading'
import { useToast } from '../context/ToastContext'

const PRIORITY_ORDER: Record<string, number> = { alta: 0, media: 1, baixa: 2 }
type SortBy = 'data' | 'preco' | 'prioridade' | 'nome' | 'categoria'

export default function PurchasePlans() {
  const [plans, setPlans] = useState<PurchasePlan[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [impact, setImpact] = useState<PurchaseImpact | null>(null)
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState<PurchasePlan | null>(null)
  const [confirming, setConfirming] = useState<PurchasePlan | null>(null)
  const [loading, setLoading] = useState(true)
  const toast = useToast()

  // Filtros e ordenação
  const [search, setSearch] = useState('')
  const [filterStatus, setFilterStatus] = useState<PlanStatus | ''>('planejada')
  const [filterPriority, setFilterPriority] = useState<'' | Priority>('')
  const [filterCategory, setFilterCategory] = useState<number | '' | 'sem'>('')
  const [minPrice, setMinPrice] = useState('')
  const [maxPrice, setMaxPrice] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [sortBy, setSortBy] = useState<SortBy>('data')

  function reload() {
    Promise.all([
      api.purchasePlans().then(setPlans),
      api.purchaseImpact().then(setImpact),
    ])
      .catch((err) => toast.error(
        err instanceof Error ? err.message : 'Não consegui carregar a lista'))
      .finally(() => setLoading(false))
  }
  useEffect(reload, [])
  useEffect(() => { api.categories().then(setCategories).catch(console.error) }, [])

  const catById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])), [categories],
  )
  const catLabel = (id: number | null) => {
    const c = id === null ? undefined : catById.get(id)
    return c ? `${c.icon} ${c.name}` : '🔧 Outros'
  }
  const verdictOf = (id: string) => impact?.plans.find((p) => p.plan_id === id)

  const q = search.trim().toLowerCase()
  const filtersActive = Boolean(
    q || filterPriority || filterCategory !== '' || minPrice || maxPrice
    || fromDate || toDate || filterStatus !== 'planejada',
  )

  const visible = plans
    .filter((p) => (filterStatus === '' ? true : p.status === filterStatus))
    .filter((p) => !q || p.name.toLowerCase().includes(q)
      || (p.notes ?? '').toLowerCase().includes(q))
    .filter((p) => filterPriority === '' || p.priority === filterPriority)
    .filter((p) => {
      if (filterCategory === '') return true
      if (filterCategory === 'sem') return p.category_id === null
      return p.category_id === filterCategory
    })
    .filter((p) => !minPrice || p.amount >= Number(minPrice.replace(',', '.')))
    .filter((p) => !maxPrice || p.amount <= Number(maxPrice.replace(',', '.')))
    .filter((p) => !fromDate || p.target_date >= fromDate)
    .filter((p) => !toDate || p.target_date <= toDate)
    .sort((a, b) => {
      if (sortBy === 'preco') return b.amount - a.amount
      if (sortBy === 'nome') return a.name.localeCompare(b.name, 'pt-BR')
      if (sortBy === 'categoria') {
        return catLabel(a.category_id).localeCompare(catLabel(b.category_id), 'pt-BR')
          || a.target_date.localeCompare(b.target_date)
      }
      if (sortBy === 'prioridade') {
        return (PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])
          || a.target_date.localeCompare(b.target_date)
      }
      return a.target_date.localeCompare(b.target_date)
    })

  // Indicadores de custo — a lista inteira e o recorte visível nos filtros
  const planned = plans.filter((p) => p.status === 'planejada')
  const listTotal = planned.reduce((s, p) => s + p.amount, 0)
  const visibleTotal = visible.reduce((s, p) => s + p.amount, 0)
  const baseline = impact?.baseline_income ?? 0
  const incomeWeight = baseline > 0 ? listTotal / baseline : 0
  const nextBuy = [...planned].sort((a, b) => a.target_date.localeCompare(b.target_date))[0]

  // Total por categoria, para o resumo do custo da lista
  const byCategory = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of planned) {
      const label = catLabel(p.category_id)
      map.set(label, (map.get(label) ?? 0) + p.amount)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [planned, categories])

  function clearFilters() {
    setSearch(''); setFilterPriority(''); setFilterCategory('')
    setMinPrice(''); setMaxPrice(''); setFromDate(''); setToDate('')
    setFilterStatus('planejada')
  }

  const fmtDate = (iso: string) => new Date(iso + 'T00:00').toLocaleDateString('pt-BR')

  return (
    <>
      <div className="page-header">
        <div style={{ flex: 1, minWidth: 200 }}>
          <h1>Planejador de Compras</h1>
          <div className="subtitle">
            O que você quer comprar, quanto custa e se cabe no orçamento
          </div>
        </div>
        <button className="btn"
                onClick={() => downloadCsv('planejador-de-compras.csv', [
                  ['Item', 'Categoria', 'Preço', 'Quando', 'Parcelas',
                   'Valor da parcela', 'Prioridade', 'Usa cofre', 'Situação',
                   'Veredito', 'Observações'],
                  ...visible.map((p) => [
                    p.name,
                    catLabel(p.category_id),
                    p.amount.toFixed(2).replace('.', ','),
                    fmtDate(p.target_date),
                    String(p.installments),
                    (p.amount / p.installments).toFixed(2).replace('.', ','),
                    p.priority,
                    p.use_vault ? 'sim' : 'não',
                    p.status,
                    verdictOf(p.id)?.verdict ?? '',
                    p.notes ?? '',
                  ]),
                  ['TOTAL', '', visibleTotal.toFixed(2).replace('.', ','),
                   '', '', '', '', '', '', '', ''],
                ])}>
          ⬇ CSV
        </button>
        <button className="btn btn-primary"
                onClick={() => { setEditing(null); setShowModal(true) }}>
          + Nova compra
        </button>
      </div>

      {/* Custo total da lista e o peso disso no orçamento */}
      <div className="grid grid-stats" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="stat-label">🛒 Custo total da lista</div>
          <div className="stat-value">{brl(listTotal)}</div>
          <div className="stat-delta" style={{ color: 'var(--text-muted)' }}>
            {planned.length} {planned.length === 1 ? 'item planejado' : 'itens planejados'}
          </div>
        </div>
        <div className="card">
          <div className="stat-label">🔎 Total nos filtros</div>
          <div className="stat-value">{brl(visibleTotal)}</div>
          <div className="stat-delta" style={{ color: 'var(--text-muted)' }}>
            {visible.length} de {plans.length} {plans.length === 1 ? 'item' : 'itens'}
          </div>
        </div>
        <div className="card">
          <div className="stat-label">⚖️ Peso na renda</div>
          <div className="stat-value">
            {incomeWeight > 0 ? `${incomeWeight.toFixed(1)}×` : '—'}
          </div>
          <div className="stat-delta" style={{ color: 'var(--text-muted)' }}>
            {incomeWeight > 0
              ? `a lista equivale a ${incomeWeight.toFixed(1)} meses de renda`
              : 'sem renda lançada para comparar'}
          </div>
        </div>
        <div className="card">
          <div className="stat-label">🏦 Cofre hoje</div>
          <div className="stat-value">{brl(impact?.vault_balance ?? 0)}</div>
          <div className="stat-delta" style={{ color: 'var(--text-muted)' }}>
            {nextBuy
              ? `próxima: ${nextBuy.name} em ${fmtDate(nextBuy.target_date)}`
              : 'nenhuma compra agendada'}
          </div>
        </div>
      </div>

      {impact && impact.months.length > 0 && <ImpactTimeline impact={impact} />}

      {byCategory.length > 1 && (
        <div className="card">
          <h3>🗂️ Custo da lista por categoria</h3>
          <p className="subtitle">Onde o dinheiro planejado está concentrado</p>
          {byCategory.map(([label, total]) => (
            <div key={label} style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', fontSize: 13, marginBottom: 4 }}>
                <span style={{ flex: 1 }}>{label}</span>
                <strong>{brl(total)}</strong>
                <span style={{ color: 'var(--text-muted)', marginLeft: 8, minWidth: 44,
                               textAlign: 'right' }}>
                  {listTotal > 0 ? `${((total / listTotal) * 100).toFixed(0)}%` : '—'}
                </span>
              </div>
              <div className="progress">
                <div style={{ width: `${listTotal > 0 ? (total / listTotal) * 100 : 0}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        {/* Filtros: nome, categoria, prioridade, faixa de preço, período e ordem */}
        <div className="filter-bar">
          <input type="search" placeholder="🔎 Pesquisar por nome ou observação…"
                 value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={filterCategory === '' ? '' : String(filterCategory)}
                  aria-label="Categoria"
                  onChange={(e) => {
                    const v = e.target.value
                    setFilterCategory(v === '' ? '' : v === 'sem' ? 'sem' : Number(v))
                  }}>
            <option value="">Categoria: todas</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
            ))}
            <option value="sem">🔧 Outros (sem categoria)</option>
          </select>
          <select value={filterPriority} aria-label="Prioridade"
                  onChange={(e) => setFilterPriority(e.target.value as typeof filterPriority)}>
            <option value="">Prioridade: todas</option>
            <option value="alta">▲ Alta</option>
            <option value="media">– Média</option>
            <option value="baixa">▽ Baixa</option>
          </select>
          <select value={filterStatus} aria-label="Situação"
                  onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}>
            <option value="planejada">🛒 Planejadas</option>
            <option value="comprada">✅ Compradas</option>
            <option value="descartada">🚫 Descartadas</option>
            <option value="">Todas as situações</option>
          </select>
          <select value={sortBy} aria-label="Ordenar"
                  onChange={(e) => setSortBy(e.target.value as SortBy)}>
            <option value="data">Ordenar: data desejada</option>
            <option value="preco">Ordenar: maior preço</option>
            <option value="prioridade">Ordenar: prioridade</option>
            <option value="categoria">Ordenar: categoria</option>
            <option value="nome">Ordenar: nome (A–Z)</option>
          </select>
        </div>
        <div className="filter-bar" style={{ marginTop: -4 }}>
          <label className="range-label">
            Preço de
            <input type="number" min="0" step="0.01" placeholder="0" value={minPrice}
                   onChange={(e) => setMinPrice(e.target.value)} />
            até
            <input type="number" min="0" step="0.01" placeholder="∞" value={maxPrice}
                   onChange={(e) => setMaxPrice(e.target.value)} />
          </label>
          <label className="range-label">
            Comprar entre
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            e
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </label>
          {filtersActive && (
            <button className="btn btn-ghost btn-sm" onClick={clearFilters}>
              ✕ Limpar filtros
            </button>
          )}
        </div>

        {loading && plans.length === 0 ? (
          <TableSkeleton rows={4} />
        ) : plans.length === 0 ? (
          <div className="empty-state">
            Nada na lista ainda.<br />
            Cadastre o que você quer comprar e veja se cabe no orçamento.
          </div>
        ) : visible.length === 0 ? (
          <div className="empty-state">Nenhuma compra corresponde aos filtros</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Item</th><th>Categoria</th><th>Quando</th><th>Parcelas</th>
                  <th>Prioridade</th><th>Cabe?</th>
                  <th className="num">Preço</th><th />
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => {
                  const v = verdictOf(p.id)
                  return (
                    <tr key={p.id}>
                      <td style={{ fontWeight: 600 }}>
                        {p.name}
                        {p.use_vault && <span title="Pretende usar o cofre"> 🏦</span>}
                        {p.notes && (
                          <div style={{ fontSize: 11.5, fontWeight: 500,
                                        color: 'var(--text-muted)' }}>
                            {p.notes}
                          </div>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{catLabel(p.category_id)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {fmtDate(p.target_date)}
                        {v && v.months_until > 0 && (
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            em {v.months_until} {v.months_until === 1 ? 'mês' : 'meses'}
                          </div>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {p.installments === 1
                          ? 'à vista'
                          : `${p.installments}× ${brl(p.amount / p.installments)}`}
                      </td>
                      <td><PriorityBadge priority={p.priority} /></td>
                      <td>
                        {p.status !== 'planejada'
                          ? <span style={{ color: 'var(--text-muted)' }}>—</span>
                          : v
                            ? <>
                                <VerdictBadge verdict={v.verdict} />
                                {v.suggested_month && (
                                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)',
                                                marginTop: 2 }}>
                                    caberia em {MONTHS[Number(v.suggested_month.slice(5, 7)) - 1]}
                                    /{v.suggested_month.slice(0, 4)}
                                  </div>
                                )}
                                {p.installments === 1 && v.months_until > 0 && (
                                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                    guardar {brl(v.monthly_saving)}/mês
                                  </div>
                                )}
                              </>
                            : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                      </td>
                      <td className="num">{brl(p.amount)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {p.status === 'planejada' && (
                          <>
                            <button className="btn btn-sm"
                                    title="Comprei — lança o gasto (parcelado, se for o caso)"
                                    onClick={async () => {
                                      try {
                                        const r = await api.buyPurchasePlan(p.id)
                                        toast.success(
                                          r.vault_withdrawn > 0
                                            ? `${p.name}: ${r.created} lançamento(s) e `
                                              + `${brl(r.vault_withdrawn)} tirados do cofre`
                                            : `${p.name}: ${r.created} lançamento(s) criado(s)`,
                                        )
                                        reload()
                                      } catch (err) {
                                        toast.error(err instanceof Error
                                          ? err.message : 'Erro ao registrar a compra')
                                      }
                                    }}>
                              ✔ Comprei
                            </button>{' '}
                            <button className="btn btn-sm" title="Descartar (fica no histórico)"
                                    onClick={async () => {
                                      await api.updatePurchasePlan(p.id, { status: 'descartada' })
                                      toast.info(`"${p.name}" foi para os descartados`)
                                      reload()
                                    }}>
                              🚫
                            </button>{' '}
                          </>
                        )}
                        {p.status === 'descartada' && (
                          <>
                            <button className="btn btn-sm" title="Voltar para a lista"
                                    onClick={async () => {
                                      await api.updatePurchasePlan(p.id, { status: 'planejada' })
                                      reload()
                                    }}>
                              ↩ Retomar
                            </button>{' '}
                          </>
                        )}
                        <button className="btn btn-sm" title="Editar"
                                onClick={() => { setEditing(p); setShowModal(true) }}>
                          ✏️
                        </button>{' '}
                        <button className="btn btn-danger btn-sm"
                                onClick={() => setConfirming(p)}>
                          Excluir
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={6} style={{ fontWeight: 600 }}>
                    Total {filtersActive ? 'nos filtros' : 'da lista'}
                  </td>
                  <td className="num">{brl(visibleTotal)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {showModal && (
        <PurchasePlanModal plan={editing} categories={categories}
                           onClose={() => setShowModal(false)} onSaved={reload} />
      )}

      {confirming && (
        <ConfirmModal
          message={`Quer mesmo excluir "${confirming.name}" (${brl(confirming.amount)}) da lista?`}
          onClose={() => setConfirming(null)}
          onConfirm={async () => {
            await api.deletePurchasePlan(confirming.id)
            toast.success(`"${confirming.name}" removido da lista`)
            reload()
          }}
        />
      )}
    </>
  )
}
