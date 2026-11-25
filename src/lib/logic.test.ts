import { describe, expect, it } from "vitest";
import { EXERCISE_MAP, formatLoad, getExercise } from "./exercises";
import { PLAN, ROTATION } from "./schedule";
import { suggest, sessionsFor, type Session } from "./progression";
import { exerciseProgress, exerciseSeries, findPRs, muscleProgress, overallProgress, type DatedSet } from "./stats";
import { consecutiveGymDays, habitStreak, nextGymDay, trainingAdvice, weekStatus, weekStreak } from "./rotation";
import { addDays, weekStart, weekday } from "./dates";
import type { SetRow, Workout } from "./types";

let n = 0;
const set = (p: Partial<SetRow> & { exercise_id: string; weight_kg: number; reps: number }): SetRow => ({
  id: `s${++n}`,
  workout_id: "w1",
  user_id: "u1",
  set_number: 1,
  rir: 1,
  is_drop: false,
  drop_weight_kg: null,
  drop_reps: null,
  created_at: "2026-10-01T10:00:00Z",
  ...p,
});
const sess = (sets: SetRow[], date = "2026-10-01"): Session => ({ workoutId: sets[0]?.workout_id ?? "w", date, sets });
const wo = (day: Workout["day_type"], date: string, completed = true): Workout => ({
  id: `${day}-${date}`,
  user_id: "u1",
  day_type: day,
  started_at: `${date}T10:00:00Z`,
  completed_at: completed ? `${date}T11:00:00Z` : null,
  quick_check: false,
  cardio_description: null,
  cardio_minutes: null,
  notes: null,
});

describe("schema", () => {
  it("alle oefeningen in het schema en alternatieven bestaan", () => {
    for (const day of ROTATION) for (const item of PLAN[day].items) expect(EXERCISE_MAP[item.exerciseId]).toBeTruthy();
    for (const e of Object.values(EXERCISE_MAP)) for (const a of e.alternatives) expect(EXERCISE_MAP[a], `${e.id} -> ${a}`).toBeTruthy();
  });
  it("Smith incline logt zonder stang", () => expect(getExercise("incline-smith").exclBar).toBe(true));
});

