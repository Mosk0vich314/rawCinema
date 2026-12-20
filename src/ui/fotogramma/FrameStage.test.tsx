import { render, screen } from '@testing-library/react'
import type { FrameLayout } from '../../domain/frame/frame'
import { FrameStage } from './FrameStage'

const layout: FrameLayout = {
  source: { left: 0, top: 50, width: 400, height: 167 },
  canvas: { width: 400, height: 300 },
  picture: { x: 0, y: 66, width: 400, height: 167 },
  caption: null,
  scale: 1,
}

const withCaption: FrameLayout = {
  ...layout,
  caption: { centreX: 200, centreY: 266, textHeight: 12, maxWidth: 360 },
}

describe('FrameStage', () => {
  it('has the file\'s shape and puts the photo in the picture\'s rectangle', () => {
    render(
      <FrameStage layout={layout} caption="TITOLO · 1990" maxHeight="44dvh">
        <div data-testid="photo" />
      </FrameStage>,
    )
    const stage = screen.getByTestId('frame-stage')
    expect(stage.style.aspectRatio).toBe('400 / 300')
    const picture = screen.getByTestId('photo').parentElement!
    expect(picture.style.left).toBe('0%')
    expect(parseFloat(picture.style.top)).toBeCloseTo(22, 6)
    expect(picture.style.width).toBe('100%')
    expect(parseFloat(picture.style.height)).toBeCloseTo((167 / 300) * 100, 6)
    expect(screen.queryByText('TITOLO · 1990')).toBeNull()
  })

  it('writes the caption in its band when the layout has one', () => {
    render(
      <FrameStage layout={withCaption} caption="TITOLO · 1990" maxHeight="44dvh">
        <div data-testid="photo" />
      </FrameStage>,
    )
    const text = screen.getByText('TITOLO · 1990')
    const band = text.parentElement!
    expect(parseFloat(band.style.top)).toBeCloseTo((266 / 300) * 100, 6)
    expect(parseFloat(band.style.width)).toBeCloseTo(90, 6)
  })

  it('writes no caption without a text, even when the layout has a place for it', () => {
    render(
      <FrameStage layout={withCaption} caption={null} maxHeight="44dvh">
        <div data-testid="photo" />
      </FrameStage>,
    )
    expect(screen.getByTestId('frame-stage').textContent).toBe('')
  })

  it('renders the children with no stage around them without a layout', () => {
    render(
      <FrameStage layout={null} caption="TITOLO" maxHeight="44dvh">
        <div data-testid="photo" />
      </FrameStage>,
    )
    expect(screen.queryByTestId('frame-stage')).toBeNull()
    expect(screen.queryByText('TITOLO')).toBeNull()
    // The wrappers stay, as boxes that do not lay anything out, so that the photo keeps its place in the tree.
    const picture = screen.getByTestId('photo').parentElement!
    const wrappers = [picture, picture.parentElement!, picture.parentElement!.parentElement!]
    expect(wrappers.map((box) => box.style.display)).toEqual(['contents', 'contents', 'contents'])
  })

  it('keeps the same children mounted when the layout comes and goes', () => {
    const { rerender } = render(
      <FrameStage layout={null} caption={null} maxHeight="44dvh">
        <div data-testid="photo" />
      </FrameStage>,
    )
    const photo = screen.getByTestId('photo')
    rerender(
      <FrameStage layout={withCaption} caption="TITOLO" maxHeight="44dvh">
        <div data-testid="photo" />
      </FrameStage>,
    )
    expect(screen.getByTestId('photo')).toBe(photo)
    expect(screen.getByTestId('frame-stage')).toBeInTheDocument()
    rerender(
      <FrameStage layout={null} caption={null} maxHeight="44dvh">
        <div data-testid="photo" />
      </FrameStage>,
    )
    expect(screen.getByTestId('photo')).toBe(photo)
  })
})
