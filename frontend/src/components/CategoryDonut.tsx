/** Donut 2 — Porcentagem de gastos por categoria. */
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts'
import { MonthSummary, brl } from '../lib/api'
import { theme } from '../lib/theme'

/**
 * A cor segue a entidade (categoria), nunca a posição no ranking do mês —
 * assim "Moradia" tem sempre a mesma cor, mês após mês.
 * Slots 1–8 fixos; categorias além disso caem no agregado "Outros".
 */
const CATEGORY_SLOT: Record<string, number> = {
  Moradia: 0, Transporte: 1, Alimentação: 2, Trabalho: 3,
  Saúde: 4, Financeiro: 5, Assinaturas: 6, Lazer: 7,
}

export default function CategoryDonut({ summary }: { summary: MonthSummary }) {
  const t = theme()
  const total = summary.total_expenses

  // Categorias sem slot próprio (Educação, Beleza, Pet, ...) agregam em "Outros"
  let otherTotal = 0
  const slotted: { name: string; icon: string; value: number; color: string }[] = []
  for (const c of summary.by_category) {
    const slot = CATEGORY_SLOT[c.category]
    if (slot === undefined) {
      otherTotal += c.total
    } else {
      slotted.push({ name: c.category, icon: c.icon, value: c.total, color: t.series[slot] })
    }
  }
  if (otherTotal > 0) {
    slotted.push({ name: 'Outros', icon: '🔧', value: otherTotal, color: t.textMuted })
  }

  return (
    <div className="card">
      <h3>Gastos por Categoria</h3>
      <p className="subtitle">Distribuição percentual do total gasto no mês</p>

      {slotted.length === 0 ? (
        <p style={{ color: 'var(--text-secondary)' }}>Nenhum gasto lançado neste mês.</p>
      ) : (
        <>
          <div style={{ height: 240 }}>
            <ResponsiveContainer>
              <PieChart>
                <Pie data={slotted} dataKey="value" nameKey="name"
                     innerRadius="62%" outerRadius="85%"
                     paddingAngle={2} strokeWidth={2} stroke={t.surface}>
                  {slotted.map((d) => <Cell key={d.name} fill={d.color} />)}
                </Pie>
                {/* itemStyle é obrigatório: o recharts pinta cada item do tooltip
                    com `entry.color || '#000'` inline, e no Pie não há entry.color —
                    sem isso o texto fica preto e some no tema escuro. */}
                <Tooltip
                  formatter={(v: number, name: string) =>
                    [`${brl(v)} (${((v / total) * 100).toFixed(1)}%)`, name]}
                  contentStyle={{ background: t.surface, border: '1px solid var(--border)',
                                  borderRadius: 8, color: t.textPrimary }}
                  itemStyle={{ color: t.textPrimary }} />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 16px', fontSize: 13 }}>
            {slotted.map((d) => (
              <span key={d.name} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: d.color, flexShrink: 0 }} />
                <span style={{ color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {d.icon} {d.name}
                </span>
                <strong style={{ marginLeft: 'auto' }}>
                  {((d.value / total) * 100).toFixed(0)}%
                </strong>
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
