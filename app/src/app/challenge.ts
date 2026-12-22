import { Feedback, feedbackDue } from './feedback';
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, DestroyRef, effect, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { api, FeaturedItem, PlayerHit, SEASON_KIND_TEXT, SeasonItem, seasonKind, startSeason } from './api';
import { ArtManifest, CfArt, cfArt, eraOf, fielderArt, ParkLook, parkLookOf, preloadImages, SideArt, sideArt, WindupArt, windupArt } from './art';
import { SIDE_BLANK, sideNameLine, sideRow } from './side-line';
import { callFor, countFor, hitsFrom, label, resolveDeco } from './logic';
import { baseLine, CAP_NOTE, halfChange, halfLabel, halves, inningResult, isClashNote, namesOf, ordinal, playFacts, rowsKey, scoreParts, sitOut, shortName } from './inning';
import { PitchScene, SceneCue } from './pitch-scene';
import { ERA_BOARD, lastName, Scoreboard } from './scoreboard';
import { announcerOn } from './announcer-setting';
import { extraStart, intro, isExtraLine, IntroCtx, lineText, PbpLine, pitchLines, rawLead, recapLines, RecapAb, resultLine } from './pbp';
import { bedFor, reactionFor, reactNow, voice, voiceFor } from './audio';
import { voiceOn } from './voice-setting';
import { VoiceButton } from './voice-button';
import { outAt } from './inning';
import { ART_NOTE_SHORT, ArtNoteSeen, artArrival, artNoteDue, markArtNoteShown } from './art-note';
import { HowSim, InfoKind } from './how-sim';
import { pushEntry } from './nav';
import { CallCard } from './call-card';
import { DailyDone, RecordSheet } from './daily-card';
import { Face } from './face';
import { HeroCard } from './hero-card';
import { DailyEntry, dailyShare, dayOfGame, dayWords, dropDay, finishGame, forgetDay, loadRecord, openDay, recordLine, resultWords, saveDay, startGame, streak, todayWords } from './record';
import { Draft } from './draft';
import { isManagerGame, keepDraft, keepGame, keepTeam16, loadGame, newestOf, sinceText } from './manager';
import { afterSteal, endedOnSteal, goingLine, isSteal, moveLine, movesOf, stealAt, stealLine } from './moves';
import { awayHome, boardOrder, headerParts, ownTag, sideColor, TEAM_BLUE } from './team';
import {
  CAtBat, capi, CEra, ChallengeError, CClash, CMine, CPlayer, CSlot, CView, GameMode, keyFor, links, ManagerCall, ManagerReply, PickBody, saveKey, setWatched, takeKeyFromHash, toBody, watched,
} from './challenge-api';
import { mediaSignal, orderMine, waitingCount } from './game-status';
import { GamesList } from './games-list';
import { dropFriendDraft, friendGames, friendWords, nowPitching, saveFriendGame, seriesWith, seriesWords } from './friend';
import { DecidingPlay } from './deciding-play';
import { checkKept, dropTeam, keepTeam, loadTeam, teamKey } from './team-keep';
import { canReport, cleanTyped, shortLabel, sideLabel, typedLocalOk } from './team-names';

/** Road to 9: how a new game opens (?vs= on /c/new). */
export type StartMode = 'daily' | 'manager' | 'cpu' | 'friend' | 'invite' | 'draft';
type Step = 'loading' | 'home' | 'friend' | 'record' | 'daily' | 'draft' | 'intro' | 'pick' | 'review' | 'shared' | 'waiting' | 'play' | 'final' | 'closed';
type Mode = 'create' | 'accept' | 'rematch' | 'cpu';

export const SLOT_NAMES = ['Your pitcher', 'Batter 1', 'Batter 2', 'Batter 3'];
/** Plan 38: inning team rows (pitcher, then the batting order). */
export const INNING_ROWS = ['Your pitcher', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `Batting ${ordinal(n)}`)];

/** Plan 24: challenge a friend. One screen at a time (plan 23); the page never scrolls. */
/** Plan 26 computer levels; index = level (1-4). */
const LEVEL_NAMES = ['', 'Random players', 'Good players', 'Hall of Famers', 'Legends'];
const LEVEL_KEY = 'pr_cpu_level';
function sessionId(): string {
  try {
    let s = sessionStorage.getItem('pr-session');
    if (!s) { s = crypto.randomUUID(); sessionStorage.setItem('pr-session', s); }
    return s;
  } catch { return 'no-storage'; }
}
function savedLevel(): number {
  try { const n = Number(localStorage.getItem(LEVEL_KEY)); return n >= 1 && n <= 4 ? Math.floor(n) : 1; } catch { return 1; }
}
function saveLevel(n: number) { try { localStorage.setItem(LEVEL_KEY, String(n)); } catch { /* fine */ } }

/** Plan 59 Round 1b: one park for a whole game. Inning games: the era season; classic games (no era): the home side's
 *  pitcher (side 0, slot 0). Null without a game. */
export function parkLookForView(v: CView | null): ParkLook | null {
  const g = v?.game;
  if (!g) return null;
  const year = v.era?.season ?? g.lineups[0]?.[0]?.year;
  return year ? parkLookOf(year) : null;
}

@Component({
  selector: 'pr-challenge',
  imports: [CallCard, DailyDone, Face, HeroCard, NgTemplateOutlet, RecordSheet, Draft, GamesList, DecidingPlay, PitchScene, Scoreboard, Feedback, HowSim, VoiceButton, ArtNoteSeen],
  templateUrl: './challenge.html',
  styleUrls: ['./app.css', './challenge.css', './team-builder.css', './team-name.css', './manager.css', './wide.css'],
})
export class ChallengeFlow {
  /** Challenge code from the URL, or null to start a new challenge. */
  readonly code = input<string | null>(null);
  readonly manifest = input<ArtManifest | null>(null);
  /** Plan 27: /c/new?vs=cpu or ?vs=friend opens straight at the pitcher pick. Road to 9: ?vs=manager opens the draft (or the game left open). */
  readonly startMode = input<StartMode | null>(null);
  readonly exit = output<void>();

  protected readonly slotNames = SLOT_NAMES;
  protected readonly inningRows = INNING_ROWS;
  protected readonly ordinal = ordinal;
  protected readonly halfLabel = halfLabel;
  protected readonly isClashNote = isClashNote;
  protected readonly capNote = CAP_NOTE;
  protected readonly shortName = shortName;

  // ---- Plan 38: inning mode ----
  /** Mode of the team being picked (or the game on screen). New games are inning games. */
  protected readonly gameMode = signal<GameMode>('inning');
  protected readonly inning = computed(() => this.gameMode() === 'inning');
  /** The side picking is the home side (its picks set the rules): new games, computer games, rematches. */
  protected readonly isHome = computed(() => this.mode() !== 'accept');
  /** Era answer for the home side (from /era), or the friend's fixed era (from the game). */
  protected readonly era = signal<CEra | null>(null);
  private readonly eraKey = signal('');
  protected readonly eraLoading = signal(false);
  private eraToken = 0;
  protected readonly sittingOut = signal<CSlot | null>(null);
  protected readonly flipNote = signal<string | null>(null);
  protected readonly updateNeeded = signal(false);
  protected readonly info = signal<InfoKind | null>(null);
  private infoReturnFocus: HTMLElement | null = null;
  private infoAfterClose: (() => void) | null = null;
  private readonly session = sessionId();
  /** Batters this team needs: 3 classic; inning 9 with the DH, 8 when the pitcher bats (9 until the rules are known). */
  protected readonly batters = computed(() => !this.inning() ? 3 : (this.isHome() ? this.era()?.batters : this.view()?.era?.batters) ?? 9);
  protected readonly rulesLine = computed(() => {
    if (!this.inning()) return '';
    if (this.isHome() && !this.slots()[0]) return 'Pick a pitcher to see the rules.';
    if (this.eraLoading()) return 'Checking the rules...';
    const e = this.isHome() ? this.era() : this.view()?.era;
    if (!e) return 'Rules follow your newest player.';
    return `Rules: ${e.dh ? 'designated hitter on' : 'pitchers bat'}${e.runnerOnSecond ? ' · Extra innings start with a runner on second' : ''}`;
  });
  protected readonly label = label;
  protected readonly step = signal<Step>('loading');
  protected readonly mode = signal<Mode>('create');
  protected readonly current = signal<string | null>(null);
  protected readonly view = signal<CView | null>(null);
  /** Plan 32A: the version this game was made with; unknown (newer app made it) = newest known plus a refresh link. */
  protected readonly deco = computed(() => resolveDeco(this.view()?.deco ?? 1));
  protected readonly hitsFrom = hitsFrom;
  protected reload() { location.reload(); }
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly note = signal<string | null>(null);
  protected readonly closedText = signal('');
  protected readonly mine = signal<CMine[]>([]);
  /** Plan 69: status order; the list itself (pr-games-list) pages by what fits. */
  protected readonly mineOrdered = computed(() => [...this.openRow(), ...orderMine(this.mine())]);
  /** Road to 9, 3C: a manager game not finished on this device is not on the server's list; it goes first. */
  private readonly openRow = signal<CMine[]>([]);
  // ---- Road to 9, 3A and 3B: 3-inning friend games with drafted teams ----
  /** The team being picked, or the game on screen, is a drafted one. */
  protected readonly drafted = signal(false);
  /** Whose draft is on screen: "new", the code of the game you were invited to, or "rematch:" and a code; null = a manager game. */
  protected readonly draftId = computed(() => { const m = this.mode(), c = this.current(); return !this.drafted() ? null : m === 'create' ? 'new' : !c ? null : m === 'rematch' ? `rematch:${c}` : c; });
  protected readonly invited = computed(() => this.drafted() && this.mode() === 'accept' ? { runner: !!this.view()?.era?.runnerOnSecond } : null);
  private readonly seenFriends = signal(friendGames());
  protected readonly friendWords = (m: CMine) => friendWords(this.mine(), m, this.seenFriends());
  /** "You lead 2-1" on the final screen of a friend game, once two games between you are known here. */
  protected readonly seriesLine = computed(() => { const c = this.current(), s = c && this.yourSide() !== null && !this.view()?.vsCpu ? seriesWith(this.mine(), c, this.seenFriends()) : null; return s ? seriesWords(s) : null; });
  /** Closed screen: the game to look for is in Your games. */
  protected readonly inMyGames = signal(false);
  protected readonly mineWaiting = computed(() => waitingCount(this.mine()));
  /** Plan 69 A1: short screens (same queries as home.css / the A1 plan). */
  protected readonly shortScreen = mediaSignal('(orientation: portrait) and (max-height: 640px), (orientation: landscape) and (max-height: 500px)');
  private readonly title = viewChild<ElementRef<HTMLElement>>('stepTitle');

