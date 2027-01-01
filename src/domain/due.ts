// Works out when a schedule entry runs, from its cron string ("minute hour day month weekday").
// Only plain numbers and * are understood, which is all SCHEDULE uses. Anything else is an error,
// so a new kind of entry can't be silently skipped. Uses the process's time zone (bot.ts sets TZ).
const FIELD = /^(?:\*|\d{1,2})$/;

// The moment this entry is set for on now's date, or null if it doesn't run that day
export function slotTime(cron: string, now: number): number | null {
  const fields = cron.split(" ");
  const [minute, hour, day, month, weekday] = fields;
  if (fields.length !== 5 || !fields.every(f => FIELD.test(f)) || minute === "*" || hour === "*")
    throw new Error(`Unsupported schedule entry "${cron}"`);
  const d = new Date(now);
  const runsOn = (field: string | undefined, value: number) => field === "*" || Number(field) === value;
  if (!runsOn(day, d.getDate()) || !runsOn(month, d.getMonth() + 1) || !runsOn(weekday, d.getDay()))
    return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(hour), Number(minute)).getTime();
}

// The slot's time if it's due now: reached, and no more than its catch-up window ago
export function dueSlot(cron: string, now: number, catchUpMin: number): number | null {
  const at = slotTime(cron, now);
  return at !== null && now >= at && now < at + catchUpMin * 60_000 ? at : null;
}
