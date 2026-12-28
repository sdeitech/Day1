import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../environments/environment';
import { validateFetchUrl } from '../guardrails/guardrails';
import { AgentTool } from './agent-tool';

export interface FetchUrlArgs {
  url: string;
}

const MAX_BODY_CHARS = 8000;

/** Generic GET helper for public JSON/REST APIs. Guarded by an https + host allow-list. */
export function fetchCustomUrlDataTool(): AgentTool<FetchUrlArgs> {
  const http = inject(HttpClient);

  return {
    name: 'fetchCustomUrlData',
    description:
      'HTTP GET a public JSON/REST API and return its data. Only use when the user provides a URL or asks for data from a specific public API. ' +
      'Only https URLs on the configured allow-list work.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full https:// URL to GET', maxLength: 2000 },
      },
      required: ['url'],
    },
    statusMessage: ({ url }) => `Fetching data from ${safeHost(url)}…`,

    async execute({ url }) {
      const check = validateFetchUrl(url, environment.guardrails.allowedFetchHosts);
      if (!check.ok) return { ok: false, error: check.reason };

      const res = await firstValueFrom(
        http.get(check.url.toString(), { observe: 'response', responseType: 'text' }).pipe(timeout(10_000)),
      );
      const body = res.body ?? '';
      const truncated = body.length > MAX_BODY_CHARS;
      const text = truncated ? body.slice(0, MAX_BODY_CHARS) : body;

      let data: unknown = text;
      if (!truncated) {
        try {
          data = JSON.parse(text);
        } catch {
          /* not JSON — return as text */
        }
      }
      return { ok: true, url: check.url.toString(), status: res.status, contentType: res.headers.get('content-type'), truncated, data };
    },
  };
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'URL';
  }
}
