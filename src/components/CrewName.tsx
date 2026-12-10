import { themeFor } from "@/lib/themes";

/** Naam van een crewlid, met 👑 (meeste progressie deze maand) of 🐌 (minste). */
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
  if (theme === "slak") {
    return (
      <span className={`whitespace-nowrap ${className}`}>
        <span aria-label="Slak: minste progressie">🐌 </span>
        <span className="slak-name">{name}</span>
      </span>
    );
  }
  return <span className={className}>{name}</span>;
}
