import { Component, computed, effect, ElementRef, input, OnInit, output, signal, viewChild } from '@angular/core';
import { artFor, ArtManifest, eraOf } from './art';
import { capi, ChallengeError, CSlot, DraftCard, DraftOffer } from './challenge-api';
import { ordinal } from './inning';
import { Face } from './face';
import { changePlan, dropFriendDraft, FIRST_PLAN, FRIEND_TAPS, friendOffersAt, friendPicks, keepFriendDraft, loadFriendDraft, Plan, planOptions } from './friend';
import { BENCH_JOBS, DRAFT_TAPS, draftPicks, draftStats, isOffer, keepDraft, loadDraft, loadTeam16, offersAt, PEN_JOBS } from './manager';
import { dayWords } from './record';
import { lastName } from './scoreboard';

/** Road to 9, 1B: draft a team for the manager game. Twelve taps, each one of three; "Pick for me" fills the rest.
 *  3A: also the friend game's draft (eleven taps, no bench, and who pitches each inning). */
@Component({
  selector: 'pr-draft',
  imports: [Face],
  templateUrl: './draft.html',
  styleUrls: ['./app.css', './draft.css', './draft-wide.css', './draft-jobs.css'],
})
export class Draft implements OnInit {
  readonly manifest = input<ArtManifest | null>(null);
  readonly level = input('');
  readonly busy = input(false);
  /** A message from the game (could not start, or could not be carried on). */
  readonly problem = input<string | null>(null);
  /** 2A: today's date for the daily draft; null = an ordinary one. */
  readonly day = input<string | null>(null);
  /** Road to 9, 3A: a friend game: whose draft this is ("new", a game code, or "rematch:" and a code); null = the manager game. */
  readonly friend = input<string | null>(null);
  /** 3A: the invited friend: bats first, always gets the same cards for this game, and the challenger's team already set the extra-innings rule. */
  readonly invited = input<{ runner: boolean } | null>(null);
  readonly lock = output<{ picks: CSlot[]; plan: Plan }>();
  /** 3A: this invitation can no longer be taken. */
  readonly gone = output<void>();
  readonly play = output<CSlot[]>();
  readonly quick = output<void>();
  readonly leave = output<void>();

  protected readonly total = computed(() => this.friend() ? FRIEND_TAPS : DRAFT_TAPS);
  protected readonly dots = computed(() => Array.from({ length: this.total() }, (_, i) => i));
  protected readonly ordinal = ordinal;
  protected readonly lastName = lastName;
  protected readonly dayWords = dayWords;
  protected readonly offer = signal<DraftOffer | null>(null);
  protected readonly taps = signal<number[]>([]);
  protected readonly failed = signal(false);
  protected readonly at = computed(() => this.taps().length);
  /** 2B: the team of the last game, taken over whole. */
  protected readonly last = signal<CSlot[] | null>(null);
  protected readonly lastTeam = signal<CSlot[] | null>(null);
  protected readonly ready = computed(() => !!this.last() || this.at() >= this.total());
  protected readonly choices = computed(() => { const d = this.offer(); return d && !this.ready() ? (this.friend() ? friendOffersAt : offersAt)(d, this.at()) : []; });
  /** 2A: the daily cards are of another day than this screen (midnight passed): the game screen starts over. */
  readonly stale = output<void>();
  /** What this tap picks. */
  protected readonly kind = computed(() => { const i = this.at(); return i === 0 ? 'starter' : i <= 9 ? 'bat' : i === 10 && !this.friend() ? 'bench' : 'pen'; });
  protected readonly head = computed(() => { const k = this.kind(); return k === 'starter' ? 'Pick your starting pitcher' : k === 'bat' ? `Pick your ${ordinal(this.at())} batter` : k === 'bench' ? 'Pick your bench' : 'Pick your bullpen'; });
  protected readonly team = computed(() => { const d = this.offer(); return this.last() ?? (d ? (this.friend() ? friendPicks : draftPicks)(d, this.taps()) : []); });
  protected readonly bench = computed(() => (this.friend() ? [] : this.team().slice(10, 13)).map(s => s.choices[0]));
  protected readonly pen = computed(() => this.team().slice(this.friend() ? 10 : 13).map(s => s.choices[0]));
  protected readonly rows = computed(() => this.team().slice(0, 10).map(s => s.choices[0]));
  /** 3A: who pitches innings 1 to 3. */
  protected readonly plan = signal<Plan>(FIRST_PLAN);
  protected readonly planRows = computed(() => { const p = this.plan(), t = this.team(); return this.friend() && this.ready() ? p.map((now, i) => ({ now, options: planOptions(p, i).map(slot => ({ slot, name: lastName(t[slot].choices[0].name) })) })) : []; });
  protected setPlan(i: number, slot: string) { this.plan.set(changePlan(this.plan(), i, Number(slot))); }
  /** 3C: said before the game, not first in the 4th inning. As the server decides it: the starter and the nine bats of the home team. */
  protected readonly runner = computed(() => this.invited()?.runner ?? this.team().slice(0, 10).some(s => s.choices[0].year >= 2020));
  private readonly title = viewChild<ElementRef<HTMLElement>>('title');

