/** Importação de planilha (CSV): lê o arquivo, casa as colunas pelo
 *  cabeçalho, mostra a prévia e cadastra tudo em lote. Aceita CSV exportado
 *  do Excel/Google Sheets (separador ; ou , e valores 1.234,56). */
import { ChangeEvent, useState } from 'react'
import Modal from './Modal'
import { api, Category, Priority } from '../lib/api'
import {
  downloadCsv, headerIndex, normalizeText, parseAnyDate, parseBrNumber, parseCsv,
} from '../lib/csv'

type Kind = 'gastos' | 'rendas'

interface ParsedRow {
  ok: boolean
  problem?: string
  expense?: {
    category_id: number; amount: number; description?: string
    status: string; essential: boolean; priority: Priority; date: string
  }
  income?: { type: string; amount: number; description?: string; date: string }
  label: string
}

interface Props {
  categories: Category[]
  onClose: () => void
  onImported: () => void
}

export default function ImportModal({ categories, onClose, onImported }: Props) {
  const [kind, setKind] = useState<Kind>('gastos')
  const [rows, setRows] = useState<ParsedRow[]>([])
  const [fileName, setFileName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function template() {
    if (kind === 'gastos') {
      downloadCsv('modelo-gastos.csv', [
        ['data', 'categoria', 'descricao', 'valor', 'status', 'essencial', 'prioridade'],
        ['05/07/2026', 'Alimentação', 'Almoço no centro', '35,90', 'pago', 'nao', 'media'],
        ['10/07/2026', 'Moradia', 'Aluguel', '600,00', 'pago', 'sim', 'alta'],
      ])
    } else {
      downloadCsv('modelo-rendas.csv', [
        ['data', 'tipo', 'descricao', 'valor'],
        ['01/07/2026', 'fixa', 'Salário do mês', '5.000,00'],
        ['15/07/2026', 'extra', 'Venda de item', '500,00'],
      ])
    }
  }

  function findCategory(name: string): number | null {
    const wanted = normalizeText(name)
    const exact = categories.find((c) => normalizeText(c.name) === wanted)
    if (exact) return exact.id
    return categories.find((c) => normalizeText(c.name) === 'outros')?.id ?? null
  }

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    setError('')
    const text = await file.text()
    const parsed = parseCsv(text)
    if (parsed.length < 2) {
      setError('Arquivo vazio ou sem linhas de dados abaixo do cabeçalho')
      setRows([])
      return
    }
    const header = parsed[0]
    const iDate = headerIndex(header, 'data', 'date', 'dia')
    const iAmount = headerIndex(header, 'valor', 'amount', 'preco', 'preço')
    const iDesc = headerIndex(header, 'descricao', 'descrição', 'description', 'nome')

    if (iDate < 0 || iAmount < 0) {
      setError('Cabeçalho precisa ter as colunas "data" e "valor" — baixe o modelo')
      setRows([])
      return
    }

    const out: ParsedRow[] = parsed.slice(1).map((r, n) => {
      const date = parseAnyDate(r[iDate] ?? '')
      const amount = parseBrNumber(r[iAmount] ?? '')
      const description = iDesc >= 0 ? (r[iDesc] ?? '').trim() : ''
      const label = `linha ${n + 2}: ${description || r[iDate] || '?'} — ${r[iAmount] ?? '?'}`
      if (!date) return { ok: false, problem: 'data inválida', label }
      if (!(amount > 0)) return { ok: false, problem: 'valor inválido', label }

      if (kind === 'gastos') {
        const iCat = headerIndex(header, 'categoria', 'category')
        const iStatus = headerIndex(header, 'status')
        const iEss = headerIndex(header, 'essencial', 'essential')
        const iPri = headerIndex(header, 'prioridade', 'priority')
        const catName = iCat >= 0 ? r[iCat] ?? '' : ''
        const category_id = findCategory(catName)
        if (!category_id) return { ok: false, problem: 'categoria não encontrada', label }
        const rawPri = iPri >= 0 ? normalizeText(r[iPri] ?? '') : 'media'
        const priority: Priority =
          rawPri === 'alta' ? 'alta' : rawPri === 'baixa' ? 'baixa' : 'media'
        return {
          ok: true, label,
          expense: {
            category_id, amount, date,
            description: description || undefined,
            status: iStatus >= 0 && normalizeText(r[iStatus] ?? '') === 'pendente'
              ? 'pendente' : 'pago',
            essential: iEss >= 0
              && ['sim', 's', 'true', '1', 'x'].includes(normalizeText(r[iEss] ?? '')),
            priority,
          },
        }
      }

      const iType = headerIndex(header, 'tipo', 'type')
      const type = iType >= 0 && normalizeText(r[iType] ?? '') === 'fixa' ? 'fixa' : 'extra'
      return {
        ok: true, label,
        income: { type, amount, date, description: description || undefined },
      }
    })
    setRows(out)
  }

  const good = rows.filter((r) => r.ok)
  const bad = rows.filter((r) => !r.ok)

  async function handleImport() {
    setBusy(true)
    setError('')
    try {
      if (kind === 'gastos') {
        await api.bulkCreateExpenses(good.map((r) => r.expense!))
      } else {
        await api.bulkCreateIncomes(good.map((r) => r.income!))
      }
      onImported()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao importar')
      setBusy(false)
    }
  }

  return (
    <Modal title="⬆ Importar planilha (CSV)" onClose={onClose}
           footer={
             <>
               <button className="btn" onClick={onClose}>Cancelar</button>
               <button className="btn btn-primary" disabled={busy || good.length === 0}
                       onClick={handleImport}>
                 {busy ? 'Importando…' : `Importar ${good.length} lançamento(s)`}
               </button>
             </>
           }>
      <div className="modal-body" style={{ gap: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12,
                      alignItems: 'end' }}>
          <div className="field">
            <label>O que você está importando?</label>
            <select value={kind}
                    onChange={(e) => { setKind(e.target.value as Kind); setRows([]); setFileName('') }}>
              <option value="gastos">💸 Gastos</option>
              <option value="rendas">💰 Rendas</option>
            </select>
          </div>
          <button className="btn" onClick={template}>⬇ Baixar modelo</button>
        </div>

        <div className="field">
          <label>Arquivo CSV (exporte sua planilha como CSV no Excel/Sheets)</label>
          <input type="file" accept=".csv,text/csv" onChange={handleFile} />
        </div>

        {fileName && rows.length > 0 && (
          <div style={{ fontSize: 13.5 }}>
            <p style={{ margin: '0 0 6px' }}>
              <strong>{fileName}</strong>: {good.length} linha(s) prontas
              {bad.length > 0 && <>, <span style={{ color: 'var(--critical)' }}>
                {bad.length} com problema (serão ignoradas)</span></>}
            </p>
            {bad.slice(0, 5).map((r, i) => (
              <div key={i} style={{ color: 'var(--critical)', fontSize: 12.5 }}>
                ⚠️ {r.label} — {r.problem}
              </div>
            ))}
            <div style={{ maxHeight: 140, overflowY: 'auto', marginTop: 8,
                          background: 'var(--surface-2)', borderRadius: 8, padding: 10 }}>
              {good.slice(0, 8).map((r, i) => (
                <div key={i} style={{ fontSize: 12.5 }}>✓ {r.label}</div>
              ))}
              {good.length > 8 && (
                <div style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>
                  … e mais {good.length - 8}
                </div>
              )}
            </div>
          </div>
        )}

        {error && <p style={{ color: 'var(--critical)', margin: 0, fontSize: 13 }}>{error}</p>}
      </div>
    </Modal>
  )
}
