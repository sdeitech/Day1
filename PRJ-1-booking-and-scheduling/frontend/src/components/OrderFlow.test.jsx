import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import OrderFlow from './OrderFlow.jsx';
import { callsTo, mockServer, renderApp } from '../test-utils.jsx';

const product = { id: 'rose_dozen', name: 'Dozen red roses', priceCents: 6500, occasions: ['birthday'] };
const QUOTE = { quoteId: 'quote_1', itemsCents: 6500, deliveryCents: 800, totalCents: 7300, expiresAt: '2026-12-11T12:15:00' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); // only the clock date, so timers and promises behave
  vi.setSystemTime(new Date(2026, 11, 11, 12, 0, 0)); // Friday 11 December 2026
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function ready() {
  await waitFor(() => expect(screen.queryByText('Sign in to order.')).not.toBeInTheDocument());
}
function fillIn({ date = 'Monday, December 14', address = '12 Example Street', zip = '60601' } = {}) {
  if (date) fireEvent.click(screen.getByRole('button', { name: date }));
  fireEvent.change(screen.getByPlaceholderText('12 Example Street'), { target: { value: address } });
  fireEvent.change(screen.getByPlaceholderText('60601'), { target: { value: zip } });
}
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'See the total' }));

describe('the flower order panel', () => {
  it('starts tomorrow and switches Sundays off', async () => {
    mockServer();
    renderApp(<OrderFlow product={product} onClose={() => {}} />, { token: 'demo-token-1' });
    await ready();
    expect(screen.getByRole('button', { name: 'Saturday, December 12' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Friday, December 11' })).not.toBeInTheDocument(); // today is not offered
    expect(screen.getByRole('button', { name: 'Sunday, December 13, no delivery on Sundays' })).toBeDisabled();
  });

  it('asks for what is missing next to each box, and sends nothing', async () => {
    const calls = mockServer();
    renderApp(<OrderFlow product={product} onClose={() => {}} />, { token: 'demo-token-1' });
    await ready();
    submit();
    expect(screen.getByText('Choose a delivery day.')).toBeInTheDocument();
    expect(screen.getByText('Enter the street number and street name.')).toBeInTheDocument();
    expect(screen.getByText('Enter a 5-digit zip code.')).toBeInTheDocument();
    expect(callsTo(calls, 'POST', '/api/shop/quotes')).toHaveLength(0);
  });

  it('cannot be submitted when signed out', async () => {
    mockServer();
    renderApp(<OrderFlow product={product} onClose={() => {}} />);
    expect(await screen.findByText('Sign in to order.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'See the total' })).toBeDisabled();
  });

  it('puts the server\'s "we do not deliver there" on the zip box, in the screen\'s own words', async () => {
    mockServer({ 'POST /api/shop/quotes': { __status: 409, error: 'OUT_OF_AREA', message: 'We do not deliver to that postcode.' }, 'GET /api/shop/stock': { inStock: 10 } });
    renderApp(<OrderFlow product={product} onClose={() => {}} />, { token: 'demo-token-1' });
    await ready();
    fillIn({ zip: '90210' });
    submit();
    expect(await screen.findByText(/We do not deliver to that zip code/)).toBeInTheDocument();
    expect(screen.queryByText(/postcode/)).not.toBeInTheDocument();
  });

  it('goes from details to a paid order, with the server working out every price', async () => {
    const calls = mockServer({
      'GET /api/shop/stock': { inStock: 10 },
      'POST /api/shop/quotes': QUOTE,
      'POST /api/shop/payments': { paymentRef: 'pay_1', paymentUrl: 'https://pay.example.test/pay_1' },
      'POST /dev/pay': { ok: true },
      'POST /api/shop/orders': { orderId: 'order_1', date: '2026-12-14', window: 'morning', totalCents: 7300, confirmationSent: true },
    });
    renderApp(<OrderFlow product={product} onClose={() => {}} />, { token: 'demo-token-1' });
    await ready();

    fillIn();
    expect(await screen.findByText('10 available for Mon, Dec 14.')).toBeInTheDocument();
    submit();

    expect(await screen.findByText('$73.00')).toBeInTheDocument(); // items 65.00 + delivery 8.00, from the server
    expect(screen.getByText('$8.00')).toBeInTheDocument();
    expect(callsTo(calls, 'POST', '/api/shop/quotes')[0].body).toEqual({ productId: 'rose_dozen', quantity: 1, postcode: '60601', address: '12 Example Street', date: '2026-12-14', window: 'morning' });
    expect(screen.getByText(/The price is held for 15:00/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Continue to payment' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Simulate paying $73.00' }));

    expect(await screen.findByText('Your order is placed.')).toBeInTheDocument();
    expect(callsTo(calls, 'POST', '/api/shop/payments')[0].body).toEqual({ quoteId: 'quote_1' });
    expect(callsTo(calls, 'POST', '/dev/pay')[0].body).toEqual({ paymentRef: 'pay_1' });
    expect(callsTo(calls, 'POST', '/api/shop/orders')[0].body).toEqual({ quoteId: 'quote_1', paymentRef: 'pay_1' });
    expect(screen.getByText(/A confirmation message was sent/)).toBeInTheDocument();
  });

  it('stops the order on an expired price', async () => {
    mockServer({
      'GET /api/shop/stock': { inStock: 10 },
      'POST /api/shop/quotes': { ...QUOTE, expiresAt: '2026-12-11T11:59:00' }, // already past
    });
    renderApp(<OrderFlow product={product} onClose={() => {}} />, { token: 'demo-token-1' });
    await ready();
    fillIn();
    submit();
    expect(await screen.findByText(/This price expired/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeDisabled();
  });

  it('closes on Escape', async () => {
    mockServer();
    const onClose = vi.fn();
    renderApp(<OrderFlow product={product} onClose={onClose} />, { token: 'demo-token-1' });
    await ready();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
