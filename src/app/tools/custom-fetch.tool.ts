import { AgentTool } from './tool.types';

const MAX_TEXT_LENGTH = 8000;

export const fetchCustomUrlDataTool: AgentTool<{ url: string }> = {
  name: 'fetchCustomUrlData',
  description:
    'Fetch data from a public HTTP/HTTPS JSON or REST API endpoint directly from the browser using fetch.',
  parameters: {
    type: 'OBJECT',
    properties: {
      url: {
        type: 'STRING',
        description: 'Full public http:// or https:// URL to fetch data from.',
      },
    },
    required: ['url'],
  },
  statusLabel: (args) => {
    try {
      const host = new URL(args.url).hostname;
      return `Fetching data from ${host}...`;
    } catch {
      return 'Fetching external URL data...';
    }
  },
  async execute(args) {
    const rawUrl = args.url?.trim();
    if (!rawUrl) {
      return { success: false, error: 'A valid URL is required.' };
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return { success: false, error: `Invalid URL format: "${rawUrl}".` };
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return {
        success: false,
        error: 'Only http:// and https:// URLs are allowed.',
      };
    }

    const response = await fetch(parsedUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json, text/plain;q=0.9, */*;q=0.8' },
    });

    const contentType = response.headers.get('content-type') ?? '';
    const rawBody = await response.text();

    if (!response.ok) {
      return {
        success: false,
        status: response.status,
        statusText: response.statusText,
        body: rawBody.slice(0, 1000),
      };
    }

    if (contentType.includes('application/json')) {
      try {
        const jsonData = JSON.parse(rawBody);
        return {
          success: true,
          url: parsedUrl.toString(),
          status: response.status,
          data: jsonData,
        };
      } catch {
        // Fallback to plain text if response claims JSON but fails parsing
      }
    }

    // Attempt JSON parse even if content-type header is generic
    try {
      const maybeJson = JSON.parse(rawBody);
      return {
        success: true,
        url: parsedUrl.toString(),
        status: response.status,
        data: maybeJson,
      };
    } catch {
      const truncated = rawBody.length > MAX_TEXT_LENGTH;
      return {
        success: true,
        url: parsedUrl.toString(),
        status: response.status,
        truncated,
        text: rawBody.slice(0, MAX_TEXT_LENGTH),
      };
    }
  },
};
