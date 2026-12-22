// Road to 9, 1E: the first matchup a new visitor sees. The odds themselves are checked against the real stats in OpenerOddsTests.cs.
import { TestBed } from '@angular/core/testing';
import { App, OPENER } from './app';

describe('road to 9, 1E: a fair first matchup', () => {
  const real = globalThis.fetch;
  let asked: string[];
  beforeEach(() => {
    asked = []; localStorage.clear(); history.replaceState(null, '', '/');
    globalThis.fetch = (async (u: string) => { asked.push(String(u)); return new Response('{}', { status: 500 }); }) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = real; });
  it('a new visitor gets Walter Johnson 1913 against Ted Williams 1941', async () => {
    const f = TestBed.createComponent(App); await new Promise(r => setTimeout(r, 5));
    const app = f.componentInstance as any;
    expect([app.pitcher().id, app.pitcher().year, app.batter().id, app.batter().year]).toEqual(['johnw102', 1913, 'willt103', 1941]);
    expect([OPENER.pitcher.id, OPENER.batter.id]).toEqual(['johnw102', 'willt103']);
    const m = asked.find(u => u.includes('/api/matchup?'))!;
    expect(m).toContain('johnw102'); expect(m).toContain('willt103');
    expect(asked.some(u => u.includes('/matchup/random'))).toBe(false);
  });
});
