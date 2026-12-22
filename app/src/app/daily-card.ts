import { Component, computed, input, output } from '@angular/core';
import { bestStreak, dayResult, dayWords, GameRecord, streak, topPlayers } from './record';

/** Road to 9, 2B: your record against the computer and in the daily game (this device only). */
@Component({
  selector: 'pr-record-sheet',
  template: `@let r = record();
    <dl class="nums">
      @for (n of numbers(); track n[0]) { <div><dt>{{ n[0] }}</dt><dd>{{ n[1] }}</dd></div> }
    </dl>
    @if (r.best) { <p>Toughest computer beaten: <strong>{{ levels()[r.best] }}</strong></p> }
    @if (top().length) { <p>Most wins with you: @for (t of top(); track t.name) { <strong>{{ t.name }}</strong> {{ t.wins }}{{ $last ? '' : ', ' }} }</p> }
    @if (days().length) {
      <h2>Today's game, last days</h2>
      <ul>@for (d of days(); track d.day) { <li><span>{{ words(d.day) }}</span> <strong>{{ d.text }}</strong></li> }</ul>
    }
    <p class="small">Kept on this device only.</p>`,
  styles: `:host { display: grid; gap: 10px; align-content: start; } p { margin: 0; } h2 { margin: 6px 0 0; font-size: 1rem; }
    .nums { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(54px, 1fr)); gap: 8px; }
    .nums div { padding: 8px 2px; border-radius: 8px; background: var(--surface-1); text-align: center; display: flex; flex-direction: column-reverse; }
    dt { font-size: .78rem; color: var(--text-secondary); } dd { margin: 0; font: 600 1.7rem/1.1 var(--display); font-variant-numeric: tabular-nums; }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; } li { display: flex; justify-content: space-between; max-width: 260px; }
    .small { font-size: .82rem; color: var(--text-secondary); }
    @media (max-height: 640px) { :host { gap: 6px; } li:nth-child(n+4) { display: none; } }
    @media (min-width: 700px) and (min-height: 501px) { :host { gap: 18px; font-size: 1.15rem; } dd { font-size: 3rem; } dt { font-size: 1rem; } .nums div { padding: 18px 8px; } li { max-width: 340px; } }`,
})
export class RecordSheet {
  readonly record = input.required<GameRecord>();
  readonly today = input<string | null>(null);
  readonly levels = input<readonly string[]>([]);
  protected readonly words = dayWords;
  protected readonly numbers = computed<[string, number][]>(() => {
    const r = this.record(), d = this.today(), best = bestStreak(r);
    return [['Won', r.wins], ['Lost', r.losses], ...(r.ties ? [['Tied', r.ties] as [string, number]] : []), ...(best ? [['Days in a row', d ? streak(r, d) : 0], ['Best run of days', best]] as [string, number][] : [])];
  });
  protected readonly top = computed(() => topPlayers(this.record(), 3));
  protected readonly days = computed(() => { const r = this.record(); return Object.keys(r.daily).sort().reverse().slice(0, 5).map(day => ({ day, text: dayResult(r.daily[day]) ?? (r.daily[day].state === 'lost' ? 'dropped' : 'not finished') })); });
}

/** Road to 9, 2A: today's game already played (or dropped): the result, the run of days, and when the next one starts. */
@Component({
  selector: 'pr-daily-done',
  template: `@let e = record().daily[day()];
    <p class="big">{{ text() }}</p>
    @if (row() > 1) { <p><strong>{{ row() }} days in a row.</strong> Play tomorrow to keep it going.</p> }
    @if (e?.state === 'lost') { <p>You dropped this one for another game. One try a day.</p> }
    <p class="small">Next one at midnight Eastern.</p>
    @if (e?.code; as c) { <button type="button" (click)="open.emit(c)">See the game</button> }`,
  styles: `:host { display: grid; gap: 10px; align-content: start; justify-items: start; } p { margin: 0; } .big { font: 600 2rem/1.1 var(--display); } .small { color: var(--text-secondary); }
    button { font: inherit; min-height: 44px; padding: 8px 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface-2); color: var(--text-primary); cursor: pointer; }
    @media (min-width: 700px) and (min-height: 501px) { :host { gap: 18px; font-size: 1.25rem; } .big { font-size: 4rem; } }`,
})
export class DailyDone {
  readonly record = input.required<GameRecord>();
  readonly day = input.required<string>();
  readonly open = output<string>();
  protected readonly row = computed(() => streak(this.record(), this.day()));
  protected readonly text = computed(() => { const t = dayResult(this.record().daily[this.day()] ?? null); return t ? `You ${t}` : 'No result today'; });
}
