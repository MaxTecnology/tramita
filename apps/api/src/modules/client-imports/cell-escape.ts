// A cell starting with one of these is a formula (or turns into one) when the office opens or edits
// the file: written with a leading apostrophe it stays text
const FORMULA_START = ['=', '+', '-', '@', '\t', '\r']

export function safeCellText(value: string): string {
  return FORMULA_START.some((c) => value.startsWith(c)) ? `'${value}` : value
}

// The way back, when the errors file is uploaded again
export function unescapeCellText(value: string): string {
  return value.startsWith("'") && FORMULA_START.some((c) => value[1] === c) ? value.slice(1) : value
}
