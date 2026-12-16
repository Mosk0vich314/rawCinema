import '@testing-library/jest-dom/vitest'
import 'fake-indexeddb/auto' // IndexedDB and its request classes for idb; tests replace the factory to reset

// jsdom's Blob lacks arrayBuffer() and text(); the app relies on them in browsers, so the tests supply them.
if (typeof Blob.prototype.arrayBuffer !== 'function') {
  Blob.prototype.arrayBuffer = function (this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(this)
    })
  }
}
