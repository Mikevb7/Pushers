// Thema's die je verdient: wie de afgelopen maand de meeste progressie heeft (zelfde % als de
// crew-ranglijst), wordt 👑 Koning met een goud thema. Wie de minste heeft, wordt 🐌 Slak.
// Het wisselt vanzelf mee met de ranglijst.
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { loadProfiles, loadSets } from "@/lib/data";
import { overallProgress } from "@/lib/stats";
import { dayKey } from "@/lib/dates";

export type Theme = "koning" | "slak" | null;
export interface Titles {
  koning: string | null;
  slak: string | null;
}

export const NO_TITLES: Titles = { koning: null, slak: null };

type Supa = Awaited<ReturnType<typeof createClient>>;

/** Rangschikking op dezelfde maand-progressie als de crew-pagina. Minstens 3 mensen met data. */
export async function computeTitles(supabase: Supa): Promise<Titles> {
  const [profiles, sets] = await Promise.all([loadProfiles(supabase), loadSets(supabase)]);
  if (!profiles.length) throw new Error("Geen crew geladen");
  const today = dayKey();
  const ranked = profiles
    .map((p) => ({ id: p.id, pct: overallProgress(sets.filter((s) => s.user_id === p.id), "maand", p.bodyweight_kg ?? 75, today) }))
    .filter((r): r is { id: string; pct: number } => r.pct !== null)
    .sort((a, b) => b.pct - a.pct);
  if (ranked.length < 3 || ranked[0].pct === ranked.at(-1)!.pct) return NO_TITLES;
  return { koning: ranked[0].id, slak: ranked.at(-1)!.id };
}

/** Eén keer per request, en hooguit elk half uur opnieuw berekend (scheelt dataverkeer). */
export const getTitles = cache(async (): Promise<Titles> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return NO_TITLES;
  try {
    return await unstable_cache(() => computeTitles(supabase), ["crew-titles-v1"], { revalidate: 1800, tags: ["crew-titles"] })();
  } catch {
    return NO_TITLES;
  }
});

export function themeOf(titles: Titles, userId: string | null | undefined): Theme {
  if (!userId) return null;
  if (titles.koning === userId) return "koning";
  if (titles.slak === userId) return "slak";
  return null;
}

export async function themeFor(userId: string | null | undefined): Promise<Theme> {
  return themeOf(await getTitles(), userId);
}