describe("progressive overload", () => {
  const item = PLAN.push.items[1]; // chest press 3x 8-12
  const ex = getExercise("chest-press");
  it("eerste keer", () => expect(suggest(item, ex, []).kind).toBe("first"));
  it("alle sets top van de range -> omhoog", () => {
    const s = suggest(item, ex, [sess([1, 2, 3].map((i) => set({ exercise_id: ex.id, weight_kg: 50, reps: 12, set_number: i })))]);
    expect(s.kind).toBe("increase");
    expect(s.weight).toBe(57); // volgende stap op het Impulse-blok
    expect(s.reps).toBe(8);
  });
  it("RIR 3+ op alle sets -> omhoog, ook zonder top reps", () => {
    const s = suggest(item, ex, [sess([1, 2, 3].map((i) => set({ exercise_id: ex.id, weight_kg: 50, reps: 9, rir: 3, set_number: i })))]);
    expect(s.kind).toBe("increase");
  });
  it("niet alles gehaald -> zelfde gewicht, 1 rep meer", () => {
    const s = suggest(item, ex, [sess([12, 10, 9].map((r, i) => set({ exercise_id: ex.id, weight_kg: 50, reps: r, set_number: i + 1 })))]);
    expect(s).toMatchObject({ kind: "hold", weight: 50, reps: 12 });
  });
  it("aftasten met 3 gewichten, beste set op de top -> omhoog op basis van die set", () => {
    // 20x15, 25x14, 30x12 bij 8-12: vroeger "blijf op 30 voor 12", nu omhoog
    const s = suggest(item, ex, [
      sess([
        set({ exercise_id: ex.id, weight_kg: 20, reps: 15, set_number: 1 }),
        set({ exercise_id: ex.id, weight_kg: 25, reps: 14, set_number: 2 }),
        set({ exercise_id: ex.id, weight_kg: 30, reps: 12, set_number: 3 }),
      ]),
    ]);
    expect(s.kind).toBe("increase");
    expect(s.weight).toBe(36); // 1 stap op het Impulse-blok boven 29/30
    expect(s.reps).toBeGreaterThanOrEqual(8);
  });
  it("boven de range met één set -> omhoog", () => {
    const s = suggest(item, ex, [sess([set({ exercise_id: ex.id, weight_kg: 50, reps: 16 })])]);
    expect(s.kind).toBe("increase");
    expect(s.text).toContain("boven je range");
  });
  it("onder de range -> lichter", () => {
    const s = suggest(item, ex, [sess([1, 2].map((i) => set({ exercise_id: ex.id, weight_kg: 60, reps: 5, set_number: i })))]);
    expect(s.weight).toBeLessThan(60);
    expect(s.text).toContain("onder je range");
  });
  it("uitschieter (>50% sterker dan de keer ervoor) wordt genegeerd", () => {
    const h = [
      sess([set({ exercise_id: ex.id, weight_kg: 90, reps: 10, workout_id: "b" })], "2026-10-05"),
      sess([set({ exercise_id: ex.id, weight_kg: 50, reps: 10, workout_id: "a" })], "2026-10-01"),
    ];
    expect(suggest(item, ex, h)).toMatchObject({ kind: "hold", weight: 50 });
  });
  it("3x stilstand wordt gemeld", () => {
    const h = [3, 2, 1].map((d) => sess([set({ exercise_id: ex.id, weight_kg: 50, reps: 9, workout_id: `w${d}` })], `2026-10-0${d}`));
    expect(suggest(item, ex, h).kind).toBe("stall");
  });
  it("sessionsFor groepeert en sorteert nieuwste eerst", () => {
    const rows = [
      set({ exercise_id: "chest-press", weight_kg: 40, reps: 10, workout_id: "a" }),
      set({ exercise_id: "chest-press", weight_kg: 45, reps: 10, workout_id: "b" }),
      set({ exercise_id: "pec-deck", weight_kg: 30, reps: 10, workout_id: "b" }),
    ];
    const s = sessionsFor("chest-press", rows, { a: "2026-10-01T10:00:00Z", b: "2026-10-03T10:00:00Z" });
    expect(s.map((x) => x.workoutId)).toEqual(["b", "a"]);
  });
});

describe("stats", () => {
  const mk = (date: string, w: number, reps: number, wid: string, ex = "chest-press"): DatedSet => ({
    ...set({ exercise_id: ex, weight_kg: w, reps, workout_id: wid }),
    date: `${date}T10:00:00Z`,
    created_at: `${date}T10:00:00Z`,
  });
  const sets = [mk("2026-09-01", 50, 10, "a"), mk("2026-09-20", 55, 10, "b"), mk("2026-10-08", 60, 10, "c")];
  it("% sinds start", () => {
    const p = exerciseProgress(exerciseSeries(sets, "chest-press"), "start", "2026-10-09")!;
    expect(Math.round(p)).toBe(20);
  });
  it("% deze week t.o.v. ervoor", () => {
    const p = exerciseProgress(exerciseSeries(sets, "chest-press"), "week", "2026-10-09")!;
    expect(Math.round(p * 10) / 10).toBe(9.1);
  });
  it("spiergroep en totaal", () => {
    expect(muscleProgress(sets, "start", 75, "2026-10-09")[0].muscle).toBe("borst");
    expect(overallProgress(sets, "start", 75, "2026-10-09")).not.toBeNull();
  });
  it("PR's (eerste training telt niet als PR)", () => {
    const prs = findPRs(sets);
    expect(prs.map((p) => p.workoutId)).toEqual(["c", "b"]);
  });
  it("een set met dropset telt gewoon mee, de drop zelf niet", () => {
    const withDrop = [...sets, { ...mk("2026-10-08", 62.5, 10, "c"), is_drop: true, drop_weight_kg: 200, drop_reps: 10 }];
    expect(exerciseSeries(withDrop, "chest-press").at(-1)!.weight).toBe(62.5);
  });
  it("lichaamsgewicht telt mee bij pull-ups", () => {
    const s = [mk("2026-09-01", 0, 5, "a", "pull-up"), mk("2026-10-01", 0, 8, "b", "pull-up")];
    expect(exerciseProgress(exerciseSeries(s, "pull-up", 80), "start")!).toBeGreaterThan(0);
  });
});

