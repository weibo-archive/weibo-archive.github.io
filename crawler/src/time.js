const OFFSET = 8 * 3600 * 1000;

/** 2027-01-01T09:12:03+08:00, whatever the machine's own time zone is. */
export function beijing(date) {
  return new Date(date.getTime() + OFFSET).toISOString().slice(0, 19) + '+08:00';
}

/** The day before a day like 2027-01-01. */
export const dayBefore = (day) => new Date(Date.parse(day) - 24 * 3600 * 1000).toISOString().slice(0, 10);

export const dayOf = (iso) => iso.slice(0, 10);
export const runOf = (iso) => iso.slice(11, 13) + iso.slice(14, 16);
