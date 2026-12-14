import { summarizeDetails } from './details.util';

describe('summarizeDetails', () => {
  it('extracts order lines and totals', () => {
    const v = summarizeDetails({
      currency: 'USD',
      items: [{ name: 'Pizza', quantity: 2, lineTotal: 20 }],
      subtotal: 20,
      discount: 0,
      deliveryFee: 3,
      tax: 1.5,
      total: 24.5,
      fulfillment: 'Delivery',
    });
    expect(v.lines.length).toBe(1);
    expect(v.totals.map((t) => t.key)).toEqual(['subtotal', 'discount', 'deliveryFee', 'tax', 'total']);
    expect(v.rows).toEqual([{ label: 'Fulfillment', value: 'Delivery', isDate: false }]);
    expect(v.currency).toBe('USD');
  });
  it('is safe for non-objects', () => {
    expect(summarizeDetails(null).rows).toEqual([]);
    expect(summarizeDetails('x').lines).toEqual([]);
  });
});
