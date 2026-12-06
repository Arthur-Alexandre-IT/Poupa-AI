/** Estados de carregamento: antes as telas ficavam vazias sem explicação. */

export function Spinner({ label = 'Carregando…' }: { label?: string }) {
  return (
    <div className="loading-row">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  )
}

/** Esqueleto de tabela — mantém a altura da página enquanto os dados chegam. */
export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div style={{ padding: '6px 0' }} aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton"
             style={{ height: 34, marginBottom: 8, opacity: 1 - i * 0.12 }} />
      ))}
    </div>
  )
}

/** Esqueleto dos cards de indicador do topo das páginas. */
export function StatsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-stats" style={{ marginBottom: 16 }} aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="card">
          <div className="skeleton" style={{ height: 12, width: '55%' }} />
          <div className="skeleton" style={{ height: 26, width: '75%', marginTop: 10 }} />
        </div>
      ))}
    </div>
  )
}
