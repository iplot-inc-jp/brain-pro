/** 日本の休み（土日・祝日・年末年始）。日付は、タスクの日付と同じく「その日の UTC 0 時」で受け取る。 */

const DAY_MS = 24 * 60 * 60 * 1000;
const at = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day));
const key = (day: Date) => day.toISOString().slice(0, 10);

/** その月の n 回目の月曜日 */
const monday = (year: number, month: number, nth: number) => {
  const first = at(year, month, 1).getUTCDay();
  return at(year, month, 1 + ((8 - first) % 7) + (nth - 1) * 7);
};
/** 春分・秋分の日（2099 年まで合う近似式） */
const equinox = (year: number, base: number) =>
  Math.floor(base + 0.242194 * (year - 1980)) - Math.floor((year - 1980) / 4);

const byYear = new Map<number, Map<string, string>>();

function holidaysOf(year: number): Map<string, string> {
  const known = byYear.get(year);
  if (known) return known;
  const holidays = new Map<string, string>(
    (
      [
        [at(year, 1, 1), '元日'],
        [monday(year, 1, 2), '成人の日'],
        [at(year, 2, 11), '建国記念の日'],
        [at(year, 2, 23), '天皇誕生日'],
        [at(year, 3, equinox(year, 20.8431)), '春分の日'],
        [at(year, 4, 29), '昭和の日'],
        [at(year, 5, 3), '憲法記念日'],
        [at(year, 5, 4), 'みどりの日'],
        [at(year, 5, 5), 'こどもの日'],
        [monday(year, 7, 3), '海の日'],
        [at(year, 8, 11), '山の日'],
        [monday(year, 9, 3), '敬老の日'],
        [at(year, 9, equinox(year, 23.2488)), '秋分の日'],
        [monday(year, 10, 2), 'スポーツの日'],
        [at(year, 11, 3), '文化の日'],
        [at(year, 11, 23), '勤労感謝の日'],
      ] as const
    ).map(([day, name]) => [key(day), name]),
  );
  const extra: Array<[string, string]> = [];
  for (const day of Array.from(holidays.keys())) {
    const time = new Date(day).getTime();
    // 日曜の祝日は、次の祝日でない日に振り替える
    if (new Date(time).getUTCDay() === 0) {
      let next = time + DAY_MS;
      while (holidays.has(key(new Date(next)))) next += DAY_MS;
      extra.push([key(new Date(next)), '振替休日']);
    }
    // 祝日に挟まれた日も休み
    const between = key(new Date(time + DAY_MS));
    if (!holidays.has(between) && holidays.has(key(new Date(time + 2 * DAY_MS)))) extra.push([between, '国民の休日']);
  }
  for (const [day, name] of extra) holidays.set(day, name);
  byYear.set(year, holidays);
  return holidays;
}

function holidayName(day: Date): string | null {
  const monthDay = key(day).slice(5);
  if (monthDay >= '12-29' || monthDay <= '01-03') return '年末年始';
  return holidaysOf(day.getUTCFullYear()).get(key(day)) ?? null;
}

/** 休みの名前。平日なら null。 */
export function dayOffName(day: Date): string | null {
  const name = holidayName(day);
  if (name) return name;
  if (day.getUTCDay() === 6) return '土曜日';
  return day.getUTCDay() === 0 ? '日曜日' : null;
}

/** 期間の中の、土日ではない休み。続くものは「2026-12-29〜2027-01-03 年末年始」のようにまとめる。 */
export function daysOffBetween(from: Date, to: Date): string[] {
  const spans: Array<{ name: string; start: string; end: string; next: number }> = [];
  for (let time = from.getTime(); time <= to.getTime(); time += DAY_MS) {
    const day = new Date(time);
    const name = holidayName(day);
    if (!name) continue;
    const last = spans[spans.length - 1];
    if (last && last.name === name && last.next === time) {
      last.end = key(day);
      last.next = time + DAY_MS;
    } else spans.push({ name, start: key(day), end: key(day), next: time + DAY_MS });
  }
  return spans.map(({ name, start, end }) => `${start === end ? start : `${start}〜${end}`} ${name}`);
}
