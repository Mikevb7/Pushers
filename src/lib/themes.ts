// Thema's per maand: wie de meeste progressie heeft (zelfde % als de crew-ranglijst) wordt
// 👑 Koning met een goud thema; wie onderaan staat krijgt het roze 🏳️‍🌈 pride-thema.
// Het wisselt vanzelf mee met de ranglijst.
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { loadProfiles, loadSets, loadWorkouts } from "@/lib/data";
import { overallProgress, rankCrew } from "@/lib/stats";
import { dayKey } from "@/lib/dates";

export type Theme = "koning" | "zilver" | "brons" | "pride" | null;
export interface Titles {
  koning: string | null;
  zilver: string | null;
  brons: string | null;
  pride: string | null;
}

export const NO_TITLES: Titles = { koning: null, zilver: null, brons: null, pride: null };

type Supa = Awaited<ReturnType<typeof createClient>>;

/** Rangschikking op dezelfde maand-progressie als de crew-pagina. Minstens 3 mensen met data. */
export async function computeTitles(supabase: Supa): Promise<Titles> {
  const [profiles, sets, workouts] = await Promise.all([loadProfiles(supabase), loadSets(supabase), loadWorkouts(supabase, undefined, 400)]);
  if (!profiles.length) throw new Error("Geen crew geladen");
  const today = dayKey();
  // Zelfde volgorde als de crew-ranglijst. Wie geen % heeft (niet getraind) staat onderaan,
  // en wie het langst niet geweest is helemaal onderaan.
  const ranked = rankCrew(
    profiles.map((p) => ({
      id: p.id,
      pct: overallProgress(sets.filter((s) => s.user_id === p.id), "maand", p.bodyweight_kg ?? 75, today),
      lastGym:
        workouts
          .filter((w) => w.user_id === p.id && w.completed_at && w.day_type !== "cardio")
          .map((w) => dayKey(w.started_at))
          .sort()
          .at(-1) ?? null,
    })),
  );
  if (ranked.length < 3 || ranked[0].pct === null) return NO_TITLES;
  const last = ranked.length - 1;
  // Goud, zilver en brons alleen voor wie echt een % heeft; nooit dezelfde als de laatste plek.
  const podium = (i: number) => (i < last && ranked[i]?.pct !== null && ranked[i]?.pct !== undefined ? ranked[i].id : null);
  return { koning: podium(0), zilver: podium(1), brons: podium(2), pride: ranked[last].id };
}

/** Eén keer per request, en hooguit elk half uur opnieuw berekend (scheelt dataverkeer). */
export const getTitles = cache(async (): Promise<Titles> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return NO_TITLES;
  try {
    return await unstable_cache(() => computeTitles(supabase), ["crew-titles-v3"], { revalidate: 1800, tags: ["crew-titles"] })();
  } catch {
    return NO_TITLES;
  }
});

export function themeOf(titles: Titles, userId: string | null | undefined): Theme {
  if (!userId) return null;
  if (titles.koning === userId) return "koning";
  if (titles.zilver === userId) return "zilver";
  if (titles.brons === userId) return "brons";
  if (titles.pride === userId) return "pride";
  return null;
}

export async function themeFor(userId: string | null | undefined): Promise<Theme> {
  return themeOf(await getTitles(), userId);
}
