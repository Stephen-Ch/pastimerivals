// Plan 59 Round 2a: one scoreboard for The Duel and Last Licks, styled by the game's era (one graphics style per game:
// The Duel follows the batter's era, Last Licks the home side's era; the parent passes that ParkLook).
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ParkLook } from './art';

/** Board colors per era (style guide section 4). fg = text, num = numerals and filled dots, edge = borders only
 *  (the era accent is never text: red on green and blue on brown are under 3:1). */
export interface BoardColors { bg: string; fg: string; num: string; edge: string; }
export const ERA_BOARD: Record<ParkLook, BoardColors> = {
  '1901': { bg: '#efe6d2', fg: '#1d1b19', num: '#1d1b19', edge: '#8c2f22' },   // hand-painted board on wood
  '1920': { bg: '#ece8dc', fg: '#1d1b19', num: '#1d1b19', edge: '#24365c' },   // newspaper box score
  '1956': { bg: '#2f4a36', fg: '#ffffff', num: '#ffffff', edge: '#b02a2a' },   // green painted board
  '1970': { bg: '#3b2a1e', fg: '#ffffff', num: '#f4b23a', edge: '#2f5fb0' },   // bulb board
  '1990': { bg: '#14233d', fg: '#ffffff', num: '#ffffff', edge: '#e2b23a' },   // TV score bug
};

export interface BoardInput {
  names: [string, string];
  count: { balls: number; strikes: number } | null;
  scores: [number, number] | null;
  outs: number | null;
  bases: [boolean, boolean, boolean] | null;
}
export interface BoardModel { count: { balls: number; strikes: number } | null; countLabel: string; scores: [string, string] | null; state: string | null; }

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** Texts and the screen-reader strings (outs and bases wording kept from challenge.html before Round 2a). */
export function boardModel(i: BoardInput): BoardModel {
  const b = i.bases;
  return {
    // Plan 84A: dots to light, never "1-2" (it read as a score).
    count: i.count ? { balls: Math.min(3, Math.max(0, i.count.balls)), strikes: Math.min(2, Math.max(0, i.count.strikes)) } : null,
    countLabel: i.count ? `${many(i.count.balls, 'ball')}, ${many(i.count.strikes, 'strike')}` : '',
    scores: i.scores ? [String(i.scores[0]), String(i.scores[1])] : null,
    state: i.outs === null || !b ? null
      : i.outs + ' out, ' + (b[0] ? 'runner on first ' : '') + (b[1] ? 'runner on second ' : '') + (b[2] ? 'runner on third' : ''),
  };
}

/** Last name for narrow boards ("Babe Ruth" -> "Ruth", "Ken Griffey Jr." -> "Griffey Jr.", "Elly De La Cruz" -> "De La Cruz"). */
export function lastName(full: string): string {
  const w = full.trim().split(/\s+/);
  if (w.length < 2) return full.trim();
  let i = w.length - 1;
  if (/^(Jr\.?|Sr\.?|II|III|IV)$/.test(w[i]) && i > 1) i--;
  while (i > 1 && /^(de|la|del|della|van|von|der|st\.?|mc)$/i.test(w[i - 1])) i--;
  return w.slice(i).join(' ');
}
/** Two-digit year ("'27") for narrow boards. */
export const shortYear = (y: number | null | undefined) => y ? `'${String(y).slice(-2)}` : '';

