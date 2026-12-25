import { DAY, dayKey } from "./calendar";

interface Event {
  day: string;
  game: "daily" | "late" | "partial" | "review" | "emoji" | "riddle";
  id?: string;
  points?: number;
  seconds?: number;
  ref?: string;
  book?: string;
  decoded?: boolean;
}
interface Season {
  name: string;
  season: number;
  points: number;
  wins: number;
  emojiWins: number;
  riddleWins: number;
  fastestMin: number | null;
}
interface Game {
  scores: Record<string, Season>;
  wrapped?: { since: string; events: Event[]; archive: (Season & { id: string })[] };
}

export function previous(month: string) {
  const d = new Date(month + "-01T12:00:00");
  d.setMonth(d.getMonth() - 1);
  return dayKey(d.getTime()).slice(0, 7);
}

function longest(days: Set<string>) {
  let last = 0,
    run = 0,
    best = 0;
  for (const date of [...days].sort()) {
    const time = Date.parse(date);
    run = time - last === DAY ? run + 1 : 1;
    best = Math.max(run, best);
    last = time;
  }
  return best;
}

function player(id: string, name: string, events: Event[], season?: Season) {
  const count = (game: Event["game"]) => events.filter(e => e.game === game).length;
  const solves = events.filter(e => e.game === "daily" || e.game === "late");
  const days = new Set(solves.map(e => e.day));
  const books = new Map<string, number>();
  for (const e of solves) if (e.book) books.set(e.book, (books.get(e.book) ?? 0) + 1);
  const fastest = solves.filter(e => e.seconds !== undefined).sort((a, b) => a.seconds! - b.seconds!)[0];
  return {
    id,
    name,
    days,
    winDays: new Set(solves.filter(e => e.game === "daily").map(e => e.day)),
    best: longest(days),
    points: season?.points ?? events.reduce((total, e) => total + (e.points ?? 0), 0),
    wins: season?.wins ?? count("daily"),
    emoji: season?.emojiWins ?? count("emoji"),
    riddle: season?.riddleWins ?? count("riddle"),
    seconds: season?.fastestMin != null ? Math.round(season.fastestMin * 60) : fastest?.seconds,
    review: count("review"),
    late: count("late"),
    decoded: events.filter(e => e.decoded).length,
    books: [...books].sort((a, b) => b[1] - a[1]),
    featured: fastest ?? solves[0],
  };
}
export type Stats = ReturnType<typeof player>;

export function report(s: Game, period: string) {
  const annual = period.length === 4;
  const events = s.wrapped?.events.filter(e => e.day.startsWith(period)) ?? [];
  const byId = new Map<string, Event[]>();
  for (const e of events) {
    if (!e.id) continue;
    const list = byId.get(e.id) ?? [];
    list.push(e);
    byId.set(e.id, list);
  }
  const seasons = new Map<string, Season>();
  if (annual) {
    for (const p of s.wrapped?.archive ?? []) if (p.season === Number(period)) seasons.set(p.id, p);
    for (const [id, p] of Object.entries(s.scores)) if (p.season === Number(period)) seasons.set(id, p);
  }
  const rows = [
    ...new Set([
      ...Object.keys(s.scores).filter(id => seasons.has(id) || byId.has(id)),
      ...seasons.keys(),
      ...byId.keys(),
    ]),
  ]
    .map(id => {
      const season = seasons.get(id);
      return player(id, season?.name ?? s.scores[id]?.name ?? "Player", byId.get(id) ?? [], season);
    })
    .sort((a, b) => b.points - a.points || b.wins - a.wins);
  const since = s.wrapped?.since;
  const partial = !since || since > (annual ? period + "-01-01" : period + "-01");
  const opened = events.filter(e => !e.id);
  return { rows, partial, since, events, opened, ranked: rows.filter(p => p.points > 0) };
}

export function personality(p: Stats, prior?: Stats) {
  if (p.wins && p.review && p.emoji && p.riddle) return "The All-Rounder";
  if (p.best >= 7) return "The Faithful One";
  if (prior && p.points >= prior.points + 10) return "The Rising Star";
  if (p.late > p.wins) return "The Quiet Achiever";
  if (p.review > Math.max(p.wins, p.riddle, p.emoji)) return "The Berean";
  if (p.riddle > p.wins && p.riddle >= p.emoji) return "The Mystery Solver";
  if (p.emoji > p.wins) return "The Storyteller";
  if (p.seconds !== undefined && p.seconds < 60) return "The Lightning Scholar";
  if (["Psalms", "Proverbs", "Ecclesiastes", "Job"].includes(p.books[0]?.[0] ?? ""))
    return "The Wisdom Seeker";
  if (p.decoded) return "The Scribe";
  return "The Explorer";
}
