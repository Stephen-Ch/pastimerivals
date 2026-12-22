import { afterRenderEffect, Component, computed, DestroyRef, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { CfArt, Era, FielderArt, ParkLook, SideArt, WindupArt } from './art';
import { BallparkView } from './ballpark-view';
import type { CAtBat } from './challenge-api';
import { RunnerTeam } from './park-draw';
import { runnersOf } from './runners';
import { Call, countFor, Deco, finalCaption, FinalKind, OutcomeKey, PITCH_CAPTION, PitchKind, PlayFacts, Trajectory } from './logic';
import { buildPlay, CF_F, cfLayout, hasPark, landAt, ParkPlay, PITCHER_CELL_FOOT, SIDE_F, sideCamera, WINDUP_F, WINDUP_FOOT, windupCamera, windupSpriteH } from './park';
import { backdropKey, BackdropPlace, BackdropView, FielderSheet, LOOKS, renderBackdrop } from './park-draw';
import { parkOn } from './park-setting';
import { sceneT, slowWindow, SlowWindow, wallFor, wallRun } from './scene-clock';
import { ERA_BOARD } from './scoreboard';

// Plan 32C: side-on pitch scene. Batter only, seen from the first-base side (right-handed) or the third-base side
// (left-handed: the whole panel is mirrored). Units are panel units: 760 x 480, x grows toward the pitcher.
// Cell units of the art (520 x 480) map to panel units by x - 60. Rules: planning/33-MOTION-PHYSICS-REVIEW.md.

export type Motion = 'hit' | 'miss' | 'take' | 'hbp' | 'out' | 'look' | 'foul' | 'tip';

/** Which animation plays for the final pitch. */
export function motionFor(o: OutcomeKey, finalKind: FinalKind | null = null): Motion {
  switch (o) {
    case 'k': return finalKind === 'called' ? 'look' : finalKind === 'tip' ? 'tip' : 'miss';
    case 'bb': return 'take';
    case 'hbp': return 'hbp';
    case 'oip': return 'out';
    default: return 'hit';
  }
}

/** Animation for a lead-up pitch in the count. */
export function leadMotion(k: PitchKind): Motion {
  return k === 'ball' ? 'take' : k === 'called' ? 'look' : k === 'swinging' ? 'miss' : 'foul';
}

export const PANEL_W = 760, PANEL_H = 480, CELL_X0 = 60, FOOT_Y = 470;
export const PLATE_X = 240;            // plate centre (cell x 300)
export const ENTER_X = 770;            // just past the pitcher's edge
export const BALL_D = 16;              // a baseball is about 18 units at this scale; drawn a touch smaller
/** Strike zone at the plate (knee hollow to mid-chest) and the bat line on the contact frame. */
export const ZONE_TOP = 205, ZONE_BOTTOM = 360;

export type PitchType = 'fast' | 'slider' | 'change' | 'curve';
/** Seconds from the pitcher's edge to the plate (curve about 1.25 x the fastball). */
export const PITCH_TIME: Record<PitchType, number> = { fast: 0.30, slider: 0.33, change: 0.36, curve: 0.375 };
/** Visible drop in the last third, units [min, max]. */
const DROP: Record<PitchType, [number, number]> = { fast: [0, 6], slider: [15, 25], change: [20, 30], curve: [35, 50] };
/** Downward angle of the straight part, degrees [min, max]. */
const ANGLE: Record<PitchType, [number, number]> = { fast: [4, 6], slider: [6, 8], change: [7, 9], curve: [8, 11] };

/** Timeline of one pitch (seconds). Lead-up pitches use a short version. */
export interface Timeline { enter: number; end: number; }
export const FINAL_TL: Timeline = { enter: 0.5, end: 1.9 };
export const LEAD_TL: Timeline = { enter: 0.2, end: 0.95 };

function stream(prefix: string, seed: string): () => number {
  let h = 2166136261;
  for (const ch of `${prefix}:${seed}`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const clamp01 = (u: number) => Math.max(0, Math.min(1, u));
const rad = (d: number) => (d * Math.PI) / 180;

/** Decoration-only random numbers for one pitch (stream p1; never touches counts or calls). */
export function pitchRand(seed: string, index: number): number[] {
  const r = stream('p1', `${seed}:${index}`);
  return Array.from({ length: 8 }, () => r());
}

/** Pitch type by the pitcher's era (sliders rare before 1950). */
export function pitchTypeFor(rnd: number, era: Era): PitchType {
  const early = era === '1901-1919' || era === '1920-1945';
  if (early) return rnd < 0.68 ? 'fast' : rnd < 0.73 ? 'slider' : rnd < 0.86 ? 'change' : 'curve';
  return rnd < 0.55 ? 'fast' : rnd < 0.75 ? 'slider' : rnd < 0.88 ? 'change' : 'curve';
}

export interface Pt { x: number; y: number; }
/** Where the pitch crosses the plate, by what happens to it. */
export function pitchTarget(m: Motion, kind: 'ball' | 'strike' | null, r: number[], contact: Pt): Pt {
  switch (m) {
    case 'hit': case 'out': case 'foul': case 'tip': return contact;
    case 'miss': return r[2] < 0.35 ? { x: PLATE_X, y: lerp(135, 165, r[3]) } : { x: PLATE_X, y: lerp(305, 345, r[3]) };
    case 'hbp': return r[2] < 0.5 ? { x: 190, y: 195 } : { x: 205, y: 300 };   // front shoulder or front hip
    case 'look': return { x: PLATE_X, y: lerp(ZONE_TOP + 12, ZONE_BOTTOM - 12, r[3]) };
    default: return kind === 'strike' ? { x: PLATE_X, y: lerp(ZONE_TOP + 12, ZONE_BOTTOM - 12, r[3]) }
      : r[2] < 0.05 ? { x: PLATE_X, y: lerp(110, 130, r[3]) }                    // rare one up at the head
      : r[2] < 0.5 ? { x: PLATE_X, y: lerp(175, 198, r[3]) }                     // most high balls just above the zone
      : r[2] < 0.9 ? { x: PLATE_X, y: lerp(368, 395, r[3]) } : { x: PLATE_X, y: lerp(420, 440, r[3]) };   // just below the knee, a few in the dirt
  }
}

export interface Pitch { type: PitchType; target: Pt; start: Pt; drop: number; tPlate: number; tTarget: number; tSwing: number; enter: number; }
/** The pitch path, worked back from its target; start clamped to y 20 or lower so it always enters from the side. */
export function makePitch(m: Motion, kind: 'ball' | 'strike' | null, r: number[], era: Era, contact: Pt, tl: Timeline): Pitch {
  const type = pitchTypeFor(r[0], era);
  const target = pitchTarget(m, kind, r, contact);
  const drop = lerp(DROP[type][0], DROP[type][1], r[4]);
  let ang = lerp(ANGLE[type][0], ANGLE[type][1], r[5]);
  const dx = ENTER_X - target.x;
  let sy = target.y - dx * Math.tan(rad(ang)) - drop;
  if (sy < 20) { ang = Math.max(0, Math.atan((target.y - drop - 20) / dx) * 180 / Math.PI); sy = target.y - dx * Math.tan(rad(ang)) - drop; }
  const speed = (ENTER_X - PLATE_X) / PITCH_TIME[type];
  return { type, target, start: { x: ENTER_X, y: sy }, drop, tPlate: tl.enter + PITCH_TIME[type], tTarget: tl.enter + dx / speed,
    tSwing: tl.enter + (ENTER_X - contact.x) / speed, enter: tl.enter };
}

/** Ball on the incoming path at time t (may run past the target toward the catcher's edge). */
export function pitchAt(p: Pitch, t: number): Pt {
  const dur = p.tTarget - p.enter;
  const u = (t - p.enter) / dur;                       // 0 at entry, 1 at target, >1 beyond
  const x = lerp(p.start.x, p.target.x, u);
  const lineY = lerp(p.start.y, p.target.y - p.drop, u);
  const late = clamp01((u - 2 / 3) * 3);               // drop shows in the last third, keeps going after
  const dropNow = p.drop * (u <= 1 ? late * late : 1 + (u - 1) * 2);
  return { x, y: lineY + dropNow };
}

export interface BallPos { x: number; y: number; d: number; o: number; }
const HIDDEN: BallPos = { x: 0, y: 0, d: 0, o: 0 };

/** Flight after contact, by trajectory. Angles up from flat toward the pitcher; 90+ = up and back. */
export interface Flight { kind: Trajectory | 'tip' | 'leadFoul' | 'hbpDrop'; angle: number; time: number; bounceX?: number; depth: number; }
export function makeFlight(tr: Trajectory | null, m: Motion, isFinal: boolean, hr: boolean, itp: boolean, deep: boolean, depth: number, r: number[]): Flight {
  const a = (lo: number, hi: number) => lerp(lo, hi, r[6]);
  if (m === 'tip') return { kind: 'tip', angle: 180 + a(3, 6), time: 0.3, depth: 0 };
  if (!isFinal && m === 'foul') return r[7] < 0.6 ? { kind: 'leadFoul', angle: a(120, 155), time: 0.3, depth: 0 } : { kind: 'leadFoul', angle: 180 - a(2, 6), time: 0.3, depth: 0 };
  switch (tr) {
    case 'ground': return { kind: 'ground', angle: -20, time: 0.3, bounceX: lerp(500, 580, r[7]), depth };
    case 'line': return itp ? { kind: 'line', angle: a(12, 18), time: 0.3, depth } : { kind: 'line', angle: a(10, 22), time: 0.3, depth };
    case 'bloop': return { kind: 'bloop', angle: a(25, 35), time: 0.4, depth };
    case 'pop': return { kind: 'pop', angle: a(60, 80), time: 0.4, depth };
    case 'foul': return { kind: 'foul', angle: depth === 0 ? a(95, 120) : a(50, 75), time: 0.4, depth };
    default:
      if (hr) return { kind: 'fly', angle: a(26, 30), time: 0.25, depth };
      if (deep) return { kind: 'fly', angle: a(30, 38), time: 0.3, depth };   // doubles and triples in the air
      return { kind: 'fly', angle: a(40, 50), time: 0.35, depth };
  }
}

/** Ball after contact at s seconds past contact. Returns null once it has left the panel. */
export function flightAt(f: Flight, from: Pt, s: number): BallPos | null {
  if (s < 0) return null;
  const grow = (u: number) => BALL_D * (1 + f.depth * 0.3 * u);   // depth -1 far side shrinks, +1 near side grows
  const u = s / f.time;
  if (f.kind === 'ground') {
    const bx = f.bounceX ?? 540, t1 = 0.4;   // 40% of the time to reach the dirt, the rest skimming out
    if (u <= t1) { const v = u / t1; return { x: lerp(from.x, bx, v), y: lerp(from.y, FOOT_Y - BALL_D / 2, v * v), d: grow(u), o: 1 }; }
    const v = (u - t1) / (1 - t1);
    const x = lerp(bx, PANEL_W + 30, v);
    const hop = Math.sin(Math.min(1, v * 1.6) * Math.PI) * 26;   // one low hop after the bounce
    const p = { x, y: FOOT_Y - BALL_D / 2 - hop, d: grow(u), o: 1 };
    return x > PANEL_W + 20 ? null : p;
  }
  if (f.kind === 'bloop') {
    const vx = (PANEL_W + 30 - from.x) / f.time, vy = Math.tan(rad(f.angle)) * vx, g = (2 * vy) / (f.time * 0.75);
    const p = { x: from.x + vx * s, y: from.y - vy * s + 0.5 * g * s * s, d: grow(u), o: 1 };
    return p.x > PANEL_W + 20 ? null : p;
  }
  if (f.kind === 'hbpDrop') {
    const v = clamp01(u);
    return u > 1 ? null : { x: from.x - 60 * v, y: lerp(from.y, FOOT_Y - BALL_D / 2, Math.min(1, v * 1.6)), d: BALL_D, o: 1 - Math.max(0, v - 0.6) / 0.4 };
  }
  // straight lines: speed set so the ball reaches the edge it is aimed at in the stated time
  const dx = Math.cos(rad(f.angle)), dy = -Math.sin(rad(f.angle));
  const toX = dx > 1e-6 ? (PANEL_W + 30 - from.x) / dx : dx < -1e-6 ? (-30 - from.x) / dx : Infinity;
  const toY = dy < -1e-6 ? (-30 - from.y) / dy : dy > 1e-6 ? (FOOT_Y - from.y) / dy : Infinity;
  const dist = Math.min(toX, toY);
  const v = dist / f.time;
  const p = { x: from.x + dx * v * s, y: from.y + dy * v * s, d: grow(u), o: 1 };
  return s > f.time ? null : p;
}

/** Which edge a finished flight left by: 'pitcher', 'catcher', 'top' or 'dirt'. */
export function exitEdge(f: Flight, from: Pt): string {
  let last: BallPos | null = null;
  for (let s = 0; s <= f.time + 0.001; s += 0.005) { const p = flightAt(f, from, s); if (p) last = p; }
  if (!last) return 'none';
  if (last.y < 20) return 'top';
  if (last.x > PANEL_W - 30) return 'pitcher';
  if (last.x < 30) return 'catcher';
  return 'dirt';
}

/** Depth cue for a fair or foul ball: +1 near side of the field (grows), -1 far side (shrinks), 0 none. */
export function depthFor(call: Call | null, bats: 'L' | 'R'): number {
  if (!call) return 0;
  const leftField = call.spot ? call.spot === 'left' || call.spot === 'left-center' : call.fielder ? ['3B', 'LF', 'SS'].includes(call.fielder) : null;
  const rightField = call.spot ? call.spot === 'right' || call.spot === 'right-center' : call.fielder ? ['1B', 'RF', '2B'].includes(call.fielder) : null;
  if (!leftField && !rightField) return 0;
  // camera on the first-base side for a right-handed batter: left field is far
  const far = bats === 'R' ? !!leftField : !!rightField;
  return far ? -1 : 1;
}

/** Batter frame at time t. Frames: 0 stance, 2 stride, 3 contact, 4 follow, 5 flinch, 6 hit by pitch, 7 drops bat.
 *  Plan 82 A2: frame 1 (load, a high leg kick) is never shown: most batters do not lift the leg (Stephen, Dec 8). */
export function batterFrame(m: Motion, p: Pitch, t: number, isFinal: boolean, highBall: boolean): number {
  if (p.enter < 0.1) { if (t < p.enter + 0.06) return 2; }   // plan 36: after a windup cut he is already striding
  else {
    if (t < p.enter) return 0;                     // stance until the ball appears
    if (t < p.enter + 0.06) return 2;              // foot down, hands back as it appears
  }
  switch (m) {
    case 'hit': case 'out': case 'foul': case 'tip': case 'miss':
      return t < p.tSwing - 0.03 ? 2 : t < p.tSwing + 0.12 ? 3 : 4;
    case 'hbp':
      return t < p.tTarget ? 2 : !isFinal || t < p.tTarget + 0.45 ? 6 : 7;
    default: {   // take, look
      if (t < p.tPlate + 0.08) return 2;
      if (isFinal && m === 'take') return t < p.tPlate + 0.45 ? (highBall ? 5 : 0) : 7;   // ball four: drops the bat
      return highBall && t < p.tPlate + 0.4 ? 5 : 0;
    }
  }
}

// ---- Effects ----
export interface FxLine { x1: number; y1: number; x2: number; y2: number; o: number; }
export interface FxWord { lines: string[]; x: number; y: number; size: number; rot: number; scale: number; o: number; fill: string;
  /** Plan 73 A3: the era plate behind a big-moment word (word units, centered on the word's origin), and the strikeout punch (0..1). */
  plate?: { x: number; y: number; w: number; h: number }; punch?: number; }
export interface Fx { lines: FxLine[]; burst?: { x: number; y: number; points: string; o: number }; word?: FxWord; shake: number; smear?: { d: string; o: number }[]; }
export const FX_NONE: Fx = { lines: [], shake: 0 };
export const BURST_S = 0.12;   // the contact frame shows from tSwing - 0.03 to tSwing + 0.12

/** The word for the final pitch, or null (outs and bloop singles get none). Plan 73 A3: with big moments a home run
 *  (not inside the park) says HOME RUN!, and a double or triple that has a word names the hit. */
export function fxWord(o: OutcomeKey, m: Motion, tr: Trajectory | null, itp: boolean, big = false): string[] | null {
  switch (o) {
    case 'k': return m === 'look' ? ['STRIKE', 'THREE!'] : ['WHIFF!'];
    case 'bb': return ['BALL FOUR'];
    case 'hbp': return ['OUCH!'];
    case 'hr': return itp ? ['CRACK!'] : big ? ['HOME', 'RUN!'] : ['GONE!'];
    case 'oip': return null;
    default: return tr === 'bloop' ? null : big && o === 'double' ? ['DOUBLE!'] : big && o === 'triple' ? ['TRIPLE!'] : ['CRACK!'];
  }
}

/** Plan 73 A3: words that sit on the era plate (home run, double, triple, strikeout), with big moments on. */
export function platedWord(s: PitchSetup): boolean {
  if (!s.big || !s.isFinal) return false;
  return (s.outcome === 'hr' && !s.call?.insideTheParkHr) || s.outcome === 'double' || s.outcome === 'triple' || s.outcome === 'k';
}
/** Plan 73 A3: the plate box (word units) for words of this size: the text's width estimate plus padding. */
export function plateBox(lines: string[], size: number): { x: number; y: number; w: number; h: number } {
  const longest = Math.max(...lines.map(x => x.length));
  const w = longest * size * 0.62 + size * 0.5;
  const two = lines.length > 1, h = two ? size * 2.07 : size * 1.12, cy = two ? -size * 0.035 : 0;
  return { x: -w / 2, y: cy - h / 2, w, h };
}

/** Solid contact gets the starburst: hits except bloops, outs except pops; never fouls or tips. */
export function solidContact(m: Motion, tr: Trajectory | null): boolean {
  if (m === 'hit') return tr !== 'bloop';
  if (m === 'out') return tr !== 'pop' && tr !== 'foul';
  return false;
}

export function starPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 24; i++) {
    const a = (Math.PI * 2 * i) / 24 - Math.PI / 2, rr = i % 2 ? r * 0.42 : r * (i % 4 ? 0.8 : 1);
    pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)}`);
  }
  return pts.join(' ');
}

/** Ink lines behind the ball: start at its back edge and point back along its path (plan 31 v2.3 style). */
export function trail(cur: BallPos, prev: Pt, o = 1): FxLine[] {
  const dx = cur.x - prev.x, dy = cur.y - prev.y, len = Math.hypot(dx, dy);
  if (len < 0.5 || cur.o <= 0) return [];
  const vx = dx / len, vy = dy / len, nx = -vy, ny = vx, r = cur.d / 2;
  return [-0.6, 0, 0.6].map(k => {
    const back = Math.sqrt(1 - k * k) * r;
    const l = Math.min(60, Math.max(22, r * 3.2)) * (k === 0 ? 1 : 0.75);
    const sx = cur.x - vx * (back + 1.5) + nx * r * k, sy = cur.y - vy * (back + 1.5) + ny * r * k;
    return { x1: sx, y1: sy, x2: sx - vx * l, y2: sy - vy * l, o };
  });
}

// ---- The whole pitch on one clock ----
export interface Frame { ball: BallPos; batter: number; fx: Fx; }
export interface PitchSetup {
  m: Motion; kind: 'ball' | 'strike' | null; isFinal: boolean; outcome: OutcomeKey; era: Era; bats: 'L' | 'R';
  call: Call | null; contact: Pt; seed: string; index: number;
  /** Plan 36: windup before this pitch (the side view starts with the ball entering). */
  windup?: boolean;
  /** Plan 36: bat tip on frame 2 (start of the swing smear), panel units. */
  tip?: Pt;
  /** Plan 73: big moments (the Duel): bigger words on the era plate. Left out (not false) when off. */
  big?: boolean;
}
export interface Plan { p: Pitch; f: Flight | null; tl: Timeline; r: number[]; s: PitchSetup; highBall: boolean; exitT: number; }

/** Plan 36/39: the pitcher's windup (front-view sheet frames: set, hands up, kick, peak, stride, cock, release).
 *  Plan 39: peak (leg up) and release hold a little longer, the in-betweens are shorter; the total stays 0.6 s. */
export const WINDUP: [number, number][] = [[0, 0.07], [1, 0.07], [2, 0.10], [3, 0.17], [4, 0.08], [5, 0.05], [6, 0.06]];
/** Plan 39: the next pose fades in over the last 30 ms of each pose (half the pose at most); release cuts to the side view. */
export const WINDUP_FADE = 0.03;
export interface WindupBlend { base: number; next: number | null; top: number; }
export function windupBlendAt(t: number): WindupBlend {
  let acc = 0;
  for (let i = 0; i < WINDUP.length; i++) {
    const [f, d] = WINDUP[i];
    const end = acc + d;
    if (t < end) {
      if (i === WINDUP.length - 1) return { base: f, next: null, top: 0 };   // release: nothing fades in
      const fade = Math.min(WINDUP_FADE, d / 2);
      const top = Math.min(1, Math.max(0, (t - (end - fade)) / fade));
      return { base: f, next: WINDUP[i + 1][0], top };
    }
    acc = end;
  }
  return { base: 6, next: null, top: 0 };
}
export const WINDUP_S = WINDUP.reduce((a, [, d]) => a + d, 0);
/** Plan 82 A2: the center-field front strip (stance, load) stays on the stance through the whole windup. */
export function frontStripFrame(_windFrame: number): number { return 0; }
export function windupFrameAt(t: number): number {
  let acc = 0;
  for (const [f, d] of WINDUP) { acc += d; if (t < acc) return f; }
  return 6;
}
/** Side-view timeline after a windup cut: the ball is already entering. */
export function windupTimeline(isFinal: boolean): Timeline {
  const base = isFinal ? FINAL_TL : LEAD_TL;
  return { enter: 0.03, end: base.end - (base.enter - 0.03) };
}
export const SMEAR_BEFORE = 0.08, SMEAR_AFTER = 0.05;
/** Comic swing smear: three ink arcs along the barrel's path, from just past the hands to the contact point. */
export function smearPaths(tip: Pt, c: Pt): string[] {
  const q = (u: number, a: Pt, k: Pt, b: Pt) => ({ x: (1 - u) * (1 - u) * a.x + 2 * u * (1 - u) * k.x + u * u * b.x, y: (1 - u) * (1 - u) * a.y + 2 * u * (1 - u) * k.y + u * u * b.y });
  return [-14, 0, 14].map(off => {
    // the bat comes around level: from behind his back shoulder at bat height to the contact point, bowing slightly up
    const a = { x: tip.x, y: c.y - 35 + off }, b = { x: c.x, y: c.y + off * 0.6 };
    const k = { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - 28 + off * 0.3 };
    const s0 = q(0.35, a, k, b), k2 = q(0.7, a, k, b);
    return `M${s0.x.toFixed(1)} ${s0.y.toFixed(1)} Q${k2.x.toFixed(1)} ${k2.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  });
}

