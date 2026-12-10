"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/data";
import { dayKey } from "@/lib/dates";
import { EXERCISE_MAP } from "@/lib/exercises";
import { PROGRAMS, ROTATION, type GymDay } from "@/lib/schedule";
import { REACTIONS } from "@/lib/types";

const refresh = () => revalidatePath("/", "layout");

type Supa = Awaited<ReturnType<typeof requireUser>>["supabase"];
async function myProgram(supabase: Supa, userId: string): Promise<string> {
  const { data } = await supabase.from("profiles").select("program").eq("id", userId).maybeSingle();
  return (data?.program as string | undefined) ?? "standaard";
}

export async function startWorkout(day: GymDay) {
  if (!ROTATION.includes(day)) throw new Error("Onbekende training");
  const { supabase, user } = await requireUser();
  // Al een open training van vandaag? Dan die verder.
  const { data: open } = await supabase
    .from("workouts")
    .select("id, started_at")
    .eq("user_id", user.id)
    .eq("day_type", day)
    .is("completed_at", null)
    .order("started_at", { ascending: false })
    .limit(1);
  const existing = open?.find((w) => dayKey(w.started_at) === dayKey());
  const program = await myProgram(supabase, user.id);
  if (existing) {
    // Nog leeg? Dan meteen op je huidige schema zetten (bijv. na een schemawissel).
    const { count } = await supabase.from("sets").select("id", { count: "exact", head: true }).eq("workout_id", existing.id);
    if (!count) await supabase.from("workouts").update({ program }).eq("id", existing.id);
    redirect(`/training/${existing.id}`);
  }

  // Wissel je naar een andere training terwijl er vandaag nog een lege open staat? Die ruimen we op,
  // anders blijft hij als "bezig" staan.
  const { data: others } = await supabase
    .from("workouts")
    .select("id, started_at")
    .eq("user_id", user.id)
    .neq("day_type", day)
    .neq("day_type", "cardio")
    .is("completed_at", null);
  for (const w of others ?? []) {
    if (dayKey(w.started_at) !== dayKey()) continue;
    const { count } = await supabase.from("sets").select("id", { count: "exact", head: true }).eq("workout_id", w.id);
    if (!count) await supabase.from("workouts").delete().eq("id", w.id);
  }

  const { data, error } = await supabase.from("workouts").insert({ day_type: day, program }).select("id").single();
  if (error || !data) throw new Error(error?.message ?? "Kon training niet starten");
  redirect(`/training/${data.id}`);
}

export interface LogSetInput {
  workoutId: string;
  exerciseId: string;
  setNumber: number;
  weight: number;
  reps: number;
  rir: number | null;
  drop: { weight: number; reps: number } | null;
}

