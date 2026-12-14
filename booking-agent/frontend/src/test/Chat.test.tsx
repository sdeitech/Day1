import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../App'
import { card, chatReply, mockFetch } from './fixtures'

function signIn() {
  window.localStorage.setItem('booking-agent.token', 'tok-test')
  window.localStorage.setItem('booking-agent.user', JSON.stringify({ id: 1, display_name: 'Yamini' }))
}

describe('Chat messaging', () => {
  it('shows the welcome message and the offline mode indicator', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({ 'GET /api/bookings': () => ({ body: [] }) }))
    render(<App />)

    expect(await screen.findByText(/TEST SYSTEM simulation/i)).toBeInTheDocument()
    expect(screen.getByTestId('mode-indicator')).toHaveTextContent(/offline mode/i)
  })

  it('sends a message and renders the agent reply', async () => {
    signIn()
    const fetchMock = mockFetch({
      'GET /api/bookings': () => ({ body: [] }),
      'POST /api/chat': () => ({ body: chatReply() }),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    await userEvent.type(screen.getByLabelText('Message'), 'Send 12 red roses to Priya tomorrow')
    await userEvent.click(screen.getByTestId('send-button'))

    expect(await screen.findByText('What is the full delivery address?')).toBeInTheDocument()
    expect(screen.getByText('Send 12 red roses to Priya tomorrow')).toBeInTheDocument()

    const chatCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/api/chat'))!
    expect(JSON.parse(String(chatCall[1].body))).toEqual({
      message: 'Send 12 red roses to Priya tomorrow',
      conversation_id: null,
    })
    expect(new Headers(chatCall[1].headers).get('Authorization')).toBe('Bearer tok-test')
  })

  it('shows a typing indicator while the agent is thinking', async () => {
    signIn()
    let release: (value: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo) => {
      const url = String(input)
      if (url.endsWith('/api/bookings')) {
        return Promise.resolve(new Response('[]', { status: 200 }))
      }
      return new Promise<Response>((resolve) => { release = resolve })
    }))
    render(<App />)

    await userEvent.type(screen.getByLabelText('Message'), 'hello')
    await userEvent.click(screen.getByTestId('send-button'))

    expect(await screen.findByTestId('typing-indicator')).toBeInTheDocument()

    release(new Response(JSON.stringify(chatReply({ reply: 'Hi there!' })), { status: 200 }))
    await waitFor(() => expect(screen.queryByTestId('typing-indicator')).not.toBeInTheDocument())
    expect(screen.getByText('Hi there!')).toBeInTheDocument()
  })

  it('sends an option chip value when it is clicked', async () => {
    signIn()
    const fetchMock = mockFetch({
      'GET /api/bookings': () => ({ body: [] }),
      'POST /api/chat': () => ({
        body: chatReply({
          reply: 'Which flowers?',
          options: [{ label: 'Rose', value: '/pick flower_type=rose', kind: 'slot' }],
        }),
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    await userEvent.type(screen.getByLabelText('Message'), 'I want flowers')
    await userEvent.click(screen.getByTestId('send-button'))
    await userEvent.click(await screen.findByRole('button', { name: 'Rose' }))

    await waitFor(() => {
      const chatCalls = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/api/chat'))
      expect(JSON.parse(String(chatCalls[1][1].body)).message).toBe('/pick flower_type=rose')
    })
  })

  it('renders a confirmation card returned by the agent', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({
      'GET /api/bookings': () => ({ body: [] }),
      'POST /api/chat': () => ({ body: chatReply({ reply: 'Here is your card', confirmation_card: card }) }),
    }))
    render(<App />)

    await userEvent.type(screen.getByLabelText('Message'), '/pick sku=FLW-ROSE-RED')
    await userEvent.click(screen.getByTestId('send-button'))

    const confirmationCard = await screen.findByTestId('confirmation-card')
    expect(within(confirmationCard).getByTestId('card-total')).toHaveTextContent('INR 1440.00')
  })

  it('tells the user when the agent fell back to offline mode', async () => {
    signIn()
    vi.stubGlobal('fetch', mockFetch({
      'GET /api/bookings': () => ({ body: [] }),
      'POST /api/chat': () => ({
        body: chatReply({ fallback_notice: 'Claude could not be reached, so I switched to offline mode.' }),
      }),
    }))
    render(<App />)

    await userEvent.type(screen.getByLabelText('Message'), 'hello')
    await userEvent.click(screen.getByTestId('send-button'))
    expect(await screen.findByText(/switched to offline mode/i)).toBeInTheDocument()
  })

  it('does not send an empty message', async () => {
    signIn()
    const fetchMock = mockFetch({ 'GET /api/bookings': () => ({ body: [] }) })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    expect(screen.getByTestId('send-button')).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Message'), '   ')
    expect(screen.getByTestId('send-button')).toBeDisabled()
  })
})
