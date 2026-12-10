// Kracht, progressie in %, PR's en volume.
// Let op: is_drop betekent "na deze set volgde een dropset". De set zelf is een
// gewone werkset en telt dus volledig mee; alleen de drop (drop_weight_kg/drop_reps) niet.
import { EXERCISE_MAP, barOf, optionsFor, type Muscle, type Exercise } from "./exercises";
import { PROGRAMS } from "./schedule";
import { addDays, dayKey } from "./dates";
import type { SetRow } from "./types";

export interface DatedSet extends SetRow {
  date: string; // ISO datum van de training
}

/** Geschatte 1-rep-max (Epley). Bij lichaamsgewicht telt je eigen gewicht mee, bij een stang die je niet logt de stang. */
export function e1rm(weight: number, reps: number, ex: Exercise, bodyweight = 75): number {
  if (reps <= 0) return 0;
  const load = ex.load === "lichaamsgewicht" ? bodyweight + Number(weight) : Number(weight) + barOf(ex);
  if (load <= 0) return 0;
  return load * (1 + Math.min(reps, 20) / 30);
}

export interface SessionPoint {
  date: string; // YYYY-MM-DD
  workoutId: string;
  e1rm: number;
  weight: number;
  reps: number;
}

/** Laagste aantal reps van de range uit het schema (ook voor varianten/alternatieven). */
export function repMinFor(exerciseId: string): number | null {
  // Over alle schema's heen de laagste: een zware set van 5 telt mee als een schema 4-6 voorschrijft.
  let min: number | null = null;
  for (const program of Object.values(PROGRAMS)) {
    for (const day of Object.values(program.plan)) {
      for (const it of day.items) {
        if (it.exerciseId === exerciseId || optionsFor(it.exerciseId).includes(exerciseId)) {
          min = min === null ? it.repMin : Math.min(min, it.repMin);
          break;
        }
      }
    }
  }
  return min;
}

/**
 * De set die telt voor kracht in een training. Sets onder je rep-range (bijv. 10 kg × 7
 * bij een range van 12-15) zijn "te zwaar gepakt" en geven een vertekend beeld:
 * de formule maakt van weinig reps op een veel zwaarder gewicht te snel een hoge max.
 * Die tellen dus alleen mee als er geen enkele set in je range zat.
 */
export function countingSets<T extends { exercise_id: string; reps: number }>(sets: T[]): T[] {
  if (!sets.length) return sets;
  const min = repMinFor(sets[0].exercise_id);
  if (min === null) return sets;
  const ok = sets.filter((s) => s.reps >= min);
  return ok.length ? ok : sets;
}

