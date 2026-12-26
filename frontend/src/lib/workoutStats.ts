/** Minutes in a workout length such as "1H 16M", "12M 30S", "45 min" or "45". */
export function parseDurationMinutes(duration: string | null | undefined): number {
  const text = String(duration ?? "").toLowerCase();
  const part = (unit: string) => Number(text.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${unit}`))?.[1] ?? 0);
  const minutes = part("h") * 60 + part("m") + part("s") / 60;
  return Math.round(minutes || (/^\s*\d+(\.\d+)?\s*$/.test(text) ? Number(text) : 0));
}

/** Kilograms in a volume such as "5,000KG" or "750 kg". */
export function parseVolumeKg(volume: string | number | null | undefined): number {
  return Number(String(volume ?? "").replace(/,/g, "").match(/\d+(\.\d+)?/)?.[0] ?? 0);
}