export function planPitch(s: PitchSetup): Plan {
  const tl = s.windup ? windupTimeline(s.isFinal) : s.isFinal ? FINAL_TL : LEAD_TL;
  const r = pitchRand(s.seed, s.index);
  const p = makePitch(s.m, s.kind, r, s.era, s.contact, tl);
  const tr = s.call?.trajectory ?? null;
  let f: Flight | null = null;
  if (s.m === 'hit' || s.m === 'out' || s.m === 'foul' || s.m === 'tip') {
    const deep = s.outcome === 'double' || s.outcome === 'triple';
    f = makeFlight(tr, s.m, s.isFinal, s.outcome === 'hr', !!s.call?.insideTheParkHr, deep, depthFor(s.call, s.bats), r);
  } else if (s.m === 'hbp') f = { kind: 'hbpDrop', angle: 0, time: 0.5, depth: 0 };
  const highBall = (s.m === 'take' || s.m === 'look') && p.target.y < 140;   // flinch only at a pitch up at the head
  // when the ball is gone (for the word): flight end, or the pitch leaving the catcher's edge
  let exitT = tl.end;
  if (f) exitT = p.tTarget + f.time;
  else { const v = (ENTER_X - PLATE_X) / PITCH_TIME[p.type]; exitT = p.tPlate + (PLATE_X + 30) / v; }
  return { p, f, tl, r, s, highBall, exitT };
}

