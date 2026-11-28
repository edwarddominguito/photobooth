import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'

export default function Dialog({ title, children, onClose, closeLabel }) {
  const element = useRef(null)
  useEffect(() => {
    element.current.showModal()
  }, [])

  return (
    <dialog className="booth-dialog" ref={element} aria-label={title} onCancel={onClose}>
      <div className="dialog-heading">
        <h2>{title}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label={closeLabel}><X size={22} /></button>
      </div>
      {children}
    </dialog>
  )
}
