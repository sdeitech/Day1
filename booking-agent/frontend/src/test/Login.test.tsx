import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Login from '../components/Login'
import { mockFetch } from './fixtures'

describe('Login', () => {
  it('shows the test-system notice and a display-name field', () => {
    render(<Login onLoggedIn={vi.fn()} />)
    expect(screen.getByLabelText(/display name/i)).toBeInTheDocument()
    expect(screen.getByText(/TEST SYSTEM/i)).toBeInTheDocument()
    expect(screen.getByText(/Development authentication/i)).toBeInTheDocument()
  })

  it('rejects a name shorter than two characters without calling the API', async () => {
    const fetchMock = mockFetch({})
    vi.stubGlobal('fetch', fetchMock)
    const onLoggedIn = vi.fn()
    render(<Login onLoggedIn={onLoggedIn} />)

    await userEvent.type(screen.getByLabelText(/display name/i), 'a')
    await userEvent.click(screen.getByRole('button', { name: /continue/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 2 characters/i)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(onLoggedIn).not.toHaveBeenCalled()
  })

  it('logs in and stores the session token', async () => {
    const fetchMock = mockFetch({
      'POST /api/auth/login': () => ({
        body: { token: 'tok-123', user: { id: 1, display_name: 'Yamini' }, ai_mode: 'offline' },
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const onLoggedIn = vi.fn()
    render(<Login onLoggedIn={onLoggedIn} />)

    await userEvent.type(screen.getByLabelText(/display name/i), 'Yamini')
    await userEvent.click(screen.getByRole('button', { name: /continue/i }))

    await waitFor(() => expect(onLoggedIn).toHaveBeenCalledTimes(1))
    expect(window.localStorage.getItem('booking-agent.token')).toBe('tok-123')
    const sent = JSON.parse(String(fetchMock.mock.calls[0][1].body))
    expect(sent).toEqual({ display_name: 'Yamini' })
  })

  it('surfaces a server error', async () => {
    vi.stubGlobal('fetch', mockFetch({
      'POST /api/auth/login': () => ({ status: 422, body: { error: 'Name is invalid', code: 'validation_error' } }),
    }))
    render(<Login onLoggedIn={vi.fn()} />)
    await userEvent.type(screen.getByLabelText(/display name/i), 'Bad')
    await userEvent.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Name is invalid')
  })
})
