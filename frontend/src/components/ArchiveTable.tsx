import type { DashboardArchive, MonthlySportKm } from "../api/types";
import { distanceNumber } from "../lib/format";
import { currentUnit } from "../lib/units";

const INITIALS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const monthName = new Intl.DateTimeFormat(undefined, { month: "long" });
const NAMES = INITIALS.map((_, m) => monthName.format(new Date(2024, m, 1)));

const SPORTS = [
  { key: "other", label: "Other", color: "var(--mark-other)" },
  { key: "cycling", label: "Cycling", color: "var(--mark-ride)" },
  { key: "running", label: "Running", color: "var(--mark-run)" },
] as const;

interface ArchiveTableProps {
  archive: DashboardArchive;
  year: number;
  onYear: (year: number) => void;
}

/** One row a year, one bar a month, every bar on the same scale. */
export function ArchiveTable({ archive, year, onYear }: ArchiveTableProps) {
  const first = archive.first_year ?? archive.year_from;
  const byYear = new Map<number, MonthlySportKm[]>();
  for (const row of archive.monthly_by_sport) {
    if (row.year < first) continue;
    byYear.set(row.year, [...(byYear.get(row.year) ?? []), row]);
  }
  const total = (m: MonthlySportKm) => m.running + m.cycling + m.other;
  const show = (km: number) => `${distanceNumber(km * 1000, 0)} ${currentUnit()}`;
  const max = Math.max(1, ...archive.monthly_by_sport.map(total));
  const used = SPORTS.filter((s) => archive.monthly_by_sport.some((m) => m[s.key] > 0));

  return (
    <>
      {used.length > 1 ? (
        <div className="legend" style={{ marginBottom: 16 }}>
          {[...used].reverse().map((s) => (
            <span key={s.key}>
              <i style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      ) : null}
      <table className="years">
        <caption className="sr-only">Distance by month and year</caption>
        <colgroup>
          <col className="year-col" />
          {NAMES.map((name) => (
            <col key={name} />
          ))}
          <col className="total-col" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Year</span>
            </th>
            {NAMES.map((name, m) => (
              <th scope="col" key={name} abbr={name}>
                {INITIALS[m]}
              </th>
            ))}
            <th scope="col" style={{ textAlign: "right" }}>
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {[...byYear.entries()].reverse().map(([y, months]) => (
            <tr key={y} data-on={y === year}>
              <th scope="row">
                <button type="button" onClick={() => onYear(y)} aria-label={`Show ${y} on the track`}>
                  {y}
                </button>
              </th>
              {months.map((m, i) => (
                <td key={m.label}>
                  <div className="month-cell">
                    {used.map((s) =>
                      m[s.key] > 0 ? (
                        <i
                          key={s.key}
                          style={{
                            height: `${Math.max(1.5, (m[s.key] / max) * 92)}%`,
                            background: s.color,
                          }}
                        />
                      ) : null,
                    )}
                    <span className="sr-only">{show(total(m))}</span>
                    {total(m) > 0 ? (
                      <em aria-hidden="true">
                        {NAMES[i]} {y}: {show(total(m))}
                      </em>
                    ) : null}
                  </div>
                </td>
              ))}
              <td>
                {distanceNumber(months.reduce((s, m) => s + total(m), 0) * 1000, 0)}
                <span className="soft hide-s"> {currentUnit()}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
