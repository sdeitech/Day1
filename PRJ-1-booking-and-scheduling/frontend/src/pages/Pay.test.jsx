import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';
import { callsTo, mockServer } from '../test-utils.jsx';

afterEach(() => vi.unstubAllGlobals());
const show = () => render(<MemoryRouter initialEntries={['/pay/pay_5']}><App /></MemoryRouter>);

describe('the stand-in payment page', () => {
  it('shows the order and the total, takes no card details, and tells the person to go back to the chat', async () => {
    const calls = mockServer({
      'GET /dev/payment/pay_5': { ref: 'pay_5', status: 'pending', item: '1 x Dozen red roses', date: '2026-12-18', totalCents: 7300 },
      'POST /dev/pay': { paid: true },
    });
    show();
    expect(await screen.findByText('1 x Dozen red roses')).toBeInTheDocument();
    expect(screen.getByText('Friday, December 18')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument(); // no card field of any kind
    expect(screen.queryByRole('button', { name: 'Open the assistant' })).not.toBeInTheDocument(); // its own page, no chat
    fireEvent.click(screen.getByRole('button', { name: 'Pay $73.00' }));
    expect(await screen.findByText(/Payment received/)).toBeInTheDocument();
    expect(screen.getByText(/tell the assistant that you have paid/)).toBeInTheDocument();
    expect(callsTo(calls, 'POST', '/dev/pay')[0].body).toEqual({ paymentRef: 'pay_5' });
  });

  it('says so when the payment cannot be found', async () => {
    mockServer({ 'GET /dev/payment/pay_5': { __status: 404, error: 'not_found' } });
    show();
    expect(await screen.findByText(/could not find that payment/)).toBeInTheDocument();
  });

  it('shows an already paid payment as paid, with no second Pay button', async () => {
    mockServer({ 'GET /dev/payment/pay_5': { ref: 'pay_5', status: 'paid', item: '1 x Dozen red roses', date: '2026-12-18', totalCents: 7300 } });
    show();
    expect(await screen.findByText(/Payment received/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument();
  });
});
