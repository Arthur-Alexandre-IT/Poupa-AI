/** Barras + linha — evolução do dinheiro guardado ao longo dos meses.
 *  Barras: guardado no mês | Linha: acumulado no cofre. Mesma unidade (R$),
 *  um único eixo Y — nunca eixo duplo.
 */
import {
  ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, ResponsiveContainer,
} from 'recharts'
import { SavingsPoint, brl, MONTHS } from '../lib/api'
import { theme } from '../lib/theme'

export default function SavingsEvolution({ points }: { points: SavingsPoint[] }) {
  const t = theme()
  const data = points.map((p) => ({
    month: MONTHS[p.month - 1],
    'Guardado no mês': p.saved_in_month,
    'Acumulado no cofre': p.accumulated,
  }))

  return (
    <div className="card full-width">
      <h3>Evolução da Poupança</h3>
      <p className="subtitle">Quanto foi guardado em cada mês e o acumulado no cofre</p>

      <div style={{ height: 300 }}>
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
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
            <Legend wrapperStyle={{ fontSize: 13, color: t.textSecondary }} />
            <Bar dataKey="Guardado no mês" fill={t.series[0]}
                 radius={[4, 4, 0, 0]} maxBarSize={28} />
            <Line dataKey="Acumulado no cofre" stroke={t.series[4]} strokeWidth={2}
                  dot={{ r: 3, fill: t.series[4], stroke: t.surface, strokeWidth: 2 }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
