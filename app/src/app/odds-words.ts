// Plan 84A: chances in plain words. Pure.

/** "58%" from one in five up, "1 in 19" below, "less than 1 in 200" at the bottom; never 100%. */
export function chanceWords(p: number): string {
  if (p >= .2) return `${Math.min(99, Math.round(p * 100))}%`;
  return p < .005 ? 'less than 1 in 200' : `1 in ${Math.round(1 / p)}`;
}

/** The line under the result's bar: "Home run: about a 1-in-19 shot". */
export function chanceLine(label: string, p: number): string {
  const w = chanceWords(p);
  if (w.endsWith('%')) return `${label}: ${w} of the time`;
  return `${label}: ${w.startsWith('less') ? 'less than a' : 'about a'} ${w.replace('less than ', '').replaceAll(' ', '-')} shot`;
}

const whole = (p: number) => `${Math.min(99, Math.max(1, Math.round(p * 100)))}%`;
/** "On base 25% · average matchup 33%"; average is null when the matchup came without its steps. */
export const onBaseLine = (on: number, average: number | null) => `On base ${whole(on)}` + (average === null ? '' : ` · average matchup ${whole(average)}`);
export const onBaseAria = (pitcher: string, batter: string, on: number, average: number | null, top: string) =>
  `Against ${pitcher}, ${batter} gets on base ${whole(on)} of the time${average === null ? '' : `; an average matchup, ${whole(average)}`}. Most likely: ${top}.`;
