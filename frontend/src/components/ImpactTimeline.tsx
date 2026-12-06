/** Linha do tempo do impacto: para cada mês do horizonte, quanto da renda já
 *  está comprometido, quanto as compras planejadas somam e o que sobra —
 *  com marcação de quando o essencial é invadido ou o cofre é acionado. */
import { useState } from 'react'
import { brl, MONTHS, PlanMonthImpact, PurchaseImpact } from '../lib/api'
import { VerdictBadge } from './badges'

export default function ImpactTimeline({ impact }: { impact: PurchaseImpact }) {
  const [onlyWithPurchases, setOnlyWithPurchases] = useState(true)

  const withPurchases = impact.months.filter((m) => m.planned > 0)
  const months = onlyWithPurchases && withPurchases.length > 0
    ? withPurchases
    : impact.months

  const worst = impact.months.find((m) => m.verdict === 'critico')
    ?? impact.months.find((m) => m.verdict === 'cofre')
  const vaultUsed = impact.months.reduce((s, m) => s + m.vault_needed, 0)

  return (
    <div className="card full-width">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <h3>📉 Impacto no orçamento</h3>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Meses futuros são estimados pela média dos últimos 3 meses — renda
            de {brl(impact.baseline_income)} e gasto de {brl(impact.baseline_expenses)} por mês
          </p>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5,
                        color: 'var(--text-secondary)' }}>
          <input type="checkbox" style={{ width: 'auto', accentColor: 'var(--accent)' }}
                 checked={onlyWithPurchases}
                 onChange={(e) => setOnlyWithPurchases(e.target.checked)} />
          Só meses com compra
        </label>
      </div>

      {impact.baseline_income === 0 && (
        <p className="badge badge-warning" style={{ marginBottom: 12 }}>
          ⚠️ Sem renda lançada — a projeção fica sem base de comparação
        </p>
      )}

      {worst && (
        <p style={{ fontSize: 13, margin: '0 0 14px', color: 'var(--text-secondary)' }}>
          {worst.verdict === 'critico'
            ? <>🔴 <strong>{MONTHS[worst.month - 1]}/{worst.year}</strong> é o mês mais
               apertado — as compras desse mês passam do que sobra depois do essencial.</>
            : <>🟠 <strong>{MONTHS[worst.month - 1]}/{worst.year}</strong> não fecha só com
               a renda: {brl(worst.vault_needed)} sairiam do cofre.</>}
          {vaultUsed > 0 && (
            <> No total, <strong>{brl(vaultUsed)}</strong> viriam da reserva
               (saldo hoje: {brl(impact.vault_balance)}).</>
          )}
        </p>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {months.map((m) => <MonthRow key={`${m.year}-${m.month}`} m={m} />)}
      </div>

      {months.length === 0 && (
        <div className="empty-state">Nenhuma compra planejada no horizonte.</div>
      )}
    </div>
  )
}

function MonthRow({ m }: { m: PlanMonthImpact }) {
  // A barra é proporcional ao maior entre a renda e o total a pagar, para que
  // o estouro apareça em vez de ser cortado no limite da renda.
  const scale = Math.max(m.income, m.committed + m.planned, 1)
  const pct = (v: number) => `${Math.max((v / scale) * 100, 0)}%`
  const leftover = Math.max(m.free_after, 0)

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                    marginBottom: 5 }}>
        <strong style={{ fontSize: 13.5 }}>{MONTHS[m.month - 1]}/{m.year}</strong>
        {(m.projected_income || m.projected_expenses) && (
          <span className="badge badge-neutral"
                title={'Mês futuro: '
                  + [m.projected_income && 'renda', m.projected_expenses && 'gastos']
                    .filter(Boolean).join(' e ')
                  + ' vêm da média histórica, não de lançamentos'}>
            estimado
          </span>
        )}
        <VerdictBadge verdict={m.verdict} />
        <span style={{ marginLeft: 'auto', fontSize: 12.5, color: 'var(--text-muted)' }}>
          renda {brl(m.income)}
        </span>
      </div>

      {/* Comprometido · planejado · sobra — na mesma escala da renda */}
      <div style={{ position: 'relative', display: 'flex', height: 14, borderRadius: 99,
                    overflow: 'hidden', background: 'var(--surface-2)' }}>
        <div style={{ width: pct(m.committed), background: 'var(--text-muted)', opacity: 0.55 }}
             title={`Já comprometido: ${brl(m.committed)}`} />
        <div style={{ width: pct(m.planned),
                      background: m.free_after < 0 ? 'var(--critical)' : 'var(--accent)' }}
             title={`Compras planejadas: ${brl(m.planned)}`} />
        <div style={{ width: pct(leftover), background: 'var(--good)', opacity: 0.35 }}
             title={`Sobra depois de tudo: ${brl(leftover)}`} />
        {/* Marca onde termina o custo de sobrevivência */}
        {m.survival > 0 && m.survival < scale && (
          <div title={`Custo de sobrevivência: ${brl(m.survival)}`}
               style={{ position: 'absolute', left: pct(m.survival), top: 0, bottom: 0,
                        width: 2, background: 'var(--warning)' }} />
        )}
      </div>

      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12,
                    color: 'var(--text-muted)', marginTop: 5 }}>
        <span>Comprometido {brl(m.committed)}{m.projected_expenses && '~'}</span>
        <span>Planejado <strong style={{ color: 'var(--text-secondary)' }}>{brl(m.planned)}</strong></span>
        <span>Sobra {brl(m.free_after)}</span>
        <span title="Gastos e contas essenciais do mês">Sobrevivência {brl(m.survival)}</span>
      </div>

      {(m.hits_survival || m.vault_needed > 0) && (
        <div style={{ fontSize: 12, marginTop: 4 }}>
          {m.hits_survival && (
            <div style={{ color: 'var(--critical)' }}>
              🔴 Passa do que sobra depois do essencial — mesmo cortando todo o
              supérfluo, o custo de sobrevivência fica descoberto.
            </div>
          )}
          {m.vault_needed > 0 && (
            <div style={{ color: 'var(--warning)' }}>
              🏦 Faltam {brl(m.vault_needed)} na renda do mês — sairiam do cofre,
              que ficaria com {brl(m.vault_after)}.
            </div>
          )}
        </div>
      )}

      {m.items.length > 0 && (
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
          {m.items.map((i) => (
            <span key={`${i.plan_id}-${i.installment}`} style={{ marginRight: 12 }}>
              • {i.name}
              {i.installments > 1 && ` (${i.installment}/${i.installments})`} {brl(i.amount)}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
