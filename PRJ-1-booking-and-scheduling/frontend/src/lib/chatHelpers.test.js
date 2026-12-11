import { describe, expect, it } from 'vitest';
import { failureText, splitLinks } from './chatHelpers.js';

describe('links in a message', () => {
  it('turns a web address into a link and leaves the rest as text', () => {
    expect(splitLinks('Pay here:\nhttps://pay.example.test/pay_2\nThen tell me.')).toEqual([
      { text: 'Pay here:\n' },
      { href: 'https://pay.example.test/pay_2', text: 'https://pay.example.test/pay_2' },
      { text: '\nThen tell me.' },
    ]);
  });
  it('does not swallow the full stop after an address', () => {
    expect(splitLinks('Go to http://127.0.0.1:3000/pay/pay_1.')[1].href).toBe('http://127.0.0.1:3000/pay/pay_1');
  });
  it('keeps markup as plain text', () => {
    expect(splitLinks('<img src=x onerror=alert(1)>')).toEqual([{ text: '<img src=x onerror=alert(1)>' }]);
  });
  it('only links web addresses', () => {
    expect(splitLinks('javascript:alert(1)').every((p) => !p.href)).toBe(true);
  });
});

describe('failureText', () => {
  it('explains a lost conversation, a rate limit and an outage in plain words', () => {
    expect(failureText({ status: 404 })).toMatch(/no longer on the server/);
    expect(failureText({ status: 429 })).toMatch(/very quickly/);
    expect(failureText({ status: 0 })).toMatch(/did not answer/);
    expect(failureText(undefined)).toMatch(/did not answer/);
  });
});