  // Team being picked: 4 slots, each first choice plus up to 2 backups.
  protected readonly slots = signal<(CSlot | null)[]>([null, null, null, null]);
  protected readonly slotIndex = signal(0);
  protected readonly editRank = signal(0);
  protected readonly searching = signal(true);
  protected readonly query = signal('');
  protected readonly hits = signal<PlayerHit[]>([]);
  protected readonly seasonsFor = signal<PlayerHit | null>(null);
  protected readonly seasons = signal<SeasonItem[]>([]);
  protected readonly seasonsLoading = signal(false);
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private searchToken = 0;
  protected readonly teamDone = computed(() => {
    const n = this.batters(), rows = this.slots().slice(0, n + 1);
    if (!rows.every(s => !!s)) return false;
    if (this.inning() && this.isHome()) return !this.eraLoading() && this.eraKey() === rowsKey(this.slots(), n);
    return true;
  });
  /** Panel fix 4: the last rules answer is not for this team (the check failed), so the team list offers Retry. */
  protected readonly eraFailed = computed(() => this.inning() && this.isHome() && !!this.slots()[0] && !this.eraLoading()
    && this.eraKey() !== rowsKey(this.slots(), this.batters()));
  protected retryEra() { this.error.set(null); void this.refreshEra(); }
  /** Plan 79 C: true once a player was picked by hand; Quick pick (which redraws the whole team) is then hidden. */
  protected readonly handPicked = signal(false);
  /** Plan 79 C (diff review 1): the shelf season being added while its backups load. */
  protected readonly adding = signal<FeaturedItem | null>(null);
  /** Plan 79 C: the famous seasons shelf, as in the Duel picker (plan 76 B), loaded once per role per visit. */
  protected readonly featured = signal<Partial<Record<'bat' | 'pit', FeaturedItem[]>>>({});
  private readonly featuredAsked = new Set<'bat' | 'pit'>();
  /** D26: players the challenger already has (told once, at Lock team). They cannot be picked again. */
  protected readonly clash = signal<{ text: string[]; ids: Set<string>; slots: number[] } | null>(null);
  /** Only the clash messages for slots that still hold a taken player. */
  protected readonly clashText = computed(() => {
    const c = this.clash(), open = this.clashOpen();
    return c ? c.slots.map((sl, i) => (open.includes(sl) ? c.text[i] : null)).filter((t): t is string => !!t) : [];
  });
  protected readonly clashOpen = computed(() => {
    const c = this.clash();
    return c ? c.slots.filter(i => c.ids.has(this.slots()[i]?.choices[0]?.id ?? '')) : [];
  });

  protected readonly nickname = signal<string | null>(null);
  /** Panel fix 2: the server knows this browser (it has a guest cookie). */
  private hasGuest = false;
  protected readonly nickChoices = signal<string[]>([]);
  // ---- Plan 79 A: team names (79-A1: typed names behind the server switch) ----
  /** Suggestions from /api/me (new games, computer games, rematches) and the 79-A1 switch. */
  protected readonly meTeams = signal<string[]>([]);
  protected readonly typedOn = signal(false);
  /** The name picked on this screen (a suggestion or a checked typed name); null = the first suggestion. */
  protected readonly pickedTeam = signal<string | null>(null);
  /** Suggestions in order: the friend's come with the game (they skip the creator's city); a rematch offers your stored name first. */
  protected readonly teamSuggestions = computed(() => {
    const v = this.view(), m = this.mode();
    if (m === 'accept') return v?.teamChoices ?? [];
    const own = m === 'rematch' && v ? (v.you === 'creator' ? v.creatorTeam : v.you === 'opponent' ? v.opponentTeam : null) : null;
    return own ? [own, ...this.meTeams().filter(t => t !== own)] : this.meTeams();
  });
  protected readonly team = computed(() => this.pickedTeam() ?? this.teamSuggestions()[0] ?? null);
  /** "More names": 3 suggestions other than the name in use. */
  protected readonly moreNames = computed(() => this.teamSuggestions().filter(n => n !== this.team()).slice(0, 3));
  protected readonly teamSheet = signal<'closed' | 'open' | 'more' | 'type'>('closed');
  protected readonly typedDraft = signal('');
  protected readonly teamError = signal<string | null>(null);
  protected readonly reportNote = signal<string | null>(null);
  protected readonly canReport = (side: number) => canReport(this.view(), side);
  protected readonly sideLabel = (side: number) => sideLabel(this.view(), side);
  protected readonly shareLink = signal('');
  protected readonly privateLink = signal<string | null>(null);

  // Playing out a resolved game, one tap per at-bat.
  protected readonly revealed = signal(0);
  protected readonly scene = signal<{ ab: CAtBat; art: SideArt | null; windup: WindupArt | null; cf?: CfArt | null } | null>(null);
  /** Plan 59 Round 2b: the finished at-bat's scene, kept on screen (held) until the next Pitch; scene() is null meanwhile,
   *  so everything that reads scene() behaves as between at-bats (Pitch enabled, no live count, next batter's side and intro). */
  protected readonly heldScene = signal<{ ab: CAtBat; art: SideArt | null; windup: WindupArt | null; cf?: CfArt | null } | null>(null);
  /** Plan 59 Round 2b: the result word wears the game's era board colors. */
  protected readonly wordColors = computed(() => ERA_BOARD[this.parkLook() ?? '1990']);
  protected readonly lastName = lastName;
  /** Plan 59 Round 2b: recap lines, then the next batter's intro: shown over or beside the held stage where there is room (CSS). */
  protected readonly heldExtras = computed(() => [...this.pbpRecap(), ...this.pbpIntro()]);
  /** Plan 59 Round 2a: the count on the scoreboard while a scene plays (0-0 at its start); none between at-bats. */
  protected readonly liveCount = signal<{ balls: number; strikes: number }>({ balls: 0, strikes: 0 });
  protected readonly boardCount = computed(() => this.scene() ? this.liveCount() : null);
  /** Team identity (plan 2026-11-04): Last Licks boards show AWAY left, HOME right; names, scores and pills follow the same order. */
  protected readonly boardSides = computed(() => boardOrder(this.isInningGame()));
  protected readonly boardNames = computed<[string, string]>(() => { const [l, r] = this.boardSides(); return [this.sideName(l), this.sideName(r)]; });
  /** Phones: "You" for your side, the other team's short name ("Night Owls"; old games: the nickname's first word); null keeps the full names (The Duel). */
  protected readonly boardShort = computed<[string, string] | null>(() => {
    if (!this.isInningGame()) return null;
    const [l, r] = this.boardSides(), you = this.yourSide();
    const one = (s: number) => (s === you ? 'You' : shortLabel(this.view(), s));   // plan 79: the team's short name (the noun)
    return [one(l), one(r)];
  });
  protected readonly boardPills = computed<[string, string] | null>(() => {
    if (!this.isInningGame()) return null;
    const [l, r] = this.boardSides(), you = this.yourSide();
    return [sideColor(l, you), sideColor(r, you)];
  });
  /** Board position of the team at bat (the at-bat playing, else the next one); none once the game is over. */
  protected readonly boardBatting = computed<0 | 1 | null>(() => {
    if (!this.isInningGame()) return null;
    const s = this.stealDue(), ab = this.scene()?.ab ?? (s ? { battingSide: s.side } : null) ?? this.nextAtBat() ?? this.callSpot();
    return ab ? (this.boardSides().indexOf(ab.battingSide) as 0 | 1) : null;
  });
  /** Plan 84A: the winner's place on the board (null = tie). */
  protected readonly boardWinner = computed<0 | 1 | null>(() => { const w = this.game()?.winner ?? -1; return w < 0 ? null : (this.boardSides().indexOf(w) as 0 | 1); });
  protected boardScores(t: [number, number] | null | undefined): [number, number] | null {
    if (!t) return null;
    const [l, r] = this.boardSides();
    return [t[l], t[r]];
  }
  protected readonly sideColor = (side: number) => sideColor(side, this.yourSide());
  protected readonly ownTag = (side: number) => ownTag(side, this.yourSide());
  /** Chip text: white on blue (6.5:1), near-black on orange (9:1). */
  protected readonly chipInk = (side: number) => (sideColor(side, this.yourSide()) === TEAM_BLUE ? '#fff' : '#111');
  protected readonly awayHome = awayHome;
  protected readonly sideBlank = SIDE_BLANK;
  /** The side's name without " (you)". */
  protected readonly plainName = (side: number) => this.sideName(side).replace(' (you)', '');
  /** "You" for your own side in Last Licks, else the plain name (half change line, half headings, line score). */
  protected readonly teamWord = (side: number) => (this.isInningGame() && side === this.yourSide() ? 'You' : this.plainName(side));
  /** Fallback card: "Your team bats (away)" / "Their team bats (home)"; spectators keep "<name> batting". */
  protected readonly batsLine = (side: number) => {
    const you = this.yourSide();
    if (you === null) return `${this.sideName(side)} batting`;
    return `${side === you ? 'Your' : 'Their'} team bats (${awayHome(side)})`;
  };
  /** The play just finished (held scene or last play shown), for the result chip. */
  protected readonly lastSide = computed(() => this.stealOn()?.side ?? (this.heldScene()?.ab ?? this.lastPlay())?.battingSide ?? null);
  protected readonly boardBases = computed<[boolean, boolean, boolean]>(() => { const b = this.diamond().bases; return [!!b[0], !!b[1], !!b[2]]; });
  protected readonly lastCall = signal<string | null>(null);

