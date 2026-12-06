/** Relatórios: os gráficos do dashboard com filtro de período. */
import { useEffect, useState } from 'react'
import { api, MonthSummary, SavingsPoint, MONTHS } from '../lib/api'
import BudgetDonut from '../components/BudgetDonut'
import CategoryDonut from '../components/CategoryDonut'
import SavingsEvolution from '../components/SavingsEvolution'
import AnnualReport from '../components/AnnualReport'
import MonthComparison from '../components/MonthComparison'

export default function Charts() {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [summary, setSummary] = useState<MonthSummary | null>(null)
  const [evolution, setEvolution] = useState<SavingsPoint[]>([])

  useEffect(() => {
    api.summary(year, month).then(setSummary).catch(console.error)
    api.savingsEvolution(year).then(setEvolution).catch(console.error)
  }, [year, month])

  return (
    <>
      <div className="page-header">
        <div style={{ flex: 1, minWidth: 200 }}>
          <h1>Relatórios</h1>
          <div className="subtitle">Análise visual das suas finanças</div>
        </div>
        <select value={month} onChange={(e) => setMonth(Number(e.target.value))}
                style={{ width: 'auto' }}>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <select value={year} onChange={(e) => setYear(Number(e.target.value))}
                style={{ width: 'auto' }}>
          {[year - 2, year - 1, year, year + 1].map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
      </div>

      {summary && (
        <div className="grid" style={{ gap: 16 }}>
          <div className="grid grid-2">
            <BudgetDonut summary={summary} />
            <CategoryDonut summary={summary} />
          </div>
          <MonthComparison year={year} month={month} />
          <AnnualReport points={evolution} year={year} />
          <SavingsEvolution points={evolution} />
        </div>
      )}
    </>
  )
}
