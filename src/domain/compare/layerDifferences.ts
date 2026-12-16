// Differences between two settings layers as renderer parameters, for the comparison tool's settings check.

const TOLERANCE = 1e-5
/** False for NaN, so that a NaN on either side counts as a difference. */
const close = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE

/**
 * Every renderer parameter that differs between two layers (numbers to 1e-5; NaN always differs), described for a
 * report; a is from the settings files, b from the export. Appends to out and returns it.
 */
export function layerDifferences(path: string, a: unknown, b: unknown, out: string[] = []): string[] {
  if (a instanceof Float32Array && b instanceof Float32Array) {
    if (a.length !== b.length) {
      out.push(`${path}: ${a.length} entries from the settings files, ${b.length} in the export`)
      return out
    }
    let count = 0
    let largest = 0
    a.forEach((v, i) => {
      if (close(v, b[i])) return
      count++
      largest = Math.max(largest, Math.abs(v - b[i]))
    })
    if (count > 0) out.push(`${path}: ${count} of ${a.length} entries differ (largest ${largest.toFixed(4)})`)
  } else if (typeof a === 'number' && typeof b === 'number') {
    if (!close(a, b)) out.push(`${path}: ${a} from the settings files, ${b} in the export`)
  } else if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const k of keys) layerDifferences(`${path}.${k}`, (a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], out)
  } else if (a !== b) {
    out.push(`${path}: ${String(a)} from the settings files, ${String(b)} in the export`)
  }
  return out
}
