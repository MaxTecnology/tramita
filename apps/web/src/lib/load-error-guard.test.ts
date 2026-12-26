import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

// A failed request leaves `data` undefined; a screen that only looks at `data` then says "nothing here".
// Every query must look at its error (`isLoadingError`, `isError` or `error`), or say why it does not
// need to, in a comment on the line above: `// load-error: <reason>`.
const SRC = join(process.cwd(), 'src')
const ERROR_FIELDS = new Set(['isLoadingError', 'isError', 'error'])
const QUERY_HOOKS = ['useQuery', 'useInfiniteQuery']

const parse = (file: string, text: string) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const isHookCall = (node: ts.Node | undefined, hooks: ReadonlySet<string>): node is ts.CallExpression =>
  !!node && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && hooks.has(node.expression.text)

// Hooks of the project that hand the query to the caller, whole (`return useQuery(…)`, `return query`)
// or in a `query` field: whoever calls them answers for the error
function handingHooks(texts: string[]): { whole: string[]; inField: string[] } {
  const whole: string[] = []
  const inField: string[] = []
  const queries = new Set(QUERY_HOOKS)
  for (const text of texts) {
    const visit = (node: ts.Node): void => {
      if (ts.isFunctionDeclaration(node) && node.name && /^use[A-Z]/.test(node.name.text) && node.body) {
        const named = new Set<string>()
        for (const s of node.body.statements) {
          if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && isHookCall(d.initializer, queries)) named.add(d.name.text)
          if (!ts.isReturnStatement(s) || !s.expression) continue
          if (isHookCall(s.expression, queries) || (ts.isIdentifier(s.expression) && named.has(s.expression.text))) whole.push(node.name.text)
          if (ts.isObjectLiteralExpression(s.expression) && s.expression.properties.some((p) => p.name?.getText() === 'query')) inField.push(node.name.text)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(parse('x.tsx', text))
  }
  return { whole, inField }
}

function unguardedQueries(file: string, text: string, handing: { whole: string[]; inField: string[] } = { whole: [], inField: [] }): string[] {
  const source = parse(file, text)
  const hooks = new Set([...QUERY_HOOKS, ...handing.whole, ...handing.inField])
  const inField = new Set(handing.inField)
  const lines = text.split('\n')
  const found: string[] = []

  function readsErrorOf(name: string): boolean {
    let read = false
    const look = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name && ERROR_FIELDS.has(node.name.text)) read = true
      // Handed over whole (`<LoadError query={list} />`, `firstFailed(list, other)`): whoever gets it decides
      if (ts.isIdentifier(node) && node.text === name && (ts.isJsxExpression(node.parent) || (ts.isCallExpression(node.parent) && node.parent.expression !== node) || ts.isArrayLiteralExpression(node.parent)
        || ts.isReturnStatement(node.parent) || ts.isShorthandPropertyAssignment(node.parent) || (ts.isPropertyAssignment(node.parent) && node.parent.initializer === node))) read = true
      ts.forEachChild(node, look)
    }
    look(source)
    return read
  }

  function visit(node: ts.Node): void {
    if (isHookCall(node, hooks)) {
      const errorFields = ts.isIdentifier(node.expression) && inField.has(node.expression.text) ? new Set(['query']) : ERROR_FIELDS
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line
      const declaration = node.parent
      const returned = ts.isReturnStatement(declaration) || ts.isArrowFunction(declaration)
      const excused = /\/\/ load-error: \S/.test(lines[line - 1] ?? '')
      let handled = returned
      if (ts.isVariableDeclaration(declaration)) {
        const { name } = declaration
        if (ts.isIdentifier(name)) handled = readsErrorOf(name.text)
        else if (ts.isObjectBindingPattern(name)) {
          handled = name.elements.some((e) => errorFields.has((e.propertyName ?? e.name).getText(source)))
        }
      }
      if (!handled && !excused) found.push(`${file}:${line + 1}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return sources(path)
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : []
  })
}

describe('failed requests never look like empty lists', () => {
  it('spots a query whose error nobody reads', () => {
    const text = `const { data = [] } = useQuery({ queryKey: ['a'] })\nconst b = useQuery({})\nconst c = useQuery({})\nconst { data, isLoadingError } = useQuery({})\nc.isLoadingError`
    expect(unguardedQueries('x.tsx', text)).toEqual(['x.tsx:1', 'x.tsx:2'])
  })

  it('takes a written reason, not an empty one', () => {
    expect(unguardedQueries('x.tsx', `// load-error: decorative badge\nconst { data } = useQuery({})`)).toEqual([])
    expect(unguardedQueries('x.tsx', `// load-error:\nconst { data } = useQuery({})`)).toEqual(['x.tsx:2'])
  })

  it('follows a query that a hook hands to its caller', () => {
    const handing = handingHooks([
      'export function useA() { return useQuery({}) }',
      'export function useB() { const query = useQuery({})\nreturn { board: query.data, query } }',
      'export function useC() { const q = useQuery({})\nreturn q.data }',
    ])
    expect(handing).toEqual({ whole: ['useA'], inField: ['useB'] })
    const text = 'const { data } = useA()\nconst { board } = useB()\nconst { query } = useB()\nconst { isLoadingError } = useA()'
    expect(unguardedQueries('x.tsx', text, handing)).toEqual(['x.tsx:1', 'x.tsx:2'])
  })

  it('every query in the app handles its error', () => {
    const files = sources(SRC).map((f) => ({ name: relative(SRC, f), text: readFileSync(f, 'utf8') }))
    const handing = handingHooks(files.map((f) => f.text))
    const unguarded = files.flatMap((f) => unguardedQueries(f.name, f.text, handing))
    expect(unguarded).toEqual([])
  })
})
