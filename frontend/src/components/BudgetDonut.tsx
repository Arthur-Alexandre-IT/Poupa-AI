/** Donut 1 — Proporção de Gastos vs. Renda Restante no mês. */
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts'
import { MonthSummary, brl } from '../lib/api'
import { theme } from '../lib/theme'

export default function BudgetDonut({ summary }: { summary: MonthSummary }) {
  const t = theme()
  const remaining = Math.max(summary.balance, 0)
  const data = [
    { name: 'Gastos', value: summary.total_expenses, color: t.series[0] },
    { name: 'Renda restante', value: remaining, color: t.series[1] },
  ]
  const overBudget = summary.balance < 0

  return (
    <div className="card">
      <h3>Gastos vs. Renda Restante</h3>
      <p className="subtitle">Mês atual — quanto da renda já foi consumido</p>

      <div style={{ position: 'relative', height: 240 }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name"
                 innerRadius="62%" outerRadius="85%"
                 paddingAngle={2} strokeWidth={2} stroke={t.surface}>
              {data.map((d) => <Cell key={d.name} fill={d.color} />)}
            </Pie>
            {/* itemStyle é obrigatório: o recharts pinta cada item do tooltip
                com `entry.color || '#000'` inline, e no Pie não há entry.color —
                sem isso o texto fica preto e some no tema escuro. */}
            <Tooltip formatter={(v: number) => brl(v)}
                     contentStyle={{ background: t.surface, border: '1px solid var(--border)',
                                     borderRadius: 8, color: t.textPrimary }}
                     itemStyle={{ color: t.textPrimary }} />
          </PieChart>
        </ResponsiveContainer>
        {/* Número-herói no centro do donut */}
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center',
                      pointerEvents: 'none', textAlign: 'center' }}>
          <div>
            <div className="stat-value" style={{ color: overBudget ? t.critical : t.textPrimary }}>
              {summary.expense_ratio.toFixed(0)}%
            </div>
            <div className="stat-label">da renda gasto</div>
          </div>
        </div>
      </div>

      {/* Legenda com rótulos diretos — identidade nunca só pela cor */}
      <div style={{ display: 'flex', gap: 20, justifyContent: 'center', fontSize: 13 }}>
        {data.map((d) => (
          <span key={d.name} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 10, height: 10, borderRadius: 3, background: d.color }} />
            <span style={{ color: 'var(--text-secondary)' }}>{d.name}</span>
            <strong>{brl(d.value)}</strong>
          </span>
        ))}
      </div>
    </div>
  )
}
