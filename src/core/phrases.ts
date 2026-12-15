/** Dates, times and durations as he says them. Made by code, so they are always the real ones. */

const SMALL_NUMBERS = ["zero", "one", "two", "three", "four", "five", "six"];

export function etaPhrase(days: number): string {
  if (days <= 1) return "a day";
  if (days === 7) return "a week";
  if (days === 14) return "two weeks";
  return `${SMALL_NUMBERS[days] ?? String(days)} days`;
}

/** "Thursday, December 17", in the visitor's zone. */
export function dayPhrase(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone }).format(new Date(iso));
}

/** "Thursday, December 17 at 2:00 PM", in the visitor's zone. */
export function whenPhrase(iso: string, timeZone: string): string {
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).format(new Date(iso));
  return `${dayPhrase(iso, timeZone)} at ${time.replace(/\s+/g, " ")}`;
}