export function frameAt(pl: Plan, t: number): Frame {
  const { p, f, s } = pl;
  const batter = batterFrame(s.m, p, t, s.isFinal, pl.highBall);
  if (t >= pl.tl.end) return { ball: HIDDEN, batter, fx: FX_NONE };
  let ball: BallPos = HIDDEN, prev: Pt | null = null;
  if (t >= p.enter && (!f || t < p.tTarget)) {
    const c = pitchAt(p, t);
    // Stephen 2026-10-22: a pitch he does not hit carries on in front of him and leaves the screen on the catcher's side
    // (drawn over him: it crosses the plate, nearer the camera than he is). No fade part way across his body.
    const fade = c.x > -20 ? 1 : 0;
    if (fade > 0) { ball = { ...c, d: BALL_D, o: fade }; prev = pitchAt(p, Math.max(p.enter, t - 0.03)); }
  } else if (f && t >= p.tTarget) {
    const cur = flightAt(f, p.target, t - p.tTarget);
    if (cur) { ball = cur; prev = flightAt(f, p.target, Math.max(0, t - p.tTarget - 0.03)) ?? p.target; }
  }
  if (f?.kind === 'tip' && t >= p.tTarget) {
    // a foul tip carries on past the bat on almost the same line
    const dir = rad(f.angle), v = (ENTER_X - PLATE_X) / PITCH_TIME[p.type], s2 = t - p.tTarget;
    const x = p.target.x + Math.cos(dir) * v * s2, y = p.target.y - Math.sin(dir) * v * s2;
    const fo = x > -20 ? 1 : 0;
    ball = fo > 0 ? { x, y, d: BALL_D, o: fo } : HIDDEN;
    prev = { x: p.target.x + Math.cos(dir) * v * Math.max(0, s2 - 0.03), y: p.target.y - Math.sin(dir) * v * Math.max(0, s2 - 0.03) };
  }
  const fx: Fx = { lines: ball.o > 0 && prev && t > p.enter + 0.03 ? trail(ball, prev) : [], shake: 0 };
  const swing = s.m === 'hit' || s.m === 'out' || s.m === 'foul' || s.m === 'tip' || s.m === 'miss';
  if (swing && s.tip && t >= p.tSwing - SMEAR_BEFORE && t < p.tSwing + SMEAR_AFTER) {
    const o = t < p.tSwing ? 0.9 : 0.9 * (1 - (t - p.tSwing) / SMEAR_AFTER);
    fx.smear = smearPaths(s.tip, s.contact).map(d => ({ d, o }));
  }
  const tr = s.call?.trajectory ?? null;
  if (solidContact(s.m, tr) && s.isFinal && t >= p.tSwing - 0.03 && t < p.tSwing + BURST_S) {   // exactly while the contact frame shows
    const u = clamp01((t - p.tSwing + 0.03) / (BURST_S + 0.03));
    fx.burst = { x: p.target.x, y: p.target.y, points: starPoints(p.target.x, p.target.y, 44 + 14 * Math.min(1, u * 3)), o: 1 };
  }
  const word = wordAt(pl, t, pl.tl.end);
  if (word) fx.word = word;
  fx.shake = shakeWave(pl, t);   // Plan 59 Round 3: unitless; the template scales it to the stage
  return { ball, batter, fx };
}

/** When the impact word starts (scene seconds). */
export function wordStart(pl: Plan): number { return Math.max(pl.p.tTarget + 0.2, pl.exitT + 0.02); }

/** The impact word at time t; it fades out at `end` (the side view's end, or the park view's end in plan 44). */
export function wordAt(pl: Plan, t: number, end: number, w0 = wordStart(pl)): FxWord | undefined {
  const { s } = pl;
  const tr = s.call?.trajectory ?? null;
  const itp = !!s.call?.insideTheParkHr;
  const words = s.isFinal ? fxWord(s.outcome, s.m, tr, itp, !!s.big) : null;
  if (!words || t < w0 || w0 >= end - 0.15) return undefined;
  const u = (t - w0) / Math.min(0.2, end - w0);   // Plan 59 Round 3: arrival 200 ms where the window allows (was 150)
  const longest = Math.max(...words.map(x => x.length));
  const bigHr = !!s.big && s.outcome === 'hr' && !itp;   // Plan 73 A3: HOME RUN! is capped at 88 and sits higher (room for the plate)
  const size = Math.min(bigHr ? 88 : s.outcome === 'hr' ? 72 : 62, 290 / (longest * 0.66));
  const w: FxWord = {
    lines: words, x: 175, y: bigHr ? 360 : words.length > 1 ? 385 : 418, size, rot: (pl.r[1] - 0.5) * 8,
    scale: u < 0.6 ? 0.6 + (u / 0.6) * 0.55 : u < 1 ? 1.15 - ((u - 0.6) / 0.4) * 0.15 : 1,
    o: t > end - 0.2 ? Math.max(0, (end - t) / 0.2) : 1, fill: s.outcome === 'hr' && !itp ? '#ffd23f' : '#ffffff',
  };
  if (platedWord(s)) w.plate = plateBox(words, size);
  const punch = punchWave(pl, t);
  if (punch) w.punch = punch;
  return w;
}