  protected readonly game = computed(() => this.view()?.game ?? null);
  protected readonly nextAtBat = computed(() => this.game()?.atBats[this.revealed()] ?? null);
  /** Plan 40 B: side of the plate for the batter now up (during the scene) or the next batter; none when the game is over. */
  protected readonly sideText = computed(() => {
    const playing = this.scene()?.ab;
    if (playing) return sideNameLine(lastName(playing.batter.name), playing.batter.bats, playing.pitcher.throws);
    const ab = this.nextAtBat();
    return ab ? sideRow(ab.batter.bats, ab.pitcher.throws) : this.managerCall() ? SIDE_BLANK : null;
  });
  // ---- Road to 9, 1A: the manager game (3 innings; the server plays up to each question) ----
  protected readonly managed = computed(() => isManagerGame(this.view()));
  /** Every play of the game is here. False while a question is open: the last play on the list is then not the last of the game. */
  private readonly done = computed(() => this.view()?.status !== 'playing');
  /** The open question (it comes after the last play on the list). */
  protected readonly managerCall = signal<ManagerCall | null>(null);
  private managerToken: string | null = null;
  /** After a play its result stays on screen until the player opens the card. */
  private readonly cardOpen = signal(false);
  protected readonly cardShown = computed(() => !!this.managerCall() && !this.nextAtBat() && !this.scene() && (this.cardOpen() || (!this.heldScene() && !this.stealOn())));
  protected openCard() { this.cardOpen.set(true); }
  /** The open question as the next spot of the game, so half ends read the same as when the next at-bat is known. */
  private readonly callSpot = computed<{ inning: number; battingSide: number } | null>(() => { const c = this.managerCall(); return c ? { inning: c.inning, battingSide: c.kind === 'bat' || c.kind === 'steal' ? 0 : 1 } : null; });
  /** Where the game goes after at-bat i: a steal on that base first, else the next at-bat or question. */
  private spotAfter(i: number): { inning?: number; battingSide: number } | null { const s = stealAt(this.game(), i + 1); return s ? { inning: s.inning, battingSide: s.side } : this.spotNext(i + 1); }
  private spotNext(i: number): { inning?: number; battingSide: number } | null { return this.game()?.atBats[i] ?? (this.done() ? null : this.callSpot()); }
  private readonly lastScheduled = computed(() => this.game()?.scheduledInnings ?? 1);
  // ---- Deeper calls: steals and changes between two at-bats ----
  /** The at-bat whose steal is on screen (SAFE or OUT was shown); -1 = none. */
  private readonly told = signal(-1);
  /** Moves already said on a card the player has answered. */
  private readonly said = signal(0);
  private readonly stealHere = computed(() => { const g = this.game(); return this.scene() ? null : stealAt(g, this.revealed()); });
  /** Watching again: a steal comes next, not shown yet. */
  protected readonly stealDue = computed(() => this.heldScene() && this.told() !== this.revealed() ? this.stealHere() : null);
  protected readonly stealOn = computed(() => this.told() === this.revealed() ? this.stealHere() : null);
  /** The last out was a man caught stealing: nothing left to pitch. */
  protected readonly overOnSteal = computed(() => !!this.stealOn() && !this.nextAtBat() && !this.managerCall());
  protected readonly goingLine = goingLine;
  /** SAFE or OUT, over the ballpark. */
  protected showSteal(m = this.stealHere()) {
    if (!m) return;
    this.told.set(m.beforePlay); this.pbpLine.set(''); this.lastCall.set(m.kind === 'safe' ? 'SAFE!' : 'OUT!');
    if (voiceOn()) { voice.stop(); voice.react(m.kind === 'safe' ? 'cheer' : 'groan', `steal-${m.beforePlay}`); }
  }
  protected toFinal() { this.step.set('final'); }
  /** The changes made just before the next at-bat; in a drafted friend game the change someone planned. */
  protected readonly pitchNote = computed(() => {
    const g = this.game();
    if (this.view()?.drafted) return nowPitching(g, this.revealed());
    const here = movesOf(g).filter((m, i) => i >= this.said() && m.beforePlay === this.revealed()), at = here.findIndex(isSteal);
    return (this.stealDue() ? here.slice(0, at) : this.stealOn() ? here.slice(at + 1) : here).map(m => moveLine(m, this.yourSide())).join(' ') || null;
  });
  /** The first at-bat the player skipped on the way to the card; null = nothing was skipped. */
  private readonly skippedFrom = signal<number | null>(null);
  /** On a card: what the computer did since the player last looked. */
  protected readonly news = computed(() => {
    const from = this.skippedFrom() ?? this.revealed() - 1;
    return movesOf(this.game()).filter((m, i) => i >= this.said() && m.side === 1 && m.beforePlay > from).map(m => moveLine(m, this.yourSide())).join(' ');
  });
  /** The plays skipped on the way to the card, in short words. */
  protected readonly since = signal('');
  /** This game was already going when the screen opened: offer a way out of it. */
  protected readonly resumed = signal(false);
  protected readonly unsaved = signal(false);
  /** An unfinished game is kept on this device and a button would replace it: say so first; a second tap goes ahead. */
  protected readonly openGame = signal(false);
  // ---- Road to 9, 2A and 2B: the daily game and the record on this device ----
  /** Today's date (Eastern), from the server; null until it answers. */
  protected readonly today = signal<string | null>(null);
  /** The date of the daily draft or game on screen; null = an ordinary one. */
  protected readonly day = signal<string | null>(null);
  protected readonly dayWords = dayWords;
  protected readonly record = signal(loadRecord());
  protected readonly recordLine = computed(() => recordLine(this.record(), this.today()));
  protected readonly resultOf = (code: string) => resultWords(this.record(), code);
  protected readonly dayRow = computed(() => { const d = this.day(); return d ? streak(this.record(), d) : 0; });
  /** The game on screen is yesterday's: today's is waiting. */
  protected readonly dayPassed = computed(() => { const d = this.day(), t = this.today(); return !!d && !!t && d < t && !openDay(this.record(), t); });
  protected readonly todayWords = computed(() => {
    return todayWords(this.record(), this.today());
  });
  /** A game left open on this device is today's (or yesterday's) one try: dropping it gives the day up. */
  protected readonly openDaily = computed(() => { this.openGame(); this.day(); this.step(); return !!loadGame()?.day; });
  private refreshRecord() { this.record.set(loadRecord()); }
  /** The kept game makes room for another one. */
  private dropOpen() { const day = loadGame()?.day; if (day) dropDay(day); keepGame(null); this.refreshRecord(); }

  /** Today's game: carry on with it, show its result, or draft for it. One try a day on this device. */
  protected async startDaily(push = true) {
    if (push) pushEntry('challenge', '/c/new?vs=daily');
    this.current.set(null); this.view.set(null); this.managerCall.set(null); this.managerToken = null; this.error.set(null); this.note.set(null); this.openGame.set(false);
    this.step.set('loading');
    let today = this.today();
    try { today = (await capi.me()).day ?? today; } catch { /* the answer from a moment ago will do */ }
    if (this.gone) return;
    if (!today) { this.closedText.set("Could not load today's game. Try again in a moment."); this.step.set('closed'); return; }
    this.today.set(today); this.refreshRecord();
    const kept = loadGame(), e = openDay(this.record(), today);
    if (kept?.day) { this.startManager(false); return; }   // today's, or yesterday's still to finish
    if (e?.state === 'saved') { await this.open(e.code!); return; }
    this.day.set(today);
    if (e?.state === 'open') { dropDay(today); this.refreshRecord(); }   // its copy on this device is gone
    if (e) { this.step.set('daily'); return; }
    if (kept) { this.openGame.set(true); this.step.set('daily'); return; }
    this.draftDaily();
  }
  /** A new number = a fresh draft screen. */
  protected readonly draftN = signal(0);
  protected draftDaily() { this.draftN.update(n => n + 1); this.dropOpen(); this.openGame.set(false); this.drafted.set(false); this.mode.set('cpu'); this.gameMode.set('inning'); this.step.set('draft'); }

  protected async shareDaily() {
    const day = this.day(), g = this.step() === 'final' ? this.game() : null, kept = day ? openDay(this.record(), day) : null;
    // The game on screen speaks for itself; the record is for the page that has no game (and can be missing where storage is blocked).
    const e: Pick<DailyEntry, 'result' | 'runs'> | null = g ? { result: g.winner === 0 ? 'W' : g.winner === 1 ? 'L' : 'T', runs: [g.totals[0], g.totals[1]] } : kept;
    if (day && e?.result && e.runs) await this.shareOut(dailyShare(day, e.result, e.runs, this.dayRow()), `${location.origin}/c/new?vs=daily`);
  }

  private askedAboutOpen() { if (this.openGame() || !loadGame()?.token) { this.openGame.set(false); return true; } this.openGame.set(true); return false; }
  /** The player left this screen: a reply that still arrives is kept, and the address is left alone. */
  private gone = false;

  /** The draft, or the game left open on this device. */
  protected startManager(push = true) {
    if (push) pushEntry('challenge', '/c/new?vs=manager');
    this.current.set(null); this.error.set(null); this.note.set(null); this.unsaved.set(false); this.openGame.set(false); this.day.set(null);
    this.mode.set('cpu'); this.gameMode.set('inning');
    const kept = loadGame();
    this.drafted.set(false);
    if (kept) {
      this.clearPlay(); this.day.set(kept.day ?? null);
      this.managerToken = kept.token; this.managerCall.set(kept.call); this.view.set(kept.view); this.unsaved.set(!kept.token);
      this.revealed.set(Math.min(kept.revealed, kept.view.game!.atBats.length)); this.resumed.set(true);
      this.step.set(!kept.token && this.revealed() >= kept.view.game!.atBats.length ? 'final' : 'play');   // over, but not saved: only its last screen is left
      return;
    }
    this.view.set(null); this.managerCall.set(null); this.managerToken = null; this.step.set('draft');
  }

  /** From a game carried on: a daily game asks once more, because its one try goes with it. */
  protected newManagerGame() {
    if (this.step() === 'play' && this.day() && !this.openGame()) { this.openGame.set(true); return; }
    this.dropOpen(); this.startManager();
  }

  protected async playManager(slots: CSlot[], level = savedLevel(), team = this.team()) {
    const day = this.step() === 'draft' ? this.day() : null;
    const body = toBody(slots, this.nickname() ?? this.nickChoices()?.[0]);
    if (team) body.team = team;
    this.busy.set(true); this.error.set(null);
    try {
      const r = await capi.managerStart({ ...body, ...(day ? { day } : { level }) });
      this.dropOpen(); startGame(r.view.code, r.day); this.refreshRecord();
      if (!day) keepTeam16(slots);
      if (body.nickname) this.nickname.set(body.nickname);
      this.clearPlay(); this.current.set(null); this.revealed.set(0); this.resumed.set(false); this.unsaved.set(false);
      this.mode.set('cpu'); this.gameMode.set('inning');
      this.takeReply(r);
      keepDraft(null, !!day);
      this.step.set('play');
      api.event('cpu_game', this.session);
    } catch (e) {
      if (day && e instanceof ChallengeError && (e.status === 409 || e.status === 400)) {   // new cards since the draft, or the day is over
        keepDraft(null, true); this.busy.set(false); await this.startDaily(false);
        this.error.set("Today's cards changed. Draft again.");
      } else this.error.set((e as Error).message);
    } finally { this.busy.set(false); }
  }

  /** The player's answer: a roster slot, or 0 to leave things as they are. */
  protected async answerCall(answer: number) {
    const c = this.managerCall(), token = this.managerToken;
    if (!c || !token || this.busy()) return;
    this.busy.set(true); this.error.set(null);
    try {
      const r = await capi.managerCall(token, answer);
      if (this.managerToken !== token) return;   // left for another game meanwhile
      this.said.set(movesOf(this.game()).length); this.skippedFrom.set(null); this.since.set(''); this.cardOpen.set(false); this.resumed.set(false); this.openGame.set(false);
      this.takeReply(r);
      if (!this.gone && c.kind === 'steal' && answer) this.showSteal();
      else if (!this.heldScene()) { this.told.set(-1); this.lastCall.set(null); }   // the card said it; the next at-bat starts clean
    } catch (e) {
      if (this.managerToken !== token) return;
      if (e instanceof ChallengeError && e.status === 409) {
        const wasDaily = this.day();
        if (wasDaily) { forgetDay(wasDaily); this.refreshRecord(); }
        keepGame(null); this.managerToken = null; this.managerCall.set(null); this.view.set(null); this.clearPlay();
        if (wasDaily) await this.startDaily(false); else this.step.set('draft');
        this.error.set('That game could not be carried on. Draft a new team.');
      } else this.error.set(e instanceof ChallengeError && e.status === 429 ? e.message : 'That did not go through. Try again.');
    } finally { this.busy.set(false); }
  }

  private takeReply(r: ManagerReply) {
    keepGame(r.saved ? null : { token: r.token, call: r.call, view: r.view, revealed: this.revealed(), day: r.day });
    if (r.day && r.saved) saveDay(r.day, r.view.code);
    if (this.gone) { if (r.saved) { if (r.key) saveKey(r.view.code, r.key); setWatched(r.view.code, this.revealed()); } return; }
    this.day.set(r.day ?? null);
    this.managerToken = r.token; this.managerCall.set(r.call); this.view.set(r.view);
    if (r.call) return;
    if (!r.saved) { this.unsaved.set(true); return; }
    // Finished and stored: from here on it is a normal saved game with its own address.
    const code = r.view.code;
    if (r.key) saveKey(code, r.key);
    this.current.set(code); setWatched(code, this.revealed());
    this.shareLink.set(links(location.origin, code, null).share); this.privateLink.set(null);
    try { history.replaceState(history.state, '', `/c/${code}`); } catch { /* fine */ }
  }

