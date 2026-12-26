/** The date where the user is, as YYYY-MM-DD. toISOString() gives the UTC date, which is
 *  still yesterday in India until 5:30 in the morning. */
export function localDateKey(date: Date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}