/** Road to 9, 2D: words that tell the result wait for the landing in the field view; CRACK! is the bat, and does not. */
export function wordWaits(pl: Plan): boolean {
  const { s } = pl, w = fxWord(s.outcome, s.m, s.call?.trajectory ?? null, !!s.call?.insideTheParkHr, !!s.big);
  return !!w && w[0] !== 'CRACK!';
}

/** Plan 73 A3: the strikeout word lands with a short downward punch (0..1 of 2 px) over its first 120 ms. */
export function punchWave(pl: Plan, t: number): number {
  const { s } = pl;
  if (!s.big || !s.isFinal || s.outcome !== 'k') return 0;
  const u = (t - wordStart(pl)) / 0.12;
  return u >= 0 && u < 1 ? Math.sin(u * Math.PI) : 0;
}

/** Plan 59 Round 3: the shake's shape (-1..1, decaying), with no size and no rounding; shakeAt = 3 px of it. */
export function shakeWave(pl: Plan, t: number): number {
  const { p, s } = pl;
  if (!s.isFinal || !((s.outcome === 'hr' && s.m === 'hit') || s.m === 'hbp')) return 0;
  const u = (t - p.tTarget) / 0.2;
  return u >= 0 && u < 1 ? Math.sin(u * Math.PI * 4) * (1 - u) : 0;
}
/** Plan 59 Round 3: shake size in px for a side panel scale s. Tuned at 3 px when the panel was the whole 228 px
 *  stage (s 0.475), so it keeps that share of the panel; no scale known (jsdom, not measured): today's 3 px. */
export function shakeUnit(s: number | null | undefined): number { return s == null ? 3 : (3 / 0.475) * s; }
/** Plan 59 Round 3: px offset for a wave value, capped at 8 px, rounded to 0.01 after scaling. */
export function shakePx(wave: number, unit: number): number {
  const v = Math.round(Math.max(-8, Math.min(8, wave * unit)) * 100) / 100;
  return v === 0 ? 0 : v;
}
/** Home-run and hit-by-pitch shake (px) at time t. Plan 59 Round 3: no longer used by the scene (see shakeWave);
 *  kept as the reference that pitch-scene.spec test 3 compares shakeWave against. */
export function shakeAt(pl: Plan, t: number): number {
  const { p, s } = pl;
  if (!s.isFinal || !((s.outcome === 'hr' && s.m === 'hit') || s.m === 'hbp')) return 0;
  const u = (t - p.tTarget) / 0.2;
  return u >= 0 && u < 1 ? Math.round(3 * Math.sin(u * Math.PI * 4) * (1 - u) * 100) / 100 : 0;
}

/** Plan 44: the park view takes over at the final pitch's plate time and runs for the play's fixed length. */
export interface ParkTiming { play: ParkPlay; tPark: number; end: number; }
export function parkTiming(pl: Plan, play: ParkPlay | null): ParkTiming | null {
  if (!play) return null;
  const tPark = pl.p.tPlate;
  return { play, tPark, end: Math.max(pl.tl.end, tPark + play.len) };
}
/** Fade-in of the park view over 120 ms. */
export const PARK_FADE = 0.12;

