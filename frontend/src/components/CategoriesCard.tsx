/** Gerenciamento de categorias: as do sistema são fixas; as suas podem
 *  ser criadas e excluídas (se não estiverem em uso). */
import { FormEvent, useEffect, useState } from 'react'
import { api, Category } from '../lib/api'
import ConfirmModal from './ConfirmModal'

const EMOJI_CHOICES = ['📁', '🎮', '✈️', '🏋️', '📚', '🎁', '👶', '🛠️', '☕', '🚕', '🏦', '💻']

export default function CategoriesCard() {
  const [categories, setCategories] = useState<Category[]>([])
  const [name, setName] = useState('')
  const [icon, setIcon] = useState('📁')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirmCat, setConfirmCat] = useState<Category | null>(null)

  const load = () => { api.categories().then(setCategories).catch(console.error) }
  useEffect(load, [])

  async function handleAdd(e: FormEvent) {
    e.preventDefault()
    setMsg(null)
    try {
      await api.createCategory({ name: name.trim(), icon })
      setName('')
      load()
      setMsg({ ok: true, text: '✅ Categoria criada!' })
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Erro ao criar' })
    }
  }

  async function handleDelete(c: Category) {
    setMsg(null)
    try {
      await api.deleteCategory(c.id)
      load()
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Erro ao excluir' })
    }
  }

  return (
    <div className="card">
      <h3>🏷️ Categorias</h3>
      <p className="subtitle">
        As categorias do sistema são fixas; as suas podem ser excluídas quando
        não estiverem em uso.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
        {categories.map((c) => (
          <span key={c.id} className="badge badge-neutral"
                style={{ fontSize: 13, padding: '6px 10px', gap: 6 }}>
            {c.icon} {c.name}
            {!c.is_global && (
              <button onClick={() => setConfirmCat(c)} aria-label={`Excluir ${c.name}`}
                      style={{ border: 'none', background: 'none', cursor: 'pointer',
                               color: 'var(--critical)', padding: 0, fontSize: 13,
                               lineHeight: 1 }}>
                ✕
              </button>
            )}
          </span>
        ))}
      </div>

      <form onSubmit={handleAdd} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <select value={icon} onChange={(e) => setIcon(e.target.value)}
                style={{ width: 70 }} aria-label="Ícone">
          {EMOJI_CHOICES.map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
        <input placeholder="Nova categoria (ex: Academia)" value={name} required
               maxLength={40} onChange={(e) => setName(e.target.value)}
               style={{ flex: 1, minWidth: 160 }} />
        <button className="btn btn-primary" type="submit">Adicionar</button>
      </form>
      {msg && (
        <p style={{ margin: '10px 0 0', fontSize: 13,
                    color: msg.ok ? 'var(--good)' : 'var(--critical)' }}>
          {msg.text}
        </p>
      )}

      {confirmCat && (
        <ConfirmModal
          message={`Quer mesmo excluir a categoria "${confirmCat.icon} ${confirmCat.name}"?`}
          onClose={() => setConfirmCat(null)}
          onConfirm={() => handleDelete(confirmCat)}
        />
      )}
    </div>
  )
}