export async function logSet(input: LogSetInput) {
  if (!EXERCISE_MAP[input.exerciseId]) throw new Error("Onbekende oefening");
  const { supabase } = await requireUser();
  const { data, error } = await supabase
    .from("sets")
    .insert({
      workout_id: input.workoutId,
      exercise_id: input.exerciseId,
      set_number: input.setNumber,
      weight_kg: Math.max(0, input.weight),
      reps: Math.max(0, Math.round(input.reps)),
      rir: input.rir,
      is_drop: !!input.drop,
      drop_weight_kg: input.drop?.weight ?? null,
      drop_reps: input.drop?.reps ?? null,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function updateSet(input: { id: string; weight: number; reps: number; rir: number | null }) {
  const { supabase } = await requireUser();
  const { data, error } = await supabase
    .from("sets")
    .update({
      weight_kg: Math.max(0, input.weight),
      reps: Math.max(0, Math.round(input.reps)),
      rir: input.rir,
    })
    .eq("id", input.id)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  refresh();
  return data;
}

export async function deleteSet(id: string) {
  const { supabase } = await requireUser();
  await supabase.from("sets").delete().eq("id", id);
}

export async function finishWorkout(id: string, notes?: string) {
  // Nieuwe training kan de 👑 en 🐌 van de maand veranderen.
  revalidateTag("crew-titles");
  const { supabase } = await requireUser();
  // De training telt op de dag van de eerste set, niet op het moment dat je op "start" drukte.
  const { data: first } = await supabase.from("sets").select("created_at").eq("workout_id", id).order("created_at").limit(1);
  await supabase
    .from("workouts")
    .update({
      completed_at: new Date().toISOString(),
      notes: notes?.trim() || null,
      ...(first?.[0] ? { started_at: first[0].created_at } : {}),
    })
    .eq("id", id);
  refresh();
  redirect(`/training/${id}/klaar`);
}

export async function discardWorkout(id: string) {
  const { supabase } = await requireUser();
  await supabase.from("workouts").delete().eq("id", id);
  refresh();
  redirect("/");
}

/** Training afvinken zonder sets te loggen. */
export async function quickCheck(day: GymDay) {
  if (!ROTATION.includes(day)) throw new Error("Onbekende training");
  const { supabase, user } = await requireUser();
  const now = new Date().toISOString();
  const program = await myProgram(supabase, user.id);
  await supabase.from("workouts").insert({ day_type: day, completed_at: now, quick_check: true, program });
  refresh();
}

export async function addCardio(formData: FormData) {
  const { supabase } = await requireUser();
  const description = String(formData.get("description") ?? "").trim() || "Cardio";
  const minutes = Number(formData.get("minutes")) || null;
  const now = new Date().toISOString();
  await supabase.from("workouts").insert({
    day_type: "cardio",
    completed_at: now,
    cardio_description: description.slice(0, 120),
    cardio_minutes: minutes ? Math.min(600, Math.max(1, Math.round(minutes))) : null,
  });
  refresh();
}

export async function removeWorkout(id: string) {
  const { supabase } = await requireUser();
  await supabase.from("workouts").delete().eq("id", id);
  refresh();
}

export async function addWater(ml: number) {
  const { supabase, user } = await requireUser();
  const day = dayKey();
  const { data } = await supabase.from("habit_logs").select("water_ml").eq("user_id", user.id).eq("day", day).maybeSingle();
  const water = Math.min(20000, Math.max(0, (data?.water_ml ?? 0) + Math.round(ml)));
  await supabase.from("habit_logs").upsert({ user_id: user.id, day, water_ml: water }, { onConflict: "user_id,day" });
  refresh();
  return water;
}

export async function setCreatine(taken: boolean) {
  const { supabase, user } = await requireUser();
  await supabase.from("habit_logs").upsert({ user_id: user.id, day: dayKey(), creatine: taken }, { onConflict: "user_id,day" });
  refresh();
}

export async function updateProfile(formData: FormData) {
  const { supabase, user } = await requireUser();
  const num = (k: string, min: number, max: number, fallback: number) => {
    const v = Number(String(formData.get(k)).replace(",", "."));
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  };
  await supabase
    .from("profiles")
    .update({
      display_name: String(formData.get("display_name") ?? "").trim().slice(0, 40) || "Naamloos",
      bodyweight_kg: num("bodyweight_kg", 30, 250, 75),
      water_goal_ml: Math.round(num("water_goal_ml", 500, 10000, 3000)),
      glass_ml: Math.round(num("glass_ml", 50, 2000, 250)),
    })
    .eq("id", user.id);
  refresh();
  redirect("/");
}

/** Kies je schema (geldt voor nieuwe trainingen; lopende en oude trainingen houden hun schema). */
export async function setProgram(formData: FormData) {
  const program = String(formData.get("program") ?? "");
  if (!(program in PROGRAMS)) throw new Error("Onbekend schema");
  const { supabase, user } = await requireUser();
  await supabase.from("profiles").update({ program }).eq("id", user.id);
  refresh();
}

export async function signOut() {
  const { supabase } = await requireUser();
  await supabase.auth.signOut();
  redirect("/login");
}

// ---------- Reacties en comments ----------

export async function toggleReaction(workoutId: string, emoji: string) {
  if (!(REACTIONS as readonly string[]).includes(emoji)) throw new Error("Onbekende reactie");
  const { supabase, user } = await requireUser();
  const { data: existing } = await supabase
    .from("workout_reactions")
    .select("emoji")
    .eq("workout_id", workoutId)
    .eq("user_id", user.id)
    .eq("emoji", emoji)
    .maybeSingle();
  if (existing) {
    await supabase.from("workout_reactions").delete().eq("workout_id", workoutId).eq("user_id", user.id).eq("emoji", emoji);
  } else {
    await supabase.from("workout_reactions").insert({ workout_id: workoutId, emoji });
  }
  refresh();
}

export async function addComment(workoutId: string, formData: FormData) {
  const body = String(formData.get("body") ?? "").trim().slice(0, 500);
  if (!body) return;
  const { supabase } = await requireUser();
  await supabase.from("workout_comments").insert({ workout_id: workoutId, body });
  refresh();
}

export async function deleteComment(id: string) {
  const { supabase, user } = await requireUser();
  await supabase.from("workout_comments").delete().eq("id", id).eq("user_id", user.id);
  refresh();
}

// ---------- Lichaamsgewicht ----------

async function syncBodyweight(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"], userId: string) {
  const { data } = await supabase.from("body_weights").select("weight_kg").eq("user_id", userId).order("day", { ascending: false }).limit(1);
  const latest = data?.[0]?.weight_kg;
  if (latest) await supabase.from("profiles").update({ bodyweight_kg: Number(latest) }).eq("id", userId);
}

export async function logWeight(formData: FormData) {
  const kg = Number(String(formData.get("kg") ?? "").replace(",", "."));
  if (!Number.isFinite(kg) || kg < 30 || kg > 250) return;
  const today = dayKey();
  const raw = String(formData.get("day") ?? today);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(raw) && raw <= today ? raw : today;
  const { supabase, user } = await requireUser();
  await supabase.from("body_weights").upsert({ user_id: user.id, day, weight_kg: Math.round(kg * 10) / 10 }, { onConflict: "user_id,day" });
  await syncBodyweight(supabase, user.id);
  refresh();
}

export async function deleteWeight(day: string) {
  const { supabase, user } = await requireUser();
  await supabase.from("body_weights").delete().eq("user_id", user.id).eq("day", day);
  await syncBodyweight(supabase, user.id);
  refresh();
}

/**
 * Lichte "is er iets veranderd?"-check voor de homepage terwijl iemand traint.
 * Geeft alleen een paar getallen terug (geen rijen), zodat het verversen elke minuut
 * bijna geen dataverkeer kost. De pagina zelf wordt pas opnieuw geladen als dit verandert.
 */
export async function crewPulse(): Promise<string> {
  const { supabase } = await requireUser();
  const since = new Date(Date.now() - 36 * 3600 * 1000).toISOString();
  const week = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const [w, s, r, c] = await Promise.all([
    supabase.from("workouts").select("id, completed_at").gte("started_at", since),
    supabase.from("sets").select("id", { count: "exact", head: true }).gte("created_at", since),
    supabase.from("workout_reactions").select("workout_id", { count: "exact", head: true }).gte("created_at", week),
    supabase.from("workout_comments").select("id", { count: "exact", head: true }).gte("created_at", week),
  ]);
  const workouts = (w.data ?? []).map((x) => `${x.id.slice(0, 8)}${x.completed_at ? "d" : "o"}`).sort().join(",");
  return [workouts, s.count ?? 0, r.count ?? 0, c.count ?? 0].join("|");
}
