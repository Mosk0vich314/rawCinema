// Command-line options of the comparison tool (run.mjs) and the per-run override of tuning constants.
import { parseArgs } from 'node:util'

export const EXTRA_EXPOSURE = 'extraExposure'

/** Names of the constants a tuning.ts source declares. */
export function tuningConstantNames(source) {
  return new Set([...source.matchAll(/^export const (\w+) =/gm)].map((m) => m[1]))
}

/**
 * Parses the arguments; throws an Error with a message for the user on anything invalid. options holds only the
 * recipe options given (the page fills in defaultRecipeOptions); label names the output folder.
 */
export function parseCompareArgs(argv, tuningNames) {
  const { values: args } = parseArgs({
    args: argv,
    options: {
      order: { type: 'string' },
      'table-position': { type: 'string' },
      seed: { type: 'string' },
      set: { type: 'string', multiple: true, default: [] },
      refs: { type: 'string', default: 'all' },
      label: { type: 'string' },
      'allow-mismatch': { type: 'boolean', default: false },
    },
  })
  if (args.order && !['lookFirst', 'profileFirst'].includes(args.order)) throw new Error(`--order: lookFirst or profileFirst, not ${args.order}`)
  const tablePosition = args['table-position']
  if (tablePosition && !['afterLayers', 'betweenLayers'].includes(tablePosition)) {
    throw new Error(`--table-position: afterLayers or betweenLayers, not ${tablePosition}`)
  }
  if (!['all', 'base', 'looks'].includes(args.refs)) throw new Error(`--refs: all, base or looks, not ${args.refs}`)
  if (args.seed !== undefined && !Number.isInteger(Number(args.seed))) throw new Error(`--seed: an integer, not ${args.seed}`)

  const overrides = {}
  let extraExposure = 0
  for (const item of args.set) {
    const m = /^(\w+)=(.+)$/.exec(item)
    const value = m ? Number(m[2]) : NaN
    if (!m || !Number.isFinite(value)) throw new Error(`--set ${item}: expected KEY=NUMBER`)
    if (m[1] === EXTRA_EXPOSURE) extraExposure = value
    else if (tuningNames.has(m[1])) overrides[m[1]] = value
    else throw new Error(`--set ${m[1]}: not a constant of src/engine/tuning.ts nor ${EXTRA_EXPOSURE}`)
  }

  const options = {
    ...(args.order && { order: args.order }),
    ...(tablePosition && { tablePosition }),
    ...(args.seed !== undefined && { seed: Number(args.seed) }),
  }
  const settings = { ...overrides, ...(extraExposure ? { [EXTRA_EXPOSURE]: extraExposure } : {}) }
  const label =
    args.label ?? [args.order ?? 'defaultOrder', tablePosition ?? 'defaultTable', ...Object.entries(settings).map(([k, v]) => `${k}=${v}`)].join('-')
  return { options, overrides, extraExposure, refs: args.refs, label, allowMismatch: args['allow-mismatch'] }
}

/** tuning.ts source with the given constants' values replaced; throws when a constant is not declared. */
export function overrideTuning(code, overrides) {
  for (const [key, value] of Object.entries(overrides)) {
    const declaration = new RegExp(`^(export const ${key} =)[^\\n]*`, 'm')
    if (!declaration.test(code)) throw new Error(`tuning override: no constant ${key}`)
    code = code.replace(declaration, `$1 ${value}`)
  }
  return code
}