  protected readonly score = computed<[number, number]>(() => {
    const g = this.game(), n = this.revealed(), t: [number, number] = [0, 0];
    g?.atBats.slice(0, n).forEach(a => (t[a.battingSide] += a.points));
    return t;
  });
  protected readonly yourSide = computed(() => (this.view()?.you === 'creator' ? 0 : this.view()?.you === 'opponent' ? 1 : null));
  protected readonly sideName = (side: number) => {
    const v = this.view();
    return sideLabel(v, side) + (this.yourSide() === side ? ' (you)' : '');   // plan 79: team names, nicknames on old games
  };
  // ---- Plan 26: computer levels (a ladder: win to face tougher players) ----
  protected readonly levelNames = LEVEL_NAMES;
  /** The level of the game on screen (its stored level), not the device's saved level. */
  protected readonly gameLevel = computed(() => Math.min(4, Math.max(1, this.view()?.cpuLevel ?? 1)));
  protected readonly youWon = computed(() => { const g = this.game(); return !!g && g.winner !== -1 && g.winner === this.yourSide(); });
  protected readonly savedLevel = savedLevel;
  protected readonly levelHint = computed(() => {
    if (this.day()) return `${this.day() === (this.today() ?? this.day()) ? "Today's game" : 'Daily game'}, ${dayWords(this.day()!)}.${this.dayRow() > 1 ? ` ${this.dayRow()} days in a row.` : ''} ${this.dayPassed() ? "Today's game is ready." : 'Next one at midnight Eastern.'}`;
    const l = this.gameLevel(), name = LEVEL_NAMES[l];
    if (l === 4) return this.youWon() ? 'You beat the Legends, the top level.' : 'Level 4 of 4: Legends, the top level.';
    return `Level ${l} of 4: ${name}. ` + (this.youWon() ? 'Next level keeps your team.' : 'Win to face tougher players.');
  });

  /** Plan 30: asked once on entering the final screen of a player's own finished game (2nd game on), never re-evaluated by the template. */
  protected readonly askFeedback = signal(false);
  protected readonly fbResult = computed(() => { const g = this.game(); return !g ? null : g.winner === -1 ? 'draw' : this.youWon() ? 'win' : 'loss'; });
  private fbChecked: string | null = null;
  protected readonly finalText = computed(() => {
    const g = this.game(), you = this.yourSide();
    if (!g) return '';
    if (this.view()?.mode === 'inning') return inningResult(g, you, s => this.sideName(s).replace(' (you)', ''));
    if (g.winner === -1) return 'A draw after 5 extra rounds';
    if (you === null) return `${this.sideName(g.winner)} wins`;
    return g.winner === you ? 'You win!' : 'You lose';
  });

  /** The headline in pieces, so a score never breaks across two lines. */
  protected readonly finalParts = computed(() => scoreParts(this.finalText()));

  constructor() {
    effect(() => {
      const code = this.current();
      if (this.step() !== 'final') { if (this.askFeedback()) this.askFeedback.set(false); return; }   // shown once only
      if (!code || this.yourSide() === null) return;
      if (this.fbChecked === code) return;
      this.fbChecked = code;
      this.askFeedback.set(untracked(() => feedbackDue(code, 2)));   // plan 76 A: feedbackDue reads the art note's seen signal
    });
    effect(() => { this.step(); this.slotIndex(); this.editRank(); this.cardShown(); setTimeout(() => this.title()?.nativeElement.focus({ preventScroll: true }), 0); });
    // Plan 50: the voice. Leaving the game screens stops everything; each game loads all its intros; the next-batter panel
    // speaks its intro once (after a tap this visit) and starts loading that at-bat's clips.
    voice.stopAll();
    inject(DestroyRef).onDestroy(() => { this.gone = true; voice.stopAll(); });
    effect(() => { const st = this.step(); if (st !== 'play' && st !== 'final') untracked(() => voice.stopAll()); });
    effect(() => {
      const g = this.game(), on = voiceOn();
      if (!g || !on) return;
      untracked(() => { void voice.enable().then(() => voice.prefetch(g.atBats.flatMap((_, i) => this.introLinesFor(i)), this.gameVoice())); });
    });
    effect(() => {
      const n = this.nextAtBat(), st = this.step(), sc = this.scene(), on = voiceOn();
      if (!on || st !== 'play' || sc || !n || this.stealDue()) return;
      untracked(() => {
        const v = this.gameVoice();
        voice.prefetch(this.atBatLines(n), v, true);
        if (this.spokenIntro === n.index || !voice.running()) return;
        this.spokenIntro = n.index;
        for (const l of this.introLinesFor(n.index)) void voice.say(l, 'intro', v);
      });
    });
    effect(() => {
      const f = this.pbpFinalLines(), on = voiceOn(), g = this.game();
      if (!on || !f.length || !g) return;
      untracked(() => {
        const last = g.atBats.length - 1;
        if (this.spokenRecap === last) return;
        this.spokenRecap = last;
        for (const l of f) void voice.say(l, 'recap', this.gameVoice());
      });
    });
    // Plan 79 C: keep the team in progress for this flow (restored by resetTeam, cleared on Lock).
    effect(() => {
      const st = this.step(), slots = this.slots(), sittingOut = this.sittingOut(), hand = this.handPicked(), team = this.pickedTeam();
      if (st !== 'pick' && st !== 'review') return;
      const key = untracked(() => this.keptKey());
      if (key) keepTeam(key, { slots, sittingOut, hand, ...(team ? { team } : {}) });
    });
    // Road to 9, 1A: a manager game not stored on the server yet is kept here, so a reload carries on.
    effect(() => {
      const view = this.view(), call = this.managerCall(), revealed = this.revealed(), st = this.step();
      if (this.current() || !isManagerGame(view)) return;
      if (st === 'play') keepGame({ token: untracked(() => this.managerToken), call, view: view!, revealed, day: untracked(() => this.day()) });
      else if (st === 'final') keepGame(null);
    });
    // Road to 9, 2B: the result counts once, on the final screen of a game this device started.
    effect(() => {
      const v = this.view();
      if (this.step() !== 'final' || !v) return;
      untracked(() => {
        finishGame(v, !this.unsaved()); this.refreshRecord();
        if (!v.vsCpu && this.yourSide() !== null) { saveFriendGame(v); this.seenFriends.set(friendGames()); capi.mine().then(m => this.mine.set(m)).catch(() => undefined); }
        if (this.day()) capi.me().then(m => this.today.set(m.day ?? this.today())).catch(() => undefined);   // midnight may have passed
      });
    });
    queueMicrotask(() => this.start());
  }

  private keptKey() { return teamKey(this.mode(), this.gameMode(), this.current()); }

  /** Plan 79 C: brings back this flow's kept team, re-checked; the home side asks for its rules again. */
  private restoreTeam() {
    const key = this.keptKey();
    const t = key ? checkKept(loadTeam(key), this.slots().length, this.isHome() ? null : (this.view()?.era?.batters ?? null)) : null;
    if (!t) return;
    this.slots.set(t.slots); this.sittingOut.set(t.sittingOut); this.handPicked.set(t.hand);
    if (t.team) this.pickedTeam.set(t.team);
    if (this.isHome() && t.slots[0]) void this.refreshEra();
  }

  private async start() {
    capi.me().then(m => { this.hasGuest ||= !!m.nickname; this.nickname.set(m.nickname); this.nickChoices.set(m.choices); this.meTeams.set(m.teams ?? []); this.typedOn.set(!!m.typedNames); this.today.set(m.day ?? null); }).catch(() => undefined);
    const c = this.code(), vs = this.startMode();
    if (c) await this.open(c);
    else if (vs === 'manager') this.startManager(false);
    else if (vs === 'daily') await this.startDaily(false);
    else if (vs === 'invite') this.startFriend(false);
    else if (vs === 'draft') this.draftFriend('create', false);
    else if (vs) this.startFresh(vs, false);
    else await this.home();
  }

  /** Plan 27: a new game straight at the pitcher pick (from Home, "Start your own", or "Play the computer while you wait"). */
  protected startFresh(vs: 'cpu' | 'friend', push = true) {
    this.managerCall.set(null); this.managerToken = null; this.resumed.set(false); this.day.set(null);
    this.drafted.set(false);
    if (push) { pushEntry('challenge', `/c/new?vs=${vs}`); }
    this.current.set(null); this.view.set(null); this.error.set(null); this.note.set(null);
    this.mode.set(vs === 'cpu' ? 'cpu' : 'create');
    this.gameMode.set('inning');
    this.resetTeam(); this.step.set('review');
  }

  /** Road to 9, 3A: "Challenge a friend": a drafted team over 3 innings, or anyone for one inning. */
  protected startFriend(push = true) {
    if (push) pushEntry('challenge', '/c/new?vs=invite');
    this.managerCall.set(null); this.managerToken = null; this.resumed.set(false); this.day.set(null);
    this.current.set(null); this.view.set(null); this.error.set(null); this.note.set(null); this.inMyGames.set(false);
    this.step.set('friend');
  }
  protected draftFriend(mode: 'create' | 'accept' | 'rematch', push = true) {
    if (mode === 'create') {
      if (push) pushEntry('challenge', '/c/new?vs=draft');
      this.current.set(null); this.view.set(null); this.managerCall.set(null); this.managerToken = null;
    }
    this.day.set(null); this.error.set(null); this.note.set(null); this.pickedTeam.set(null);
    this.mode.set(mode); this.gameMode.set('inning'); this.drafted.set(true); this.draftN.update(n => n + 1); this.step.set('draft');
  }
  protected leaveDraft() {
    if (!this.drafted()) { this.leave(); return; }
    this.error.set(null);
    if (this.mode() === 'create') { try { history.replaceState(history.state, '', '/c/new?vs=invite'); } catch { /* fine */ } }
    this.step.set(this.mode() === 'accept' ? 'intro' : this.mode() === 'rematch' ? 'final' : 'friend');
  }
  /** One tap: the same thirteen and the same plan, from the invitation or from the final screen. */
  protected async sameTeam(mode: 'accept' | 'rematch') {
    const v = this.view(), last = mode === 'accept' ? v?.lastTeam : v?.yourPicks && v.yourPlan ? { picks: v.yourPicks, plan: v.yourPlan } : null;
    if (!last) return;
    this.mode.set(mode); this.gameMode.set('inning'); this.drafted.set(true); this.pickedTeam.set(null);
    if (mode === 'accept') void capi.funnel(v!.code, 'picking');
    await this.lockDraft(last.picks, last.plan);
  }
  protected async lockDraft(picks: CSlot[], plan: readonly number[]) {
    const id = this.draftId(), body: PickBody = { ...toBody(picks, this.nickname() ?? this.nickChoices()[0]), mode: 'draft3', plan: [...plan] }, team = this.team();
    if (team) body.team = team;
    await this.sendTeam(body, () => { if (id) dropFriendDraft(id); });
  }
  /** "Perez, Perez, Motte" on the waiting screen of a drafted game. */
  protected readonly planNames = computed(() => { const v = this.view(), t = v?.yourPicks; return v?.drafted && t && v.yourPlan ? v.yourPlan.map(s => lastName(t.find(x => x.slot === s)?.choices[0].name ?? '')).join(', ') : null; });
  /** Three famous faces on the two screens that explain the draft. */
  protected readonly poster = [{ id: 'koufs101', year: 1965, bats: 'R', throws: 'L' }, { id: 'ruthb101', year: 1927, bats: 'L', throws: 'L' }, { id: 'maysw101', year: 1954, bats: 'R', throws: 'R' }];
  protected toMyGames() { pushEntry('challenge', '/c/new'); this.inMyGames.set(false); void this.home(); }

