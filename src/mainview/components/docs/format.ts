export function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}/${d.getDate()}`;
}

export function withinDays(iso: string, days: number): boolean {
  const t = Date.parse(iso);
  return Number.isFinite(t) && Date.now() - t < days * 24 * 60 * 60 * 1000;
}

export function formatSize(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}