describe("rotatie en streaks", () => {
  it("volgende training", () => {
    expect(nextGymDay([])).toBe("push");
    expect(nextGymDay([wo("push", "2026-10-05"), wo("pull", "2026-10-06")])).toBe("legs");
    expect(nextGymDay([wo("upper", "2026-10-06"), wo("cardio", "2026-10-07")])).toBe("push");
    expect(nextGymDay([wo("push", "2026-10-05"), wo("pull", "2026-10-06", false)])).toBe("pull");
  });
  it("datums", () => {
    expect(weekday("2026-10-05")).toBe(0); // maandag
    expect(weekStart("2026-10-11")).toBe("2026-10-05");
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
  });
  it("weekstatus en advies", () => {
    const ws = [wo("push", "2026-10-05"), wo("pull", "2026-10-06"), wo("legs", "2026-10-07"), wo("cardio", "2026-10-08")];
    const st = weekStatus(ws, "2026-10-09");
    expect(st.gymDone).toBe(3);
    expect(st.cardioDone).toBe(true);
    expect(consecutiveGymDays(ws, "2026-10-08")).toBe(3);
    expect(trainingAdvice(ws, "2026-10-08")).toMatch(/rustdag/);
  });
  it("rustadvies kijkt naar spiergroepen", () => {
    // Push za, Pull zo, Legs ma -> Upper di: kan, rug en biceps pas 2 dagen rust
    const mike = [wo("push", "2026-10-10"), wo("pull", "2026-10-11"), wo("legs", "2026-10-12")];
    const a = trainingAdvice(mike, "2026-10-13")!;
    expect(a).toMatch(/Upper kan vandaag/);
    expect(a).toMatch(/rug en biceps/);
    expect(a).not.toMatch(/borst/);
    // Upper gisteren -> Push vandaag: borst, schouders en triceps net getraind
    const b = trainingAdvice([wo("legs", "2026-10-11"), wo("upper", "2026-10-12")], "2026-10-13")!;
    expect(b).toMatch(/borst, schouders en triceps hebben gisteren/);
    // Push gisteren -> Pull vandaag: geen overlap, geen melding
    expect(trainingAdvice([wo("push", "2026-10-12")], "2026-10-13")).toBeNull();
    // 4 dagen op rij -> rust
    const four = [wo("push", "2026-10-09"), wo("pull", "2026-10-10"), wo("legs", "2026-10-11"), wo("upper", "2026-10-12")];
    expect(trainingAdvice(four, "2026-10-13")).toMatch(/Neem vandaag rust/);
  });
  it("water streak", () => {
    const logs = ["2026-10-07", "2026-10-08"].map((day) => ({ user_id: "u1", day, water_ml: 3000, creatine: true }));
    expect(habitStreak(logs, (l) => l.water_ml >= 3000, "2026-10-09")).toBe(2);
    expect(habitStreak([...logs, { user_id: "u1", day: "2026-10-09", water_ml: 3000, creatine: true }], (l) => l.water_ml >= 3000, "2026-10-09")).toBe(3);
  });
  it("weekstreak", () => {
    const prev = ["2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01"].map((d) => wo("push", d));
    expect(weekStreak(prev, "2026-10-09")).toBe(1);
  });
});

