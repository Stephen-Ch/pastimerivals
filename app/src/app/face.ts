import { Component, computed, input, signal } from '@angular/core';
import { artFor, ArtManifest, eraOf } from './art';

/** Road to 9, 2E: a player's card picture at any size (the parent sizes it). Blank paper when there is no picture; the name beside it says who. */
@Component({
  selector: 'pr-face',
  template: `@if (art(); as a) { <img [src]="a.card" alt="" decoding="async" [class.mirror]="a.mirror" (error)="failed.set(a.card)"> }`,
  styles: `:host { display: block; flex: none; width: 40px; height: 48px; overflow: hidden; border-radius: 6px; background: var(--paper); }
    img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: 50% 12%; }
    .mirror { transform: scaleX(-1); }`,
})
export class Face {
  readonly manifest = input<ArtManifest | null>(null);
  readonly player = input.required<{ id: string; year: number; bats: string; throws: string }>();
  readonly pitching = input(false);
  protected readonly failed = signal<string | null>(null);
  protected readonly art = computed(() => {
    const m = this.manifest(), p = this.player(), pit = this.pitching(), a = m ? artFor(m, p.id, pit ? 'pit' : 'bat', eraOf(p.year), pit ? p.throws : p.bats) : null;
    return a && a.card !== this.failed() ? a : null;
  });
}
