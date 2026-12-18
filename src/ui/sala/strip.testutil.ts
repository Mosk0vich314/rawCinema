/**
 * Makes the film strip's scrollLeft behave as Chromium's does under scroll-snap-type: x mandatory, as observed in
 * headless Chromium on the production build: a position is snapped at once to the nearest mounted frame, so a position
 * over a spacer (a frame that is not mounted) lands on the first or last mounted frame. jsdom fires no scroll event
 * for it; a test fires the one the browser would send after the render.
 */
export function snapToMountedFrames(list: HTMLElement, pitch: number): void {
  let left = list.scrollLeft
  Object.defineProperty(list, 'scrollLeft', {
    configurable: true,
    get: () => left,
    set(value: number) {
      const spacer = list.firstElementChild
      const first = spacer?.classList.contains('sala-strip-spacer') ? Math.round(parseFloat((spacer as HTMLElement).style.width) / pitch) : 0
      const last = first + list.querySelectorAll('[role="option"]').length - 1
      left = Math.max(first, Math.min(last, Math.round(value / pitch))) * pitch
    },
  })
}
