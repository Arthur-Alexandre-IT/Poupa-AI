/** Relatório anual: renda × gastos mês a mês (janeiro a dezembro),
 *  com gráfico de barras agrupadas, tabela e exportação CSV.
 *  Cores fixas por entidade: Gastos = series-1, Renda = series-2
 *  (mesma identidade do donut Gastos vs. Renda). */
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer,
} from 'recharts'
import { brl, MONTHS, SavingsPoint } from '../lib/api'
import { downloadCsv } from '../lib/csv'
import { theme } from '../lib/theme'

export default function AnnualReport({ points, year }: { points: SavingsPoint[]; year: number }) {
  const t = theme()
  const data = points.map((p) => ({
    month: MONTHS[p.month - 1],
    Renda: p.income,
    Gastos: p.expenses,
    saldo: p.balance,
  }))

  const totals = points.reduce(
    (acc, p) => ({
      income: acc.income + p.income,
      expenses: acc.expenses + p.expenses,
      balance: acc.balance + p.balance,
    }),
    { income: 0, expenses: 0, balance: 0 },
  )

  function exportCsv() {
    downloadCsv(`relatorio-anual-${year}.csv`, [
      ['Mês', 'Renda', 'Gastos', 'Saldo'],
      ...points.map((p) => [
        MONTHS[p.month - 1],
        p.income.toFixed(2).replace('.', ','),
        p.expenses.toFixed(2).replace('.', ','),
        p.balance.toFixed(2).replace('.', ','),
      ]),
      ['TOTAL',
       totals.income.toFixed(2).replace('.', ','),
       totals.expenses.toFixed(2).replace('.', ','),
       totals.balance.toFixed(2).replace('.', ',')],
    ])
  }

  return (
    <div className="card full-width">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ flex: 1 }}>
          <h3>Renda × Gastos por mês — {year}</h3>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Janeiro a dezembro, com totais do ano
          </p>
        </div>
        <button className="btn btn-sm" onClick={exportCsv}>⬇ CSV</button>
      </div>

      <div style={{ height: 300, marginTop: 14 }}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
            <CartesianGrid vertical={false} stroke={t.grid} />
            <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: t.grid }}
                   tick={{ fill: t.textMuted, fontSize: 12 }} />
            <YAxis tickLine={false} axisLine={false}
                   tick={{ fill: t.textMuted, fontSize: 12 }}
                   tickFormatter={(v: number) =>
                     v >= 1000 ? `${(v / 1000).toLocaleString('pt-BR')}k` : String(v)} />
            <Tooltip formatter={(v: number) => brl(v)} cursor={{ fill: t.grid, opacity: 0.4 }}
                     contentStyle={{ background: t.surface, border: '1px solid var(--border)',
                                     borderRadius: 8, color: t.textPrimary }} />
            <Legend wrapperStyle={{ fontSize: 13 }} />
            <Bar dataKey="Renda" fill={t.series[1]} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Bar dataKey="Gastos" fill={t.series[0]} radius={[4, 4, 0, 0]} maxBarSize={22} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="table-wrap" style={{ marginTop: 8 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Mês</th>
              <th className="num">Renda</th>
              <th className="num">Gastos</th>
              <th className="num">Saldo</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.month}>
                <td>{MONTHS[p.month - 1]}</td>
                <td className="num">{p.income > 0 ? brl(p.income) : '—'}</td>
                <td className="num">{p.expenses > 0 ? brl(p.expenses) : '—'}</td>
                <td className="num"
                    style={{ color: p.balance > 0 ? 'var(--good)'
                                   : p.balance < 0 ? 'var(--critical)' : undefined }}>
                  {p.income || p.expenses ? brl(p.balance) : '—'}
                </td>
              </tr>
            ))}
            <tr style={{ fontWeight: 700 }}>
              <td>TOTAL {year}</td>
              <td className="num">{brl(totals.income)}</td>
              <td className="num">{brl(totals.expenses)}</td>
              <td className="num"
                  style={{ color: totals.balance >= 0 ? 'var(--good)' : 'var(--critical)' }}>
                {brl(totals.balance)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}
