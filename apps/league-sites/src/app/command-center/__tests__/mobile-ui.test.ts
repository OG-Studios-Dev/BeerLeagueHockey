import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useSwipe, Avatar, Head } from '../mobile-ui'

const { JSDOM } = process.getBuiltinModule('module').createRequire(require.resolve('isomorphic-dompurify'))('jsdom')

test('swipes advance once, vertical scroll and cancelled touches do not, and expansion retains its trigger', () => {
  const { window } = new JSDOM('<div id="root"></div>')
  const document: Document = window.document
  Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(document.getElementById('root')!)
  const open = jest.fn(), step = jest.fn()
  function Probe() {
    return React.createElement('div', useSwipe(step),
      React.createElement(Head, { title: 'Standings', view: 'standings', open }),
      React.createElement(Avatar, { player: { id: 'one', name: 'Player One' } }))
  }
  try {
    act(() => root.render(React.createElement(Probe)))
    const button = document.querySelector('button')!
    const touch = (kind: string, clientX: number, clientY: number) => {
      const point = { clientX, clientY }
      button.dispatchEvent(Object.assign(new window.Event(kind, { bubbles: true }), {
        touches: kind === 'touchstart' ? [point] : [], changedTouches: [point],
      }))
    }
    touch('touchstart', 150, 50); touch('touchend', 55, 52)
    expect(step.mock.calls).toEqual([[1]])
    button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(open).not.toHaveBeenCalled()
    touch('touchstart', 50, 50); touch('touchend', 95, 160)
    touch('touchstart', 50, 50); touch('touchcancel', 50, 50); touch('touchend', 150, 50)
    expect(step).toHaveBeenCalledTimes(1)
    button.click()
    expect(open).toHaveBeenCalledWith('standings', button)
    expect(document.querySelector('.avatar')?.textContent).toBe('PO')
  } finally {
    act(() => root.unmount())
    window.close()
    for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, key)
  }
})
