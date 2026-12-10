// Thema's per maand: wie de meeste progressie heeft (zelfde % als de crew-ranglijst) wordt
// 👑 Koning met een goud thema; wie onderaan staat krijgt het roze 🏳️‍🌈 pride-thema.
// Het wisselt vanzelf mee met de ranglijst.
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { loadProfiles, loadSets } from "@/lib/data";
import { overallProgress } from "@/lib/stats";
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
  const [profiles, sets] = await Promise.all([loadProfiles(supabase), loadSets(supabase)]);
  if (!profiles.length) throw new Error("Geen crew geladen");
  const today = dayKey();
  const ranked = profiles
    .map((p) => ({ id: p.id, pct: overallProgress(sets.filter((s) => s.user_id === p.id), "maand", p.bodyweight_kg ?? 75, today) }))
    .filter((r): r is { id: string; pct: number } => r.pct !== null)
    .sort((a, b) => b.pct - a.pct);
  if (ranked.length < 3 || ranked[0].pct === ranked.at(-1)!.pct) return NO_TITLES;
  const last = ranked.length - 1;
  return {
    koning: ranked[0].id,
    zilver: ranked[1]?.id ?? null,
    // Brons en pride nooit dezelfde: bij 3 mensen gaat de laatste plek voor.
    brons: last > 2 ? ranked[2].id : null,
    pride: ranked[last].id,
  };
}

/** Eén keer per request, en hooguit elk half uur opnieuw berekend (scheelt dataverkeer). */
export const getTitles = cache(async (): Promise<Titles> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return NO_TITLES;
  try {
    return await unstable_cache(() => computeTitles(supabase), ["crew-titles-v2"], { revalidate: 1800, tags: ["crew-titles"] })();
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
