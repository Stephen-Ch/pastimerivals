import { Component, computed, effect, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { artFor, ArtManifest, eraOf } from './art';
import { capi, CSlot, DraftCard, DraftOffer } from './challenge-api';
import { ordinal } from './inning';
import { DRAFT_TAPS, draftPicks, draftStats, isOffer, keepDraft, loadDraft, offersAt } from './manager';
import { lastName } from './scoreboard';

/** Road to 9, 1B: draft a team for the manager game. Twelve taps, each one of three; "Pick for me" fills the rest. */
@Component({
  selector: 'pr-draft',
  templateUrl: './draft.html',
  styleUrls: ['./app.css', './draft.css'],
})
export class Draft {
  readonly manifest = input<ArtManifest | null>(null);
  readonly level = input('');
  readonly busy = input(false);
  /** A message from the game (could not start, or could not be carried on). */
  readonly problem = input<string | null>(null);
  readonly play = output<CSlot[]>();
  readonly quick = output<void>();
  readonly leave = output<void>();

  protected readonly total = DRAFT_TAPS;
  protected readonly ordinal = ordinal;
  protected readonly lastName = lastName;
  protected readonly offer = signal<DraftOffer | null>(null);
  protected readonly taps = signal<number[]>([]);
  protected readonly failed = signal(false);
  protected readonly at = computed(() => this.taps().length);
  protected readonly ready = computed(() => this.at() >= DRAFT_TAPS);
  protected readonly choices = computed(() => { const d = this.offer(); return d && !this.ready() ? offersAt(d, this.at()) : []; });
  protected readonly head = computed(() => { const i = this.at(); return i === 0 ? 'Pick your starting pitcher' : i <= 9 ? `Pick your ${ordinal(i)} batter` : i === 10 ? 'Pick your bench' : 'Pick your bullpen'; });
  protected readonly team = computed(() => { const d = this.offer(); return d ? draftPicks(d, this.taps()) : []; });
  protected readonly bench = computed(() => this.team().slice(10, 13).map(s => s.choices[0]));
  protected readonly pen = computed(() => this.team().slice(13).map(s => s.choices[0]));
  protected readonly rows = computed(() => this.team().slice(0, 10).map(s => s.choices[0]));
  private readonly title = viewChild<ElementRef<HTMLElement>>('title');

  constructor() {
    const kept = loadDraft();
    if (kept) { this.offer.set(kept.offer); this.taps.set(kept.taps); } else void this.fetchOffer();
    effect(() => { const offer = this.offer(), taps = this.taps(); if (offer) keepDraft({ offer, taps }); });
    effect(() => { this.at(); this.offer(); setTimeout(() => this.title()?.nativeElement.focus({ preventScroll: true }), 0); });
  }

  protected async fetchOffer() {
    this.failed.set(false); this.offer.set(null); this.taps.set([]);
    try { const d = await capi.draft(); if (isOffer(d)) this.offer.set(d); else this.failed.set(true); } catch { this.failed.set(true); }
  }

  protected tap(i: number) { if (!this.ready()) this.taps.update(t => [...t, i]); }
  protected back() { if (this.at()) this.taps.update(t => t.slice(0, -1)); else this.leave.emit(); }
  protected fill() { this.taps.update(t => [...t, ...Array.from({ length: DRAFT_TAPS - t.length }, () => Math.floor(Math.random() * 3))]); }
  protected again() { keepDraft(null); void this.fetchOffer(); }

  protected readonly isPit = (c: DraftCard) => c.pos === 'P' || this.at() === 0 || this.at() === 11;
  protected stats(c: DraftCard) { return draftStats(c.line, this.isPit(c)); }
  protected art(c: DraftCard) {
    const m = this.manifest(), pit = this.at() === 0;
    return m ? artFor(m, c.id, pit ? 'pit' : 'bat', eraOf(c.year), pit ? c.throws : c.bats) : null;
  }
  protected hand(c: DraftCard) { return this.isPit(c) ? `throws ${c.throws}` : `bats ${c.bats === 'B' ? 'both' : c.bats}`; }
}
