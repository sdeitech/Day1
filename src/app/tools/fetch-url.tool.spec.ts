import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { fetchCustomUrlDataTool } from './fetch-url.tool';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Result = any;

describe('fetchCustomUrlData tool', () => {
  let http: HttpTestingController;
  let tool: ReturnType<typeof fetchCustomUrlDataTool>;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    tool = TestBed.runInInjectionContext(() => fetchCustomUrlDataTool());
  });
  afterEach(() => http.verify());

  it('fetches and parses JSON from an allow-listed host', async () => {
    const url = 'https://jsonplaceholder.typicode.com/todos/1';
    const promise = tool.execute({ url });
    const req = http.expectOne(url);
    expect(req.request.method).toBe('GET');
    req.flush(JSON.stringify({ id: 1, title: 'x' }), { headers: { 'content-type': 'application/json' } });
    const r: Result = await promise;
    expect(r.ok).toBeTrue();
    expect(r.data).toEqual({ id: 1, title: 'x' });
    expect(r.contentType).toBe('application/json');
  });

  it('returns plain text when the body is not JSON', async () => {
    const url = 'https://api.github.com/zen';
    const promise = tool.execute({ url });
    http.expectOne(url).flush('Keep it simple.');
    expect(((await promise) as Result).data).toBe('Keep it simple.');
  });

  it('truncates large bodies', async () => {
    const url = 'https://api.github.com/big';
    const promise = tool.execute({ url });
    http.expectOne(url).flush('x'.repeat(20_000));
    const r: Result = await promise;
    expect(r.truncated).toBeTrue();
    expect(r.data.length).toBe(8000);
  });

  it('blocks non-allow-listed, non-https and private URLs without making a request', async () => {
    for (const url of ['https://evil.example.org/steal?d=secret', 'http://api.github.com', 'https://127.0.0.1/admin']) {
      const r: Result = await tool.execute({ url });
      expect(r.ok).withContext(url).toBeFalse();
    }
    http.expectNone(() => true);
  });
});
