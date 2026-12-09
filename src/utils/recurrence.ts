// Quy tắc lặp lại và cách tính ngày/giờ kế tiếp.
// FILE NÀY GIỐNG HỆT Ở API VÀ UI (todoapp-api/src/utils/recurrence.ts và todoapp-ui/src/utils/recurrence-core.ts):
// sửa một nơi thì sửa cả hai. Ngày là chuỗi "YYYY-MM-DD", giờ là "HH:mm" (giờ địa phương, coi như giờ treo);
// mọi phép tính dùng UTC nên không lệch múi giờ hay giờ mùa hè.

export type Recurrence = {
  text: string; // cách hiển thị, ví dụ "every monday"
  freq: "hour" | "day" | "week" | "month" | "year";
  interval: number; // mỗi N đơn vị
  weekdays?: number[]; // chỉ với freq "week": 0 = Chủ nhật ... 6 = thứ Bảy
  monthDay?: number; // chỉ với freq "month": 1..31, -1 = ngày cuối tháng
  fromCompletion: boolean; // "every!": tính từ lúc hoàn thành thay vì từ hạn cũ
};

export type DueParts = { date: string; time: string | null };

const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

const toMs = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => fromMs(toMs(iso) + n * DAY_MS);
const diffDays = (a: string, b: string) =>
  Math.round((toMs(a) - toMs(b)) / DAY_MS);
const weekday = (iso: string) => new Date(toMs(iso)).getUTCDay();
const weekStart = (iso: string) => addDays(iso, -((weekday(iso) + 6) % 7)); // thứ Hai đầu tuần
const daysInMonth = (year: number, month0: number) =>
  new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();

const clockMinutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};
const dateTimeMs = (date: string, time: string) =>
  toMs(date) + clockMinutes(time) * MIN_MS;
const splitMs = (ms: number): { date: string; time: string } => {
  const iso = new Date(ms).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
};

// Ngày xuất hiện ĐẦU TIÊN LỚN HƠN `ref`, theo chuỗi ngày tính từ `anchor` (không dùng cho freq "hour")
function firstAfter(rule: Recurrence, anchor: string, ref: string): string {
  const { freq, interval } = rule;
  if (freq === "hour") return addDays(ref, 1);

  // Mỗi N ngày, hoặc mỗi N tuần (không chọn thứ cụ thể)
  if (freq === "day" || (freq === "week" && !rule.weekdays)) {
    const step = freq === "day" ? interval : interval * 7;
    const k = Math.max(0, Math.floor(diffDays(ref, anchor) / step) + 1);
    return addDays(anchor, k * step);
  }

  // Theo thứ trong tuần (every monday, every weekday...); "every 2 weeks" thì chỉ tuần đúng nhịp mới tính
  if (freq === "week") {
    const days = new Set(rule.weekdays);
    const anchorWeek = weekStart(anchor);
    for (let i = 1; i <= 7 * interval + 7; i++) {
      const d = addDays(ref, i);
      if (!days.has(weekday(d))) continue;
      const weeks = diffDays(weekStart(d), anchorWeek) / 7;
      if (weeks >= 0 && weeks % interval === 0) return d;
    }
    return addDays(ref, 7);
  }

  const [ay, am, ad] = anchor.split("-").map(Number);

  // Theo tháng: ngày cố định trong tháng (tháng ngắn thì lấy ngày cuối tháng)
  if (freq === "month") {
    const wanted = rule.monthDay ?? ad;
    for (let k = 0; k < 1200; k++) {
      const total = am - 1 + k * interval;
      const y = ay + Math.floor(total / 12);
      const m = total % 12;
      const dim = daysInMonth(y, m);
      const day = wanted === -1 ? dim : Math.min(wanted, dim);
      const candidate = fromMs(Date.UTC(y, m, day));
      if (candidate > ref) return candidate;
    }
    return addDays(ref, 31);
  }

  // Theo năm
  for (let k = 0; k < 200; k++) {
    const y = ay + k * interval;
    const candidate = fromMs(
      Date.UTC(y, am - 1, Math.min(ad, daysInMonth(y, am - 1))),
    );
    if (candidate > ref) return candidate;
  }
  return addDays(ref, 366);
}

// Hạn kế tiếp (chỉ ngày) khi hoàn thành một task lặp lại theo ngày trở lên
export function nextOccurrence(
  rule: Recurrence,
  due: string | null,
  today: string,
): string {
  if (rule.fromCompletion || !due) return firstAfter(rule, today, today);
  const ref = due > today ? due : today;
  return firstAfter(rule, due, ref);
}

// Ngày đầu tiên (kể cả hôm nay) khớp quy tắc
export function firstOccurrence(rule: Recurrence, today: string): string {
  return firstAfter(rule, today, addDays(today, -1));
}

// Hạn kế tiếp gồm cả giờ. Lặp lại theo giờ: cộng N giờ vào hạn cũ cho tới khi vượt qua thời điểm hiện tại;
// các kiểu khác: tính ngày như trên và giữ nguyên giờ.
export function nextDue(
  rule: Recurrence,
  due: DueParts | null,
  now: { date: string; time: string },
): DueParts {
  if (rule.freq === "hour") {
    const step = rule.interval * 60 * MIN_MS;
    const nowMs = dateTimeMs(now.date, now.time);
    if (rule.fromCompletion || !due) return splitMs(nowMs + step);
    const dueMs = dateTimeMs(due.date, due.time ?? now.time);
    const k = Math.floor((Math.max(dueMs, nowMs) - dueMs) / step) + 1;
    return splitMs(dueMs + k * step);
  }
  return {
    date: nextOccurrence(rule, due?.date ?? null, now.date),
    time: due?.time ?? null,
  };
}

// Hạn đầu tiên khi vừa đặt lặp lại cho task chưa có ngày (theo giờ thì bắt đầu từ bây giờ)
export function firstDue(
  rule: Recurrence,
  now: { date: string; time: string },
): DueParts {
  if (rule.freq === "hour") return { date: now.date, time: now.time };
  return { date: firstOccurrence(rule, now.date), time: null };
}
