import { Component, computed, input } from '@angular/core';
import type { ArtManifest } from './art';
import type { CGame } from './challenge-api';
import { Face } from './face';
import { heroOf } from './hero';

/** Road to 9, 2D: the player of the game on the final screen of a Last Licks game. */
@Component({
  selector: 'pr-hero-card',
  imports: [Face],
  template: `@if (hero(); as h) {
    <section class="hero" [style.border-left-color]="color()(h.side)" aria-label="Player of the game">
      <pr-face [manifest]="manifest()" [player]="h.player" [pitching]="h.pitching" />
      <div><p class="tag">Player of the game · {{ name()(h.side) }}</p>
        <p class="nm">{{ h.player.name }} <span>{{ h.player.year }}</span></p>
        <p class="ln">{{ h.line }}</p></div>
    </section>
  }`,
  styles: `:host { display: block; }
    .hero { display: flex; align-items: center; gap: 12px; padding: 8px 10px; border-left: 5px solid; border-radius: 6px; background: var(--surface-2); }
    pr-face { width: 64px; height: 78px; }
    p { margin: 0; } .tag { font-size: .76rem; color: var(--text-secondary); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; } div { min-width: 0; }
    .nm { font-size: 1.15rem; font-weight: 700; line-height: 1.2; } .nm span { font-weight: 400; color: var(--text-secondary); }
    .ln { font-size: .92rem; line-height: 1.25; }
    @media (max-height: 640px) { pr-face { width: 44px; height: 52px; } .hero { padding: 4px 8px; } .nm { font-size: 1rem; } .ln { font-size: .84rem; } }
    @media (max-width: 699px) and (orientation: landscape) and (max-height: 500px) { pr-face, .tag { display: none; } .hero { padding: 0 8px; } .nm, .ln { display: inline; font-size: .8rem; margin-right: 8px; } }
    @media (min-width: 700px) and (min-height: 501px) { pr-face { width: 128px; height: 156px; } .hero { gap: 18px; padding: 14px; } .tag { font-size: 1rem; } .nm { font-size: 1.6rem; } .ln { font-size: 1.15rem; } }`,
})
export class HeroCard {
  readonly game = input<CGame | null>(null);
  readonly manifest = input<ArtManifest | null>(null);
  readonly name = input<(side: number) => string>(s => String(s));
  readonly color = input<(side: number) => string>(() => 'currentColor');
  protected readonly hero = computed(() => heroOf(this.game()));
}
