import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const BLOCKED_HOST_SUFFIXES = [
  'localhost',
  'local',
  'internal',
  'home',
  'lan',
  'localdomain',
];

const BLOCKED_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.azure.internal',
  'metadata.aws.internal',
]);

export class UrlSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UrlSafetyError';
  }
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) {
    return false;
  }

  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    (a === 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIp(address: string): boolean {
  const normalized = address.toLowerCase();
  const ipVersion = isIP(normalized);
  if (ipVersion === 4) {
    return isPrivateIpv4(normalized);
  }

  if (ipVersion !== 6) {
    return true;
  }

  if (normalized === '::' || normalized === '::1') {
    return true;
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return true;
  }
  if (/^fe[89ab]/.test(normalized)) {
    return true;
  }
  if (normalized.startsWith('ff')) {
    return true;
  }

  const ipv4Mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return ipv4Mapped ? isPrivateIpv4(ipv4Mapped[1]) : false;
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (BLOCKED_HOSTS.has(host)) {
    return true;
  }
  return BLOCKED_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
}

export async function validatePublicUrl(input: string): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new UrlSafetyError('Enter a valid absolute HTTP or HTTPS URL.');
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new UrlSafetyError('Only HTTP and HTTPS URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new UrlSafetyError('URLs containing credentials are not allowed.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (isBlockedHostname(hostname)) {
    throw new UrlSafetyError('Local and private-network destinations are blocked.');
  }

  const directIpVersion = isIP(hostname);
  const addresses =
    directIpVersion > 0
      ? [{ address: hostname }]
      : await lookup(hostname, { all: true, verbatim: true });

  if (!addresses.length) {
    throw new UrlSafetyError('The website hostname could not be resolved.');
  }
  if (addresses.some(({ address }) => isPrivateIp(address))) {
    throw new UrlSafetyError('Private-network destinations are blocked.');
  }

  return parsed.href;
}
