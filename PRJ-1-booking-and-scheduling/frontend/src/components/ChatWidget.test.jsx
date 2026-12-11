import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import ChatWidget from './ChatWidget.jsx';
import Header from './Header.jsx';
import { callsTo, mockServer, renderApp } from '../test-utils.jsx';

afterEach(() => vi.unstubAllGlobals());

const open = () => fireEvent.click(screen.getByRole('button', { name: 'Open the assistant' }));
const type = (text) => {
  fireEvent.change(screen.getByLabelText('Message the assistant'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};
// Inside the chat there is nothing to click except the message box, Send, New chat and Close.
const chatButtons = () => within(screen.getByRole('dialog', { name: 'Assistant' })).getAllByRole('button').map((b) => b.textContent);

describe('the assistant chat', () => {
  it('opens with a greeting and nothing to click except Send, New chat and Close', () => {
    mockServer();
    renderApp(<ChatWidget />);
    open();
    expect(screen.getByText(/I can book, move or cancel a clinic appointment/)).toBeInTheDocument();
    expect(chatButtons().sort()).toEqual(['Close', 'New chat', 'Send']);
    expect(screen.queryByText(/Demo brain|Live model|How the assistant decided/)).not.toBeInTheDocument();
  });

  it('is typed all the way through: a request, a choice and a yes are all ordinary messages', async () => {
    const replies = [
      { sessionId: 's1', status: 'reply', reply: 'Here are the openings:\n1. 9:00 AM with Dr. Example\n2. 9:30 AM with Dr. Example\n\nWhich one would you like?' },
      { sessionId: 's1', status: 'confirm', reply: 'Book a check-up on Thursday at 9:30 AM?\n\nReply “yes” to go ahead, or “no” to leave it.' },
      { sessionId: 's1', status: 'done', reply: 'You are booked.' },
    ];
    const calls = mockServer({ 'POST /chat': (_c, all) => replies[callsTo(all, 'POST', '/chat').length - 1] });
    renderApp(<ChatWidget />, { token: 'demo-token-1' });
    open();
    type('I need a check-up on Thursday morning');
    await screen.findByText(/Which one would you like/);
    expect(chatButtons().sort()).toEqual(['Close', 'New chat', 'Send']); // no quick replies appeared
    type('the second one');
    await screen.findByText(/Reply “yes” to go ahead/);
    expect(chatButtons().sort()).toEqual(['Close', 'New chat', 'Send']); // and no Yes or No card
    expect(callsTo(calls, 'POST', '/chat/s1/confirm')).toHaveLength(0);
    type('yes please');
    await screen.findByText('You are booked.');
    const sent = callsTo(calls, 'POST', '/chat').map((c) => c.body.message);
    expect(sent).toEqual(['I need a check-up on Thursday morning', 'the second one', 'yes please']);
    expect(callsTo(calls, 'POST', '/chat')[2].body.sessionId).toBe('s1');
  });

  it('keeps the line breaks of a list, and makes a payment address a link', async () => {
    mockServer({ 'POST /chat': { sessionId: 's1', status: 'reply', reply: 'Here is your secure payment page:\nhttps://pay.example.test/pay_5\n\nTell me when you have paid.' } });
    renderApp(<ChatWidget />, { token: 'demo-token-1' });
    open();
    type('yes');
    const link = await screen.findByRole('link', { name: 'https://pay.example.test/pay_5' });
    expect(link).toHaveAttribute('href', 'https://pay.example.test/pay_5');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('sends the page the person is on, so "book it" has a meaning', async () => {
    const calls = mockServer({ 'POST /chat': { sessionId: 's1', status: 'reply', reply: 'ok' } });
    renderApp(<ChatWidget />, { route: '/flowers' });
    open();
    type('hello');
    await screen.findByText('ok');
    expect(callsTo(calls, 'POST', '/chat')[0].body).toEqual({ message: 'hello', page: 'shop' });
  });

  it('shows who a conversation was passed to, with the reference', async () => {
    mockServer({ 'POST /chat': { sessionId: 's1', status: 'handoff', reply: 'I have passed this to our staff.', ticketId: 'tkt_1' } });
    renderApp(<ChatWidget />, { token: 'demo-token-1' });
    open();
    type('let me talk to a person');
    expect(await screen.findByText(/reference tkt_1/)).toBeInTheDocument();
  });

  it('when asked to sign in, carries on with the same request once the person signs in from the menu', async () => {
    const calls = mockServer({
      'POST /chat': (_c, all) => (callsTo(all, 'POST', '/chat').length === 1
        ? { sessionId: 's1', status: 'signin', reply: 'Please sign in first, from the menu at the top right.' }
        : { sessionId: 's2', status: 'reply', reply: 'Which day would you like to come in?' }),
    });
    renderApp(<><Header /><ChatWidget /></>);
    open();
    type('I need an appointment');
    await screen.findByText(/Please sign in first/);
    fireEvent.click(screen.getByText('Sign in'));
    fireEvent.click(await screen.findByRole('button', { name: 'Alex Morgan' }));
    expect(await screen.findByText('Which day would you like to come in?')).toBeInTheDocument();
    const [first, second] = callsTo(calls, 'POST', '/chat');
    expect(second.headers['x-session-token']).toBe('demo-token-1');
    expect(second.body.message).toBe(first.body.message);
    expect(second.body.sessionId).toBeUndefined();
    expect(screen.getAllByText('I need an appointment')).toHaveLength(1); // not repeated on screen
  });

  it('starts a fresh conversation when the signed-in person changes otherwise', async () => {
    mockServer({ 'POST /chat': { sessionId: 's1', status: 'reply', reply: 'Hello there' } });
    renderApp(<><Header /><ChatWidget /></>, { token: 'demo-token-1' });
    open();
    type('hi');
    await screen.findByText('Hello there');
    fireEvent.click(await screen.findByText('Alex Morgan'));
    fireEvent.click(await screen.findByRole('button', { name: /Sam Rivera/ }));
    await waitFor(() => expect(screen.queryByText('Hello there')).not.toBeInTheDocument());
  });

  it('New chat clears the conversation', async () => {
    mockServer({ 'POST /chat': { sessionId: 's1', status: 'reply', reply: 'Hello there' } });
    renderApp(<ChatWidget />, { token: 'demo-token-1' });
    open();
    type('hi');
    await screen.findByText('Hello there');
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.queryByText('Hello there')).not.toBeInTheDocument();
  });

  it('says so in plain words when the server is down, and the person can try again', async () => {
    mockServer({ 'POST /chat': new Error('offline') });
    renderApp(<ChatWidget />);
    open();
    type('hi');
    expect(await screen.findByText(/The server did not answer/)).toBeInTheDocument();
    expect(screen.getByLabelText('Message the assistant')).toBeEnabled();
  });

  it('keeps a conversation that started before the server said who the demo people are', async () => {
    mockServer({ 'POST /chat': { sessionId: 's1', status: 'reply', reply: 'Started early' } });
    renderApp(<ChatWidget />, { token: 'demo-token-1' });
    open();
    type('hi'); // sent before /dev/info has answered
    await screen.findByText('Started early');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText('Started early')).toBeInTheDocument(); // and the chat was not wiped
  });

  it('does not send an empty message', () => {
    const calls = mockServer();
    renderApp(<ChatWidget />);
    open();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(callsTo(calls, 'POST', '/chat')).toHaveLength(0);
  });
});