describe("plaatnummers (Life Fitness)", () => {
  it("bayesian curl logt in platen en gaat +1 plaat omhoog", () => {
    const ex = getExercise("bayesian-curl");
    const item = PLAN.pull.items.find((i) => i.exerciseId === "bayesian-curl")!;
    const s = suggest(item, ex, [sess([1, 2, 3].map((i) => set({ exercise_id: ex.id, weight_kg: 5, reps: 12, set_number: i })))]);
    expect(s.weight).toBe(6);
    expect(s.text).toContain("plaat 6");
    expect(suggest(item, ex, []).text).toContain("plaat");
  });
});

describe("witte kabels", () => {
  it("kabeloefeningen hebben een variant op de witte Life Fitness met plaatnummers", () => {
    for (const id of ["rope-pushdown", "cable-overhead-ext", "cable-lateral", "cable-fly", "rope-crunch"]) {
      expect(EXERCISE_MAP[id].alternatives[0]).toBe(`${id}-wit`);
      const v = EXERCISE_MAP[`${id}-wit`];
      expect(v.plates).toBe(true);
      expect(v.alternatives[0]).toBe(id);
    }
  });
});

describe("robuustheid", () => {
  it("een oefening met alleen dropset-sets heeft gewoon een reeks", () => {
    const rows: DatedSet[] = [1, 2].map((n) => ({
      ...set({ exercise_id: "cable-overhead-ext", weight_kg: 25, reps: 12, set_number: n, workout_id: "w9", is_drop: true, drop_weight_kg: 15, drop_reps: 8 }),
      date: "2026-10-10T13:00:00Z",
    }));
    expect(exerciseSeries(rows, "cable-overhead-ext")).toHaveLength(1);
  });
});

describe("aftasten bij de eerste keer", () => {
  it("een veel te lichte eerste keer telt niet als startpunt", () => {
    const pts = [
      { date: "2026-09-01", workoutId: "a", e1rm: 30, weight: 20, reps: 15 },
      { date: "2026-09-04", workoutId: "b", e1rm: 50, weight: 40, reps: 8 },
      { date: "2026-09-08", workoutId: "c", e1rm: 55, weight: 42, reps: 9 },
    ];
    expect(Math.round(exerciseProgress(pts, "start")!)).toBe(10); // 50 -> 55, niet 30 -> 55
  });
});

describe("progressie binnen de periode", () => {
  it("wie deze maand begon, ziet % t.o.v. zijn eerste training", () => {
    const mk = (d: string, w: number, wid: string): DatedSet => ({ ...set({ exercise_id: "chest-press", weight_kg: w, reps: 10, workout_id: wid }), date: `${d}T10:00:00Z` });
    const series = exerciseSeries([mk("2026-10-02", 50, "a"), mk("2026-10-09", 55, "b")], "chest-press");
    expect(Math.round(exerciseProgress(series, "maand", "2026-10-10")!)).toBe(10);
    expect(exerciseProgress(series.slice(0, 1), "maand", "2026-10-10")).toBeNull();
  });
});

describe("keuzes per plek in het schema", () => {
  it("abdominal crunch kan ook rope crunch op de witte kabels worden", async () => {
    const { optionsFor } = await import("./exercises");
    expect(optionsFor("ab-crunch-machine")).toEqual(expect.arrayContaining(["rope-crunch", "rope-crunch-wit"]));
    expect(optionsFor("rope-pushdown")).toContain("rope-pushdown-wit");
  });
});

