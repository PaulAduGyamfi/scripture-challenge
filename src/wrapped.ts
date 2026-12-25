import { plural } from "./format";
import { dayKey } from "./domain/calendar";
import { personality, previous, report, type Stats } from "./domain/wrapped";
import { load, type State } from "./state";

function calendar(month: string, p: Stats, opened: Set<string>) {
  const first = new Date(month + "-01T12:00:00");
  const cells = Array<string>(first.getDay()).fill("▫️");
  while (dayKey(first.getTime()).startsWith(month)) {
    const day = dayKey(first.getTime());
    cells.push(p.winDays.has(day) ? "🟨" : p.days.has(day) ? "🟩" : opened.has(day) ? "⬜" : "▫️");
    first.setDate(first.getDate() + 1);
  }
  const lines = ["📅 Sunday → Saturday"];
  while (cells.length) lines.push(cells.splice(0, 7).join(""));
  lines.push("🟨 Won · 🟩 Solved later · ⬜ No solve · ▫️ No record");
  return lines.join("\n");
}

const label = (period: string) =>
  period.length === 4
    ? period
    : new Date(period + "-01T12:00:00").toLocaleDateString("en-US", { month: "long", year: "numeric" });
const safeName = (name: string) =>
  Array.from(name.replace(/[\r\n*_~@]/g, " ").trim())
    .slice(0, 32)
    .join("") || "Player";
export interface Card {
  name: string;
  period: string;
  title: string;
  points: number;
  rank: string;
  wins: number;
  speed: string;
  extraWins: number;
  reference: string;
  note: string;
}
export interface Recap {
  text: string;
  card?: Card;
}

