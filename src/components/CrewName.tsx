import { themeFor } from "@/lib/themes";

/** Naam van een crewlid, met 👑 (meeste progressie deze maand) of 🏳️‍🌈 (onderaan). */
export async function CrewName({ userId, name, className = "" }: { userId: string; name: string; className?: string }) {
  const theme = await themeFor(userId);
  if (theme === "koning") {
    return (
      <span className={`whitespace-nowrap font-bold ${className}`}>
        <span aria-label="Koning: meeste progressie">👑 </span>
        <span className="koning-name">{name}</span>
      </span>
    );
  }
  if (theme === "zilver" || theme === "brons") {
    return (
      <span className={`whitespace-nowrap font-bold ${className}`}>
        <span aria-label={theme === "zilver" ? "Tweede plek" : "Derde plek"}>{theme === "zilver" ? "🥈 " : "🥉 "}</span>
        <span className={`${theme}-name`}>{name}</span>
      </span>
    );
  }
  if (theme === "pride") {
    return (
      <span className={`whitespace-nowrap font-bold ${className}`}>
        <span aria-hidden>🏳️‍🌈 </span>
        <span className="pride-name">{name}</span>
      </span>
    );
  }
  return <span className={className}>{name}</span>;
}
