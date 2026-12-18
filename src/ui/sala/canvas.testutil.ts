// jsdom has no 2D canvas: a stand-in context for tests.

/** A 2D context whose drawImage is the given function and whose every other method does nothing (gradients included). */
export function contextStub(drawImage: (...args: unknown[]) => unknown): CanvasRenderingContext2D {
  const gradient = { addColorStop() {} }
  const base: Record<string | symbol, unknown> = { drawImage, canvas: { width: 680, height: 510 } }
  return new Proxy(base, {
    get: (target, key) => (key in target ? target[key] : () => gradient),
    set: () => true,
  }) as unknown as CanvasRenderingContext2D
}
