import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { FORECAST_URL, GEOCODING_URL, describeWeatherCode, getIndiaTemperatureTool } from './weather.tool';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Result = any;
const flushMicrotasks = () => new Promise((r) => setTimeout(r));

describe('getIndiaTemperature tool', () => {
  let http: HttpTestingController;
  let tool: ReturnType<typeof getIndiaTemperatureTool>;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    tool = TestBed.runInInjectionContext(() => getIndiaTemperatureTool());
  });
  afterEach(() => http.verify());

  it('geocodes within India then fetches current weather', async () => {
    const promise = tool.execute({ cityOrRegion: 'Nagpur' });

    const geo = http.expectOne((r) => r.url === GEOCODING_URL);
    expect(geo.request.params.get('name')).toBe('Nagpur');
    expect(geo.request.params.get('countryCode')).toBe('IN');
    expect(geo.request.params.get('count')).toBe('1');
    geo.flush({
      results: [{ name: 'Nagpur', latitude: 21.15, longitude: 79.09, country_code: 'IN', admin1: 'Maharashtra', admin2: 'Nagpur' }],
    });
    await flushMicrotasks();

    const fc = http.expectOne((r) => r.url === FORECAST_URL);
    expect(fc.request.params.get('latitude')).toBe('21.15');
    expect(fc.request.params.get('current')).toBe('temperature_2m,relative_humidity_2m,weather_code');
    fc.flush({ current: { time: '2026-12-11T15:30', temperature_2m: 27.4, relative_humidity_2m: 41, weather_code: 2 } });

    const r: Result = await promise;
    expect(r).toEqual(
      jasmine.objectContaining({
        found: true,
        location: 'Nagpur',
        state: 'Maharashtra',
        temperatureC: 27.4,
        humidityPercent: 41,
        condition: 'Partly cloudy',
      }),
    );
  });

  it('returns found:false when the place is not in India', async () => {
    const promise = tool.execute({ cityOrRegion: 'Atlantis' });
    http.expectOne((r) => r.url === GEOCODING_URL).flush({});
    const r: Result = await promise;
    expect(r.found).toBeFalse();
    expect(r.message).toContain('Atlantis');
  });

  it('retries with the first segment for "City, State" input', async () => {
    const promise = tool.execute({ cityOrRegion: 'Nagpur, Maharashtra' });
    http.expectOne((r) => r.params.get('name') === 'Nagpur, Maharashtra').flush({});
    await flushMicrotasks();
    http.expectOne((r) => r.params.get('name') === 'Nagpur').flush({ results: [{ name: 'Nagpur', latitude: 1, longitude: 2 }] });
    await flushMicrotasks();
    http.expectOne((r) => r.url === FORECAST_URL).flush({ current: { time: 't', temperature_2m: 20, relative_humidity_2m: 50, weather_code: 0 } });
    expect(((await promise) as Result).found).toBeTrue();
  });

  it('resolves states/UTs to their capital without calling the geocoder', async () => {
    const promise = tool.execute({ cityOrRegion: 'Kerala' });
    http.expectNone((r) => r.url === GEOCODING_URL);
    const fc = http.expectOne((r) => r.url === FORECAST_URL);
    expect(fc.request.params.get('latitude')).toBe('8.5241');
    fc.flush({ current: { time: 't', temperature_2m: 29, relative_humidity_2m: 80, weather_code: 61 } });
    const r: Result = await promise;
    expect(r.location).toBe('Thiruvananthapuram');
    expect(r.state).toBe('Kerala');
    expect(r.note).toContain('capital');
  });

  it('flags fuzzy geocoder matches as approximate', async () => {
    const promise = tool.execute({ cityOrRegion: 'Panjim' });
    http.expectOne((r) => r.url === GEOCODING_URL).flush({
      results: [{ name: 'Panāji Muwara', latitude: 22, longitude: 72, country_code: 'IN', admin1: 'Gujarat' }],
    });
    await flushMicrotasks();
    http.expectOne((r) => r.url === FORECAST_URL).flush({ current: { time: 't', temperature_2m: 30, relative_humidity_2m: 40, weather_code: 0 } });
    const r: Result = await promise;
    expect(r.note).toContain('Approximate match');
  });

  it('propagates HTTP errors (the registry turns them into tool errors)', async () => {
    const promise = tool.execute({ cityOrRegion: 'Delhi' });
    http.expectOne((r) => r.url === GEOCODING_URL).flush('down', { status: 503, statusText: 'Unavailable' });
    await expectAsync(promise).toBeRejected();
  });

  it('maps WMO weather codes', () => {
    expect(describeWeatherCode(0)).toBe('Clear sky');
    expect(describeWeatherCode(95)).toBe('Thunderstorm');
    expect(describeWeatherCode(1234)).toContain('Unknown');
  });
});
