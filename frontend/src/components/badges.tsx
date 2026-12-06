import { Priority, Verdict } from '../lib/api'

const PRIORITY_STYLE: Record<Priority, { label: string; cls: string }> = {
  alta: { label: '▲ Alta', cls: 'badge-critical' },
  media: { label: '– Média', cls: 'badge-neutral' },
  baixa: { label: '▽ Baixa', cls: 'badge-good' },
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  const p = PRIORITY_STYLE[priority] ?? PRIORITY_STYLE.media
  return <span className={`badge ${p.cls}`}>{p.label}</span>
}

export function EssentialMark({ essential }: { essential: boolean }) {
  if (!essential) return <span style={{ color: 'var(--text-muted)' }}>—</span>
  return (
    <span className="badge badge-warning" title="Gasto essencial — não pode ser cortado">
      🛡️ Sim
    </span>
  )
}

const VERDICT_STYLE: Record<Verdict, { label: string; cls: string; title: string }> = {
  ok: { label: '✅ Cabe', cls: 'badge-good',
        title: 'Cabe na renda do mês e ainda bate a meta de economia' },
  meta: { label: '🟡 Fura a meta', cls: 'badge-warning',
          title: 'Cabe na renda, mas consome o que seria guardado no cofre' },
  cofre: { label: '🟠 Usa o cofre', cls: 'badge-warning',
           title: 'Não cabe na renda do mês — precisa tirar da reserva' },
  critico: { label: '🔴 Aperta o essencial', cls: 'badge-critical',
             title: 'Invade o custo de sobrevivência, ou nem o cofre cobre' },
}

export function VerdictBadge({ verdict }: { verdict: Verdict }) {
  const v = VERDICT_STYLE[verdict] ?? VERDICT_STYLE.ok
  return <span className={`badge ${v.cls}`} title={v.title}>{v.label}</span>
}
