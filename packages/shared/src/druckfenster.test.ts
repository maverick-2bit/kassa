import { describe, expect, it } from 'vitest'
import { schreibeUndDrucke, type Druckfenster } from './druckfenster.js'

function fenster(readyState: string) {
  const ablauf: string[] = []
  let geladen: (() => void) | undefined
  const f: Druckfenster = {
    document: { readyState, write: h => { ablauf.push(`write ${h}`) }, close: () => { ablauf.push('close') } },
    addEventListener: (typ, fn) => { ablauf.push(typ); geladen = fn },
    focus: () => { ablauf.push('focus') },
    print: () => { ablauf.push('print') },
  }
  return { f, ablauf, laden: () => geladen?.() }
}

describe('schreibeUndDrucke', () => {
  it('wartet, bis das Dokument samt Logo geladen ist', () => {
    const { f, ablauf, laden } = fenster('loading')
    schreibeUndDrucke(f, '<p>')
    expect(ablauf).toEqual(['write <p>', 'close', 'load'])
    laden()
    expect(ablauf.slice(3)).toEqual(['focus', 'print'])
  })

  it('druckt sofort, wenn schon alles geladen ist — genau einmal', () => {
    const { f, ablauf } = fenster('complete')
    schreibeUndDrucke(f, '<p>')
    expect(ablauf).toEqual(['write <p>', 'close', 'focus', 'print'])
  })
})
