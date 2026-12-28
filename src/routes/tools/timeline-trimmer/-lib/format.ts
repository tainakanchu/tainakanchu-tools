export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export const formatCount = (count: number): string =>
  count.toLocaleString('ja-JP')

export const formatMeters = (meters: number): string =>
  meters < 1000 ? `${meters} m` : `${meters / 1000} km`