  private async home() {
    this.current.set(null); this.view.set(null); this.mode.set('create'); this.drafted.set(false); this.seenFriends.set(friendGames());
    this.refreshRecord(); this.day.set(null);
    const open = loadGame();
    this.openRow.set(open?.token ? [{ code: '', you: 'creator', creatorName: '', opponentName: null, createdUtc: '', status: 'playing', vsCpu: true, mode: 'inning', stage: null }] : []);
    this.step.set('home');
    try { this.mine.set(await capi.mine()); } catch { this.mine.set([]); }
  }

  /** Road to 9, 1D: nothing the last game said or showed may stay on screen (or be said again) in the next one. */
  private clearPlay() {
    voice.stop(); this.pitchToken++; this.spokenIntro = -1; this.spokenRecap = -1;
    this.scene.set(null); this.heldScene.set(null); this.pbpLine.set(''); this.lastCall.set(null); this.lastPlay.set(null);
    this.told.set(-1); this.said.set(0); this.skippedFrom.set(null); this.since.set(''); this.cardOpen.set(false); this.resumed.set(false); this.openGame.set(false);
  }

  protected async open(code: string) {
    takeKeyFromHash(code);
    this.clearPlay();
    this.managerCall.set(null); this.managerToken = null; this.resumed.set(false); this.unsaved.set(false);
    this.refreshRecord(); this.day.set(dayOfGame(this.record(), code));
    this.current.set(code); this.error.set(null); this.step.set('loading');
    try {
      const v = await capi.view(code);
      this.view.set(v); this.drafted.set(!!v.drafted);
      const l = links(location.origin, code, keyFor(code));
      this.shareLink.set(l.share);
      this.privateLink.set(v.you === 'visitor' ? null : l.private);
      if (v.status === 'resolved') {
        this.revealed.set(Math.min(watched(code), v.game?.atBats.length ?? 0));
        this.step.set(this.revealed() >= (v.game?.atBats.length ?? 0) ? 'final' : 'play');
      } else if (v.you === 'creator') {
        this.step.set(v.status === 'expired' ? 'closed' : 'waiting');
        if (v.status === 'expired') this.closedText.set('Nobody took this challenge in time.');
      } else if (v.canClaim) {
        this.mode.set('accept'); this.gameMode.set(v.mode ?? 'classic'); this.resetTeam(); this.step.set('intro');
      } else {
        this.closedText.set(v.status === 'expired' ? 'This challenge expired.'
          : v.rematchOf && !v.opponentName ? 'This rematch is for someone else.' : 'Someone already took this challenge.');
        this.step.set('closed');
      }
    } catch (e) {
      this.closedText.set(e instanceof ChallengeError && e.status === 404 ? 'This challenge link does not work.' : (e as Error).message);
      this.step.set('closed');
    }
  }

  // ---- Picking ----
  private resetTeam() {
    this.clash.set(null);
    this.slots.set(Array(this.inning() ? 10 : 4).fill(null)); this.slotIndex.set(0); this.editRank.set(0); this.openSearch();
    this.era.set(null); this.eraKey.set(''); this.eraLoading.set(false); this.eraToken++; this.sittingOut.set(null); this.flipNote.set(null);
    this.handPicked.set(false);
    this.pickedTeam.set(null); this.teamSheet.set('closed'); this.teamError.set(null);
    this.restoreTeam();
  }

  protected startPicking(mode: Mode) {
    this.drafted.set(false);
    if (mode !== 'accept') this.mode.set(mode);
    // Plan 38: new games are innings; a rematch keeps its game's mode; the friend plays the game's mode.
    this.gameMode.set(mode === 'rematch' || mode === 'accept' ? (this.view()?.mode ?? 'classic') : 'inning');
    this.resetTeam(); this.step.set(this.inning() ? 'review' : 'pick');
    if (this.step() === 'pick') this.loadFeatured(this.slotIndex() === 0 ? 'pit' : 'bat');   // diff review 1: classic slot 0 shelf
  }

  protected async quickPick() {
    this.busy.set(true); this.error.set(null);
    try {
      if (this.inning()) {
        const fixed = this.isHome() ? undefined : this.view()?.era?.batters;
        const q = await capi.quickpickInning(fixed);
        const rows: (CSlot | null)[] = Array(10).fill(null);
        q.slots.forEach(t => { if (t.slot >= 0 && t.slot < 10) rows[t.slot] = t; });
        this.clash.set(null); this.sittingOut.set(null); this.flipNote.set(null);
        this.slots.set(rows);
        if (this.isHome() && q.era) { this.eraToken++; this.era.set(q.era); this.eraKey.set(rowsKey(rows, q.era.batters)); this.eraLoading.set(false); }
        this.step.set('review');
        return;
      }
      const team = await capi.quickpick();
      this.slots.set([0, 1, 2, 3].map(i => team.find(t => t.slot === i) ?? null));
      this.step.set('review');
    } catch (e) { this.error.set((e as Error).message); }
    finally { this.busy.set(false); }
  }

  protected goSlot(i: number) { this.slotIndex.set(i); this.editRank.set(0); this.step.set('pick'); this.openSearch(!this.slots()[i]); }

  protected openSearch(on = true) {
    this.searchToken++;
    this.searching.set(on); this.query.set(''); this.hits.set([]); this.seasonsFor.set(null); this.seasons.set([]); this.seasonsLoading.set(false);
    if (on && this.step() === 'pick') this.loadFeatured(this.slotIndex() === 0 ? 'pit' : 'bat');
  }

  private loadFeatured(role: 'bat' | 'pit') {
    if (this.featuredAsked.has(role)) return;   // an error shows nothing
    this.featuredAsked.add(role);
    api.featured(role).then(list => this.featured.update(f => ({ ...f, [role]: Array.isArray(list) ? list : [] }))).catch(() => undefined);
  }

  /** Plan 79 C: one tap on the shelf commits that season, through the same checks as a season row. */
  protected async chooseFeatured(f: FeaturedItem) {
    api.event('featured_pick', this.session, `${f.id}-${f.year}`);
    this.seasonsFor.set(f); this.adding.set(f);
    const before = this.slots()[this.slotIndex()];
    try { await this.chooseSeason({ year: f.year } as SeasonItem); } finally { this.adding.set(null); }
    if (this.slots()[this.slotIndex()] === before && this.seasonsFor() === f) this.seasonsFor.set(null);   // refused (already on the team): back to the shelf
  }

  protected editBackup(rank: number) { this.editRank.set(rank); this.openSearch(true); }

  protected onQuery(value: string) {
    this.query.set(value);
    clearTimeout(this.searchTimer);
    if (value.trim().length < 1) { this.hits.set([]); return; }
    const role = this.slotIndex() === 0 ? 'pit' : 'bat';
    this.searchTimer = setTimeout(async () => {
      try { this.hits.set(await api.search(value, role)); } catch (e) { this.error.set((e as Error).message); }
    }, 150);
  }

  protected async choosePlayer(h: PlayerHit) {
    const token = ++this.searchToken;
    this.seasonsFor.set(h); this.seasons.set([]); this.seasonsLoading.set(true);
    try {
      const list = (await api.seasons(h.id, this.slotIndex() === 0 ? 'pit' : 'bat')).slice().reverse();
      if (token === this.searchToken) this.seasons.set(list);
    } catch (e) { if (token === this.searchToken) this.error.set((e as Error).message); }
    finally { if (token === this.searchToken) this.seasonsLoading.set(false); }
  }

  /** Ids already on this team, other than the slot and rank being edited. */
  private usedIds(slot: number, rank: number): Set<string> {
    const ids = new Set<string>();
    this.slots().forEach((s, i) => s?.choices.forEach((c, r) => { if (!(i === slot && r === rank) && (r === 0 || i === slot)) ids.add(c.id); }));
    return ids;
  }

  protected readonly seasonKind = seasonKind;   // plan 76 C: badge text
  protected readonly kindText = SEASON_KIND_TEXT;
  protected readonly startRow = computed(() => startSeason(this.seasons()));   // plan 76 C: the highlighted row is the best season

  protected async chooseSeason(s: SeasonItem) {
    const h = this.seasonsFor();
    if (!h) return;
    const slot = this.slotIndex(), rank = this.editRank(), token = ++this.searchToken;
    if (this.usedIds(slot, rank).has(h.id)) { this.error.set(`${h.name} is already on your team.`); return; }
    if (this.clash()?.ids.has(h.id)) { this.error.set(`Sorry, ${h.name} is playing for ${this.view() ? this.sideLabel(0) : 'your friend'}. Choose another.`); return; }
    this.error.set(null);
    const pick: CPlayer = { id: h.id, year: s.year, name: h.name, bats: h.bats, throws: h.throws, bio: h.bio ?? '' };
    const prev = this.slots()[slot];
    let choices: CPlayer[];
    if (rank === 0) {
      choices = [pick];
      this.busy.set(true);
      try {
        const used = this.usedIds(slot, 0); used.add(pick.id);
        const sim = (await capi.similar(pick.id, pick.year, slot === 0 ? 'pit' : 'bat')).filter(c => !used.has(c.id));
        choices.push(...sim.slice(0, 2));
      } catch { /* backups are optional */ }
      finally { this.busy.set(false); }
      // The player moved on while backups loaded (Back, Change, another slot): drop this result.
      if (token !== this.searchToken || this.step() !== 'pick' || this.slotIndex() !== slot) return;
    } else {
      choices = [...(prev?.choices ?? [])];
      choices[rank] = pick;
    }
    this.slots.update(list => list.map((x, i) => (i === slot ? { slot, choices } : x)));
    this.handPicked.set(true);
    this.openSearch(false);
    this.editRank.set(0);
    if (rank === 0) void this.refreshEra();
  }

  /**
   * Plan 38: asks the server for the home team's rules after a first choice changes, and keeps the lineup in step:
   * no DH with 9 batters filled = the oldest-season batter sits out (rows below move up); DH back on = he returns 9th.
   * Lock waits until the latest answer is for exactly the rows that will be sent.
   */
  protected async refreshEra(): Promise<void> {
    if (!this.inning() || !this.isHome()) return;
    const token = ++this.eraToken;
    let rows = this.slots();
    if (!rows[0]) { this.era.set(null); this.eraKey.set(''); this.eraLoading.set(false); return; }
    this.eraLoading.set(true);
    try {
      const ask = (r: (CSlot | null)[]) => capi.era(r[0]!.choices[0], r.slice(1).filter((x): x is CSlot => !!x).map(x => x.choices[0]));
      let e = await ask(rows);
      if (token !== this.eraToken) return;
      if (!e.dh) {
        // Pitchers bat: at most 8 batters. Close a gap left by an empty row, then sit the oldest out if all 9 are filled.
        const filled = rows.slice(1).filter((x): x is CSlot => !!x), asked = rows;
        if (filled.length >= 9) {
          const r = sitOut(rows);
          rows = r.rows;
          if (r.out) {
            this.sittingOut.set(r.out);
            this.flipNote.set(`Pitchers bat in your newest player's era, so ${r.out.choices[0].name} sits out (the order below him moved up).`);
          }
        } else if (rows[9] && filled.length < 9) {
          const gap = rows.findIndex((x, i) => i > 0 && i < 9 && !x);
          if (gap > 0) {
            this.flipNote.set(`Pitchers bat in your newest player's era, so ${rows[9].choices[0].name} moved up to fill the empty spot.`);
            rows = rows.map((x, i) => (i === gap ? { ...rows[9]!, slot: gap } : i === 9 ? null : x));
          }
        }
        this.era.set(e);   // panel fix 1: 8 batters from now on, so the emptied 9th row is not offered during the second check
        this.slots.set(rows);
        // Panel fix 1: the rows moved, or the row being picked is gone: show the team list, where the note is, not another player's row.
        if (this.step() === 'pick' && (rows !== asked || this.slotIndex() > e.batters)) this.step.set('review');
        e = await ask(rows);
        if (token !== this.eraToken) return;
      } else if (this.sittingOut() && !rows[9]) {
        const back = this.sittingOut()!;
        rows = rows.map((x, i) => (i === 9 ? { ...back, slot: 9 } : x));
        this.sittingOut.set(null); this.flipNote.set(null);
        this.slots.set(rows);
        e = await ask(rows);
        if (token !== this.eraToken) return;
      }
      if (e.dh && !this.sittingOut()) this.flipNote.set(null);
      this.era.set(e);
      this.eraKey.set(rowsKey(rows, e.batters));
    } catch (err) {
      if (token === this.eraToken) this.error.set((err as Error).message);
    } finally {
      if (token === this.eraToken) this.eraLoading.set(false);
    }
  }

