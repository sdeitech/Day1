import { Injectable } from '@angular/core';
import {
  AgentStreamEvent,
  UXReport,
} from '../models/agent.models';

export class AgentApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'AgentApiError';
  }
}

@Injectable({ providedIn: 'root' })
export class AgentService {
  async analyze(
    url: string,
    onEvent: (event: AgentStreamEvent) => void,
  ): Promise<UXReport> {
    const response = await fetch('/api/agent/analyze', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({ url }),
    });

    if (!response.ok) {
      const body = (await response.json()) as { error?: string };
      throw new Error(body.error ?? 'The analysis request failed.');
    }
    if (!response.body) {
      throw new Error('The server did not return a streaming response.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: true });
      }

      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const event = this.parseBlock(block);
        if (!event) {
          continue;
        }
        onEvent(event);
        if (event.type === 'report') {
          return event.report;
        }
        if (event.type === 'error') {
          throw new AgentApiError(event.message, event.code);
        }
      }

      if (done) {
        break;
      }
    }

    throw new Error('The analysis stream ended before a report was returned.');
  }

  private parseBlock(block: string): AgentStreamEvent | null {
    const dataLine = block
      .split('\n')
      .find((line) => line.startsWith('data:'));
    if (!dataLine) {
      return null;
    }
    const json = dataLine.slice(5).trim();
    return JSON.parse(json) as AgentStreamEvent;
  }
}