/** Beste set per training voor één oefening, oudste eerst. */
export function exerciseSeries(sets: DatedSet[], exerciseId: string, bodyweight = 75): SessionPoint[] {
  const ex = EXERCISE_MAP[exerciseId];
  if (!ex) return [];
  const best = new Map<string, SessionPoint>();
  const byWorkout = new Map<string, DatedSet[]>();
  for (const s of sets) if (s.exercise_id === exerciseId) byWorkout.set(s.workout_id, [...(byWorkout.get(s.workout_id) ?? []), s]);
  for (const s of [...byWorkout.values()].flatMap((ws) => countingSets(ws))) {
    const v = e1rm(s.weight_kg, s.reps, ex, bodyweight);
    const cur = best.get(s.workout_id);
    if (!cur || v > cur.e1rm) {
      best.set(s.workout_id, { date: dayKey(s.date), workoutId: s.workout_id, e1rm: v, weight: Number(s.weight_kg), reps: s.reps });
    }
  }
  return [...best.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export type Period = "week" | "maand" | "start";

/**
 * De allereerste keer is vaak aftasten: veel te licht, of drie verschillende gewichten.
 * Was die eerste keer duidelijk lichter (>15%) dan de tweede, dan telt de tweede als startpunt.
 */
export function withoutProbe(series: SessionPoint[]): SessionPoint[] {
  if (series.length >= 2 && series[0].e1rm < series[1].e1rm * 0.85) return series.slice(1);
  return series;
}

/**
 * Hoeveel % sterker op één oefening.
 * - start: beste van de laatste 2 trainingen t.o.v. de eerste (een duidelijk te lichte eerste keer telt niet)
 * - week/maand: beste in de periode t.o.v. het beste daarvóór
 */
export function exerciseProgress(series: SessionPoint[], period: Period, today = dayKey()): number | null {
  if (series.length < 2) return null;
  if (period === "start") {
    const s = withoutProbe(series);
    if (s.length < 2) return null;
    const base = s[0].e1rm;
    const recent = Math.max(...s.slice(1).slice(-2).map((p) => p.e1rm));
    return base > 0 ? ((recent - base) / base) * 100 : null;
  }
  // Overal dezelfde regel: een duidelijk te lichte allereerste keer telt niet mee.
  const all = withoutProbe(series);
  const from = addDays(today, period === "week" ? -6 : -29);
  const inside = all.filter((p) => p.date >= from);
  const before = all.filter((p) => p.date < from);
  if (!inside.length) return null;
  if (!before.length) {
    // Pas in deze periode begonnen: vergelijk met je eerste training in de periode.
    if (inside.length < 2) return null;
    const base = inside[0].e1rm;
    const now = Math.max(...inside.slice(1).map((p) => p.e1rm));
    return base > 0 ? ((now - base) / base) * 100 : null;
  }
  const base = Math.max(...before.map((p) => p.e1rm));
  const now = Math.max(...inside.map((p) => p.e1rm));
  return base > 0 ? ((now - base) / base) * 100 : null;
}

/**
 * Mediaan: de middelste waarde. Eén uitschieter (bijv. een oefening die van 10 naar 15 kg ging)
 * trekt het totaal dan niet omhoog, zoals bij een gemiddelde.
 */
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function exerciseIdsIn(sets: DatedSet[]): string[] {
  return [...new Set(sets.map((s) => s.exercise_id))].filter((id) => EXERCISE_MAP[id]);
}

/** % per spiergroep (mediaan over de oefeningen met die primaire spier). */
export function muscleProgress(sets: DatedSet[], period: Period, bodyweight = 75, today = dayKey()) {
  const groups = new Map<Muscle, number[]>();
  for (const id of exerciseIdsIn(sets)) {
    const p = exerciseProgress(exerciseSeries(sets, id, bodyweight), period, today);
    if (p === null) continue;
    const m = EXERCISE_MAP[id].muscle;
    groups.set(m, [...(groups.get(m) ?? []), p]);
  }
  return [...groups.entries()]
    .map(([muscle, ps]) => ({ muscle, pct: median(ps)!, exercises: ps.length }))
    .sort((a, b) => b.pct - a.pct);
}

/** Totale % sterker: mediaan over alle oefeningen met genoeg data. */
export function overallProgress(sets: DatedSet[], period: Period, bodyweight = 75, today = dayKey()): number | null {
  const ps = exerciseIdsIn(sets)
    .map((id) => exerciseProgress(exerciseSeries(sets, id, bodyweight), period, today))
    .filter((p): p is number => p !== null);
  return median(ps);
}

export interface PR {
  userId: string;
  exerciseId: string;
  date: string;
  weight: number;
  reps: number;
  workoutId: string;
}

/** Persoonlijke records: een set die zwaarder (geschat 1RM) is dan alles daarvoor. */
export function findPRs(sets: DatedSet[], bodyweightByUser: Record<string, number> = {}): PR[] {
  const sorted = [...sets].sort((a, b) => (a.date + a.created_at).localeCompare(b.date + b.created_at));
  const best = new Map<string, number>();
  const firstWorkout = new Map<string, string>();
  const prs = new Map<string, PR>(); // max 1 PR per oefening per training
  for (const s of sorted) {
    const ex = EXERCISE_MAP[s.exercise_id];
    if (!ex) continue;
    const key = `${s.user_id}:${s.exercise_id}`;
    const v = e1rm(s.weight_kg, s.reps, ex, bodyweightByUser[s.user_id] ?? 75);
    if (!firstWorkout.has(key)) firstWorkout.set(key, s.workout_id);
    const prev = best.get(key);
    if (prev !== undefined && v > prev && firstWorkout.get(key) !== s.workout_id) {
      prs.set(`${key}:${s.workout_id}`, {
        userId: s.user_id,
        exerciseId: s.exercise_id,
        date: s.date,
        weight: Number(s.weight_kg),
        reps: s.reps,
        workoutId: s.workout_id,
      });
    }
    if (prev === undefined || v > prev) best.set(key, v);
  }
  return [...prs.values()].sort((a, b) => b.date.localeCompare(a.date));
}

/** Aantal harde sets per spiergroep in de laatste 7 dagen. */
export function weeklySets(sets: DatedSet[], today = dayKey()): Partial<Record<Muscle, number>> {
  const from = addDays(today, -6);
  const out: Partial<Record<Muscle, number>> = {};
  for (const s of sets) {
    if (dayKey(s.date) < from) continue;
    const ex = EXERCISE_MAP[s.exercise_id];
    if (!ex) continue;
    out[ex.muscle] = (out[ex.muscle] ?? 0) + 1;
  }
  return out;
}

export function formatPct(p: number | null): string {
  if (p === null) return "–";
  const r = Math.round(p * 10) / 10;
  return `${r > 0 ? "+" : ""}${r.toString().replace(".", ",")}%`;
}


/**
 * Volgorde van de crew-ranglijst: eerst iedereen met een % (hoog naar laag). Wie (nog) geen %
 * heeft, komt daaronder: wie het kortst geleden trainde staat het hoogst, wie het langst niet
 * geweest is staat helemaal onderaan.
 */
export function rankCrew<T extends { pct: number | null; lastGym: string | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.pct !== null && b.pct !== null) return b.pct - a.pct;
    if (a.pct !== null) return -1;
    if (b.pct !== null) return 1;
    return (b.lastGym ?? "").localeCompare(a.lastGym ?? "");
  });
}