  protected nextSlot() {
    // After a clash, go straight to the next slot that still needs a new player, then back to review.
    const open = this.clashOpen();
    if (this.clash()) { if (open.length) this.goSlot(open[0]); else this.step.set('review'); return; }
    if (this.inning()) {
      // Plan 38: the next empty row, else back to the team list.
      const n = this.batters(), rows = this.slots();
      const next = rows.findIndex((x, k) => k <= n && !x);
      if (next >= 0) this.goSlot(next); else this.step.set('review');
      return;
    }
    const i = this.slotIndex();
    if (i < 3) this.goSlot(i + 1);
    else this.step.set('review');
  }

  protected prevSlot() {
    const i = this.slotIndex();
    if (this.searching() && this.slots()[i]) { this.openSearch(false); return; }
    if (this.inning()) { this.step.set('review'); return; }
    if (i > 0) this.goSlot(i - 1);
    else this.backFromPicking();
  }

  protected backFromPicking() {
    if (this.mode() !== 'accept') this.dropKept();   // plan 79 C (diff review 1): the friend keeps his team on the intro screen
    if (this.mode() === 'accept') this.step.set('intro');
    else if (this.mode() === 'rematch') this.step.set('final');
    else this.leave();   // plan 27: create and cpu go back to Home
  }

  protected chooseName(n: string) { this.nickname.set(n); }

  // ---- Plan 79 A + A1: the team name on the review screen ----
  protected openTeamSheet() { this.teamError.set(null); this.typedDraft.set(''); this.teamSheet.set('open'); }
  protected closeTeamSheet() { this.teamSheet.set('closed'); this.teamError.set(null); }
  protected pickTeam(name: string) { this.pickedTeam.set(name); this.closeTeamSheet(); }
  protected onTyped(v: string) { this.typedDraft.set(v); this.teamError.set(null); }
  /** "Use": the server checks the typed name first, so a refusal shows here with the picks kept. */
  protected async useTyped() {
    const name = cleanTyped(this.typedDraft());
    if (!typedLocalOk(name)) { this.teamError.set('Try another name.'); return; }
    this.busy.set(true);
    try {
      const err = await capi.checkTeam(name);
      if (err) { this.teamError.set(err); return; }
      this.pickTeam(name);
    } finally { this.busy.set(false); }
  }
  /** Plan 79-A1: anyone who sees a typed name that is not theirs can report it; it swaps to a server-made name at once. */
  protected async reportName(side: number) {
    const c = this.current();
    if (!c) return;
    if (await capi.reportName(c, side === 0 ? 0 : 1)) {
      this.reportNote.set('Thanks. That name is gone.');
      try { this.view.set(await capi.view(c)); } catch { /* the note is enough */ }
    } else this.reportNote.set('Could not report the name. Try again.');
  }

  protected async lockTeam() {
    const slots = this.slots().slice(0, this.batters() + 1);
    if (!slots.every(Boolean) || !this.teamDone()) return;
    const body = toBody(slots as CSlot[], this.nickname() ?? this.nickChoices()[0], this.gameMode());
    const team = this.team();
    if (team) body.team = team;   // plan 79: none (suggestions not loaded) = the server draws one
    const kept = this.keptKey();
    await this.sendTeam(body, () => { if (kept) dropTeam(kept); });   // plan 79 C: locked (or this game can't be played), nothing left to keep
  }

  /** Create, lock, rematch or play the computer with the finished team; every refusal is explained. */
  private async sendTeam(body: PickBody, dropKept: () => void) {
    this.busy.set(true); this.error.set(null); this.inMyGames.set(false);
    try {
      if (this.mode() === 'cpu') {
        await this.playComputer(body);
      } else if (this.mode() === 'accept') {
        const code = this.current()!;
        await this.ensureGuest(body);
        const r = await capi.lock(code, body);
        saveKey(code, r.key);
        this.privateLink.set(links(location.origin, code, r.key).private);
        this.view.set(r.view);
        this.revealed.set(0); setWatched(code, 0); this.clearPlay();
        this.step.set('play');
      } else {
        const r = this.mode() === 'rematch' ? await capi.rematch(this.current()!, body) : await capi.create(body);
        saveKey(r.code, r.key);
        const l = links(location.origin, r.code, r.key);
        this.shareLink.set(l.share); this.privateLink.set(l.private);
        this.current.set(r.code);
        pushEntry('challenge', `/c/${r.code}`);
        this.step.set('shared');
      }
      if (body.nickname) this.nickname.set(body.nickname);
      dropKept();
    } catch (e) {
      if (e instanceof ChallengeError && e.status === 409 && e.code === 'clash') {
        const c = e.data as CClash;
        this.clash.set({
          text: c.clashes.map(x => `Sorry, ${x.name} is playing for ${this.view()?.creatorTeam ? this.sideLabel(0) : c.creatorName}. Choose another.`),
          ids: new Set(c.clashes.map(x => x.id)), slots: c.clashes.map(x => x.slot),
        });
        this.goSlot(c.clashes[0].slot);
        this.openSearch(true);
      } else if (e instanceof ChallengeError && e.status === 409 && e.code === 'update') {
        // Plan 38: this game was made by a newer app.
        this.updateNeeded.set(true);
        this.closedText.set('This game needs the latest version.');
        this.step.set('closed');
      } else if (e instanceof ChallengeError && e.status === 400 && typeof (e.data as { batters?: number })?.batters === 'number') {
        // Plan 38: the lineup size no longer matches the rules: home asks again; the friend reloads the game (its rules are fixed).
        this.error.set((e.data as { error?: string })?.error ?? e.message);
        if (this.isHome()) void this.refreshEra();
        else { try { this.view.set(await capi.view(this.current()!)); } catch { /* the message is enough */ } }
      } else if (e instanceof ChallengeError && e.status === 409) {
        this.closedText.set(({
          expired: 'This challenge expired.', already: 'You already sent a rematch of this game. It is in Your games.',
          not_for_you: 'This rematch is for someone else.', own: 'This is your own challenge. Send the link to a friend.',
        } as Record<string, string>)[e.code ?? ''] ?? 'Someone already took this challenge.');
        dropKept();   // plan 79 C (diff review 1): this game can't be played, nothing to keep
        this.inMyGames.set(e.code === 'already');
        this.step.set('closed');
      } else if (e instanceof ChallengeError && e.status === 404 && this.mode() === 'rematch') {
        this.error.set('Only the two players can start a rematch, from the browser they played in.');
      } else this.error.set((e as Error).message);
    } finally { this.busy.set(false); }
  }

  /** Panel fix 2: a new friend gets their guest cookie before Lock. If the Lock reply is then lost, the next tap returns their game. */
  private async ensureGuest(body: PickBody) {
    if (this.hasGuest) return;
    if (!body.nickname) {   // the names never loaded: ask again
      const m = await capi.me();
      body.nickname = m.nickname ?? m.choices[0];
      if (m.nickname) { this.hasGuest = true; return; }
    }
    await capi.setName(body.nickname);
    this.hasGuest = true;
  }

  /** Plan 25: the server picks the computer's team and plays the game at once; then the same tap-per-at-bat screens. */
  private async playComputer(body: PickBody, level = savedLevel()) {
    const r = await capi.computer({ ...body, level });
    saveKey(r.code, r.key); startGame(r.code); this.day.set(null);
    this.current.set(r.code);
    this.view.set(r.view);
    this.shareLink.set(links(location.origin, r.code, null).share);
    this.privateLink.set(null);
    this.revealed.set(0); setWatched(r.code, 0); this.clearPlay();
    pushEntry('challenge', `/c/${r.code}`);
    this.mode.set('cpu');
    this.step.set('play');
    api.event('cpu_game', this.session);
  }

  /** Same team against a new computer team at a level (default: this game's level). Next and easier also save the new level. */
  protected async sameTeamAgain(level = this.gameLevel()) {
    const picks = this.view()?.yourPicks;
    if (!picks) return;
    level = Math.min(4, Math.max(1, level));
    if (this.managed() && !this.askedAboutOpen()) return;
    // A team from before the bench had a fast man: draft a new one.
    if (this.managed() && !this.game()?.moves) { saveLevel(level); this.dropOpen(); this.startManager(); return; }
    if (level !== this.gameLevel()) saveLevel(level);
    if (this.managed()) { pushEntry('challenge', '/c/new?vs=manager'); await this.playManager(picks, level, this.view()?.creatorTeam ?? undefined); return; }
    this.busy.set(true); this.error.set(null);
    // Plan 38: the stored picks replay in their own game's mode (an old classic game stays classic).
    try { await this.playComputer(toBody(picks, this.nickname() ?? undefined, this.view()?.mode ?? 'classic'), level); }
    catch (e) { this.error.set((e as Error).message); }
    finally { this.busy.set(false); }
  }

  /** New team at this game's level. */
  protected newTeamSameLevel() { if (!this.day()) saveLevel(this.gameLevel()); if (this.managed()) { if (this.askedAboutOpen()) { this.dropOpen(); this.startManager(); } } else this.startPicking('cpu'); }

  // ---- Sharing ----
  protected async shareChallenge() {
    const url = this.shareLink();
    const text = this.drafted() ? 'I drafted a team on Pastime Rivals. Draft yours and play me over 3 innings.' : 'I picked my team on Pastime Rivals. Think you can beat it?';
    if (await this.shareOut(text, url)) this.countSent();
  }

  /** "Copy link" on the shared and waiting screens. */
  protected async copyChallengeLink() {
    if (await this.copy(this.shareLink())) this.countSent();
  }

  private countSent() { const c = this.current(); if (c) void capi.funnel(c, 'sent'); }

  protected async shareResult() {
    const g = this.game(), v = this.view();
    if (!g || !v) return;
    if (this.day() && this.yourSide() === 0) { await this.shareDaily(); return; }
    const score = `${sideLabel(v, 0)} ${g.totals[0]}, ${sideLabel(v, 1)} ${g.totals[1]}${v.mode === 'inning' ? ' (runs)' : ''}`;
    const text = v.vsCpu ? 'Watch my game against the Computer on Pastime Rivals!'
      : v.you === 'visitor' || v.mode !== 'inning' ? (v.you === 'opponent' ? 'I played your Pastime Rivals challenge. Watch the game!' : 'Watch our Pastime Rivals game!')
      : v.you === 'opponent' ? `I played your team over ${v.drafted ? '3 innings' : 'one inning'}. Watch it, then send me a rematch.` : 'Our game is in. Watch it, then send me a rematch.';   // 3B: never who won
    const shared = await this.shareOut(text, this.shareLink(), score);
    // Plan 69: count the friend's share-back (the server takes it from the friend side of a played friend game only).
    if (shared && v.you === 'opponent' && !v.vsCpu) void capi.funnel(v.code, 'told');
  }

