import { useEffect } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { X } from 'lucide-react'

function useEscape(onEscape: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return
    const handle = (event: KeyboardEvent) => { if (event.key === 'Escape') onEscape() }
    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  }, [enabled, onEscape])
}

type FormDialogProps = {
  titleId: string
  title: string
  subtitle?: string
  busy?: boolean
  wide?: boolean
  onClose: () => void
  onSubmit: (event: FormEvent) => void
  children: ReactNode
}

// Shared pop-up for create and edit forms: closes on Escape, the X button, or a click on the backdrop,
// but never while a save is running.
export function FormDialog({ titleId, title, subtitle, busy = false, wide = false, onClose, onSubmit, children }: FormDialogProps) {
  useEscape(() => { if (!busy) onClose() })
  return <div className="operation-dialog" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <form className={`panel operation-form form-dialog ${wide ? 'form-dialog-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={onSubmit}>
      <div className="panel-heading"><div><h2 id={titleId}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button type="button" className="icon-button" onClick={onClose} aria-label="Tutup" disabled={busy}><X size={18} /></button></div>
      {children}
    </form>
  </div>
}