describe("echte gewichtsblokken", () => {
  it("Impulse pec deck: van 70 omhoog naar 77, niet naar 75", () => {
    const ex = getExercise("pec-deck");
    const item = PLAN.push.items.find((i) => i.exerciseId === "pec-deck")!;
    const s = suggest(item, ex, [sess([1, 2, 3].map((i) => set({ exercise_id: ex.id, weight_kg: 70, reps: 15, set_number: i })))]);
    expect(s.kind).toBe("increase");
    expect([77, 84]).toContain(s.weight);
  });
  it("gelogd gewicht dat niet op het blok staat wordt het dichtstbijzijnde echte gewicht", () => {
    const ex = getExercise("chest-press");
    const item = PLAN.push.items[1];
    const s = suggest(item, ex, [sess([1, 2, 3].map((i) => set({ exercise_id: ex.id, weight_kg: 30, reps: 10, set_number: i })))]);
    expect(s.weight).toBe(29);
  });
  it("arm curl machine staat in lbs", () => {
    expect(getExercise("machine-arm-curl").unit).toBe("lbs");
    expect(formatLoad("machine-arm-curl", 45)).toBe("45 lbs");
  });
  it("witte kabelvarianten hebben geen Evolve-blok", () => {
    expect(getExercise("rope-pushdown").stack).toBeDefined();
    expect(getExercise("rope-pushdown-wit").stack).toBeUndefined();
  });
  it("de leg press uit het schema is de losse machine (stappen van 7,5); de Impulse is het alternatief", () => {
    expect(getExercise("leg-press-horizontal").stack?.[0]).toBe(11);
    const ex = getExercise("leg-press");
    expect(ex.stack?.slice(0, 4)).toEqual([5, 12.5, 20, 27.5]);
    expect(ex.stack?.at(-1)).toBe(192.5);
  });
});

describe("grote sprongen op een blok", () => {
  const ex = getExercise("rear-delt-fly"); // Impulse: 9 -> 14 is +56%
  const item = PLAN.pull.items.find((i) => i.exerciseId === "rear-delt-fly")!; // 3x 12-15
  it("eerst meer reps als de volgende stap veel te zwaar is", () => {
    const s = suggest(item, ex, [sess([1, 2, 3].map((i) => set({ exercise_id: ex.id, weight_kg: 9, reps: 15, set_number: i })))]);
    expect(s).toMatchObject({ kind: "hold", weight: 9 });
    expect(s.reps).toBeGreaterThan(15);
    expect(s.text).toContain("grote sprong");
  });
  it("bij reps ver boven de range toch omhoog, met eerlijke verwachting", () => {
    const s = suggest(item, ex, [sess([1, 2, 3].map((i) => set({ exercise_id: ex.id, weight_kg: 9, reps: 20, set_number: i })))]);
    expect(s).toMatchObject({ kind: "increase", weight: 14 });
    expect(s.text).toContain("grote stap");
  });
  it("kleine stap (70 -> 77) gaat gewoon omhoog", () => {
    const s = suggest(item, ex, [sess([1, 2, 3].map((i) => set({ exercise_id: ex.id, weight_kg: 70, reps: 15, set_number: i })))]);
    expect(s).toMatchObject({ kind: "increase", weight: 77 });
  });
});

describe("keuze van de basis-set en het einde van het blok", () => {
  it("77 × 10 telt boven 70 × 15 (je zit al op 77)", () => {
    const ex = getExercise("chest-press");
    const s = suggest(PLAN.push.items[1], ex, [
      sess([
        set({ exercise_id: ex.id, weight_kg: 70, reps: 15, rir: 0, set_number: 1 }),
        set({ exercise_id: ex.id, weight_kg: 77, reps: 9, rir: 1, set_number: 2 }),
        set({ exercise_id: ex.id, weight_kg: 77, reps: 10, rir: 0, set_number: 3 }),
      ]),
    ]);
    expect(s).toMatchObject({ kind: "hold", weight: 77, reps: 11 });
  });
  it("op het zwaarste gewicht van het blok: meer reps of zwaardere variant", () => {
    const ex = getExercise("lat-pulldown");
    const item = PLAN.pull.items.find((i) => i.exerciseId === "lat-pulldown")!;
    const s = suggest(item, ex, [sess([1, 2, 3].map((i) => set({ exercise_id: ex.id, weight_kg: 91, reps: 12, set_number: i })))]);
    expect(s).toMatchObject({ kind: "hold", weight: 91 });
    expect(s.text).toContain("zwaarste gewicht van het blok");
  });
  it("net onder de range: blijven en de onderkant halen", () => {
    const ex = getExercise("pec-deck");
    const item = PLAN.push.items.find((i) => i.exerciseId === "pec-deck")!;
    const s = suggest(item, ex, [sess([set({ exercise_id: ex.id, weight_kg: 70, reps: 9 })])]);
    expect(s).toMatchObject({ kind: "hold", weight: 70, reps: 10 });
  });
});

