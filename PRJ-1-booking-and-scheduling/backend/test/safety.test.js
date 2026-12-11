import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeConfig, assertSafePaymentBase } from '../src/config.js';

// The whole project: the backend and frontend folders sit side by side under it.
const root = fileURLToPath(new URL('../..', import.meta.url));

function files(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', '.git', 'var'].includes(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else if (['.js', '.jsx', '.json', '.md', '.example', '.html', '.css'].includes(extname(path)) || name === '.env.example') out.push(path);
  }
  return out;
}

test('the payment page can only be this app or a reserved example address, never a real provider', () => {
  for (const ok of ['https://pay.example.test/', 'http://127.0.0.1:3000/pay/', 'http://localhost:5173/pay/']) assert.equal(assertSafePaymentBase(ok), ok);
  for (const bad of ['https://checkout.example.com/', 'https://pay.example.test.evil.com/', 'https://user:pw@pay.example.test/', 'ftp://127.0.0.1/', 'not a url', 'https://evil.com/?x=127.0.0.1']) {
    assert.throws(() => assertSafePaymentBase(bad), /PAYMENT_BASE_URL/, bad);
  }
  assert.throws(() => makeConfig({ paymentBaseUrl: 'https://anywhere.example.org/' }), /does not take real payments/);
  assert.doesNotThrow(() => makeConfig({}));
});

test('no payment provider, no other project, and no key of any kind is named anywhere in this project', () => {
  const banned = /\b(stripe|dosespot|chatrx|weno|openai)\b|sk_live|sk_test|pk_live|pk_test|whsec_|Vite_ChatRx/i;
  const hits = [];
  for (const f of files(root)) {
    if (f.endsWith('test/safety.test.js')) continue; // this file names them in order to ban them
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => { if (banned.test(line)) hits.push(`${f.replace(root, '')}:${i + 1}`); });
  }
  assert.deepEqual(hits, []);
});

test('the only settings the app reads are the ones listed here, and the only secret among them is the Anthropic key', () => {
  const allowed = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL', 'LLM_MODE', 'PORT', 'API_URL', 'CLINIC_TZ', 'CONFIDENCE_THRESHOLD', 'PAYMENT_BASE_URL', 'AUDIT_FILE', 'NODE_ENV']);
  const used = new Set();
  for (const f of files(root).filter((x) => /\/(src|scripts)\//.test(x) || x.endsWith('vite.config.js'))) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\b(?:process\.)?env\.([A-Z][A-Z0-9_]+)|\benv\[['"]([A-Z][A-Z0-9_]+)['"]\]/g)) used.add(m[1] ?? m[2]);
  }
  assert.deepEqual([...used].filter((n) => !allowed.has(n)), []);
});

test('the package lists no payment, database or cloud-provider library', () => {
  for (const pkgPath of ['backend/package.json', 'frontend/package.json']) {
    const pkg = JSON.parse(readFileSync(join(root, pkgPath), 'utf8'));
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    assert.deepEqual(names.filter((n) => /stripe|paypal|braintree|square|adyen|aws-sdk|@aws-sdk|mysql|sequelize|pg$|mongodb|dosespot/i.test(n)), [], pkgPath);
  }
});
