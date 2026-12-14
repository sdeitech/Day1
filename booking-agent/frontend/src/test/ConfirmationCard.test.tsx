import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ConfirmationCardView from '../components/ConfirmationCardView'
import { card } from './fixtures'

describe('ConfirmationCardView', () => {
  it('renders every booking detail, the total and the provider label', () => {
    render(<ConfirmationCardView card={card} onConfirm={vi.fn()} />)
    expect(screen.getByText('Flower delivery for Priya')).toBeInTheDocument()
    expect(screen.getByText('BK-ABCDE12345')).toBeInTheDocument()
    expect(screen.getByTestId('card-total')).toHaveTextContent('INR 1440.00')
    expect(screen.getByText(/Item: 12 x Red Roses/)).toBeInTheDocument()
    expect(screen.getByText(/TEST PROVIDER/)).toBeInTheDocument()
  })

  it('states that nothing is booked until Confirm is pressed', () => {
    render(<ConfirmationCardView card={card} onConfirm={vi.fn()} />)
    expect(screen.getByText(/Nothing is booked yet/i)).toBeInTheDocument()
  })

  it('shows the confirmation hash that ties the click to these details', () => {
    render(<ConfirmationCardView card={card} onConfirm={vi.fn()} />)
    expect(screen.getByText(/^hash:/)).toBeInTheDocument()
  })

  it('calls onConfirm with the card when the button is pressed', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    render(<ConfirmationCardView card={card} onConfirm={onConfirm} />)
    await userEvent.click(screen.getByTestId('confirm-button'))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(card))
  })

  it('disables the button while the booking is being placed', async () => {
    let release: () => void = () => {}
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => { release = resolve }))
    render(<ConfirmationCardView card={card} onConfirm={onConfirm} />)

    await userEvent.click(screen.getByTestId('confirm-button'))
    expect(screen.getByTestId('confirm-button')).toBeDisabled()
    expect(screen.getByTestId('confirm-button')).toHaveTextContent(/placing booking/i)

    release()
    await waitFor(() => expect(screen.getByTestId('confirm-button')).toBeEnabled())
  })
})
