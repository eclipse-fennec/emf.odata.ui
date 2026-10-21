/**
 * Results as CSV, the way a German Excel opens them without a wizard:
 * semicolon-separated, UTF-8 with a byte order mark.
 */
import type { Column, Row } from './columns'

const SEPARATOR = ';'

/** RFC 4180 quoting: a field with separator, quote or line break is quoted, quotes doubled. */
function field(value: string): string {
  return /[;"\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export function toCsv(columns: Column[], rows: readonly Row[]): string {
  const lines = [columns.map((c) => field(c.key)).join(SEPARATOR)]
  for (const row of rows) lines.push(columns.map((c) => field(c.value(row))).join(SEPARATOR))
  return lines.join('\r\n') + '\r\n'
}

/** Hands the text to the browser as a file — works the same in every host. */
export function download(fileName: string, text: string): void {
  const blob = new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  // The click has started the download; the URL is no longer needed.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
