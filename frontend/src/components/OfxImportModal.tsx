/** Importação de extrato OFX em duas etapas: manda o arquivo, revisa o que a
 *  IA classificou (editando o que estiver errado) e só então grava. */
import { useMemo, useRef, useState } from 'react'
import Modal from './Modal'
import {
  api, brl, Category, OfxPreview, OfxPreviewRow, Priority, TransactionKind,
} from '../lib/api'
import { useToast } from '../context/ToastContext'

interface Props {
  categories: Category[]
  onClose: () => void
  onImported: () => void
}

type Row = OfxPreviewRow & { include: boolean }
type Stage = 'escolher' | 'lendo' | 'revisar' | 'pronto'

export default function OfxImportModal({ categories, onClose, onImported }: Props) {
  const [stage, setStage] = useState<Stage>('escolher')
  const [preview, setPreview] = useState<OfxPreview | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ expenses: number; incomes: number } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const toast = useToast()

  async function handleFile(file: File) {
    setError('')
    setStage('lendo')
    try {
      const data = await api.previewOfx(file)
      setPreview(data)
      // Já importado nunca vem marcado — reimportar é o erro que queremos evitar
      setRows(data.rows.map((r) => ({ ...r, include: !r.already_imported })))
      setStage('revisar')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao ler o arquivo')
      setStage('escolher')
    }
  }

  function patch(fitid: string, changes: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r.fitid === fitid ? { ...r, ...changes } : r)))
  }

  const selected = rows.filter((r) => r.include && !r.already_imported)
  const totals = useMemo(() => ({
    expenses: selected.filter((r) => r.kind === 'gasto').reduce((s, r) => s + r.amount, 0),
    incomes: selected.filter((r) => r.kind === 'renda').reduce((s, r) => s + r.amount, 0),
    expenseCount: selected.filter((r) => r.kind === 'gasto').length,
    incomeCount: selected.filter((r) => r.kind === 'renda').length,
  }), [rows])

  function setAll(include: boolean, only?: TransactionKind) {
    setRows((prev) => prev.map((r) => (
      r.already_imported || (only && r.kind !== only) ? r : { ...r, include }
    )))
  }

  async function confirm() {
    setError('')
    try {
      const res = await api.confirmOfx(selected.map((r) => ({
        fitid: r.fitid,
        date: r.date,
        amount: r.amount,
        kind: r.kind,
        category_id: r.kind === 'gasto' ? r.category_id : null,
        description: r.description,
        essential: r.kind === 'gasto' ? r.essential : false,
        priority: r.priority,
      })))
      setResult(res)
      setStage('pronto')
      toast.success(`Extrato importado: ${res.expenses} gastos e ${res.incomes} rendas`)
      onImported()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao importar')
    }
  }

  const fmtDate = (iso: string) => new Date(iso + 'T00:00').toLocaleDateString('pt-BR')

  const footer =
    stage === 'revisar' ? (
      <>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" onClick={confirm} disabled={selected.length === 0}>
          Importar {selected.length} {selected.length === 1 ? 'lançamento' : 'lançamentos'}
        </button>
      </>
    ) : stage === 'pronto' ? (
      <button className="btn btn-primary" onClick={onClose}>Fechar</button>
    ) : (
      <button className="btn" onClick={onClose}>Cancelar</button>
    )

  return (
    <Modal title="🏦 Importar extrato (OFX)" onClose={onClose} footer={footer}>
      {stage === 'escolher' && (
        <>
          <p style={{ fontSize: 13.5, color: 'var(--text-secondary)', margin: 0 }}>
            Exporte o extrato em <strong>OFX</strong> no app ou site do seu banco
            (costuma aparecer como "OFX", "Money" ou "extrato para software").
            A IA que você conectou no Perfil vai classificar cada transação —
            você revisa antes de gravar.
          </p>
          <input ref={fileInput} type="file" accept=".ofx,.OFX,.qfx,text/plain"
                 style={{ display: 'none' }}
                 onChange={(e) => {
                   const file = e.target.files?.[0]
                   if (file) handleFile(file)
                 }} />
          <button className="btn btn-primary" onClick={() => fileInput.current?.click()}>
            📂 Escolher arquivo OFX
          </button>
          <p className="hint" style={{ margin: 0 }}>
            Nada é gravado agora. Transações já importadas antes são detectadas
            pelo identificador do banco e não entram de novo.
          </p>
          {error && <p style={{ color: 'var(--critical)', margin: 0, fontSize: 13 }}>{error}</p>}
        </>
      )}

      {stage === 'lendo' && (
        <div className="empty-state">
          Lendo o extrato e classificando com a IA…<br />
          <span style={{ fontSize: 12 }}>Extrato grande pode levar alguns segundos.</span>
        </div>
      )}

      {stage === 'revisar' && preview && (
        <>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
            {preview.bank && <>Banco <strong>{preview.bank}</strong> · </>}
            {preview.account && <>conta <strong>{preview.account}</strong> · </>}
            {preview.start && preview.end && (
              <>período <strong>{fmtDate(preview.start)}–{fmtDate(preview.end)}</strong> · </>
            )}
            <strong>{preview.new_count}</strong> novas
            {preview.duplicate_count > 0 && (
              <> · <strong>{preview.duplicate_count}</strong> já importadas</>
            )}
          </div>

          {preview.ai_message && (
            <div className={`badge ${preview.ai_used ? 'badge-neutral' : 'badge-warning'}`}
                 style={{ whiteSpace: 'normal', lineHeight: 1.4 }}>
              {preview.ai_used ? 'ℹ️' : '⚠️'} {preview.ai_message}
            </div>
          )}

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn btn-sm" onClick={() => setAll(true)}>Marcar todas</button>
            <button className="btn btn-sm" onClick={() => setAll(false)}>Desmarcar todas</button>
            <button className="btn btn-sm" onClick={() => setAll(false, 'renda')}>
              Desmarcar rendas
            </button>
            <span style={{ marginLeft: 'auto', fontSize: 12.5, color: 'var(--text-muted)',
                           alignSelf: 'center' }}>
              {totals.expenseCount} gastos ({brl(totals.expenses)}) ·{' '}
              {totals.incomeCount} rendas ({brl(totals.incomes)})
            </span>
          </div>

          <div className="table-wrap" style={{ maxHeight: '46vh', overflowY: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 28 }} />
                  <th>Data</th><th>Descrição</th><th>Tipo</th><th>Categoria</th>
                  <th>Prior.</th><th>Ess.</th><th className="num">Valor</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.fitid}
                      style={{ opacity: r.already_imported ? 0.45 : 1 }}>
                    <td>
                      <input type="checkbox" style={{ width: 'auto' }}
                             checked={r.include && !r.already_imported}
                             disabled={r.already_imported}
                             onChange={(e) => patch(r.fitid, { include: e.target.checked })} />
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.date)}</td>
                    <td style={{ minWidth: 220 }}>
                      <input value={r.description} style={{ fontSize: 12.5, padding: '4px 8px' }}
                             onChange={(e) => patch(r.fitid, { description: e.target.value })} />
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}
                           title="Texto original do extrato">
                        {r.memo}
                        {r.already_imported && (
                          <span className="badge badge-neutral" style={{ marginLeft: 6 }}>
                            já importado
                          </span>
                        )}
                        {!r.ai_suggested && !r.already_imported && (
                          <span title="Classificado por palavra-chave, não pela IA"> 🔍</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <select value={r.kind} style={{ fontSize: 12.5, padding: '4px 6px' }}
                              onChange={(e) => patch(r.fitid,
                                { kind: e.target.value as TransactionKind })}>
                        <option value="gasto">💸 Gasto</option>
                        <option value="renda">💰 Renda</option>
                      </select>
                    </td>
                    <td>
                      {r.kind === 'gasto' ? (
                        <select value={r.category_id ?? ''}
                                style={{ fontSize: 12.5, padding: '4px 6px' }}
                                onChange={(e) => patch(r.fitid, {
                                  category_id: e.target.value === '' ? null : Number(e.target.value),
                                })}>
                          <option value="">🔧 Outros</option>
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
                          ))}
                        </select>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>—</span>
                      )}
                    </td>
                    <td>
                      <select value={r.priority} style={{ fontSize: 12.5, padding: '4px 6px' }}
                              onChange={(e) => patch(r.fitid,
                                { priority: e.target.value as Priority })}>
                        <option value="alta">▲</option>
                        <option value="media">–</option>
                        <option value="baixa">▽</option>
                      </select>
                    </td>
                    <td>
                      {r.kind === 'gasto' ? (
                        <input type="checkbox" style={{ width: 'auto' }} checked={r.essential}
                               title="Essencial — entra no custo de sobrevivência"
                               onChange={(e) => patch(r.fitid, { essential: e.target.checked })} />
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>—</span>
                      )}
                    </td>
                    <td className="num"
                        style={{ color: r.kind === 'renda' ? 'var(--good)' : undefined }}>
                      {r.kind === 'renda' ? '+' : '−'}{brl(r.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {error && <p style={{ color: 'var(--critical)', margin: 0, fontSize: 13 }}>{error}</p>}
        </>
      )}

      {stage === 'pronto' && result && (
        <div className="empty-state">
          ✅ Importado: <strong>{result.expenses}</strong> gastos e{' '}
          <strong>{result.incomes}</strong> rendas.<br />
          <span style={{ fontSize: 12 }}>
            Confira em Lançamentos — dá para editar ou excluir qualquer um.
          </span>
        </div>
      )}
    </Modal>
  )
}
