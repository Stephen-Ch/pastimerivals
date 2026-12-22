import { Component, computed, input, output } from '@angular/core';
import { ArtManifest } from './art';
import { Face } from './face';
import { CallChoice, ManagerCall } from './challenge-api';
import { callCost, callText, JOB_TAGS, percent } from './manager';

/** Road to 9, 1A: one manager question. Real odds for every choice and what a change costs; it never says which is right. */
@Component({
  selector: 'pr-call-card',
  imports: [Face],
  template: `
    @let t = text();
    <p class="where">{{ t.title }}</p>
    <h2 class="ask">{{ t.ask }}</h2>
    <p class="next">{{ t.next }}</p>
    @if (news()) { <p class="news">{{ news() }}</p> }
    @if (since()) { <p class="since">Just now: {{ since() }}</p> }
    <div class="opts">
      @for (o of all(); track o.slot) {
        @let keep = o === call().keep;
        <button type="button" class="opt" [class.keep]="keep" (click)="answer.emit(keep ? 0 : o.slot)" [disabled]="busy()">
          <pr-face [manifest]="manifest()" [player]="o.player" [pitching]="!bat()" />
          <span class="who"><span class="tag">{{ tag(o) }}</span><span class="nm">{{ o.player.name }}</span>
            <span class="yr">{{ o.player.year }}<span class="hand"> · {{ bat() ? 'bats ' + (o.player.bats === 'B' ? 'both' : o.player.bats) : 'throws ' + o.player.throws }}</span></span></span>
          @if (o.safe != null) { <span class="odds"><b>{{ percent(o.safe) }}</b><span>steals second</span></span> }
          @else { <span class="odds"><b>{{ percent(o.onBase) }}</b><span>{{ bat() ? 'gets on base' : 'hitters get on' }}</span><span class="more">Homer {{ percent(o.hr) }} · K {{ percent(o.k) }}</span></span> }
        </button>
      }
    </div>
    <p class="cost">{{ cost() }}</p>`,
  styleUrls: ['./call-card.css'],
})
export class CallCard {
  readonly call = input.required<ManagerCall>();
  readonly busy = input(false);
  readonly manifest = input<ArtManifest | null>(null);
  /** The plays the player skipped to get here, in a few words. */
  readonly since = input('');
  /** What the computer just did ("They bring in Dennis Eckersley."). */
  readonly news = input('');
  readonly answer = output<number>();
  protected readonly text = computed(() => callText(this.call()));
  protected readonly cost = computed(() => callCost(this.call()));
  protected readonly bat = computed(() => this.call().kind === 'bat' || this.call().kind === 'steal');
  protected tag(o: CallChoice): string {
    const c = this.call();
    if (o === c.keep) return c.kind === 'steal' ? 'No steal, he hits' : this.bat() ? 'Let him bat' : 'Leave him in';
    return JOB_TAGS[o.slot] ?? (this.bat() ? 'Pinch hit' : 'Bring in');
  }
  /** A reliever who pitched his inning is not on the card: he cannot stay. */
  protected readonly all = computed(() => { const c = this.call(); return c.mustChange ? c.options : [c.keep, ...c.options]; });
  protected readonly percent = percent;
}