  constructor() {
    effect(() => { const offer = this.offer(), taps = this.taps(), plan = this.plan(), id = this.friend(); if (offer) { if (id) keepFriendDraft({ id, offer, taps, plan }); else keepDraft({ offer, taps }, !!offer.day); } });
    effect(() => { this.at(); this.offer(); this.ready(); setTimeout(() => this.title()?.nativeElement.focus({ preventScroll: true }), 0); });
  }

  ngOnInit() {
    const id = this.friend();
    if (id) {
      const mine = loadFriendDraft(id);
      if (mine) { this.offer.set(mine.offer); this.taps.set(mine.taps); this.plan.set(mine.plan); } else void this.fetchOffer();
      return;
    }
    const kept = loadDraft(this.day());
    if (!this.day()) this.lastTeam.set(loadTeam16());
    if (kept) { this.offer.set(kept.offer); this.taps.set(kept.taps); } else void this.fetchOffer();
  }

  protected async fetchOffer() {
    this.failed.set(false); this.offer.set(null); this.taps.set([]);
    try { const d = await capi.draft(!!this.day(), !this.friend() ? null : this.invited() ? this.friend() : 'new'); if (isOffer(d) && (d.day ?? null) === this.day()) this.offer.set(d); else if (isOffer(d) && d.day) this.stale.emit(); else this.failed.set(true); } catch (e) { if (this.invited() && e instanceof ChallengeError && e.status === 404) this.gone.emit(); else this.failed.set(true); }
  }

  protected tap(i: number) { if (!this.ready()) this.taps.update(t => [...t, i]); }
  protected back() { if (this.last()) this.last.set(null); else if (this.at()) this.taps.update(t => t.slice(0, -1)); else this.leave.emit(); }
  protected fill() { this.taps.update(t => [...t, ...Array.from({ length: this.total() - t.length }, () => Math.floor(Math.random() * 3))]); }
  protected again() { this.last.set(null); const id = this.friend(); if (id) { this.plan.set(FIRST_PLAN); dropFriendDraft(id); } else keepDraft(null); void this.fetchOffer(); }
  protected done() { if (this.friend()) this.lock.emit({ picks: this.team(), plan: this.plan() }); else this.play.emit(this.team()); }

  protected readonly isPit = (c: DraftCard) => c.pos === 'P' || this.kind() === 'starter' || this.kind() === 'pen';
  /** The manager game's bench and bullpen name each man's job; a friend game has no such jobs. */
  protected readonly jobs = computed(() => this.friend() ? [] : this.kind() === 'bench' ? BENCH_JOBS : this.kind() === 'pen' ? PEN_JOBS : []);
  protected stats(c: DraftCard) { return draftStats(c.line, this.isPit(c)); }
  protected art(c: DraftCard) {
    const m = this.manifest(), pit = this.at() === 0;
    return m ? artFor(m, c.id, pit ? 'pit' : 'bat', eraOf(c.year), pit ? c.throws : c.bats) : null;
  }
  protected hand(c: DraftCard) { return this.isPit(c) ? `throws ${c.throws}` : `bats ${c.bats === 'B' ? 'both' : c.bats}`; }
}
