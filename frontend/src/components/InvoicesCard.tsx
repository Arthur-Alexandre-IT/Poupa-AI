/** Faturas de cartão que vencem no mês.
 *
 * É uma LEITURA sobre os gastos marcados com cartão — não um lançamento novo.
 * Os gastos já contam no mês da compra em todo o resto do app; aqui a pergunta
 * é outra: quanto sai no dia do vencimento.
 */
import { useEffect, useState } from 'react'
import { api, brl, CardInvoice } from '../lib/api'

interface Props {
  year: number
  month: number
  refreshKey?: number
}

export default function InvoicesCard({ year, month, refreshKey }: Props) {
  const [invoices, setInvoices] = useState<CardInvoice[]>([])
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    api.cardInvoices(year, month).then(setInvoices).catch(console.error)
  }, [year, month, refreshKey])

  // Cartão sem gasto no período não vira ruído na tela
  const withSpending = invoices.filter((i) => i.total > 0)
  if (withSpending.length === 0) return null

  const fmt = (iso: string) => new Date(iso + 'T00:00').toLocaleDateString('pt-BR')
  const total = withSpending.reduce((s, i) => s + i.total, 0)
  const today = new Date().toISOString().slice(0, 10)

  return (
    <div className="card full-width">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <h3>💳 Faturas que vencem neste mês</h3>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            O que sai do bolso no vencimento — as compras já contam no mês em
            que foram feitas
          </p>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="stat-label">Total a pagar</div>
          <div style={{ fontSize: 19, fontWeight: 700 }}>{brl(total)}</div>
        </div>
      </div>

      <div style={{ marginTop: 12 }}>
        {withSpending.map((inv) => {
          const isOpen = open === inv.card_id
          const overdue = inv.due < today
          return (
            <div key={inv.card_id} style={{ borderBottom: '1px solid var(--grid)' }}>
              <div className="item-row" style={{ borderBottom: 'none', cursor: 'pointer' }}
                   onClick={() => setOpen(isOpen ? null : inv.card_id)}
                   role="button" tabIndex={0}
                   onKeyDown={(e) => e.key === 'Enter' && setOpen(isOpen ? null : inv.card_id)}>
                <div className="item-icon">💳</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="item-title">
                    {inv.card_name}{' '}
                    <span className={`badge ${overdue ? 'badge-critical' : 'badge-neutral'}`}>
                      vence {fmt(inv.due)}
                    </span>
                  </div>
                  <div className="item-sub">
                    compras de {fmt(inv.period_start)} a {fmt(inv.closing)} ·{' '}
                    {inv.expenses.length}{' '}
                    {inv.expenses.length === 1 ? 'lançamento' : 'lançamentos'}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {brl(inv.total)}
                  </div>
                  {inv.limit_used_percent !== null && (
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {inv.limit_used_percent.toFixed(0)}% do limite
                    </div>
                  )}
                </div>
                <span style={{ color: 'var(--text-muted)' }}>{isOpen ? '▾' : '▸'}</span>
              </div>

              {inv.limit_used_percent !== null && (
                <div className={`progress ${inv.limit_used_percent >= 100 ? 'over'
                                 : inv.limit_used_percent >= 90 ? 'warn' : ''}`}
                     style={{ marginBottom: 10 }}>
                  <div style={{ width: `${Math.min(inv.limit_used_percent, 100)}%` }} />
                </div>
              )}

              {isOpen && (
                <div style={{ padding: '0 0 12px 48px' }}>
                  {inv.expenses.map((e) => (
                    <div key={e.id}
                         style={{ display: 'flex', gap: 10, fontSize: 12.5, padding: '3px 0',
                                  color: 'var(--text-secondary)' }}>
                      <span style={{ color: 'var(--text-muted)', minWidth: 46 }}>
                        {fmt(e.date).slice(0, 5)}
                      </span>
                      <span style={{ flex: 1, overflow: 'hidden',
                                     textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {e.description ?? 'Sem descrição'}
                      </span>
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{brl(e.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