export function groupWrapped(s: State, month: string): string | null {
  const { rows, ranked, events, opened, partial, since } = report(s, month);
  if (!rows.length) return null;
  const champion = ranked[0];
  const quickest = rows.filter(p => p.seconds !== undefined).sort((a, b) => a.seconds! - b.seconds!)[0];
  const consistent = [...rows].sort((a, b) => b.best - a.best)[0];
  const prior = report(s, previous(month));
  const gain = (p: Stats) => p.points - (prior.rows.find(q => q.id === p.id)?.points ?? p.points);
  const improved = partial || prior.partial ? undefined : [...rows].sort((a, b) => gain(b) - gain(a))[0];
  return [
    `📖 *Bible Wrapped · ${label(month)}*`,
    partial && `Partial month · tracking since ${since}`,
    `👥 ${plural(rows.length, "player")} scored or solved a puzzle`,
    `📖 ${plural(opened.filter(e => e.game === "daily").length, "daily puzzle")} · ${plural(
      rows.reduce((n, p) => n + p.days.size, 0),
      "combined solve day"
    )}`,
    `🧩 ${plural(
      rows.reduce((n, p) => n + p.riddle, 0),
      "riddle"
    )} · 🎭 ${plural(
      rows.reduce((n, p) => n + p.emoji, 0),
      "Emoji win"
    )} · 🔄 ${plural(events.filter(e => e.id && e.game === "review").length, "review")} solved`,
    champion && `🏆 Champion · ${safeName(champion.name)} (${champion.points} pts)`,
    quickest && `⚡ Fastest daily win · ${safeName(quickest.name)} (${quickest.seconds}s)`,
    consistent &&
      consistent.best > 0 &&
      `🔥 Longest streak · ${safeName(consistent.name)} (${plural(consistent.best, "day")})`,
    improved &&
      gain(improved) > 0 &&
      `🌱 Most improved · ${safeName(improved.name)} (+${gain(improved)} pts)`,
    "Use *!wrapped* for your recap or *!wrapped card* for an image. Both appear in this group.",
    month.endsWith("-12") && `Get your season recap with *!wrapped ${month.slice(0, 4)}*.`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function personalWrapped(s: State, id: string, period: string): Recap {
  const annual = period.length === 4;
  const { rows, ranked, opened, partial, since, events } = report(s, period);
  const p = rows.find(row => row.id === id);
  if (!p)
    return {
      text: `No personal results recorded for ${label(period)}. Try !wrapped now or !wrapped followed by the season year.`,
    };
  const prev = annual ? undefined : report(s, previous(period));
  const prior = !partial && prev && !prev.partial ? prev.rows.find(row => row.id === id) : undefined;
  const title = personality(p, prior);
  const rank = p.points > 0 ? `#${ranked.indexOf(p) + 1} of ${ranked.length}` : "Unranked";
  const speed = p.seconds === undefined ? "—" : p.seconds + "s";
  const note = partial
    ? (annual ? "Season totals" : "Partial month") + (events.length ? ` · Details since ${since}` : "")
    : "";
  const card = {
    name: safeName(p.name),
    period: label(period),
    title,
    points: p.points,
    rank,
    wins: p.wins,
    speed,
    extraWins: p.riddle + p.emoji,
    reference: p.featured?.ref ?? "",
    note,
  };
  const lines = [
    `📖 *${card.name} · Bible Wrapped · ${card.period}*`,
    !annual && note,
    `⭐ ${plural(p.points, "point")} · ${rank}`,
    `🏆 ${plural(p.wins, "daily win")} · ⚡ Fastest win ${speed}`,
    `🧩 ${plural(p.riddle, "Riddle win")} · 🎭 ${plural(p.emoji, "Emoji win")}`,
    `🎖️ *${title}*`,
  ];
  if (events.some(e => e.id === id)) {
    if (annual && partial) lines.push(`\n*Details tracked since ${since}*`);
    lines.push(
      `📚 ${plural(p.days.size, "daily solve day")} · 🔥 Best streak ${plural(p.best, "day")}`,
      `🔄 ${plural(p.review, "Review win")} · 🕊️ ${plural(p.late, "late solve")}`
    );
    if (p.books.length)
      lines.push(
        "Top books · " +
          p.books
            .slice(0, 3)
            .map(([book, n]) => book + " × " + n)
            .join(", ")
      );
    if (p.featured)
      lines.push(
        `❤️ Featured verse · ${p.featured.ref}` +
          (p.featured.seconds !== undefined ? ` (won in ${p.featured.seconds}s)` : "")
      );
    if (!annual)
      lines.push(calendar(period, p, new Set(opened.filter(e => e.game === "daily").map(e => e.day))));
  }
  if (!annual && opened.length && !partial) {
    const wins = [
      ["daily", p.wins + p.late],
      ["riddle", p.riddle],
      ["emoji", p.emoji],
      ["review", p.review],
    ] as const;
    lines.push("📊 Daily solves and extra game wins");
    for (const [game, n] of wins) {
      const total = opened.filter(e => e.game === game).length;
      if (total)
        lines.push(
          `${game[0]!.toUpperCase() + game.slice(1)} · ${n}/${total} (${Math.round((n * 100) / total)}%)`
        );
    }
  }
  if (prior)
    lines.push(
      `Last month → this month · ${prior.points} → ${p.points} pts · ${prior.best} → ${p.best} streak days`
    );
  lines.push(
    p.best >= 7
      ? "🌱 Next goal · Solve a verse from a new book."
      : `🌱 Next goal · Solve on ${p.best + 2} consecutive days.`
  );
  return { text: lines.filter(Boolean).join("\n"), card };
}

export function wrappedPeriod(arg: string, now: number) {
  const month = dayKey(now).slice(0, 7);
  return arg === "now" ? month : /^\d{4}$/.test(arg) ? arg : previous(month);
}

export function personalRecap(id: string, arg: string) {
  return personalWrapped(load(), id, wrappedPeriod(arg, Date.now()));
}
export function groupRecap() {
  return groupWrapped(load(), wrappedPeriod("", Date.now()));
}