  /** True when the link was shared or copied. */
  private async shareOut(text: string, url: string, _score?: string): Promise<boolean> {
    this.note.set(null);
    try {
      if (navigator.share) { await navigator.share({ title: 'Pastime Rivals', text, url }); return true; }
      await navigator.clipboard.writeText(`${text} ${url}`);
      this.note.set('Link copied.');
      return true;
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') this.note.set(url);
      return false;
    }
  }

  protected async copy(text: string | null): Promise<boolean> {
    if (!text) return false;
    try { await navigator.clipboard.writeText(text); this.note.set('Copied.'); return true; } catch { this.note.set(text); return false; }
  }

  /** Plan 29: the friend started picking (intro screen). */
  protected acceptPick(quick: boolean) {
    const c = this.current();
    if (c) void capi.funnel(c, 'picking');
    if (this.view()?.drafted) this.draftFriend('accept'); else if (quick) void this.quickPick(); else this.startPicking('accept');
  }

  // ---- Playing out the game ----
  private pitchToken = 0;
  protected readonly loadingArt = signal(false);

  protected async pitch() {
    const ab = this.nextAtBat();
    if (!ab || this.scene() || this.loadingArt()) return;
    if (voiceOn()) { voice.ensure(); voice.stop(); voice.bedStart(bedFor(this.newestYear())); this.windupSeen = new Set(); }   // plan 50: before any await
    this.pbpLine.set('');
    const token = ++this.pitchToken;
    const m = this.manifest();
    const art = sideArt(m, ab.batter.id, ab.batter.year);
    // Plan 40 A: the pitcher's windup before every pitch, loaded on its own so a failed pitcher sheet never drops the batter art.
    // Plan 59 Round 5: the center-field shot replaces the front windup when its art exists (same timing).
    const cf = art ? cfArt(m, ab.pitcher, { id: ab.batter.id, year: ab.batter.year, bats: hitsFrom(ab.batter.bats, ab.pitcher.throws) }, true) : null;
    const front = art ? windupArt(m, ab.pitcher.id, eraOf(ab.pitcher.year), ab.pitcher.throws) : null;
    let wind = cf ? cf.back : front, useCf = !!cf;
    let ok = false, windOk = false;
    if (art) {
      this.loadingArt.set(true);
      const limit = new Promise<void>(res => setTimeout(res, 3000));
      const a = preloadImages([art.sheet]).then(r => { ok = r; });
      const w = wind ? preloadImages(cf ? cf.urls : [wind.sheet]).then(async r => {
        windOk = r;
        if (!r && cf && front) { useCf = false; wind = front; windOk = await preloadImages([front.sheet]); }   // CF art failed: today's front windup
      }) : Promise.resolve();
      await Promise.race([Promise.all([a, w]), limit]);
      this.loadingArt.set(false);
    }
    // Skip, Watch again or leaving during the wait cancels this pitch.
    if (token !== this.pitchToken || this.step() !== 'play' || this.nextAtBat() !== ab) return;
    this.pbpLine.set(''); this.pbpResultShown = false; this.pbpTypeWord = false;
    this.liveCount.set({ balls: 0, strikes: 0 });
    this.told.set(-1); this.resumed.set(false); this.openGame.set(false);
    this.lastPlay.set(null);   // Plan 59 Round 2b: the held result keeps its lines until the next scene starts
    this.heldScene.set(null);
    this.scene.set({ ab, art: ok ? art : null, windup: ok && windOk ? wind : null, cf: ok && windOk && useCf ? cf : null });
  }

  protected callOf(ab: CAtBat) {
    const d = this.deco().deco;
    return callFor(ab.outcome, ab.seed, countFor(ab.outcome, ab.seed, d), ab.batter.name, ab.batter.bats, ab.pitcher.throws, d, ab.batter.year,
      d === '3' ? playFacts(ab, this.names()) : null);
  }

  // ---- Plan 42: play-by-play (inning and friend games) ----
  protected readonly announcer = announcerOn;
  protected readonly pbpLine = signal('');
  private pbpResultShown = false;
  private pbpTypeWord = false;

  private introCtxFor(i: number): IntroCtx | null {
    const g = this.game(), ab = g?.atBats[i];
    if (!g || !ab) return null;
    const prev = i > 0 ? g.atBats[i - 1] : null;
    const inn = this.isInningGame();
    const firstOfHalf = !prev || prev.inning !== ab.inning || prev.battingSide !== ab.battingSide;
    const before: [number, number] = [0, 0];
    g.atBats.slice(0, i).forEach(a => (before[a.battingSide] += a.points));
    return {
      recapSaid: !firstOfHalf && !stealAt(g, i) && this.announcer() && this.lastPlay()?.index === i - 1,
      key: ab.seed, index: i, batter: { id: ab.batter.id, name: ab.batter.name }, pitcher: { id: ab.pitcher.id, name: ab.pitcher.name },
      showPitcher: !prev || prev.pitcher.id !== ab.pitcher.id || (inn && firstOfHalf), pitchingSide: 1 - ab.battingSide,
      situation: inn ? { outs: ab.outsBefore ?? 0, bases: ab.basesBefore ?? [null, null, null], inning: ab.inning ?? 1, battingSide: ab.battingSide,
        firstOfHalf, deficit: before[1 - ab.battingSide] - before[ab.battingSide], lastScheduledInning: this.lastScheduled() } : null,
    };
  }

  /** Plan 50: intro lines of at-bat i (pitcher line when shown, batter line). */
  private introLinesFor(i: number): PbpLine[] {
    const ctx = this.introCtxFor(i);
    if (!ctx) return [];
    const prevCtx = i > 0 ? this.introCtxFor(i - 1) : null;
    const x = intro(ctx, prevCtx ? rawLead(prevCtx) : null);
    return [x.extra, x.pitcher, x.batter].filter((l): l is PbpLine => !!l);
  }
  /** Plan 71: a written note explains the extra-inning runner on second, on its own line so it is seen at every size.
   *  With the announcer on, the spoken lead.extra line says it too; its text stays out of the intro text so it is never shown twice. */
  protected readonly extraNote = computed(() => {
    const n = this.nextAtBat();
    if (!n) return null;
    const ctx = this.introCtxFor(n.index);
    if (!ctx || !extraStart(ctx.situation)) return null;
    const name = this.names().get(ctx.situation!.bases[1]!);
    return `Extra innings: ${name ? this.lastName(name) : 'a runner'} starts on second.`;
  });
  /** Intro lines for the next at-bat, shown in the next-batter panel before the Pitch tap. */
  protected readonly pbpIntro = computed(() => {
    const n = this.nextAtBat();
    if (!this.announcer() || !n || this.stealDue()) return [] as string[];
    return this.introLinesFor(n.index).filter(l => !isExtraLine(l)).map(lineText);
  });

  private pbpCtxFor(ab: CAtBat) {
    return { key: ab.seed, index: ab.index, count: countFor(ab.outcome, ab.seed, this.deco().deco), runnersOn: (ab.basesBefore ?? []).some(Boolean), oneOn: (ab.basesBefore ?? []).filter(Boolean).length === 1,
      throws: ab.pitcher.throws, era: eraOf(ab.pitcher.year), seed: ab.seed };
  }

  private pbpResultLineFor(ab: CAtBat, typeWord = this.pbpTypeWord): PbpLine {
    const ctx = this.pbpCtxFor(ab);
    const d = this.deco().deco;
    return resultLine({ key: ab.seed, index: ab.index, outcome: ab.outcome, count: ctx.count, call: this.callOf(ab),
      play: d === '3' ? playFacts(ab, this.names()) : null, era: ctx.era, seed: ab.seed, typeWord });
  }
  private pbpResultFor(ab: CAtBat): string { return lineText(this.pbpResultLineFor(ab)); }

  protected onCue(c: SceneCue) {
    const s = this.scene();
    if (!s || !this.announcer()) return;
    const ctx = this.pbpCtxFor(s.ab);
    const lines = pitchLines(ctx, c.index);
    if (c.final) this.pbpTypeWord = lines.typeWord;
    this.voiceCue(c, lines, s.ab);
    if (c.moment === 'windup') { if (lines.delivery) this.pbpLine.set(lineText(lines.delivery)); return; }
    if (c.moment === 'plate' && !c.final && lines.call) { this.pbpLine.set(lineText(lines.call)); return; }
    if ((c.moment === 'plate' && c.final && !c.park) || c.moment === 'land' || ((c.moment === 'skipped' || c.moment === 'end') && !this.pbpResultShown)) {
      this.pbpResultShown = true;
      this.pbpLine.set(this.pbpResultFor(s.ab));
      if (voiceOn()) { if (c.moment === 'skipped') voice.stop(); void voice.say(this.pbpResultLineFor(s.ab), 'result', this.gameVoice()); }
    }
  }

  // ---- Plan 50: announcer voice (games) ----
  private windupSeen = new Set<number>();
  private spokenIntro = -1;
  private spokenRecap = -1;
  /** Newest season among both lineups picks the voice and the crowd, fixed for the game. */
  private readonly newestYear = computed(() => this.managed() ? newestOf(this.game()!.lineups) : Math.max(1901, ...(this.game()?.atBats ?? []).flatMap(a => [a.batter.year, a.pitcher.year])));
  private gameVoice() { return voiceFor(this.newestYear()); }
  /** Every clip an at-bat may speak (calls with aliases, final delivery, result, recap). */
  private atBatLines(ab: CAtBat): (PbpLine | null)[] {
    try {
      const ctx = this.pbpCtxFor(ab), v = this.gameVoice(), n = ctx.count.leadUp.length;
      const out: (PbpLine | null)[] = [this.pbpResultLineFor(ab, pitchLines(ctx, n).typeWord), ...this.recapLinesFor(ab)];
      for (let i = 0; i <= n; i++) {
        const pl = pitchLines(ctx, i);
        const k = pl.audio ? voice.callKey(pl.audio, v) : null;
        if (k) out.push({ segs: [{ p: k }], mood: 'calm' });
      }
      return out;
    } catch { return []; }
  }
  private walkOff(ab: CAtBat) {
    const g = this.game();
    if (!g || !this.isInningGame() || !this.done() || ab.index !== g.atBats.length - 1 || ab.battingSide !== 0) return false;
    const t = [0, 0]; g.atBats.forEach(a => (t[a.battingSide] += a.points));
    return ab.points > 0 && t[0] > t[1];
  }
  private voiceCue(c: SceneCue, lines: ReturnType<typeof pitchLines>, ab: CAtBat) {
    if (!voiceOn()) return;
    const v = this.gameVoice();
    if (c.moment === 'windup') { this.windupSeen.add(c.index); return; }   // plan 50B: final delivery is text only
    if (c.moment === 'plate' && !c.final) { if (this.windupSeen.has(c.index)) void voice.sayCall(lines.audio, v); return; }
    if (reactNow(c, ab.outcome)) voice.react(reactionFor(ab.outcome, { error: ab.outType === 'error', walkOff: this.walkOff(ab) }), ab.seed, 0.3);
  }

