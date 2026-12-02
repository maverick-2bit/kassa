/**
 * Kleine Bausteine der Oberfläche.
 */

import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import { BOX_STATUS_LABELS, type BoxStatus } from '@kassa/shared'
import { STATUS_STIL } from '../lib/status'

const BASIS = 'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500'
const VARIANTEN = {
  primaer:    'bg-brand-600 text-white hover:bg-brand-700',
  sekundaer:  'border border-line-strong bg-panel text-ink hover:bg-panel-2',
  gefahr:     'bg-red-600 text-white hover:bg-red-700',
} as const

export function Knopf({ variante = 'primaer', className = '', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variante?: keyof typeof VARIANTEN }) {
  return <button type="button" className={`${BASIS} ${VARIANTEN[variante]} ${className}`} {...rest} />
}

export function Feld({ label, hinweis, id, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; hinweis?: string; id: string }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">{label}</label>
      <input
        id={id}
        className="block w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink placeholder:text-ink-subtle focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
        {...rest}
      />
      {hinweis && <p className="mt-1 text-xs text-ink-subtle">{hinweis}</p>}
    </div>
  )
}

export function Fehlermeldung({ children }: { children: ReactNode }) {
  if (!children) return null
  return <p role="alert" data-testid="fehler" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800 dark:bg-red-950 dark:text-red-300">{children}</p>
}

export function StatusPunkt({ status }: { status: BoxStatus }) {
  return <span aria-hidden className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_STIL[status].punkt}`} />
}

export function StatusPlakette({ status }: { status: BoxStatus }) {
  return (
    <span data-testid="status" data-status={status} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STIL[status].plakette}`}>
      <StatusPunkt status={status} />
      {BOX_STATUS_LABELS[status]}
    </span>
  )
}

export function Karte({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-line bg-panel shadow-sm ${className}`}>{children}</section>
}

/** Dialog: schließt mit Esc und beim Klick auf den Hintergrund. */
export function Dialog({ titel, onClose, children, breit = false }: { titel: string; onClose: () => void; children: ReactNode; breit?: boolean }) {
  useEffect(() => {
    const taste = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', taste)
    return () => window.removeEventListener('keydown', taste)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose} role="presentation">
      <div
        role="dialog" aria-modal="true" aria-label={titel}
        className={`max-h-[90vh] w-full overflow-y-auto rounded-xl border border-line bg-panel p-5 shadow-xl ${breit ? 'max-w-2xl' : 'max-w-md'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-lg font-bold text-ink">{titel}</h2>
          <button type="button" onClick={onClose} aria-label="Schließen" className="rounded-md px-2 text-2xl leading-none text-ink-subtle hover:text-ink">×</button>
        </div>
        {children}
      </div>
    </div>
  )
}
