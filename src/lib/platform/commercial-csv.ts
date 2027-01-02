export type CsvCell = string | number | null | undefined;

export function commercialCsv(rows: readonly (readonly CsvCell[])[]): string {
  return rows.map(row => row.map(value => {
    let cell = value == null ? "" : String(value);
    if (typeof value === "string" && (/^[\s\uFEFF]*[=+\-@]/u.test(cell) || /^[\t\r\n]/u.test(cell))) {
      cell = "'" + cell;
    }
    return '"' + cell.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n") + "\r\n";
}

export function downloadCommercialCsv(filename: string, rows: readonly (readonly CsvCell[])[]) {
  downloadCommercialCsvFile(filename, new Blob([commercialCsv(rows)], { type: "text/csv;charset=utf-8" }));
}

export const downloadCommercialCsvFile = downloadCommercialFile;

export function downloadCommercialFile(filename: string, contents: Blob) {
  const url = URL.createObjectURL(contents);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
