import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { AgentTool } from './agent-tool';
import { AGENT_TOOLS, ToolRegistry } from './tool-registry';

describe('ToolRegistry', () => {
  const echo: AgentTool<{ text: string }> = {
    name: 'echo',
    description: 'Echo text',
    parameters: { type: 'object', properties: { text: { type: 'string', maxLength: 10 } }, required: ['text'] },
    statusMessage: ({ text }) => `Echoing ${text}…`,
    execute: async ({ text }) => ({ echoed: text }),
  };
  const boom: AgentTool = {
    name: 'boom',
    description: 'Always fails',
    parameters: { type: 'object', properties: {} },
    execute: async () => {
      throw new Error('kaboom');
    },
  };

  const setup = (tools: AgentTool<never>[] = [echo, boom] as AgentTool<never>[]) => {
    TestBed.configureTestingModule({ providers: [{ provide: AGENT_TOOLS, useValue: tools }] });
    return TestBed.inject(ToolRegistry);
  };

  it('exposes tool definitions for the LLM', () => {
    expect(setup().definitions().map((d) => d.name)).toEqual(['echo', 'boom']);
  });

  it('executes a valid call and returns JSON', async () => {
    const out = await setup().execute({ id: '1', name: 'echo', args: { text: ' hi ' } });
    expect(JSON.parse(out)).toEqual({ echoed: 'hi' });
  });

  it('returns validation errors instead of running the tool', async () => {
    const spy = spyOn(echo, 'execute').and.callThrough();
    const out = JSON.parse(await setup().execute({ id: '1', name: 'echo', args: { text: 'way too long text' } }));
    expect(out.error).toBe('Invalid arguments');
    expect(spy).not.toHaveBeenCalled();
  });

  it('returns an error for unknown (hallucinated) tools', async () => {
    const out = JSON.parse(await setup().execute({ id: '1', name: 'deleteEverything', args: {} }));
    expect(out.error).toContain('Unknown tool');
  });

  it('catches tool exceptions and returns them as data', async () => {
    const out = JSON.parse(await setup().execute({ id: '1', name: 'boom', args: {} }));
    expect(out.error).toBe('kaboom');
  });

  it('builds status messages', () => {
    const reg = setup();
    expect(reg.statusFor({ id: '1', name: 'echo', args: { text: 'x' } })).toBe('Echoing x…');
    expect(reg.statusFor({ id: '1', name: 'boom', args: {} })).toBe('Running boom…');
  });

  it('rejects duplicate tool names', () => {
    expect(() => setup([echo, echo] as AgentTool<never>[])).toThrowError(/Duplicate tool/);
  });

  it('registers the four default tools', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient()] });
    expect(Object.keys(TestBed.inject(ToolRegistry).tools).sort()).toEqual(
      ['bookAppointment', 'fetchCustomUrlData', 'getAppointments', 'getIndiaTemperature'],
    );
  });
});
