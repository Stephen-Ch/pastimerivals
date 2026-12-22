// Plan 84A S2, S3: how likely the result was, and the on-base line, in plain words.
import { chanceLine, chanceWords, onBaseLine, onBaseAria } from './odds-words';

describe('plan 84A odds words', () => {
  it('chance words: percent from 20%, "1 in N" below, a floor and a cap', () => {
    for (const [p, w] of [[1, '99%'], [.995, '99%'], [.582, '58%'], [.2, '20%'], [.199, '1 in 5'], [.053, '1 in 19'], [.005, '1 in 200'], [.0049, 'less than 1 in 200'], [0, 'less than 1 in 200']] as [number, string][])
      expect(chanceWords(p), String(p)).toBe(w);
  });
  it('chance line: one sentence per form', () => {
    expect(chanceLine('Strikeout', .582)).toBe('Strikeout: 58% of the time');
    expect(chanceLine('Home run', .053)).toBe('Home run: about a 1-in-19 shot');
    expect(chanceLine('Triple', .003)).toBe('Triple: less than a 1-in-200 shot');
  });
  it('on-base line in whole percents, 1 to 99, comparison only when known', () => {
    expect(onBaseLine(.247, .332)).toBe('On base 25% · average matchup 33%');
    expect(onBaseLine(.247, null)).toBe('On base 25%');
    expect(onBaseLine(1, .001)).toBe('On base 99% · average matchup 1%');
    expect(onBaseAria('Martinez', 'Ruth', .247, .332, 'Strikeout 58%')).toBe('Against Martinez, Ruth gets on base 25% of the time; an average matchup, 33%. Most likely: Strikeout 58%.');
    expect(onBaseAria('Martinez', 'Ruth', .247, null, 'Strikeout 58%')).toBe('Against Martinez, Ruth gets on base 25% of the time. Most likely: Strikeout 58%.');
  });
});
