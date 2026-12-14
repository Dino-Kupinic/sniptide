const MAX_LINES = 20
const LINE_HEIGHT = 22

const CHROME = 44 + 32 + 2
const TAB_ROW = 44

export function embedHeight(lines: number, files: number) {
  const shown = Math.min(Math.max(lines, 1), MAX_LINES)
  return CHROME + (files > 1 ? TAB_ROW : 0) + shown * LINE_HEIGHT
}

export function embedCode(url: string, title: string, lines: number, files: number) {
  const attribute = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")
  return `<iframe src="${attribute(`${url}/embed`)}" title="${attribute(title)}" width="100%" height="${embedHeight(lines, files)}" style="border:0;border-radius:6px" loading="lazy" allow="clipboard-write"></iframe>`
}
