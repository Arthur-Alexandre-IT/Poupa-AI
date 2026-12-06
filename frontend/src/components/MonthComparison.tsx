/** Comparativo mês a mês: gastos por categoria do mês selecionado vs. o mês
 *  anterior, com setas de variação (↑ vermelho = gastou mais; ↓ verde = menos). */
import { useEffect, useState } from 'react'
import { api, brl, MONTHS, MonthSummary } from '../lib/api'
import { downloadCsv } from '../lib/csv'

interface Row {
  key: string
  label: string
  prev: number
  curr: number
}

function buildRows(prev: MonthSummary, curr: MonthSummary): Row[] {
  const map = new Map<string, Row>()
  for (const c of prev.by_category) {
    map.set(c.category, { key: c.category, label: `${c.icon} ${c.category}`, prev: c.total, curr: 0 })
  }
  for (const c of curr.by_category) {
    const row = map.get(c.category)
    if (row) row.curr = c.total
    else map.set(c.category, { key: c.category, label: `${c.icon} ${c.category}`, prev: 0, curr: c.total })
  }
  return [...map.values()].sort((a, b) => b.curr - a.curr)
}

function Variation({ prev, curr, invert = false }: { prev: number; curr: number; invert?: boolean }) {
  if (prev === 0 && curr === 0) return <span style={{ color: 'var(--text-muted)' }}>—</span>
  if (prev === 0) return <span className="badge badge-neutral">novo</span>
  const pct = ((curr - prev) / prev) * 100
  if (Math.abs(pct) < 0.5) return <span style={{ color: 'var(--text-muted)' }}>=</span>
  const up = pct > 0
  // Para gastos, subir é ruim (vermelho); para renda/saldo (invert), subir é bom
  const bad = invert ? !up : up
  return (
    <span style={{ color: bad ? 'var(--critical)' : 'var(--good)', fontWeight: 600,
                   fontVariantNumeric: 'tabular-nums' }}>
      {up ? '↑' : '↓'} {Math.abs(pct).toFixed(0)}%
    </span>
  )
}

export default function MonthComparison({ year, month }: { year: number; month: number }) {
  const [curr, setCurr] = useState<MonthSummary | null>(null)
  const [prev, setPrev] = useState<MonthSummary | null>(null)

  const prevYear = month === 1 ? year - 1 : year
  const prevMonth = month === 1 ? 12 : month - 1

  useEffect(() => {
    api.summary(year, month).then(setCurr).catch(console.error)
    api.summary(prevYear, prevMonth).then(setPrev).catch(console.error)
  }, [year, month])

  if (!curr || !prev) return null
  const rows = buildRows(prev, curr)
  const prevLabel = `${MONTHS[prevMonth - 1]}/${prevYear}`
  const currLabel = `${MONTHS[month - 1]}/${year}`

  function exportCsv() {
    downloadCsv(`comparativo-${currLabel.replace('/', '-')}.csv`, [
      ['Categoria', prevLabel, currLabel, 'Variação %'],
      ...rows.map((r) => [
        r.key,
        r.prev.toFixed(2).replace('.', ','),
        r.curr.toFixed(2).replace('.', ','),
        r.prev > 0 ? (((r.curr - r.prev) / r.prev) * 100).toFixed(1).replace('.', ',') : '',
      ]),
    ])
  }

  return (
    <div className="card full-width">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ flex: 1 }}>
          <h3>Comparativo — {prevLabel} vs. {currLabel}</h3>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Variação dos gastos por categoria em relação ao mês anterior
          </p>
        </div>
        <button className="btn btn-sm" onClick={exportCsv}>⬇ CSV</button>
      </div>

      {rows.length === 0 ? (
        <div className="empty-state">Sem gastos nos dois meses para comparar</div>
      ) : (
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="table">
            <thead>
              <tr>
                <th>Categoria</th>
                <th className="num">{prevLabel}</th>
                <th className="num">{currLabel}</th>
                <th className="num">Variação</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.label}</td>
                  <td className="num">{r.prev > 0 ? brl(r.prev) : '—'}</td>
                  <td className="num">{r.curr > 0 ? brl(r.curr) : '—'}</td>
                  <td className="num"><Variation prev={r.prev} curr={r.curr} /></td>
                </tr>
              ))}
              <tr style={{ fontWeight: 700 }}>
                <td>Total de gastos</td>
                <td className="num">{brl(prev.total_expenses)}</td>
                <td className="num">{brl(curr.total_expenses)}</td>
                <td className="num">
                  <Variation prev={prev.total_expenses} curr={curr.total_expenses} />
                </td>
              </tr>
              <tr>
                <td>Renda</td>
                <td className="num">{brl(prev.total_income)}</td>
                <td className="num">{brl(curr.total_income)}</td>
                <td className="num">
                  <Variation prev={prev.total_income} curr={curr.total_income} invert />
                </td>
              </tr>
              <tr>
                <td>Saldo</td>
                <td className="num">{brl(prev.balance)}</td>
                <td className="num">{brl(curr.balance)}</td>
                <td className="num">
                  <Variation prev={prev.balance} curr={curr.balance} invert />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
