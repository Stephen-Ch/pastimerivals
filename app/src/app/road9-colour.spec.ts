// Road to 9, 1C: everyone in colour. No researched tone = the light default (Stephen, Dec 8), except players held for a hand check.
import manifest from '../../public/art-manifest.json';
import { artFor, ArtManifest, backArt, cuArt, Era, eraOf, fielderArt, frontArt, sideArt, windupArt } from './art';

const m = manifest as unknown as ArtManifest;
const ERAS: Era[] = ['1901-1919', '1920-1945', '1946-1969', '1970-1989', '1990-2025'];
const YEARS = Array.from({ length: 125 }, (_, i) => 1901 + i);
const NOBODY = ['nobody01', 'nobody02'];   // one for each card variant

describe('road to 9, 1C: colour for everyone', () => {
  it('an unknown player gets light art from every player art function, in every season' /* files on disk: tools/test_road9_art.py */, () => {
    expect(new Set(NOBODY.map(id => artFor(m, id, 'pit', ERAS[0], 'R')!.card)).size).toBe(2);
    for (const id of NOBODY) for (const y of YEARS) {
      const era = eraOf(y);
      for (const role of ['pit', 'bat'] as const) {
        const c = artFor(m, id, role, era, 'R')!;
        expect(c.line).toBe(false); expect(c.card).toContain('-light-');
      }
      const s = sideArt(m, id, y)!;
      expect(s.lineArt).toBe(false); expect(s.sheet).toContain('light');
      const f = frontArt(m, id, y, 'R')!;
      expect(f.line).toBe(false); expect(f.sheet).toContain('light');
      for (const w of [windupArt(m, id, era, 'R')!, backArt(m, id, era, 'R')!]) { expect(w.sheet).toContain('light'); }
    }
  });
  it('a researched tone still wins', () => {
    expect(m.tones['aaroh101']).toBe('darkbrown');
    expect(artFor(m, 'aaroh101', 'bat', '1946-1969', 'R')!.card).toContain('darkbrown');
    expect(sideArt(m, 'aaroh101', 1957)!.sheet).toContain('darkbrown');
  });
  it('players held for a hand check keep the pen-and-ink look, never the light default', () => {
    expect(m.hold!.length).toBe(18);
    for (const id of m.hold!) { expect(artFor(m, id, 'bat', '1990-2025', 'R')!.line).toBe(true); expect(sideArt(m, id, 1995)!.lineArt).toBe(true); expect(windupArt(m, id, '1990-2025', 'R')).toBeNull(); }
  });
  it('the generic figures are the colour files, in every era', () => {
    const colour: Record<string, [string, string]> = { '1901-1919': ['18ad1ef562', '1dce2ce4de'], '1920-1945': ['e3dc9c72b7', '39452c714f'], '1946-1969': ['dfa18e6c9e', '9df019b5b7'], '1970-1989': ['0fd12d22b3', '3a23fad578'], '1990-2025': ['d0ec47eb00', '8400bcddbd'] };
    for (const e of ERAS) {
      expect(fielderArt(m, e)!.sheet).toContain(colour[e][0]);
      expect(cuArt(m, e)).toContain(colour[e][1]);
    }
  });
});
