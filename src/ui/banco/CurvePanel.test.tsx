import { fireEvent, render, screen } from '@testing-library/react'
import { draftOf, editValue } from '../../domain/banco/draft'
import { CurvePanel } from './CurvePanel'
import { NOW, lastDraft, lookWith } from './banco.testutil'

function pathOf(container: HTMLElement): [number, number][] {
  const d = container.querySelector('path.banco-curve-line')!.getAttribute('d')!
  const numbers = d.match(/-?\d+(\.\d+)?/g)!.map(Number)
  const points: [number, number][] = []
  for (let i = 0; i < numbers.length; i += 2) points.push([numbers[i], numbers[i + 1]])
  return points
}

function setup(values: Record<string, number> = {}, master?: [number, number][]) {
  const base = lookWith(values, master)
  const onDraft = vi.fn()
  const view = render(<CurvePanel draft={draftOf(base, NOW)} base={base} onDraft={onDraft} />)
  return { base, onDraft, ...view }
}

describe('CurvePanel', () => {
  it('draws the look\'s curve in an image of 256 x 256 named "Curva del look"', () => {
    setup()
    const svg = screen.getByRole('img', { name: 'Curva del look' })
    expect(svg.tagName.toLowerCase()).toBe('svg')
    expect(svg).toHaveAttribute('viewBox', '0 0 256 256')
  })

  it('draws the diagonal for a neutral draft', () => {
    const { container } = setup()
    const points = pathOf(container)
    expect(points).toHaveLength(256)
    points.forEach(([x, y], i) => {
      expect(x).toBe(i)
      expect(y).toBeCloseTo(255 - i, 1)
    })
  })

  it('redraws the path when ParametricShadows changes', () => {
    const base = lookWith()
    const draft = draftOf(base, NOW)
    const onDraft = vi.fn()
    const { container, rerender } = render(<CurvePanel draft={draft} base={base} onDraft={onDraft} />)
    const before = container.querySelector('path.banco-curve-line')!.getAttribute('d')
    rerender(<CurvePanel draft={editValue(draft, 'ParametricShadows', 60, NOW)} base={base} onDraft={onDraft} />)
    const after = container.querySelector('path.banco-curve-line')!.getAttribute('d')
    expect(after).not.toBe(before)
  })

  it('draws the look\'s point curve too', () => {
    const { container } = setup({}, [[0, 0], [128, 160], [255, 255]])
    const points = pathOf(container)
    // Brighter than the diagonal at the middle: the y axis points down.
    expect(points[128][1]).toBeLessThan(255 - 128)
  })

  it('shows the four parametric sliders and changes their settings', () => {
    const { onDraft } = setup({ ParametricDarks: 12 })
    expect(screen.getByRole('slider', { name: 'Scuri' })).toHaveValue('12')
    fireEvent.change(screen.getByRole('slider', { name: 'Ombre' }), { target: { value: '30' } })
    expect(lastDraft(onDraft).settings.values.ParametricShadows).toBe(30)
    fireEvent.change(screen.getByRole('slider', { name: 'Chiari' }), { target: { value: '-5' } })
    expect(lastDraft(onDraft).settings.values.ParametricLights).toBe(-5)
    fireEvent.change(screen.getByRole('slider', { name: 'Luci' }), { target: { value: '8' } })
    expect(lastDraft(onDraft).settings.values.ParametricHighlights).toBe(8)
  })
})
