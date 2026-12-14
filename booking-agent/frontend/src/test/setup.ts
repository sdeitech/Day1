import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.localStorage.clear()
})

// jsdom has no scrollIntoView
window.HTMLElement.prototype.scrollIntoView = vi.fn()

// Deterministic idempotency keys in tests
if (!globalThis.crypto) {
  // @ts-expect-error - minimal shim
  globalThis.crypto = {}
}