@Component({
  selector: 'pr-scoreboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-era]': 'look()',
    '[style.--b-bg]': 'colors().bg', '[style.--b-fg]': 'colors().fg', '[style.--b-num]': 'colors().num', '[style.--b-edge]': 'colors().edge',
  },
  template: `
    @let m = model();
    <span class="side" [class.dim]="batting() === 1 || winner() === 1">
      @if (pills(); as pl) { <i class="pill" aria-hidden="true" [style.background]="pl[0]"></i> }
      <span class="nm"><span class="full">{{ names()[0] }}</span><span class="short">{{ shortNames()[0] }}</span></span>
      @if (winner() === 0) { <b class="w" aria-hidden="true">W</b><span class="sr"> won</span> }
      @if (batting() === 0) { <span class="sr"> batting</span> }
      @if (m.scores) { <strong class="num sc">{{ m.scores[0] }}</strong> }
    </span>
    <span class="mid">
      <span class="sr">vs</span>
      @if (m.state) {
        <span class="state" role="img" [attr.aria-label]="m.state">
          <svg class="diamond" viewBox="0 0 44 30" aria-hidden="true">
            <polygon points="34,10 40,16 34,22 28,16" [class.on]="!!bases()?.[0]" />
            <polygon points="22,2 28,8 22,14 16,8" [class.on]="!!bases()?.[1]" />
            <polygon points="10,10 16,16 10,22 4,16" [class.on]="!!bases()?.[2]" />
          </svg>
          <span class="outs" aria-hidden="true">@for (o of [0, 1, 2]; track o) { <i [class.on]="o < (outs() ?? 0)"></i> }</span>
        </span>
      }
      @if (m.count; as c) {
        <span class="cnt" role="group" [attr.aria-label]="m.countLabel">
          <span class="b" aria-hidden="true">B @for (n of [0, 1, 2]; track n) { <i [class.on]="n < c.balls"></i> }</span>
          <span class="s" aria-hidden="true">S @for (n of [0, 1]; track n) { <i [class.on]="n < c.strikes"></i> }</span>
        </span>
      }
      @if (final()) { <span class="fin">FINAL</span> }
    </span>
    <span class="side end" [class.dim]="batting() === 0 || winner() === 0">
      @if (m.scores) { <strong class="num sc">{{ m.scores[1] }}</strong> }
      @if (pills(); as pl) { <i class="pill" aria-hidden="true" [style.background]="pl[1]"></i> }
      <span class="nm"><span class="full">{{ names()[1] }}</span><span class="short">{{ shortNames()[1] }}</span></span>
      @if (winner() === 1) { <b class="w" aria-hidden="true">W</b><span class="sr"> won</span> }
      @if (batting() === 1) { <span class="sr"> batting</span> }
    </span>
  `,
  styles: `
    :host { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; flex: none;
      padding: 8px 12px; border-radius: 10px; background: var(--b-bg); color: var(--b-fg); font: 600 .95rem/1.2 var(--display); letter-spacing: .02em; }
    .side { display: flex; align-items: baseline; gap: 8px; min-width: 0; flex: 1 1 0; }
    .end { justify-content: flex-end; }
    .nm { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .short { display: none; }
    /* Team identity (plan 2026-11-04): fill tells the sides apart, the ring in the board's text color carries the contrast.
       The batting team's name is full strength, the other name dims (scores never dim). */
    .pill { flex: none; width: 10px; height: 10px; border-radius: 50%; align-self: center; box-shadow: 0 0 0 1.5px var(--b-fg); }
    .dim .nm { opacity: .7; }
    @media (max-width: 439px) { .full { display: none; } .short { display: inline; } }
    @media (max-width: 359px) { :host { gap: 4px; } .side { gap: 4px; } .nm { font-size: .82rem; } }
    .mid { flex: none; min-height: 21.1px; display: flex; align-items: center; gap: 8px; }
    .sr { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .num { color: var(--b-num); font-variant-numeric: tabular-nums; }
    .sc { font-size: 1.4rem; line-height: 1; }
    .cnt { display: grid; gap: 1px; font-size: .55rem; line-height: 8px; }
    .cnt span { display: flex; align-items: center; gap: 2px; }
    .cnt i { width: 6px; height: 6px; border-radius: 50%; border: 1.5px solid var(--b-fg); box-sizing: border-box; }
    .cnt i.on { background: var(--b-num); border-color: var(--b-num); }
    .fin, .w { color: var(--b-num); }
    .state { display: flex; flex-direction: column; align-items: center; gap: 2px; }
    .diamond { width: 44px; height: 30px; display: block; }
    polygon { fill: none; stroke: var(--b-fg); stroke-width: 1.5; }
    polygon.on { fill: var(--b-num); stroke: var(--b-num); }
    .outs { display: flex; gap: 4px; }
    .outs i { width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid var(--b-fg); box-sizing: border-box; }
    .outs i.on { background: var(--b-num); border-color: var(--b-num); }
    /* Era borders: drawn with inset shadows and outlines, so no era changes the board's size. */
    :host([data-era='1901']) { box-shadow: inset 0 0 0 3px var(--b-edge); }
    :host([data-era='1920']) { border-radius: 2px; box-shadow: inset 0 3px 0 -1px var(--b-edge), inset 0 -3px 0 -1px var(--b-edge); }
    :host([data-era='1956']) .num { outline: 1.5px solid currentColor; outline-offset: 1px; padding: 0 3px; border-radius: 2px; }
    :host([data-era='1970']) { box-shadow: inset 0 -3px 0 var(--b-edge); }
    :host([data-era='1970']) .num { text-shadow: 0 0 6px rgba(244, 178, 58, .6); }
    :host([data-era='1990']) { border-radius: 4px; box-shadow: inset 4px 0 0 var(--b-edge); }
  `,
})
export class Scoreboard {
  readonly look = input.required<ParkLook>();
  readonly names = input.required<[string, string]>();
  /** Shown instead of names under 440 px wide (phones) (the parent decides: last names, or the same names). */
  readonly short = input<[string, string] | null>(null);
  readonly count = input<{ balls: number; strikes: number } | null>(null);
  readonly scores = input<[number, number] | null>(null);
  readonly outs = input<number | null>(null);
  readonly bases = input<[boolean, boolean, boolean] | null>(null);
  /** Pill fills for the left and right team (Last Licks only); null shows no pills (The Duel, classic games). */
  readonly pills = input<[string, string] | null>(null);
  /** Board position (0 left, 1 right) of the team now batting; null = no dimming (between games, final, The Duel). */
  readonly batting = input<0 | 1 | null>(null);

  /** Plan 84A: the game is over: "FINAL" in the middle, the loser's name dimmed, a W by the winner (board position; null = tie). */
  readonly final = input(false);
  readonly winner = input<0 | 1 | null>(null);

  protected readonly shortNames = computed(() => this.short() ?? this.names());
  protected readonly colors = computed(() => ERA_BOARD[this.look()] ?? ERA_BOARD['1990']);
  protected readonly model = computed(() => boardModel({ names: this.names(), count: this.count(), scores: this.scores(),
    outs: this.outs(), bases: this.bases() }));
}
