import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../App'
import { doctorBooking, flowerBooking, mockFetch } from './fixtures'

function signIn() {
  window.localStorage.setItem('booking-agent.token', 'tok-test')
  window.localStorage.setItem('booking-agent.user', JSON.stringify({ id: 1, display_name: 'Yamini' }))
}

const baseRoutes = {
  'GET /api/test-tools/scenarios': () => ({ body: { scenarios: [] } }),
  'GET /api/test-tools/fault': () => ({ body: { scenario: 'none', domain: null, one_shot: true } }),
}

describe('My Bookings', () => {
  it('lists bookings with their status indicators', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({
      ...baseRoutes,
      'GET /api/bookings': () => ({ body: [flowerBooking, doctorBooking] }),
    }))
    render(<App />)

    expect(await screen.findByTestId('booking-BK-ABCDE12345')).toBeInTheDocument()
    expect(screen.getByTestId('booking-count')).toHaveTextContent('2')
    expect(screen.getByTestId('status-confirmed')).toHaveTextContent(/confirmed/i)
    expect(screen.getByTestId('status-pending_confirmation')).toHaveTextContent(/awaiting confirm/i)
    expect(screen.getByText(/12 × Red Roses/)).toBeInTheDocument()
    expect(screen.getByText(/Dr. Asha Rao/)).toBeInTheDocument()
  })

  it('shows an empty state when there is nothing booked', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({ ...baseRoutes, 'GET /api/bookings': () => ({ body: [] }) }))
    render(<App />)
    expect(await screen.findByText(/No bookings yet/i)).toBeInTheDocument()
  })

  it('tracks a booking and reports its provider reference', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({
      ...baseRoutes,
      'GET /api/bookings': () => ({ body: [flowerBooking] }),
      'GET /api/bookings/1': () => ({ body: flowerBooking }),
    }))
    render(<App />)

    const booking = await screen.findByTestId('booking-BK-ABCDE12345')
    await userEvent.click(within(booking).getByRole('button', { name: /track/i }))

    expect(await screen.findByText(/provider ref TP-FLO-ABC123/i)).toBeInTheDocument()
  })

  it('cancels a booking and reports the new status', async () => {
    signIn()
    const fetchMock = mockFetch({
      ...baseRoutes,
      'GET /api/bookings': () => ({ body: [flowerBooking] }),
      'POST /api/bookings/1/cancel': () => ({ body: { ...flowerBooking, status: 'cancelled' } }),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    const booking = await screen.findByTestId('booking-BK-ABCDE12345')
    await userEvent.click(within(booking).getByRole('button', { name: /^cancel$/i }))

    expect(await screen.findByText(/is cancelled\. Nothing was charged/i)).toBeInTheDocument()
  })

  it('reports a cancellation the provider refused', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({
      ...baseRoutes,
      'GET /api/bookings': () => ({ body: [flowerBooking] }),
      'POST /api/bookings/1/cancel': () => ({
        status: 502,
        body: { error: 'Provider rejected the cancellation request', code: 'cancel_failed' },
      }),
    }))
    render(<App />)

    const booking = await screen.findByTestId('booking-BK-ABCDE12345')
    await userEvent.click(within(booking).getByRole('button', { name: /^cancel$/i }))
    expect(await screen.findByText(/booking is unchanged/i)).toBeInTheDocument()
  })

  it('changes a flower delivery address through the modal', async () => {
    signIn()
    const fetchMock = mockFetch({
      ...baseRoutes,
      'GET /api/bookings': () => ({ body: [flowerBooking] }),
      'PATCH /api/bookings/1/address': () => ({
        body: {
          ...flowerBooking,
          details: { ...flowerBooking.details, delivery_address: '19 Cunningham Road, Bengaluru 560052' },
        },
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    const booking = await screen.findByTestId('booking-BK-ABCDE12345')
    await userEvent.click(within(booking).getByRole('button', { name: /change address/i }))

    const field = screen.getByLabelText(/new delivery address/i)
    await userEvent.clear(field)
    await userEvent.type(field, '19 Cunningham Road, Bengaluru 560052')
    await userEvent.click(screen.getByRole('button', { name: /update address/i }))

    expect(await screen.findByText(/19 Cunningham Road/)).toBeInTheDocument()
    const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/address'))!
    expect(JSON.parse(String(call[1].body))).toEqual({
      delivery_address: '19 Cunningham Road, Bengaluru 560052',
    })
  })

  it('reschedules a doctor appointment through the modal', async () => {
    signIn()
    const fetchMock = mockFetch({
      ...baseRoutes,
      'GET /api/bookings': () => ({ body: [doctorBooking] }),
      'PATCH /api/bookings/2/reschedule': () => ({
        body: {
          ...doctorBooking,
          details: { ...doctorBooking.details, appointment_date: '2030-02-04', slot_time: '16:00' },
        },
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    const booking = await screen.findByTestId('booking-BK-FFFFF55555')
    await userEvent.click(within(booking).getByRole('button', { name: /reschedule/i }))

    const slot = screen.getByLabelText(/new slot/i)
    await userEvent.clear(slot)
    await userEvent.type(slot, '16:00')
    await userEvent.click(screen.getByRole('button', { name: /move appointment/i }))

    expect(await screen.findByText(/moved to 2030-02-04 at 16:00/i)).toBeInTheDocument()
    const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/reschedule'))!
    expect(JSON.parse(String(call[1].body)).slot_time).toBe('16:00')
  })

  it('does not offer edit actions on a cancelled booking', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({
      ...baseRoutes,
      'GET /api/bookings': () => ({ body: [{ ...flowerBooking, status: 'cancelled' }] }),
    }))
    render(<App />)

    const booking = await screen.findByTestId('booking-BK-ABCDE12345')
    expect(within(booking).queryByRole('button', { name: /change address/i })).not.toBeInTheDocument()
    expect(within(booking).queryByRole('button', { name: /^cancel$/i })).not.toBeInTheDocument()
    expect(within(booking).getByRole('button', { name: /track/i })).toBeInTheDocument()
  })

  it('shows the needs-attention reason prominently', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({
      ...baseRoutes,
      'GET /api/bookings': () => ({
        body: [{
          ...flowerBooking,
          status: 'needs_attention',
          needs_attention_reason: 'Provider timed out; reconciliation in progress.',
        }],
      }),
    }))
    render(<App />)
    expect(await screen.findByText(/reconciliation in progress/i)).toBeInTheDocument()
    expect(screen.getByTestId('status-needs_attention')).toBeInTheDocument()
  })
})

describe('Test tools', () => {
  it('arms a provider failure scenario', async () => {
    signIn()
    const fetchMock = mockFetch({
      'GET /api/bookings': () => ({ body: [] }),
      'GET /api/test-tools/scenarios': () => ({
        body: {
          scenarios: [
            { value: 'none', label: 'Normal successful booking' },
            { value: 'timeout_after_commit', label: 'Provider timeout AFTER commit' },
          ],
        },
      }),
      'GET /api/test-tools/fault': () => ({ body: { scenario: 'none', domain: null, one_shot: true } }),
      'PUT /api/test-tools/fault': () => ({
        body: { scenario: 'timeout_after_commit', domain: 'flower', one_shot: true },
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    await userEvent.selectOptions(
      await screen.findByLabelText(/provider failure scenario/i), 'timeout_after_commit',
    )
    await userEvent.selectOptions(screen.getByLabelText(/apply to/i), 'flower')
    await userEvent.click(screen.getByRole('button', { name: /arm scenario/i }))

    expect(await screen.findByTestId('armed-scenario')).toHaveTextContent('timeout_after_commit')
    const call = fetchMock.mock.calls.find((c) => (c[1]?.method ?? '') === 'PUT')!
    expect(JSON.parse(String(call[1].body))).toEqual({
      scenario: 'timeout_after_commit', domain: 'flower', one_shot: true,
    })
  })

  it('runs reconciliation and reports the outcome', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({
      ...baseRoutes,
      'GET /api/bookings': () => ({ body: [] }),
      'POST /api/bookings/reconcile': () => ({ body: { checked: 2, resolved: 1, still_pending: 1 } }),
    }))
    render(<App />)

    await userEvent.click(await screen.findByRole('button', { name: /run reconciliation/i }))
    expect(await screen.findByText(/checked 2, resolved 1, still pending 1/i)).toBeInTheDocument()
  })
})