export function prefersReducedMotion(): boolean {
  try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** Plan 59 Round 1b: how the 760 x 480 side panel sits in a stage of any size. One scale s (px per panel unit), the panel
 *  box's left/top in stage px, and the visible panel range x0..x1. The batter's side is anchored (left edge for righties,
 *  right edge for lefties, whose panel is mirrored); panel x 0-560 always shows; stages wider than the panel center it.
 *  The foot line sits at 92% of the stage height. */
export interface StageFit { s: number; left: number; top: number; x0: number; x1: number; }
export const STAGE_MIN_X = 560, STAGE_FOOT = 0.92, STAGE_BODY = 0.8;
/** Review fix: the stage is at most this wide for its height (CSS max-width), so the panel shows about x -25 to 785:
 *  the pitch enters at the pitcher-side edge and an unhit pitch leaves at the catcher-side edge, never mid-stage. */
export const STAGE_MAX_ASPECT = 1.35;
export function stageFit(w: number, h: number, mirror: boolean): StageFit {
  const s = Math.min((h * STAGE_BODY) / PANEL_H, w / STAGE_MIN_X);
  const v = w / s;
  const x0 = v >= PANEL_W ? -(v - PANEL_W) / 2 : 0;
  const centered = (w - PANEL_W * s) / 2;
  const left = v >= PANEL_W ? centered : mirror ? w - PANEL_W * s : 0;
  return { s, left, top: STAGE_FOOT * h - FOOT_Y * s, x0, x1: x0 + v };
}

/** Plan 59 Round 1b: where a backdrop's camera sits on a stage of w x h CSS px: the side view's center on the side
 *  panel's center through stageFit (so the plate lands on PLATE_X, FOOT_Y), the windup's on the stage's center. */
export function backdropPlace(view: BackdropView, mirror: boolean, w: number, h: number): BackdropPlace {
  if (view === 'windup') return { cam: windupCamera(), f: WINDUP_F * h, cx: w / 2, cy: h / 2 };
  if (view === 'cf') return { cam: cfLayout(mirror ? 'L' : 'R').cam, f: CF_F * h, cx: w / 2, cy: h / 2 };   // plan 59 r5: mirror = lefty batter
  const fit = stageFit(w, h, mirror);
  return { cam: sideCamera(mirror), f: SIDE_F * fit.s, cx: fit.left + 380 * fit.s, cy: fit.top + 240 * fit.s };
}

/** Side-on view of the whole at-bat: a short count for show, then the real result. */
/** Plan 42: index = pitch (leadUp.length = the final pitch). */
export interface SceneCue { index: number; final: boolean; moment: 'windup' | 'enter' | 'plate' | 'park' | 'land' | 'end' | 'skipped';
  /** Road to 9: on the final plate cue, the field view follows and a 'land' cue will tell the result; until then it stays open. */
  park?: true;
  /** Plan 73 A4: on the final plate cue of a slowed home run, the wall seconds until normal speed resumes (the crowd swell waits for it). */
  swellDelay?: number; }

/** Plan 73 A2: the flash ring on the ball in the field view, from 0.12 to 0.24 scene s after the park takes over (after its fade). */
export const RING_FROM = 0.12, RING_TO = 0.24;
export function ringAt(pt: number, ball: { x: number; y: number; r: number } | null): { x: number; y: number; r: number; o: number } | null {
  if (!ball || pt < RING_FROM || pt >= RING_TO) return null;
  const u = (pt - RING_FROM) / (RING_TO - RING_FROM);
  return { x: ball.x, y: ball.y, r: Math.max(10, ball.r * 2.5) * (1 + 1.2 * u), o: 1 - u };
}

@Component({
  selector: 'pr-pitch-scene',
  imports: [BallparkView],
  template: `
    @if (side(); as a) {
      <div class="stage" #stage [attr.data-cue]="lastCue()" [attr.data-end-wall]="endWall()" [attr.data-held]="held() ? '1' : null" [style.--sky]="tint().sky" [style.--grass]="tint().grass" [style.--hz]="sideHz()" [style.--whz]="windHz">
      <canvas class="bg" #bgSide aria-hidden="true"></canvas>
      <div class="side" [class.mirror]="bats() === 'L'" [class.fit]="!!fit()" aria-hidden="true"
           [style.left.px]="fit()?.left" [style.top.px]="fit()?.top" [style.width.px]="fit() ? 760 * fit()!.s : null" [style.height.px]="fit() ? 480 * fit()!.s : null">
        <svg class="ground" viewBox="0 0 760 480" preserveAspectRatio="none">
          <ellipse class="contact" cx="158" cy="469" rx="138" ry="9" fill="#000" opacity="0.2"/>
          <path d="M175 474 L305 474 L318 466 L188 466 Z" fill="#fbf8f1" stroke="#2b2a28" stroke-width="2"/>
        </svg>
        <div class="shake" [style.transform]="sideShakePx() ? 'translateX(' + sideShakePx() + 'px)' : null">
          <div class="bat" [style.background-image]="'url(' + a.sheet + ')'" [style.--f]="frame().batter"></div>
          <svg class="fx" viewBox="0 0 760 480" preserveAspectRatio="none">
            @for (sm of frame().fx.smear ?? []; track $index) { <path [attr.d]="sm.d" [attr.opacity]="sm.o" fill="none" stroke="#1d1b19" stroke-width="3.5" stroke-linecap="round"/> }
            @if (frame().fx.burst; as b) { <polygon [attr.points]="b.points" [attr.opacity]="b.o" fill="#ffd23f" stroke="#1d1b19" stroke-width="3" stroke-linejoin="round"/> }
            @for (l of frame().fx.lines; track $index) { <line [attr.x1]="l.x1" [attr.y1]="l.y1" [attr.x2]="l.x2" [attr.y2]="l.y2" [attr.opacity]="l.o" stroke="#1d1b19" stroke-width="3.5" stroke-linecap="round"/> }
            @if (frame().ball.o > 0) { <circle class="ball" [attr.cx]="frame().ball.x" [attr.cy]="frame().ball.y" [attr.r]="frame().ball.d / 2" [attr.opacity]="frame().ball.o" fill="#fbf8f1" stroke="#2b2a28" stroke-width="2.5"/> }
          </svg>
        </div>
        @if (frame().fx.word; as w) {
          <svg class="words" viewBox="0 0 760 480" preserveAspectRatio="none">
            <g class="word" [attr.transform]="'translate(' + (bats() === 'L' ? 760 - w.x : w.x) + ' ' + (w.y + punchDy(w)) + ') rotate(' + w.rot + ') scale(' + w.scale + ')'" [attr.opacity]="w.o">
              @if (w.plate; as pb) { <rect class="plate" [attr.x]="pb.x" [attr.y]="pb.y" [attr.width]="pb.w" [attr.height]="pb.h" rx="12" [attr.fill]="plateColors().bg" [attr.stroke]="plateColors().edge" stroke-width="7"/> }
              <text text-anchor="middle" [attr.font-size]="w.size" [attr.fill]="w.plate ? plateColors().num : w.fill" [style.stroke]="w.plate ? plateColors().bg : null" [attr.stroke-width]="w.size * (w.plate ? 0.05 : 0.16)">
                @for (line of w.lines; track $index) { <tspan x="0" [attr.dy]="$index === 0 ? (w.lines.length > 1 ? -w.size * 0.15 : w.size * 0.35) : w.size * 0.95">{{ line }}</tspan> }
              </text>
            </g>
          </svg>
        }
      </div>
      @if (park(); as pk) {
        <div class="park" aria-hidden="true" [style.opacity]="parkFade()" [style.transform]="parkShake() ? 'translateX(' + parkShake() + 'px)' : null">
          <pr-ballpark-view [play]="pk.play" [sheet]="sheet()" [runners]="men(pk.play)" [holdAt]="parkHold()" />
          @if (parkWord(); as w) {
            @let wb = w.plate ? parkWordBox() : null;
            <svg class="words" [attr.viewBox]="wb?.vb ?? '0 0 760 480'" preserveAspectRatio="none">
              <g class="word" [attr.transform]="'translate(' + (wb?.x ?? w.x) + ' ' + ((wb?.y ?? w.y) + punchDy(w)) + ') rotate(' + w.rot + ') scale(' + w.scale + ')'" [attr.opacity]="w.o">
                @if (w.plate; as pb) { <rect class="plate" [attr.x]="pb.x" [attr.y]="pb.y" [attr.width]="pb.w" [attr.height]="pb.h" rx="12" [attr.fill]="plateColors().bg" [attr.stroke]="plateColors().edge" stroke-width="7"/> }
                <text text-anchor="middle" [attr.font-size]="w.size" [attr.fill]="w.plate ? plateColors().num : w.fill" [style.stroke]="w.plate ? plateColors().bg : null" [attr.stroke-width]="w.size * (w.plate ? 0.05 : 0.16)">
                  @for (line of w.lines; track $index) { <tspan x="0" [attr.dy]="$index === 0 ? (w.lines.length > 1 ? -w.size * 0.15 : w.size * 0.35) : w.size * 0.95">{{ line }}</tspan> }
                </text>
              </g>
            </svg>
          }
        </div>
        @if (ring(); as g) {
          <!-- Plan 73 A2: flash ring on the ball, outside the fading park so it shows at full strength -->
          <svg class="ring" aria-hidden="true" [attr.viewBox]="'0 0 ' + g.w + ' ' + g.h" preserveAspectRatio="none" style="position: absolute; inset: 0; width: 100%; height: 100%; z-index: 4; pointer-events: none" [style.transform]="parkShake() ? 'translateX(' + parkShake() + 'px)' : null">
            <circle [attr.cx]="g.x" [attr.cy]="g.y" [attr.r]="g.r" [attr.opacity]="g.o" fill="none" stroke="#1d1b19" stroke-width="7"/>
            <circle [attr.cx]="g.x" [attr.cy]="g.y" [attr.r]="g.r" [attr.opacity]="g.o" fill="none" stroke="#ffd23f" stroke-width="4"/>
          </svg>
        }
      }
      @if (windFrame() >= 0 && windup() && cf(); as c) {
        <div class="windup cf" aria-hidden="true" [style.--whz]="cfHz()">
          <canvas class="bg" #bgWind></canvas>
          @if (cfBox(); as b) {
            @if (c.cu) {
              <div class="cfs" [class.mirror]="c.bats === 'L'" [style.left.px]="b.ump.left" [style.top.px]="b.ump.top" [style.height.px]="b.ump.h" [style.background-image]="'url(' + c.cu + ')'" style="--n: 2; --f: 1"></div>
              <div class="shadow" [style.left.px]="b.cat.cx" [style.top.px]="b.cat.foot" [style.width.px]="b.cat.h * 0.3" [style.height.px]="b.cat.h * 0.04"></div>
              <div class="cfs" [class.mirror]="c.bats === 'L'" [style.left.px]="b.cat.left" [style.top.px]="b.cat.top" [style.height.px]="b.cat.h" [style.background-image]="'url(' + c.cu + ')'" style="--n: 2; --f: 0"></div>
            }
            <div class="shadow" [style.left.px]="b.bat.cx" [style.top.px]="b.bat.foot" [style.width.px]="b.bat.h * 0.32" [style.height.px]="b.bat.h * 0.04"></div>
            <div class="cfs" [class.mirror]="c.front.mirror" [style.left.px]="b.bat.left" [style.top.px]="b.bat.top" [style.height.px]="b.bat.h" [style.background-image]="'url(' + c.front.sheet + ')'" style="--n: 2" [style.--f]="frontStripFrame(windFrame())"></div>
            <div class="shadow" [style.left.px]="b.pit.cx" [style.top.px]="b.pit.foot" [style.width.px]="b.pit.h * 0.32" [style.height.px]="b.pit.h * 0.04"></div>
            <div class="cfs pitb" [class.mirror]="c.back.mirror" [style.left.px]="b.pit.left" [style.top.px]="b.pit.top" [style.height.px]="b.pit.h" [style.background-image]="'url(' + c.back.sheet + ')'" [style.--f]="windFrame()"></div>
            @if (windBlend().next !== null) {
              <div class="cfs pitb top" [class.mirror]="c.back.mirror" [style.left.px]="b.pit.left" [style.top.px]="b.pit.top" [style.height.px]="b.pit.h" [style.background-image]="'url(' + c.back.sheet + ')'" [style.--f]="windBlend().next" [style.opacity]="windBlend().top"></div>
            }
          }
        </div>
      } @else if (windFrame() >= 0 && windup(); as w) {
        <div class="windup" aria-hidden="true">
          <canvas class="bg" #bgWind></canvas>
          <div class="contact" [style.top.%]="100 * WINDUP_FOOT" [style.aspect-ratio]="pitBox.shadow"></div>
          <div class="pit" [class.mirror]="w.mirror" [style.height.%]="pitBox.h" [style.top.%]="pitBox.top" [style.background-image]="'url(' + w.sheet + ')'" [style.--f]="windFrame()"></div>
          @if (windBlend().next !== null) {
            <div class="pit top" [class.mirror]="w.mirror" [style.height.%]="pitBox.h" [style.top.%]="pitBox.top" [style.background-image]="'url(' + w.sheet + ')'" [style.--f]="windBlend().next" [style.opacity]="windBlend().top"></div>
          }
        </div>
      }
      <div class="held-scrim" aria-hidden="true"></div>
      @if (held() && heldPlateBox(); as hp) {
        <!-- Plan 75 F2: the plated word stays on the held result (aria-hidden: the band's h1 says the result) -->
        <svg class="held-plate" aria-hidden="true" [attr.viewBox]="hp.vb" preserveAspectRatio="none">
          <g [attr.transform]="'translate(' + hp.x + ' ' + hp.y + ')'">
            <rect class="plate" [attr.x]="hp.box.x" [attr.y]="hp.box.y" [attr.width]="hp.box.w" [attr.height]="hp.box.h" rx="12" [attr.fill]="plateColors().bg" [attr.stroke]="plateColors().edge" [attr.stroke-width]="hp.edge"/>
            <text text-anchor="middle" [attr.font-size]="hp.size" [attr.fill]="plateColors().num" [style.stroke]="plateColors().bg" [attr.stroke-width]="hp.size * 0.05">
              @for (line of hp.lines; track $index) { <tspan x="0" [attr.dy]="$index === 0 ? (hp.lines.length > 1 ? -hp.size * 0.15 : hp.size * 0.35) : hp.size * 0.95">{{ line }}</tspan> }
            </text>
          </g>
        </svg>
      }
      <div class="held-band"><ng-content select="[sceneOver]" /></div>
      </div>
    }
    <div class="under">
      @if (!held()) {
        <span class="caption" [attr.aria-live]="quietCaption() ? 'off' : 'polite'"><span class="sr-count">{{ board().balls }}-{{ board().strikes }}@if (board().caption && !quietCaption()) { · }</span>@if (board().caption && !quietCaption()) {<span>{{ board().caption }}</span>}</span>
        <button type="button" class="skip" (click)="finish()">Skip to result</button>
      }
      <ng-content select="[sceneBelow]" />
    </div>
  `,
  styles: `
    :host { display: block; margin-top: 4px; }
    /* Plan 59 Round 1b: a tall stage (62 px keeps the 4 px margin and the 52 px caption and Skip row, plus 6 spare); the side panel sits inside it by stageFit. */
    /* max-width: 900 px, and never wider than STAGE_MAX_ASPECT (1.35) x the height. */
    .stage { position: relative; isolation: isolate; width: 100%; max-width: min(900px, calc(min(100cqh - 62px, 60dvh) * 1.35)); margin: 0 auto; height: min(calc(100cqh - 62px), 60dvh);
      overflow: hidden; border: 1px solid var(--border); border-radius: 14px; box-sizing: border-box;
      background: linear-gradient(var(--sky, #d8e6f0) 0 var(--hz, 33%), var(--grass, #4f8f3f) var(--hz, 33%) 100%); }
    /* Plan 59 Round 1b: the drawn park (cached per look, view, side and size); until it is drawn the flat silhouette above shows. */
    .bg { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 0; pointer-events: none; display: block; }
    .park { position: absolute; inset: 0; z-index: 4; overflow: hidden; background: #5c8a44; }
    .park .words { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1; }
    .windup { position: absolute; inset: 0; z-index: 5; overflow: hidden;
      background: linear-gradient(var(--sky, #d8e6f0) 0 var(--whz, 32%), var(--grass, #4f8f3f) var(--whz, 32%) 100%); }
    .windup .pit { position: absolute; z-index: 1; aspect-ratio: 364 / 480; left: 50%; transform: translateX(-50%);
      background-repeat: no-repeat; background-size: 800% 100%; background-position: calc(var(--f, 0) * 100% / 7) 0; }
    .windup .pit.mirror { transform: translateX(-50%) scaleX(-1); }
    .windup .pit.top { z-index: 2; }
    /* Plan 59 Round 5: center-field shot sprites (cells 364 x 480; --n frames per sheet, --f the frame). */
    .windup .cfs { position: absolute; z-index: 1; aspect-ratio: 364 / 480; --n: 8;
      background-repeat: no-repeat; background-size: calc(var(--n) * 100%) 100%; background-position: calc(var(--f, 0) * 100% / (var(--n) - 1)) 0; }
    .windup .cfs.mirror { transform: scaleX(-1); }
    .windup .cfs.pitb { z-index: 3; }
    .windup .cfs.pitb.top { z-index: 4; }
    .windup .shadow { position: absolute; z-index: 1; transform: translate(-50%, -50%); border-radius: 50%; background: #000; opacity: .2; }
    /* Plan 59 Round 1b finish pass: contact shadow under the pitcher's feet; a light vignette over every view (12% at most). */
    .windup .contact { position: absolute; left: 50%; height: 2.2%; transform: translate(-50%, -50%); border-radius: 50%; background: #000; opacity: .2; z-index: 1; }
    .stage::after { content: ''; position: absolute; inset: 0; z-index: 6; pointer-events: none; border-radius: inherit;
      background: radial-gradient(ellipse at 50% 45%, transparent 58%, rgba(0, 0, 0, .12) 100%); }
    .side { position: absolute; left: 0; bottom: 0; width: 100%; aspect-ratio: 760 / 480; transform-origin: center; }
    .side.fit { bottom: auto; aspect-ratio: auto; }
    .side.mirror { transform: scaleX(-1); }
    .side.mirror .words { transform: scaleX(-1); }
    .ground, .fx, .words { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    .ground { z-index: 0; } .fx { z-index: 2; } .words { z-index: 3; }
    .shake { position: absolute; inset: 0; }
    .bat { position: absolute; z-index: 1; top: 0; height: 100%; left: calc(-60 / 760 * 100%); width: calc(520 / 760 * 100%);
      background-repeat: no-repeat; background-size: 800% 100%; background-position: calc(var(--f, 0) * 100% / 7) 0; }
    .words text { font-style: italic; font-weight: 900; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; letter-spacing: -.02em;
      stroke: #1d1b19; stroke-linejoin: round; paint-order: stroke; }
    .under { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 8px; }
    .caption { font-weight: 600; min-height: 1.2em; }
    /* Plan 59 Round 2a: the count is shown on the scoreboard; here it stays only as text for the caption's announcement. */
    .sr-count { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
    /* Short landscape: the stage takes the full height on the left, caption and Skip in a 200 px column on the right. */
    @media (orientation: landscape) and (max-height: 500px) {
      :host { display: flex; justify-content: flex-end; gap: 14px; margin-top: 0; flex: 1 1 auto; min-height: 0; }
      .stage { flex: 1 1 auto; height: auto; min-width: 0; max-width: calc(100cqh * 1.35); margin: 0; }
      .under { flex: none; width: 200px; margin-top: 0; flex-direction: column; align-items: stretch; justify-content: flex-start; }
    }
    .skip { font: inherit; font-size: .9rem; cursor: pointer; border-radius: 10px; border: 1px solid var(--border); background: var(--surface-2); color: var(--text-primary); padding: 10px 16px; min-height: 44px; }
  `,
})
export class PitchScene {
  /** Pitcher's era (pitch types). */
  readonly era = input.required<Era>();
  readonly throws = input<string>('R');
  /** Side the batter hits from this at-bat (pass hitsFrom()). Left-handed batters mirror the whole panel. */
  readonly bats = input<string>('R');
  readonly outcome = input.required<OutcomeKey>();
  readonly seed = input<string>('');
  /** Plan 32A: decoration version (count and captions). */
  readonly deco = input<Deco>('1');
  /** Plan 32C: the batter's side-on sheet, already preloaded; null = text only. */
  readonly side = input<SideArt | null>(null);
  /** Plan 36/40: the pitcher's windup sheet, played before every pitch (only when the batter's side art shows too). */
  readonly windup = input<WindupArt | null>(null);
  /** Plan 59 Round 5: the center-field shot for the windup (back sheet, batter strip, catcher and umpire); null = the
   *  front windup above. Same timing and cues: only the picture changes. */
  readonly cf = input<CfArt | null>(null);
  /** Where each CF sprite sits on this stage (CSS px), from the CF layout in units of stage height. */
  protected readonly cfBox = computed(() => {
    const z = this.stageSize(), c = this.cf();
    if (!z || !c || z[0] <= 0 || z[1] <= 0) return null;
    const L = cfLayout(c.bats), [w, h] = z, foot = 468 / 480;
    const box = (sp: { x: number; y: number; h: number }) => {
      const hh = sp.h * h, cx = w / 2 + sp.x * h, fy = h / 2 + sp.y * h;
      return { h: hh, left: cx - (hh * 364) / 480 / 2, top: fy - hh * foot, cx, foot: fy };
    };
    return { pit: box(L.pitcher), bat: box(L.batter), cat: box(L.catcher), ump: box(L.umpire) };
  });
  protected readonly cfHz = computed(() => { const c = this.cf(); if (!c) return null; const cam = cfLayout(c.bats).cam; return (50 + 100 * CF_F * Math.tan((cam.pitch * Math.PI) / 180)) + '%'; });
  protected readonly windFrame = signal(-1);
  protected readonly frontStripFrame = frontStripFrame;   // plan 82 A2
  /** Plan 39: the fading-in next pose over the current one (the bottom pose stays fully visible). */
  protected readonly windBlend = signal<WindupBlend>({ base: 0, next: null, top: 0 });
  /** Plan 21: the announcer call for the final pitch (trajectory and field). */
  readonly call = input<Call | null>(null);
  readonly done = output<void>();
  /** Plan 59 Round 2a: the count for the shared scoreboard, sent once per change at plate moments (never on Skip). */
  readonly boardChange = output<{ balls: number; strikes: number }>();
  /** Plan 42: moments the announcer follows (fired in the same tick as the board update). */
  readonly cue = output<SceneCue>();
  /** Plan 59 Round 1b: the last cue's moment on the stage (data-cue), so browser tests can sample at each cue. No visible change. */
  protected readonly lastCue = signal<SceneCue['moment'] | null>(null);
  private emitCue(c: SceneCue) { this.lastCue.set(c.moment); this.cue.emit(c); }
  /** Plan 42: the announcer line replaces the short caption (count stays; caption no longer read aloud). */
  readonly quietCaption = input(false);
  /** Plan 59 Round 2b: the scene has ended and stays on screen (dimmed) under the result; the parent projects the
   *  result into [sceneOver] (a band over the stage) and [sceneBelow] (the row under it, in place of Skip). */
  readonly held = input(false);
  /** Plan 59 Round 2b: the park play's end time when the scene was ended early (Skip, reduced motion), for the park view. */
  protected readonly parkHold = signal<number | null>(null);
  /** Plan 44: fielder sheet for the pitcher's era (null = no park view). */
  readonly fielders = input<FielderArt | null>(null);
  /** Plan 44: the park look (walls, crowd, signs). Plan 59 Round 1b: one per game, by the card eras (parkLookOf). */
  readonly look = input<ParkLook | null>(null);
  /** Plan 44: what the server decided about the play (inning and friend games; practice passes null). */
  readonly play = input<PlayFacts | null>(null);
  /** Road to 9, 2E: the at-bat with its bases and the batting side's colour (Last Licks); null = no men on base are drawn. */
  readonly onBase = input<{ ab: CAtBat; color: string } | null>(null);
  private menFor: { play: ParkPlay; team: RunnerTeam | null } | null = null;
  protected men(play: ParkPlay): RunnerTeam | null {
    if (this.menFor?.play !== play) { const o = this.onBase(); this.menFor = { play, team: o ? { list: runnersOf(o.ab, play), color: o.color } : null }; }
    return this.menFor.team;
  }
  protected readonly park = signal<ParkTiming | null>(null);
  /** Plan 73: big moments (the Duel only): slow window on a home run, words on the era plate, flash ring, strikeout punch. */
  readonly bigMoments = input(false);
  /** Plan 73 A3: the era plate's colors (the look's scoreboard colors, as the result band uses). */
  protected readonly plateColors = computed(() => ERA_BOARD[this.look() ?? '1990'] ?? ERA_BOARD['1990']);
  /** Plan 73 A3: the strikeout punch in panel units (2 px at this stage's scale). */
  protected punchDy(w: FxWord): number { return w.punch ? (w.punch * 2) / (this.fit()?.s ?? 0.475) : 0; }
  /** Plan 73 A3: with big moments a plated field-view word (HOME RUN!, DOUBLE!, TRIPLE!) is drawn at the side view's even scale (no stretch on a tall stage),
   *  centered, low on the stage; null keeps today's 760 x 480 box (Last Licks, and before the stage is measured). */
  protected readonly parkWordBox = computed(() => {
    const z = this.stageSize(), f = this.fit();
    if (!this.bigMoments() || !z || !f) return null;
    const w = z[0] / f.s, h = z[1] / f.s;
    return { vb: `0 0 ${w.toFixed(1)} ${h.toFixed(1)}`, x: w / 2, y: h * 0.7 };
  });
  /** Plan 73 A2: the flash ring in the park view's painter units (w x h), or null. */
  protected readonly ring = signal<{ x: number; y: number; r: number; o: number; w: number; h: number } | null>(null);
  /** Plan 73 A2: when the final pitch will end (performance.now ms), for browser tests. */
  protected readonly endWall = signal<number | null>(null);
  protected readonly parkFade = signal(0);
  protected readonly parkWord = signal<FxWord | null>(null);
  /** Plan 75 F2: the plated final word (HOME RUN!, DOUBLE!, TRIPLE!, WHIFF! / STRIKE THREE!) held on the result, set in finish(); null = none. */
  protected readonly heldPlate = signal<string[] | null>(null);
  /** Plan 75 F2: where the held plate sits, in stage px: top at 4% of the stage height, plate at most 30% of it in portrait
   *  (24% in landscape, one line there), scaled evenly to fit 92% of the width. Before the stage is measured: a 760 x 480 stage. */
  protected readonly heldPlateBox = computed(() => {
    const words = this.heldPlate();
    if (!words) return null;
    const z = this.stageSize(), [w, h] = z && z[0] > 0 && z[1] > 0 ? z : [760, 480];
    const wide = w > h, lines = wide ? [words.join(' ')] : words;
    const unit = plateBox(lines, 100), k = Math.min(((wide ? 0.24 : 0.3) * h) / unit.h, (0.92 * w) / unit.w);
    const size = 100 * k, box = plateBox(lines, size);
    return { vb: `0 0 ${w} ${h}`, x: w / 2, y: 0.04 * h - box.y, size, box, lines, edge: Math.max(2, Math.min(5, size * 0.06)) };
  });
  protected readonly parkShake = signal(0);
  /** Plan 59 Round 3: the side view's shake in px, scaled to the side panel. */
  protected readonly sideShakePx = computed(() => shakePx(this.frame().fx.shake, shakeUnit(this.fit()?.s)));
  private readonly parkView = viewChild(BallparkView);
  /** Plan 59 Round 1b: the stage's size (CSS px) from a ResizeObserver; null until measured (and in jsdom). */
  private readonly stageEl = viewChild<ElementRef<HTMLElement>>('stage');
  private readonly stageSize = signal<[number, number] | null>(null);
  protected readonly fit = computed<StageFit | null>(() => {
    const z = this.stageSize();
    return z && z[0] > 0 && z[1] > 0 ? stageFit(z[0], z[1], this.bats() === 'L') : null;
  });
  /** Plan 59 Round 1b: the look's flat colors for the silhouette (no look: the 1956 park's). */
  protected readonly tint = computed(() => { const L = LOOKS[this.look() ?? '1956']; return { sky: L.sky[1], grass: L.grass }; });
  /** The side backdrop's horizon on the stage (silhouette line), from the side camera. */
  protected readonly sideHz = computed(() => {
    const p = this.place('side');
    return p ? p.cy + p.f * Math.tan((p.cam.pitch * Math.PI) / 180) + 'px' : null;
  });
  /** The windup camera is the same at every stage size (units of stage height): horizon and sprite box in %. */
  protected readonly windHz = (50 + 100 * WINDUP_F * Math.tan((windupCamera().pitch * Math.PI) / 180)) + '%';
  protected readonly WINDUP_FOOT = WINDUP_FOOT;
  /** Sprite height and top (% of stage height); the contact shadow is 2.2% of the stage height tall and 42% of the
   *  sprite cell wide, so its width/height ratio is fixed (sized in height units, never by the stage's width). */
  protected readonly pitBox = { h: 100 * windupSpriteH(), top: 100 * (WINDUP_FOOT - PITCHER_CELL_FOOT * windupSpriteH()),
    shadow: String((windupSpriteH() * (364 / 480) * 0.42) / 0.022) };
  /** Where a backdrop's camera sits on this stage (CSS px), or null before the stage is measured. */
  private place(view: BackdropView): BackdropPlace | null {
    const z = this.stageSize();
    return z && z[0] > 0 && z[1] > 0 ? backdropPlace(view, this.bats() === 'L', z[0], z[1]) : null;
  }
  private readonly bgSide = viewChild<ElementRef<HTMLCanvasElement>>('bgSide');
  private readonly bgWind = viewChild<ElementRef<HTMLCanvasElement>>('bgWind');
  /** Draws (or takes from the cache) each view's backdrop and copies it into that view's canvas, once per look, side and
   *  stage size. The windup is drawn at once (it shows first, and from its first frame); the side view on the next task.
   *  A size change clears the canvas first, so the silhouette shows until the new picture is in: never a stretched one. */
  private paintBackdrops() {
    const z = this.stageSize(), look = this.look() ?? '1956', side = this.bats() === 'L' ? 'L' : 'R';
    if (!z) return;
    const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
    const wv: BackdropView = this.cf() ? 'cf' : 'windup';   // plan 59 r5: the CF shot has its own backdrop
    for (const [view, ref] of [[wv, this.bgWind()], ['side', this.bgSide()]] as [BackdropView, ElementRef<HTMLCanvasElement> | undefined][]) {
      if (view !== 'side' && !this.windup()) continue;
      // Plan 59 Round 2b: a held stage under the field view needs no side backdrop; a held stage keeps its old picture until the new one is in.
      const held = untracked(() => this.held());
      if (held && (view !== 'side' || untracked(() => !!this.park() && this.parkFade() >= 1))) continue;   // the windup layer is gone once held
      const place = this.place(view), key = backdropKey(look, view, side, z[0], z[1], dpr);
      if (!place) continue;
      const draw = () => {
        const src = renderBackdrop(look, view, side, z[0], z[1], dpr, place), cv = ref?.nativeElement;
        if (!src || !cv || cv.dataset['key'] === key) return;
        let g: CanvasRenderingContext2D | null = null;
        try { g = cv.getContext('2d'); } catch { g = null; }
        if (!g) return;
        cv.width = src.width; cv.height = src.height;
        g.drawImage(src, 0, 0);
        cv.dataset['key'] = key;
      };
      const cv = ref?.nativeElement;
      if (cv && cv.dataset['key'] && cv.dataset['key'] !== key && !held) { cv.width = 0; delete cv.dataset['key']; }
      if (view !== 'side') draw();
      else setTimeout(() => { if (this.stageSize() === z) draw(); }, 0);
    }
  }
  private observed: HTMLElement | null = null;
  private ro: ResizeObserver | null = null;
  private watchStage() {
    const el = this.stageEl()?.nativeElement ?? null;
    if (el === this.observed) return;
    this.ro?.disconnect();
    this.observed = el;
    if (!el) return;
    const measure = () => { const w = el.clientWidth, h = el.clientHeight; const z = this.stageSize(); if (!z || z[0] !== w || z[1] !== h) this.stageSize.set([w, h]); };
    measure();
    if (typeof ResizeObserver === 'function') { this.ro = new ResizeObserver(measure); this.ro.observe(el); }
  }
  private sheetImg: HTMLImageElement | null = null;
  protected readonly sheet = computed<FielderSheet>(() => {
    const f = this.fielders();
    return { img: this.sheetImg, cell: f?.cell ?? [360, 420], footY: f?.footY ?? 410, era: f?.era ?? this.era() };
  });
  /** Starts loading the fielder sheet with the at-bat; if it is not loaded by contact, fielders are drawn as silhouettes. */
  private loadSheet() {
    const f = this.fielders();
    if (!f || this.sheetImg || typeof Image === 'undefined') return;
    const img = new Image();
    img.src = f.sheet;
    this.sheetImg = img;
  }
  /** Plan 44: the park play for the final pitch, or null (not in play, no art, switched off). */
  private parkPlayFor(m: Motion): ParkPlay | null {
    const call = this.call(), look = this.look();
    if (!this.side() || !this.fielders() || !look || !call || !parkOn()) return null;
    if (m !== 'hit' && m !== 'out') return null;
    if (!hasPark(this.outcome(), call)) return null;
    return buildPlay({ outcome: this.outcome(), call, play: this.play(), seed: this.seed(), look });
  }

  protected readonly count = computed(() => countFor(this.outcome(), this.seed(), this.deco()));
  /** Index into the lead-up pitches; equal to their length means the final pitch. */
  protected readonly step = signal(0);
  protected readonly board = signal<{ balls: number; strikes: number; caption: string }>({ balls: 0, strikes: 0, caption: '' });
  protected readonly frame = signal<Frame>({ ball: HIDDEN, batter: 0, fx: FX_NONE });

  protected readonly isFinal = computed(() => this.step() >= this.count().leadUp.length);
  protected readonly motion = computed<Motion>(() => {
    const c = this.count();
    return this.isFinal() ? motionFor(this.outcome(), c.finalKind) : leadMotion(c.leadUp[this.step()].kind);
  });

  private timer: ReturnType<typeof setTimeout> | undefined;
  private raf = 0;
  private finished = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => { clearTimeout(this.timer); this.clearFrames(); this.ro?.disconnect(); });
    afterRenderEffect(() => this.watchStage());
    afterRenderEffect(() => this.paintBackdrops());
    this.timer = setTimeout(() => (this.held() ? this.still() : prefersReducedMotion() ? this.finish() : this.next()), 0);
  }

  private clearFrames() {
    if (this.raf) { (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout)(this.raf as never); this.raf = 0; }
  }

  private batTip(): Pt | undefined {
    const b = this.side()?.frames?.[2]?.batTip;
    return b ? { x: b[0] - CELL_X0, y: b[1] } : undefined;
  }

  private contactPoint(): Pt {
    const c = this.side()?.frames?.[3]?.contact;
    return c ? { x: c[0] - CELL_X0, y: c[1] } : { x: 372, y: 200 };
  }

  private runPitch(): { plan: Plan; end: number; w: SlowWindow | null } {
    this.clearFrames();
    const final = this.isFinal(), m = this.motion();
    const lead = final ? null : this.count().leadUp[this.step()];
    const plan = this.planFor(this.step());
    const fin = final ? finalCaption(this.outcome(), this.count().finalKind, this.deco()) : '';
    const pk = final ? parkTiming(plan, this.parkPlayFor(m)) : null;
    if (pk) { this.sheet(); this.park.set(pk); }
    const end = pk ? pk.end : plan.tl.end;
    // Plan 73 A2: the slow window (a non-ITP home run's final pitch, big moments on, field view present)
    const w = slowWindow({ isFinal: final, outcome: this.outcome(), motion: m, itp: !!plan.s.call?.insideTheParkHr, tPark: pk?.tPark ?? plan.p.tPlate }, this.bigMoments(), !!pk);
    const tLand = pk ? pk.tPark + landAt(pk.play) : Infinity;
    const wStart = pk && wordWaits(plan) ? tLand : wordStart(plan);
    let cleared = false, called = false, parked = false, landed = false;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn: FrameRequestCallback) => setTimeout(() => fn(performance.now()), 16) as unknown as number;
    const lead0 = plan.s.windup ? WINDUP_S : 0;
    const idx = this.step();
    if (plan.s.windup) this.emitCue({ index: idx, final, moment: 'windup' });
    const start = performance.now();
    if (final && this.bigMoments()) this.endWall.set(Math.round(start + (lead0 + wallFor(end, w)) * 1000));
    const tick = () => {
      const el = (performance.now() - start) / 1000;
      if (el < lead0) { const wb = windupBlendAt(el); this.windBlend.set(wb); this.windFrame.set(wb.base); this.frame.set(frameAt(plan, 0)); if (!this.finished) this.raf = raf(tick); return; }
      this.windFrame.set(-1);
      const wall = el - lead0;
      const t = Math.min(end, sceneT(wall, w));
      if (this.side() && (!pk || t < pk.tPark)) this.frame.set(frameAt(plan, Math.min(plan.tl.end, t)));   // the side view holds its last frame under the park
      else if (pk && t >= pk.tPark && this.frame().fx.shake) this.frame.update(f => ({ ...f, fx: { ...f.fx, shake: 0 } }));   // Plan 59 Round 3: no frozen shake under the park
      if (!cleared && t >= plan.p.enter) { cleared = true; this.board.update(b => ({ ...b, caption: '' })); this.emitCue({ index: idx, final, moment: 'enter' }); }
      if (!called && t >= plan.p.tPlate) {
        called = true;
        if (lead) this.setBoard(lead.balls, lead.strikes, PITCH_CAPTION[lead.kind]);
        else if (fin && !pk) this.board.update(b => ({ ...b, caption: fin }));
        this.emitCue({ index: idx, final, moment: 'plate', ...(w ? { swellDelay: wallFor(w.to, w) - wallFor(plan.p.tPlate, w) } : {}), ...(pk ? { park: true as const } : {}) });
      }
      if (pk && t >= pk.tPark) {
        if (!parked) { parked = true; this.emitCue({ index: idx, final, moment: 'park' }); }
        if (!landed && t >= tLand) {
          landed = true;
          if (fin) this.board.update(b => ({ ...b, caption: fin }));
          this.emitCue({ index: idx, final, moment: 'land' });
        }
        const pt = t - pk.tPark;
        this.parkFade.set(Math.min(1, pt / PARK_FADE));
        this.parkView()?.draw(Math.min(pk.play.len, pt));
        // Plan 73 A2/A3: in the slow window the shake and the word's arrival keep wall speed (the word still fades by scene time)
        const wt = wallRun(t, wall, wStart, w);
        this.parkWord.set(wordAt(plan, wt, end + (wt - t), wStart) ?? null);
        this.parkShake.set(shakePx(shakeWave(plan, wallRun(t, wall, plan.p.tTarget, w)), shakeUnit(this.fit()?.s)));
        if (w) {
          const ball = pt >= RING_FROM && pt < RING_TO ? this.parkView()?.ballScreen(Math.min(pk.play.len, pt)) ?? null : null;
          const g = ringAt(pt, ball);
          this.ring.set(g && ball ? { ...g, w: ball.w, h: ball.h } : null);
        }
      }
      if (!this.finished && t < end) this.raf = raf(tick);
    };
    tick();
    return { plan, end, w };
  }

  /** The plan for pitch `step` (lead-up index, or leadUp.length for the final pitch); pure in the scene's inputs. */
  private planFor(step: number): Plan {
    const c = this.count(), final = step >= c.leadUp.length, lead = final ? null : c.leadUp[step];
    const m = final ? motionFor(this.outcome(), c.finalKind) : leadMotion(lead!.kind);
    const kind: 'ball' | 'strike' | null = lead ? (lead.kind === 'ball' ? 'ball' : 'strike') : this.outcome() === 'bb' ? 'ball' : null;
    return planPitch({ m, kind, isFinal: final, outcome: this.outcome(), era: this.era(), bats: this.bats() === 'L' ? 'L' : 'R',
      call: final ? this.call() : null, contact: this.contactPoint(), seed: this.seed(), index: step,
      windup: !!this.windup() && !!this.side(), tip: this.batTip(), ...(this.bigMoments() ? { big: true } : {}) });
  }

  /** Plan 59 Round 2b: the final pitch's plan (the held picture after an early end). */
  protected finalPlan(): Plan { return this.planFor(this.count().leadUp.length); }

  /** Plan 59 Round 2b: an early end (Skip, reduced motion) shows the final pitch's last frame, and the park at the play's end. */
  private showFinal() {
    if (!this.side()) return;
    this.loadSheet();   // before sheet() is read: the computed would keep a missing image
    const pl = this.finalPlan(), c = this.count();
    this.windFrame.set(-1);
    this.frame.set(frameAt(pl, pl.tl.end));
    const pk = parkTiming(pl, this.parkPlayFor(motionFor(this.outcome(), c.finalKind)));
    if (!pk) return;
    this.park.set(pk);
    this.parkFade.set(1);
    this.parkWord.set(null);
    this.parkShake.set(0);
    this.ring.set(null);
    this.parkHold.set(pk.play.len);
  }

  private next() {
    if (this.finished) return;
    this.loadSheet();
    const { plan, end, w } = this.runPitch();
    const ms = (wallFor(end, w) + (plan.s.windup ? WINDUP_S : 0)) * 1000 + (this.isFinal() ? 0 : 60);   // plan 73: + the slow window's extra
    if (this.isFinal()) { this.timer = setTimeout(() => this.finish(false), ms); return; }
    this.timer = setTimeout(() => {
      const p = this.count().leadUp[this.step()];
      this.board.set({ balls: p.balls, strikes: p.strikes, caption: this.board().caption || PITCH_CAPTION[p.kind] });
      this.step.update(i => i + 1);
      this.next();
    }, ms);
  }

  /** Plan 59 Round 2a: the plate-moment count update; tells the scoreboard only when the count changed. */
  setBoard(balls: number, strikes: number, caption: string) {
    const b = this.board();
    this.board.set({ balls, strikes, caption });
    if (b.balls !== balls || b.strikes !== strikes) this.boardChange.emit({ balls, strikes });
  }

  /** Plan 75 F2: on every ending (natural, Skip, reduced motion) a plated final word moves to the held plate layer, and the
   *  in-scene word is cleared (a natural end can freeze it part-faded; two words would show). No word (a bloop double): no plate. */
  private holdPlate() {
    const pl = this.finalPlan();
    if (!platedWord(pl.s)) return;
    const words = fxWord(pl.s.outcome, pl.s.m, pl.s.call?.trajectory ?? null, !!pl.s.call?.insideTheParkHr, true);
    if (!words) return;
    this.heldPlate.set(words);
    this.parkWord.set(null);
    if (this.frame().fx.word) this.frame.update(f => ({ ...f, fx: { ...f.fx, word: undefined } }));
  }

  /** Road to 9, 3C: opened again as a held result (the manager's card was in its place): the last picture at once, nothing replayed or said again. */
  private still() { this.finished = true; this.showFinal(); this.holdPlate(); }

  /** Ends the scene once, whether by timer or the Skip button (or reduced motion: skipped). */
  finish(skipped = true) {
    if (this.finished) return;
    this.finished = true;
    clearTimeout(this.timer);
    this.clearFrames();
    this.ring.set(null);
    if (skipped) this.showFinal();
    this.holdPlate();
    const c = this.count();
    this.emitCue({ index: c.leadUp.length, final: true, moment: skipped ? 'skipped' : 'end' });
    this.done.emit();
  }
}
