import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { ImportPanel } from './ImportPanel'
import { resetDb } from '../data/db.testutil'
import { lookXmp, normalXmp, toFile, zipFile } from '../data/files.testutil'
import { buildDcp, profileTags } from '../domain/dcp/dcp.testutil'

const LABEL = 'Importa profili, look e profilo fotocamera'
const HINT = 'Manca il profilo Adobe della fotocamera: i colori di base saranno approssimati.'

const pack = () =>
  zipFile('rni.zip', {
    'a.xmp': lookXmp('11111111111111111111111111111111', 'Film A'),
    'b.xmp': lookXmp('22222222222222222222222222222222', 'Film B'),
    'c.xmp': normalXmp('AAAA0000BBBB1111CCCC2222DDDD3333', '1972 · Titolo', '11111111111111111111111111111111'),
    'readme.txt': 'ignored',
  })

beforeEach(resetDb)

describe('ImportPanel', () => {
  it('offers a file input for several files of any kind', () => {
    render(<ImportPanel />)
    const input = screen.getByLabelText(LABEL)
    expect(input).toHaveAttribute('type', 'file')
    expect(input).not.toHaveAttribute('accept') // Android hides file types it does not know when a filter is set
    expect(input).toHaveAttribute('multiple')
  })

  it('shows the counts after an import and the hint while no camera profile is stored', async () => {
    render(<ImportPanel />)
    expect(await screen.findByText(HINT)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(LABEL), { target: { files: [pack()] } })
    expect(await screen.findByText('Profili pellicola: 2')).toBeInTheDocument()
    expect(screen.getByText('Look aggiunti: 1')).toBeInTheDocument()
    expect(screen.getByText('File ignorati: 1')).toBeInTheDocument()
    expect(screen.getByText(HINT)).toBeInTheDocument()
  })

  it('drops the hint once a camera profile is imported', async () => {
    render(<ImportPanel />)
    expect(await screen.findByText(HINT)).toBeInTheDocument()
    const dcp = toFile('x.dcp', buildDcp(profileTags({ 50708: 'Sony ILCE-6700', 50936: 'Adobe Standard' })))
    fireEvent.change(screen.getByLabelText(LABEL), { target: { files: [dcp] } })
    expect(await screen.findByText('Profili fotocamera: 1')).toBeInTheDocument()
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()
  })

  it('shows what is stored, adding up across separate imports', async () => {
    render(<ImportPanel />)
    expect(await screen.findByText('In archivio: 0 profili pellicola, 0 look, 0 correzioni, 0 profili fotocamera')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(LABEL), { target: { files: [pack()] } })
    expect(await screen.findByText('In archivio: 2 profili pellicola, 1 look, 0 correzioni, 0 profili fotocamera')).toBeInTheDocument()
    const dcp = toFile('x.dcp', buildDcp(profileTags({ 50708: 'Sony ILCE-6700', 50936: 'Adobe Standard' })))
    fireEvent.change(screen.getByLabelText(LABEL), { target: { files: [dcp] } })
    expect(await screen.findByText('In archivio: 2 profili pellicola, 1 look, 0 correzioni, 1 profili fotocamera')).toBeInTheDocument()
    expect(screen.getByText('Ultima importazione')).toBeInTheDocument()
  })

  it('tells the screen while an import runs', async () => {
    const onBusy = vi.fn()
    render(<ImportPanel onBusy={onBusy} />)
    expect(onBusy).toHaveBeenLastCalledWith(false)
    fireEvent.change(screen.getByLabelText(LABEL), { target: { files: [pack()] } })
    expect(onBusy).toHaveBeenLastCalledWith(true)
    expect(await screen.findByText('Profili pellicola: 2')).toBeInTheDocument()
    expect(onBusy).toHaveBeenLastCalledWith(false)
  })

  it('tells the screen once an import has completed', async () => {
    const onImported = vi.fn()
    render(<ImportPanel onImported={onImported} />)
    fireEvent.change(screen.getByLabelText(LABEL), { target: { files: [pack()] } })
    expect(await screen.findByText('Look aggiunti: 1')).toBeInTheDocument()
    expect(onImported).toHaveBeenCalledTimes(1)
  })

  it('lists the files it could not read', async () => {
    render(<ImportPanel />)
    fireEvent.change(screen.getByLabelText(LABEL), { target: { files: [toFile('rotto.xmp', 'not xml <<')] } })
    expect(await screen.findByText(/rotto\.xmp/)).toBeInTheDocument()
    expect(screen.getByText('File non letti: 1')).toBeInTheDocument()
  })
})