describe("sets onder je range tellen niet mee voor kracht", () => {
  it("lateral raise: 5 × 15 + 10 × 7 → 5 × 18 is vooruitgang, geen −33%", () => {
    const mk = (w: string, d: string, rows: [number, number][]) =>
      rows.map(([kg, r], i) => ({ ...set({ exercise_id: "cable-lateral", weight_kg: kg, reps: r, set_number: i + 1, workout_id: w }), date: `${d}T10:00:00Z` }));
    const sets = [...mk("a", "2026-10-15", [[5, 15], [5, 14], [10, 7]]), ...mk("b", "2026-10-20", [[5, 15], [5, 17], [5, 18]])];
    const series = exerciseSeries(sets, "cable-lateral");
    expect(series[0]).toMatchObject({ weight: 5, reps: 15 });
    expect(exerciseProgress(series, "start", "2026-10-20")!).toBeGreaterThan(0);
  });
  it("zat er geen enkele set in de range, dan telt de beste set toch", () => {
    const sets = [{ ...set({ exercise_id: "incline-smith", weight_kg: 45, reps: 4 }), date: "2026-10-20T10:00:00Z" }];
    expect(exerciseSeries(sets, "incline-smith")[0]).toMatchObject({ weight: 45, reps: 4 });
  });
});

describe("stang en mediaan", () => {
  const mk = (date: string, w: number, reps: number, wid: string): DatedSet => ({
    id: `${wid}-${w}-${reps}`, workout_id: wid, user_id: "u", exercise_id: "incline-smith", set_number: 1,
    weight_kg: w, reps, rir: 0, is_drop: false, drop_weight_kg: null, drop_reps: null, created_at: date, date,
  });
  it("incline Smith: stang (27,5 kg) telt mee, dus 10 -> 15 kg schijven is geen +42%", () => {
    const sets = [
      mk("2026-10-15T12:00:00Z", 5, 10, "a"),
      mk("2026-10-20T12:00:00Z", 10, 8, "b"),
      mk("2026-10-22T12:00:00Z", 10, 10, "c"),
      mk("2026-10-29T12:00:00Z", 10, 11, "d"),
      mk("2026-10-29T12:00:00Z", 15, 6, "d"),
    ];
    const p = exerciseProgress(exerciseSeries(sets, "incline-smith"), "start", "2026-10-29")!;
    expect(p).toBeGreaterThan(10);
    expect(p).toBeLessThan(25);
  });
  it("totaal is de mediaan: één uitschieter trekt het niet omhoog", async () => {
    const { median } = await import("./stats");
    expect(median([2, 3, 4, 100])).toBe(3.5);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([])).toBeNull();
  });
});

