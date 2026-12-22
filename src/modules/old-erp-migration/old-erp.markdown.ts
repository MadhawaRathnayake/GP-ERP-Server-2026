type Cell = string | number | null | undefined

export const table = (headings: string[], rows: Cell[][]) =>
  [headings, headings.map(() => "---"), ...rows]
    .map((row) => `| ${row.map((cell) => String(cell ?? "").replaceAll("|", "\\|").replace(/\s*\n\s*/g, " ")).join(" | ")} |`)
    .join("\n")

/** The day in Sri Lanka, where the old ERP was used. */
export const day = (date: Date | null | undefined) =>
  date ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(date) : "never"
