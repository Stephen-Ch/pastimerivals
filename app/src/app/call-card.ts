import { Component, computed, input, output } from '@angular/core';
import { ArtManifest } from './art';
import { Face } from './face';
import { ManagerCall } from './challenge-api';
import { callCost, callText, percent } from './manager';

/** Road to 9, 1A: one manager question. Real odds for every choice and what a change costs; it never says which is right. */
@Component({
  selector: 'pr-call-card',
  imports: [Face],
  template: `
    @let t = text();
    <p class="where">{{ t.title }}</p>
    <h2 class="ask">{{ t.ask }}</h2>
    <p class="next">{{ t.next }}</p>
    @if (since()) { <p class="since">Just now: {{ since() }}</p> }
    <div class="opts">
      @for (o of all(); track o.slot; let first = $first) {
        <button type="button" class="opt" [class.keep]="first" (click)="answer.emit(first ? 0 : o.slot)" [disabled]="busy()">
          <pr-face [manifest]="manifest()" [player]="o.player" [pitching]="!bat()" />
          <span class="who"><span class="tag">{{ first ? keepTag() : changeTag() }}</span><span class="nm">{{ o.player.name }}</span>
            <span class="yr">{{ o.player.year }}<span class="hand"> · {{ bat() ? 'bats ' + (o.player.bats === 'B' ? 'both' : o.player.bats) : 'throws ' + o.player.throws }}</span></span></span>
          <span class="odds"><b>{{ percent(o.onBase) }}</b><span>{{ bat() ? 'gets on base' : 'hitters get on' }}</span><span class="more">Homer {{ percent(o.hr) }} · K {{ percent(o.k) }}</span></span>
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
  readonly answer = output<number>();
  protected readonly text = computed(() => callText(this.call()));
  protected readonly cost = computed(() => callCost(this.call()));
  protected readonly bat = computed(() => this.call().kind === 'bat');
  protected readonly keepTag = computed(() => this.bat() ? 'Let him bat' : 'Leave him in');
  protected readonly changeTag = computed(() => this.bat() ? 'Pinch hit' : 'Bring in');
  protected readonly all = computed(() => [this.call().keep, ...this.call().options]);
  protected readonly percent = percent;
}