describe("kort schema", () => {
  it("bench 70 × 10 en nu 4-6 reps: voorstel rond 80 kg", async () => {
    const { suggest } = await import("./progression");
    const { getExercise } = await import("./exercises");
    const { PLAN_KORT } = await import("./schedule");
    const item = PLAN_KORT.push.items[0];
    const mk = (n: number, reps: number) => ({ id: `b${n}`, workout_id: "w1", user_id: "u", exercise_id: "bench-press", set_number: n, weight_kg: 70, reps, rir: 1, is_drop: false, drop_weight_kg: null, drop_reps: null, created_at: "2026-11-08T10:00:00Z" });
    const s = suggest(item, getExercise("bench-press"), [{ workoutId: "w1", date: "2026-11-08T10:00:00Z", sets: [mk(1, 10), mk(2, 10)] }]);
    expect(s.kind).toBe("increase");
    expect(s.weight).toBe(80);
  });
  it("alle oefeningen in beide schema's bestaan, supersets zijn aaneengesloten", async () => {
    const { PROGRAMS } = await import("./schedule");
    const { EXERCISE_MAP } = await import("./exercises");
    for (const p of Object.values(PROGRAMS))
      for (const d of p.rotation) {
        const items = p.plan[d].items;
        for (const it of items) expect(EXERCISE_MAP[it.exerciseId], it.exerciseId).toBeTruthy();
        const letters = items.map((i) => i.superset ?? "-");
        for (const l of new Set(letters.filter((x) => x !== "-"))) {
          const idx = letters.flatMap((x, i) => (x === l ? [i] : []));
          expect(idx.at(-1)! - idx[0] + 1).toBe(idx.length);
        }
      }
  });
});

describe("zelfde oefening op twee dagen", () => {
  it("upper neemt het zware push-gewicht niet over", async () => {
    const { suggestFromOtherDay } = await import("./progression");
    const { getExercise } = await import("./exercises");
    const { PLAN_KORT } = await import("./schedule");
    const mk = (n: number, reps: number) => ({ id: `b${n}`, workout_id: "w1", user_id: "u", exercise_id: "bench-press", set_number: n, weight_kg: 80, reps, rir: 0, is_drop: false, drop_weight_kg: null, drop_reps: null, created_at: "2026-11-12T10:00:00Z" });
    const s = suggestFromOtherDay(PLAN_KORT.upper.items[0], getExercise("bench-press"), { workoutId: "w1", date: "2026-11-12", sets: [mk(1, 5), mk(2, 3), mk(3, 4), mk(4, 4)] }, "Push");
    expect(s.weight).toBeGreaterThanOrEqual(67.5);
    expect(s.weight).toBeLessThanOrEqual(72.5);
  });
});

describe("dagvorm", () => {
  const mk = (wid: string, date: string, w: number, reps: number[]) => ({
    workoutId: wid,
    date,
    sets: reps.map((r, i) => ({ id: `${wid}${i}`, workout_id: wid, user_id: "u", exercise_id: "chest-press", set_number: i + 1, weight_kg: w, reps: r, rir: 1, is_drop: false, drop_weight_kg: null, drop_reps: null, created_at: date })),
  });
  const item = { exerciseId: "chest-press", sets: 3, repMin: 8, repMax: 12 };
  it("na één sterke dag: eerst evenaren, niet meteen omhoog", async () => {
    const { suggest } = await import("./progression");
    const { getExercise } = await import("./exercises");
    const h = [mk("c", "2026-11-20", 77, [13, 12, 12]), mk("b", "2026-11-15", 77, [9, 9, 8]), mk("a", "2026-11-10", 77, [9, 8, 8])];
    const s = suggest(item, getExercise("chest-press"), h);
    expect(s.weight).toBe(77);
    expect(s.text).toMatch(/sterke dag/);
  });
  it("twee keer flink onder het voorstel: stap terug", async () => {
    const { suggest } = await import("./progression");
    const { getExercise } = await import("./exercises");
    // 70 × 12 → voorstel 77; daarna twee keer maar 5-6 reps op 77
    const h = [mk("d", "2026-11-22", 77, [6, 5, 5]), mk("c", "2026-11-18", 77, [6, 6, 5]), mk("b", "2026-11-14", 70, [12, 12, 12]), mk("a", "2026-11-10", 70, [11, 10, 10])];
    const s = suggest(item, getExercise("chest-press"), h);
    expect(s.weight).toBeLessThan(77);
  });
});
