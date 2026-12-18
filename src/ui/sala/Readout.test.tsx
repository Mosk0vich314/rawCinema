import { render, screen } from '@testing-library/react'
import type { StripTimings } from '../../engine/thumb/stripRenderer'
import { Readout } from './Readout'

const timings: StripTimings = {
  firstFrameMs: 122.6,
  visibleMs: 455.5,
  reelMs: 7890.2,
  frames: 37,
  frameWidth: 336,
  frameHeight: 252,
  contextLosses: 2,
}

describe('Readout', () => {
  it('shows the six lines with the times in whole milliseconds', () => {
    render(<Readout timings={timings} reduceMs={84.6} />)
    expect(screen.getByText('Riduzione: 85 ms')).toBeInTheDocument()
    expect(screen.getByText('Primo fotogramma: 123 ms')).toBeInTheDocument()
    expect(screen.getByText('Fotogrammi visibili: 456 ms')).toBeInTheDocument()
    expect(screen.getByText('Bobina intera: 7890 ms')).toBeInTheDocument()
    expect(screen.getByText('Fotogrammi: 37 da 336 x 252')).toBeInTheDocument()
    expect(screen.getByText('Grafica interrotta: 2 volte')).toBeInTheDocument()
  })

  it('reads "1 volta" for a single context loss', () => {
    render(<Readout timings={{ ...timings, contextLosses: 1 }} />)
    expect(screen.getByText('Grafica interrotta: 1 volta')).toBeInTheDocument()
  })

  it('reads "in corso" for a time not reached yet', () => {
    render(<Readout timings={{ ...timings, firstFrameMs: null, visibleMs: null, reelMs: null, contextLosses: 0 }} />)
    expect(screen.getByText('Primo fotogramma: in corso')).toBeInTheDocument()
    expect(screen.getByText('Fotogrammi visibili: in corso')).toBeInTheDocument()
    expect(screen.getByText('Bobina intera: in corso')).toBeInTheDocument()
    expect(screen.getByText('Grafica interrotta: 0 volte')).toBeInTheDocument()
  })

  it('leaves out the reduction time until it is known', () => {
    render(<Readout timings={timings} reduceMs={null} />)
    expect(screen.queryByText(/^Riduzione/)).toBeNull()
    expect(screen.getAllByText(/: /)).toHaveLength(5)
  })
})
