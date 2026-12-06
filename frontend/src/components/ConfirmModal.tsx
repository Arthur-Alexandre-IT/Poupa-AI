/** Confirmação de ação destrutiva: "Quer mesmo excluir? Sim / Não".
 *  Substitui o confirm() nativo em todas as exclusões. */
import Modal from './Modal'

interface Props {
  title?: string
  message: string
  confirmLabel?: string
  onConfirm: () => void
  onClose: () => void
}

export default function ConfirmModal({
  title = '⚠️ Confirmar exclusão',
  message,
  confirmLabel = 'Sim, excluir',
  onConfirm,
  onClose,
}: Props) {
  return (
    <Modal title={title} onClose={onClose}
           footer={
             <>
               <button className="btn" onClick={onClose} autoFocus>Não, voltar</button>
               <button className="btn btn-danger-solid"
                       onClick={() => { onConfirm(); onClose() }}>
                 {confirmLabel}
               </button>
             </>
           }>
      <p style={{ margin: 0, fontSize: 14.5 }}>{message}</p>
      <p style={{ margin: '8px 0 0', fontSize: 12.5, color: 'var(--text-muted)' }}>
        Esta ação não pode ser desfeita.
      </p>
    </Modal>
  )
}