  private recapAb(a: CAtBat): RecapAb {
    return { outcome: a.outcome, battingSide: a.battingSide, inning: a.inning ?? 1, outsBefore: a.outsBefore ?? 0, outsAfter: a.outsAfter ?? 0,
      basesBefore: a.basesBefore ?? [null, null, null], basesAfter: a.basesAfter ?? [null, null, null], scored: a.scored ?? [], runnersOut: a.runnersOut ?? [],
      doublePlay: !!a.doublePlay, batterId: a.batter.id, pitcherId: a.pitcher.id };
  }

  /** After-play recap for the play just shown (inning games); replaces the written base line while the announcer is on. */
  protected recapFor(lp: CAtBat | null): string[] { return this.recapLinesFor(lp).map(lineText); }
  private recapLinesFor(lp: CAtBat | null): PbpLine[] {
    const g = this.game();
    if (!this.announcer() || !lp || !g || !this.isInningGame()) return [];
    const after: [number, number] = [0, 0];
    g.atBats.slice(0, lp.index + 1).forEach(a => (after[a.battingSide] += a.points));
    const before: [number, number] = [...after] as [number, number];
    before[lp.battingSide] -= lp.points;
    const next = this.spotAfter(lp.index);
    const halfPlays = g.atBats.filter(a => a.inning === lp.inning && a.battingSide === lp.battingSide && a.index <= lp.index).map(a => this.recapAb(a));
    return recapLines({
      key: lp.seed, index: lp.index, ab: this.recapAb(lp), outAt: from => outAt(lp, from), scoreBefore: before, scoreAfter: after,
      lastOfGame: !next, halfEnds: !next || next.inning !== lp.inning || next.battingSide !== lp.battingSide,
      capped: (g.notes ?? []).includes(CAP_NOTE), nextIsNewHalf: !!next && (next.inning !== lp.inning || next.battingSide !== lp.battingSide),
      pitcherHadK: g.atBats.some(a => a.index < lp.index && a.pitcher.id === lp.pitcher.id && a.outcome === 'k'),
      halfPlays, throws: lp.pitcher.throws, lastScheduledInning: this.lastScheduled(),
    });
  }
  protected readonly pbpRecap = computed(() => this.stealOn() ? [] : this.recapFor(this.lastPlay()));
  /** The last play's recap on the final screen (walk-off, "And that's the ball game."). */
  private readonly pbpFinalLines = computed(() => {
    const g = this.game();
    // A game that ended on a steal: the last at-bat's words are not its last words, and there is no clip for a steal.
    return g && this.step() === 'final' && this.done() && this.revealed() >= g.atBats.length && !endedOnSteal(g) ? this.recapLinesFor(g.atBats[g.atBats.length - 1] ?? null) : [];
  });
  protected readonly pbpFinal = computed(() => { const g = this.game(), m = g && this.step() === 'final' && this.done() ? endedOnSteal(g) : null; return m ? [stealLine(g!, m, true)] : this.pbpFinalLines().map(lineText); });

  protected sceneDone() {
    const s = this.scene();
    if (!s) return;
    if (this.announcer() && !this.pbpResultShown) { this.pbpResultShown = true; this.pbpLine.set(this.pbpResultFor(s.ab)); }
    this.heldScene.set(s);   // Plan 59 Round 2b: the finished scene stays on screen, held
    this.scene.set(null);
    const inn = this.view()?.mode === 'inning';
    this.lastCall.set(`${this.callOf(s.ab).text}${!inn && s.ab.points ? ` +${s.ab.points}` : ''}`);
    if (inn) this.lastPlay.set(s.ab);
    if (voiceOn() && inn) { this.spokenRecap = s.ab.index; for (const l of this.recapLinesFor(s.ab)) void voice.say(l, 'recap', this.gameVoice()); }
    this.advance(this.revealed() + 1);
  }

  // ---- Plan 38: inning play screen ----
  protected readonly names = computed(() => namesOf(this.game()));
  /** The play just shown (its after-state is on screen until the next Pitch). */
  protected readonly lastPlay = signal<CAtBat | null>(null);
  protected readonly isInningGame = computed(() => this.view()?.mode === 'inning');
  /** Bases and outs on screen: after the last play, else before the next one. */
  protected readonly diamond = computed(() => {
    const lp = this.lastPlay(), n = this.nextAtBat(), c = this.managerCall(), s = this.stealOn();
    if (c && this.cardShown()) return { bases: c.bases, outs: c.outs };
    if (s) return afterSteal(this.game()!, s);
    if (lp) return { bases: (lp.outsAfter ?? 0) >= 3 ? [null, null, null] : lp.basesAfter ?? [null, null, null], outs: lp.outsAfter ?? 0 };
    if (n) return { bases: n.basesBefore ?? [null, null, null], outs: n.outsBefore ?? 0 };
    return { bases: [null, null, null], outs: 0 };
  });
  protected readonly baseText = computed(() => {
    const lp = this.lastPlay(), g = this.game(), s = this.stealOn();
    if (s && g) return stealLine(g, s, !this.spotNext(s.beforePlay));
    return lp && g ? baseLine(lp, this.names(), !this.spotAfter(lp.index)) : null;
  });
  protected readonly halfCard = computed(() => {
    const lp = this.lastPlay(), g = this.game(), s = this.stealOn();
    if (s && g) return halfChange({ inning: s.inning, battingSide: s.side, outsAfter: afterSteal(g, s).outs }, this.spotNext(s.beforePlay), this.score(), this.teamWord, false);
    if (!lp || !g) return null;
    const capped = (g.notes ?? []).includes(CAP_NOTE);
    return halfChange(lp, this.spotAfter(lp.index), this.score(), this.teamWord, capped);
  });
  /** Team identity: header parts, "Top 1 · You bat (away) · Batter 4" for players (who/where empty for spectators). */
  protected readonly inningHead = computed(() => {
    const g = this.game(), at = (this.stealDue() ? this.lastPlay() : this.nextAtBat()) ?? (this.cardShown() ? null : this.lastPlay()), a = at ?? this.callSpot();
    if (!g || !a) return null;
    const n = g.atBats.filter(x => x.inning === a.inning && x.battingSide === a.battingSide && (!at || x.index <= at.index)).length + (at ? 0 : 1);
    return headerParts(halfLabel(a.inning ?? 1, a.battingSide), a.battingSide, this.yourSide(), n);
  });
  protected readonly halvesList = computed(() => { const g = this.game(); return g ? halves(g) : []; });
  protected readonly lineInnings = computed(() => {
    const g = this.game();
    return Array.from({ length: Math.max(g?.lineScore?.[0]?.length ?? 0, g?.lineScore?.[1]?.length ?? 0) }, (_, i) => i + 1);
  });

  private advance(n: number, skip = false) {
    const total = this.game()?.atBats.length ?? 0;
    this.revealed.set(Math.min(n, total));
    if (this.current()) setWatched(this.current()!, this.revealed());
    this.cardOpen.set(false);
    if (this.revealed() >= total && this.done() && (skip || !stealAt(this.game(), total))) this.step.set('final');
  }

  /** To the final screen, or to the next question of a manager game (which then says what happened on the way). */
  protected skipToFinal() {
    const from = this.revealed(), g = this.game();
    this.openGame.set(false);
    this.since.set(this.managerCall() && g ? sinceText(g.atBats.slice(from), this.names()) : '');
    this.skippedFrom.set(this.managerCall() ? from : null);
    this.lastCall.set(null); this.told.set(-1);
    voice.stop(); this.pitchToken++; this.scene.set(null); this.heldScene.set(null); this.pbpLine.set(''); this.lastPlay.set(null); this.advance(g?.atBats.length ?? 0, true);
  }

  protected watchAgain() { this.clearPlay(); this.revealed.set(0); if (this.current()) setWatched(this.current()!, 0); this.step.set('play'); }

  protected eraOf = eraOf;
  /** Road to 9, 2E: a search row has no season yet: the middle of the career picks the uniform. */
  protected readonly faceOf = (h: PlayerHit | FeaturedItem) => { const y = (h.years.match(/\d{4}/g) ?? ['1950']).map(Number); return { id: h.id, year: 'year' in h ? h.year : Math.round((y[0] + y[y.length - 1]) / 2), bats: h.bats, throws: h.throws }; };

  protected artFor(s: { ab: CAtBat; art: SideArt | null }) { return s.art; }
  /** Plan 44: fielders wear the pitcher's era uniform. Plan 59 Round 1b: one park for the whole game. */
  protected fieldersFor(ab: CAtBat) { return fielderArt(this.manifest(), eraOf(ab.pitcher.year)); }
  protected readonly parkLook = computed(() => parkLookForView(this.view()));
  /** Road to 9, 2E: men on base in the field view, in the batting side's colour. */
  protected readonly menOf = (ab: CAtBat) => this.isInningGame() && ab.basesBefore ? this.menNow(ab) : null;
  private lastMen: { ab: CAtBat; color: string } | null = null;
  private menNow(ab: CAtBat) { if (this.lastMen?.ab !== ab) this.lastMen = { ab, color: this.sideColor(ab.battingSide) }; return this.lastMen; }
  protected playOf(ab: CAtBat) { return this.deco().deco === '3' ? playFacts(ab, this.names()) : null; }

  /** "2 of 6" during the regular at-bats; "Extra round 1" after, so the counter never hints at a tie. */
  protected readonly progress = computed(() => {
    const n = this.nextAtBat();
    if (n && n.round > 0) return `Extra round ${n.round}`;
    return `${Math.min(this.revealed(), 6)} of 6`;
  });

  protected roundLabel(ab: CAtBat) { return ab.round > 0 ? `Extra round ${ab.round}` : `At-bat ${ab.index + 1}`; }

  protected newChallenge() { this.startFriend(); }

  protected openInfo(kind: InfoKind, afterClose: (() => void) | null = null) {
    if (!this.info() && typeof document !== 'undefined') this.infoReturnFocus = document.activeElement as HTMLElement | null;
    this.infoAfterClose = afterClose;
    this.info.set(kind);
  }

  protected closeInfo() {
    this.info.set(null);
    const run = this.infoAfterClose;
    this.infoAfterClose = null;
    if (run) run();
    queueMicrotask(() => this.infoReturnFocus?.focus({ preventScroll: true }));
  }

  /** Plan 76 A: the short art note on the first at-bat's note line, seen after 1 s on screen. */
  /** Shown while due; once seen it stays until the first at-bat is revealed (no 1 s flash). */
  protected readonly llArt = signal(artNoteDue());
  private readonly llArtOff = effect(() => { if (!artNoteDue() && this.revealed() > 0) this.llArt.set(false); });
  protected readonly artShort = ART_NOTE_SHORT;
  protected artNoteSeen() {
    if (markArtNoteShown()) api.event('art_note_shown', this.session, artArrival());
  }

  protected openMine(code: string) {
    if (!code) { this.startManager(); return; }   // 3C: the game not finished on this device
    pushEntry('challenge', `/c/${code}`);
    this.open(code);
  }

  protected leave() {
    if (this.step() === 'pick' || this.step() === 'review') this.dropKept();   // plan 79 C: left the builder, start clean next time
    this.exit.emit();
  }

  private dropKept() { const k = this.keptKey(); if (k) dropTeam(k); }

  protected hoursLeft(v: CView) {
    const h = Math.max(0, Math.round((new Date(v.expiresUtc).getTime() - Date.now()) / 3600000));
    return h <= 1 ? 'less than an hour' : `${h} hours`;
  }
}
