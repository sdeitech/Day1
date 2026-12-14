import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../App'
import { card, chatReply, flowerBooking, mockFetch } from './fixtures'

function signIn() {
  window.localStorage.setItem('booking-agent.token', 'tok-test')
  window.localStorage.setItem('booking-agent.user', JSON.stringify({ id: 1, display_name: 'Yamini' }))
}

async function showCard() {
  await userEvent.type(screen.getByLabelText('Message'), '/pick sku=FLW-ROSE-RED')
  await userEvent.click(screen.getByTestId('send-button'))
  return screen.findByTestId('confirm-button')
}

describe('Confirm button', () => {
  it('posts the confirmation hash and an Idempotency-Key header', async () => {
    signIn()
    const fetchMock = mockFetch({
      'GET /api/bookings': () => ({ body: [] }),
      'POST /api/chat': () => ({ body: chatReply({ confirmation_card: card }) }),
      'POST /api/bookings/1/confirm': () => ({ body: flowerBooking }),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    await userEvent.click(await showCard())

    await waitFor(() => {
      const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/confirm'))
      expect(call).toBeTruthy()
    })
    const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/confirm'))!
    const headers = new Headers(call[1].headers)
    expect(headers.get('Idempotency-Key')).toBeTruthy()
    expect(JSON.parse(String(call[1].body))).toEqual({ confirmation_hash: 'a'.repeat(64) })

    expect(await screen.findByText(/is confirmed with TEST PROVIDER/i)).toBeInTheDocument()
  })

  it('reuses the same Idempotency-Key when Confirm is pressed twice', async () => {
    signIn()
    const fetchMock = mockFetch({
      'GET /api/bookings': () => ({ body: [] }),
      'POST /api/chat': () => ({ body: chatReply({ confirmation_card: card }) }),
      'POST /api/bookings/1/confirm': () => ({ body: flowerBooking }),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    const button = await showCard()
    await userEvent.click(button)
    await waitFor(() => expect(button).toBeEnabled())
    await userEvent.click(button)

    await waitFor(() => {
      const confirmCalls = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/confirm'))
      expect(confirmCalls).toHaveLength(2)
      const keys = confirmCalls.map((c) => new Headers(c[1].headers).get('Idempotency-Key'))
      expect(keys[0]).toBe(keys[1])
    })
  })

  it('reports a booking that needs attention instead of claiming success', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({
      'GET /api/bookings': () => ({ body: [] }),
      'POST /api/chat': () => ({ body: chatReply({ confirmation_card: card }) }),
      'POST /api/bookings/1/confirm': () => ({
        status: 202,
        body: {
          ...flowerBooking,
          status: 'needs_attention',
          needs_attention_reason: 'Provider timed out and no matching record was found yet.',
        },
      }),
    }))
    render(<App />)
    await userEvent.click(await showCard())

    expect(await screen.findByText(/could not be verified yet/i)).toBeInTheDocument()
    expect(screen.getByText(/queued for reconciliation/i)).toBeInTheDocument()
  })

  it('asks for a fresh confirmation when the price changed', async () => {
    signIn()
    const repriced = { ...card, total_amount: '1800.00', confirmation_hash: 'b'.repeat(64) }
    vi.stubGlobal('fetch', mockFetch({
      'GET /api/bookings': () => ({ body: [] }),
      'POST /api/chat': () => ({ body: chatReply({ confirmation_card: card }) }),
      'POST /api/bookings/1/confirm': () => ({
        status: 409,
        body: {
          error: 'The price changed from 1440.00 to 1800.00 INR.',
          code: 'price_changed',
          data: { new_total: '1800.00' },
        },
      }),
      'GET /api/bookings/1/card': () => ({ body: repriced }),
    }))
    render(<App />)
    await userEvent.click(await showCard())

    expect(await screen.findByText(/The price changed from 1440.00 to 1800.00/)).toBeInTheDocument()
    await waitFor(() => {
      const totals = screen.getAllByTestId('card-total')
      expect(totals[totals.length - 1]).toHaveTextContent('INR 1800.00')
    })
  })

  it('surfaces a stale-card rejection', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({
      'GET /api/bookings': () => ({ body: [] }),
      'POST /api/chat': () => ({ body: chatReply({ confirmation_card: card }) }),
      'POST /api/bookings/1/confirm': () => ({
        status: 409,
        body: { error: 'Booking details changed since the card was shown.', code: 'confirmation_hash_mismatch' },
      }),
    }))
    render(<App />)
    await userEvent.click(await showCard())
    expect(await screen.findByText(/details changed since the card was shown/i)).toBeInTheDocument()
  })
})
