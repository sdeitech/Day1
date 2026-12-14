import { buildForm, CLINICAL } from './form-schemas';
import { applyPatch } from './form-logic';
import {
  Provenance,
  buildPieces,
  describeSpan,
  exportProvenance,
  fallbackProvenance,
  filterRows,
  lowConfidence,
  mapOrigin,
  markManual,
  mergeProvenance,
  methodLabel,
  normalizeProvenance,
  originCounts,
  pathMatches,
  pieceLines,
  populatedPaths,
  provRows,
  reconcileProvenance,
  shiftRows,
  sortRows,
  userEditEntry,
} from './provenance';

function prov(over: Partial<Provenance> = {}): Provenance {
  return { value: 'x', origin: 'extracted', quote: 'q', start: 0, end: 1, line: 1, column: 1, turn: 1, method: 'llm', rule: null, model: 'm1', confidence: 0.9, reason: null, ...over };
}

describe('provenance', () => {
  it('maps origins tolerantly', () => {
    expect(mapOrigin('extracted')).toBe('extracted');
    expect(mapOrigin('User Edit')).toBe('user_edit');
    expect(mapOrigin('manual')).toBe('user_edit');
    expect(mapOrigin('carried')).toBe('carried');
    expect(mapOrigin('weird')).toBe('inferred');
    expect(mapOrigin(undefined)).toBe('inferred');
  });

  it('normalizes entries: invalid offsets become null, confidence is clamped', () => {
    const p = normalizeProvenance({ value: 1, origin: 'normalized', start: 9, end: 3, confidence: 4, method: 'rules', rule: 'bp_over' });
    expect(p?.start).toBeNull();
    expect(p?.end).toBeNull();
    expect(p?.confidence).toBe(1);
    expect(normalizeProvenance('nope')).toBeNull();
    expect(normalizeProvenance({ origin: 'user_edit' })?.method).toBe('user');
  });

  it('describes spans and methods', () => {
    expect(describeSpan(prov({ line: 2, column: 5, start: 10, end: 14 }))).toBe('line 2, col 5 · chars 10–14');
    expect(describeSpan(prov({ origin: 'inferred', start: null, end: null }))).toBe('inferred, no direct source');
    expect(methodLabel(prov())).toBe('LLM m1');
    expect(methodLabel(prov({ method: 'rules', rule: 'pincode' }))).toBe('Rules · pincode');
  });

  describe('merge across turns', () => {
    it('keeps untouched entries as carried with their original span, and replaces updated ones', () => {
      const prev = { age: prov({ value: 54, turn: 1, start: 5, end: 7 }), sex: prov({ value: 'male', origin: 'normalized', turn: 1 }) };
      const incoming = { age: prov({ value: 56, turn: 2, origin: 'extracted' }) };
      const m = mergeProvenance(prev, incoming);
      expect(m['age'].turn).toBe(2);
      expect(m['age'].value).toBe(56);
      expect(m['sex'].origin).toBe('carried');
      expect(m['sex'].carriedFrom).toBe('normalized');
      expect(m['sex'].turn).toBe(1);
    });

    it('uses the earlier span when the server reports carried with no quote, and keeps manual edits', () => {
      const prev = { age: prov({ turn: 1, start: 3, end: 6, quote: 'fifty' }), name: userEditEntry('Ravi') };
      const incoming = { age: prov({ origin: 'carried', quote: null, start: null, end: null, turn: null, method: 'carry' }) };
      const m = mergeProvenance(prev, incoming);
      expect(m['age'].origin).toBe('carried');
      expect(m['age'].quote).toBe('fifty');
      expect(m['age'].start).toBe(3);
      expect(m['name'].origin).toBe('user_edit');
    });

    it('reconcile drops entries for emptied fields and fills gaps', () => {
      const form = buildForm(CLINICAL);
      applyPatch(form, CLINICAL, { age: 40, history: ['a', 'b'] });
      const values = form.getRawValue();
      expect(populatedPaths(CLINICAL, values).sort()).toEqual(['age', 'history[0]', 'history[1]']);
      const out = reconcileProvenance({ age: prov(), 'history[0]': prov(), sex: prov() }, CLINICAL, values, ['history'], 3);
      expect(Object.keys(out).sort()).toEqual(['age', 'history[0]', 'history[1]']);
      expect(out['history[1]'].origin).toBe('inferred');
      const typed = reconcileProvenance({}, CLINICAL, values, [], 3);
      expect(typed['age'].origin).toBe('user_edit');
    });
  });

  describe('manual edits', () => {
    it('marks a leaf as Manual edit immediately and removes it when emptied', () => {
      const form = buildForm(CLINICAL);
      form.get('age')?.setValue(30);
      let p = markManual({ age: prov() }, CLINICAL, form.getRawValue(), 'age');
      expect(p['age'].origin).toBe('user_edit');
      expect(p['age'].confidence).toBe(1);
      form.get('age')?.setValue(null);
      p = markManual(p, CLINICAL, form.getRawValue(), 'age');
      expect(p['age']).toBeUndefined();
    });

    it('re-indexes chip items, keeping origin of existing items', () => {
      const form = buildForm(CLINICAL);
      form.get('history')?.setValue(['Asthma', 'Gout']);
      const p = markManual({ 'history[0]': prov({ value: 'Diabetes' }), 'history[1]': prov({ value: 'Asthma' }) }, CLINICAL, form.getRawValue(), 'history');
      expect(p['history[0]'].value).toBe('Asthma');
      expect(p['history[0]'].origin).toBe('extracted');
      expect(p['history[1]'].origin).toBe('user_edit');
    });

    it('shifts medication rows after a removal', () => {
      const out = shiftRows({ 'medications[0].name': prov(), 'medications[1].name': prov({ value: 'B' }), 'medications[2].dose': prov({ value: 'C' }), age: prov() }, 'medications', 1);
      expect(Object.keys(out).sort()).toEqual(['age', 'medications[0].name', 'medications[1].dose']);
      expect(out['medications[1].dose'].value).toBe('C');
    });
  });

  it('builds fallback provenance from evidence when the agent sends none', () => {
    const form = buildForm(CLINICAL);
    const changed = applyPatch(form, CLINICAL, { age: 54, sex: 'male' });
    const text = 'Patient is 54 year old\nmale';
    const out = fallbackProvenance(text, { age: '54 year old' }, form.getRawValue(), CLINICAL, changed, { turn: 2, engine: 'rules', model: null });
    expect(out['age']).toEqual(jasmine.objectContaining({ origin: 'extracted', start: 11, end: 22, line: 1, column: 12, turn: 2, method: 'rules' }));
    expect(out['sex'].origin).toBe('inferred');
    expect(out['sex'].start).toBeNull();
  });

  describe('span rendering', () => {
    it('splits text and colours by origin', () => {
      const pieces = buildPieces('abcdef', [{ path: 'a', start: 1, end: 3, origin: 'extracted' }]);
      expect(pieces.map((p) => [p.text, p.origin])).toEqual([['a', null], ['bc', 'extracted'], ['def', null]]);
    });

    it('handles overlapping spans: narrowest wins, all paths listed', () => {
      const pieces = buildPieces('0123456789', [
        { path: 'outer', start: 0, end: 8, origin: 'extracted' },
        { path: 'inner', start: 3, end: 5, origin: 'normalized' },
      ]);
      expect(pieces.map((p) => p.text)).toEqual(['012', '34', '567', '89']);
      expect(pieces[1].paths).toEqual(['outer', 'inner']);
      expect(pieces[1].origin).toBe('normalized');
      expect(pieces[0].origin).toBe('extracted');
      expect(pieces[3].paths).toEqual([]);
    });

    it('ignores invalid spans and clamps to the text length', () => {
      const pieces = buildPieces('abc', [
        { path: 'bad', start: 2, end: 2, origin: 'extracted' },
        { path: 'neg', start: -1, end: 2, origin: 'extracted' },
        { path: 'far', start: 5, end: 9, origin: 'extracted' },
        { path: 'clamp', start: 1, end: 99, origin: 'inferred' },
      ]);
      expect(pieces.map((p) => p.text)).toEqual(['a', 'bc']);
      expect(pieces[1].origin).toBe('inferred');
    });

    it('splits pieces into numbered lines', () => {
      const lines = pieceLines(buildPieces('ab\ncd\n\nef', [{ path: 'x', start: 1, end: 4, origin: 'extracted' }]));
      expect(lines.length).toBe(4);
      expect(lines[0].map((p) => p.text)).toEqual(['a', 'b']);
      expect(lines[1].map((p) => p.text)).toEqual(['c', 'd']);
      expect(lines[2]).toEqual([]);
    });

    it('matches list items against an active list path', () => {
      expect(pathMatches('history', 'history[2]')).toBeTrue();
      expect(pathMatches('age', 'age')).toBeTrue();
      expect(pathMatches('age', 'age2')).toBeFalse();
      expect(pathMatches(null, 'age')).toBeFalse();
    });
  });

  describe('table, summary and export', () => {
    const map = {
      age: prov({ value: 54, confidence: 0.4 }),
      'history[0]': prov({ value: 'Diabetes', origin: 'inferred', confidence: 0.8 }),
      sex: prov({ value: 'male', origin: 'user_edit', confidence: 1 }),
    };

    it('counts origins and lists low-confidence entries (not manual edits)', () => {
      expect(originCounts(map)).toEqual({ extracted: 1, normalized: 0, inferred: 1, user_edit: 1, carried: 0 });
      expect(lowConfidence(map).map((l) => l.path)).toEqual(['age']);
      expect(lowConfidence({ a: prov({ origin: 'user_edit', confidence: 0.1 }) })).toEqual([]);
    });

    it('sorts by field, origin and confidence and filters by origin', () => {
      const rows = provRows(CLINICAL, map);
      expect(sortRows(rows, 'field', 'asc').map((r) => r.path)).toEqual(['age', 'history[0]', 'sex']);
      expect(sortRows(rows, 'confidence', 'desc').map((r) => r.path)).toEqual(['sex', 'history[0]', 'age']);
      expect(sortRows(rows, 'origin', 'asc')[0].entry.origin).toBe('extracted');
      expect(filterRows(rows, 'inferred').map((r) => r.path)).toEqual(['history[0]']);
      expect(filterRows(rows, 'all').length).toBe(3);
      expect(rows.find((r) => r.path === 'history[0]')?.label).toBe('Past medical history #1');
    });

    it('exports JSON including the transcript turns so offsets are meaningful', () => {
      const out = exportProvenance(CLINICAL, [{ id: 1, text: 'hello', source: 'text' }], map, { age: 54 }, new Date('2026-01-02T03:04:05Z')) as Record<string, unknown>;
      const round = JSON.parse(JSON.stringify(out));
      expect(round.scenario).toBe('CLINICAL');
      expect(round.exportedAt).toBe('2026-01-02T03:04:05.000Z');
      expect(round.transcript).toEqual([{ turn: 1, source: 'text', text: 'hello' }]);
      expect(round.provenance.age.value).toBe(54);
      expect(round.values).toEqual({ age: 54 });
    });
  });
});
