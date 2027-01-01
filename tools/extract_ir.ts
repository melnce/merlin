/** Read Aegis card modules (MIT, see NOTICE) without running them, and write their effect data as JSON.
 *  usage: node tools/extract_ir.ts <aegis checkout> <out.json>
 *  Printed card text is left out on purpose: it belongs to Bandai. */
import ts from 'typescript'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [root, out] = process.argv.slice(2)
const dir = join(root, 'apps/api/src/cards')
const TEXT = new Set(['effectTextPart', 'description', 'raw', 'costTextEmphasis', 'optionalTextEmphasis', 'printedOnly', 'printedOnlyClauses', 'residual', 'coverage', 'effectKey', 'text', 'prompt', 'labels', 'printedClause'])
const SHARED = JSON.parse(readFileSync(join(root, 'packages/shared/src/effects/effects.json'), 'utf8')) as Record<string, unknown>
const strip = (v: unknown): unknown => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !TEXT.has(k)).map(([k, x]) => [k, strip(x)])) : v
const shared = (no: string) => { if (!(no in SHARED)) throw new Error('not in the shared data'); return strip(SHARED[no]) }
const cards: Record<string, unknown> = {}, failed: Record<string, string> = {}

function evaluate(file: string): unknown {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const consts = new Map<string, ts.Expression>(), helpers = new Map<string, ts.FunctionDeclaration>()
  let found: ts.Expression | undefined
  for (const s of src.statements) {
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) consts.set(d.name.text, d.initializer)
    if (ts.isFunctionDeclaration(s) && s.name) helpers.set(s.name.text, s)
    if (ts.isExpressionStatement(s) && ts.isCallExpression(s.expression)) {
      const c = s.expression
      if (!ts.isIdentifier(c.expression) || c.expression.text !== 'registerIrCard') throw new Error('calls ' + c.expression.getText())
      if (c.arguments.length > 2) throw new Error('extra arguments')
      found = c.arguments[1]
    }
  }
  type Env = Map<string, unknown>
  /** A helper function of the card file, as long as it only returns a value. */
  const func = (e: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration, env: Env) => (...args: unknown[]): unknown => {
    const in1: Env = new Map(env)
    e.parameters.forEach((p, i) => bind(p.name, args[i] === undefined && p.initializer ? val(p.initializer, in1) : args[i], in1))
    if (!e.body) throw new Error('function without a body')
    if (!ts.isBlock(e.body)) return val(e.body, in1)
    for (const s of e.body.statements) {
      if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) bind(d.name, val(d.initializer!, in1), in1)
      else if (ts.isReturnStatement(s) && s.expression) return val(s.expression, in1)
      else throw new Error('statement ' + ts.SyntaxKind[s.kind])
    }
    throw new Error('function without a value')
  }
  const bind = (n: ts.BindingName, v: unknown, env: Env) => {
    if (ts.isIdentifier(n)) { env.set(n.text, v); return }
    n.elements.forEach((b, i) => {
      if (!ts.isBindingElement(b) || b.dotDotDotToken) throw new Error('pattern')
      const x = (v as Record<string, unknown>)[ts.isArrayBindingPattern(n) ? i : (b.propertyName ?? b.name).getText()]
      bind(b.name, x === undefined && b.initializer ? val(b.initializer, env) : x, env)
    })
  }
  const LISTS = new Set(['map', 'flatMap', 'filter', 'concat', 'slice'])
  const val = (e: ts.Expression, env: Env = new Map()): unknown => {
    const v = (x: ts.Expression) => val(x, env)
    if (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) return v(e.expression)
    if (ts.isStringLiteralLike(e)) return e.text
    if (ts.isNumericLiteral(e)) return Number(e.text)
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken) return -(v(e.operand) as number)
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) return !v(e.operand)
    if (e.kind === ts.SyntaxKind.TrueKeyword) return true
    if (e.kind === ts.SyntaxKind.FalseKeyword) return false
    if (e.kind === ts.SyntaxKind.NullKeyword) return null
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return func(e, env)
    if (ts.isConditionalExpression(e)) return v(v(e.condition) ? e.whenTrue : e.whenFalse)
    if (ts.isTemplateExpression(e)) return e.head.text + e.templateSpans.map(t => String(v(t.expression)) + t.literal.text).join('')
    if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind, a = v(e.left)
      if (k === ts.SyntaxKind.AmpersandAmpersandToken) return a && v(e.right)
      if (k === ts.SyntaxKind.BarBarToken) return a || v(e.right)
      if (k === ts.SyntaxKind.QuestionQuestionToken) return a ?? v(e.right)
      if (k === ts.SyntaxKind.EqualsEqualsEqualsToken) return a === v(e.right)
      if (k === ts.SyntaxKind.ExclamationEqualsEqualsToken) return a !== v(e.right)
      throw new Error('operator ' + e.operatorToken.getText())
    }
    if (ts.isElementAccessExpression(e) && e.expression.getText() === 'compiledEffects') return shared(String(v(e.argumentExpression)))
    if (ts.isCallExpression(e)) {
      const f = e.expression, args = () => e.arguments.map(v)
      if (f.getText() === 'getCompiledCard') return shared(String(v(e.arguments[0])))
      if (f.getText() === 'structuredClone') return v(e.arguments[0])
      if (ts.isPropertyAccessExpression(f) && LISTS.has(f.name.text)) { const l = v(f.expression); if (Array.isArray(l)) return (l as any)[f.name.text](...args()) }
      if (ts.isIdentifier(f)) { const g = v(f); if (typeof g === 'function') return g(...args()) }
      throw new Error('call ' + e.getText().slice(0, 40))
    }
    if (ts.isIdentifier(e)) {
      if (env.has(e.text)) return env.get(e.text)
      if (e.text === 'undefined') return undefined
      const x = consts.get(e.text), h = helpers.get(e.text)
      if (h) return func(h, new Map())
      if (!x) throw new Error('unknown name ' + e.text)
      return val(x)
    }
    if (ts.isPropertyAccessExpression(e)) { const o = v(e.expression) as Record<string, unknown>; if (!(e.name.text in o)) throw new Error('no ' + e.getText()); return o[e.name.text] }
    if (ts.isElementAccessExpression(e)) { const o = v(e.expression) as Record<string, unknown>, k = String(v(e.argumentExpression)); if (!(k in o)) throw new Error('no ' + e.getText()); return o[k] }
    if (ts.isArrayLiteralExpression(e)) return e.elements.flatMap(x => ts.isSpreadElement(x) ? v(x.expression) as unknown[] : [v(x)])
    if (ts.isObjectLiteralExpression(e)) {
      const o: Record<string, unknown> = {}
      for (const p of e.properties) {
        if (ts.isSpreadAssignment(p)) Object.assign(o, v(p.expression))
        else if (ts.isShorthandPropertyAssignment(p)) { if (!TEXT.has(p.name.text)) o[p.name.text] = v(p.name) }
        else if (ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name)) { if (!TEXT.has((p.name as ts.Identifier).text)) o[(p.name as ts.Identifier).text] = v(p.initializer) }
        else throw new Error('property ' + p.getText().slice(0, 40))
      }
      return o
    }
    throw new Error(ts.SyntaxKind[e.kind] + ' ' + e.getText().slice(0, 60))
  }
  if (!found) throw new Error('no card data')
  return val(found)
}
for (const set of readdirSync(dir)) {
  if (!/^[A-Z]+\d*$/.test(set)) continue
  for (const f of readdirSync(join(dir, set))) {
    const m = /^([A-Z]+\d*-\d+)\.ts$/.exec(f)
    if (!m) continue
    try { cards[m[1]] = evaluate(join(dir, set, f)) } catch (e) { failed[m[1]] = (e as Error).message }
  }
}
/** Quoted rules text inside the data is blanked, not removed, so that the engine still sees a field it can't handle. */
const blank = (v: unknown, k = ''): unknown => Array.isArray(v) ? v.map(x => blank(x, k)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, blank(x, n)]))
  : typeof v === 'string' && (k === 'effectText' || (k === 'tokens' && /[\[.]/.test(v) && v.length > 28)) ? '(text)' : v
for (const k in cards) cards[k] = blank(cards[k])
/** Mistakes found by comparing the data with the printed cards (tools/fixes.json). A fix that no longer applies is an error. */
const FIXES = JSON.parse(readFileSync(new URL('./fixes.json', import.meta.url), 'utf8')) as Record<string, Record<string, unknown>>
for (const [no, { replace, ...add }] of Object.entries(FIXES)) {
  const c = cards[no] as Record<string, unknown>
  if (!c) throw new Error('fix for an unknown card ' + no)
  for (const k in add) { if (c[k]) throw new Error(no + ' now has its own ' + k); c[k] = add[k] }
  if (replace) cards[no] = JSON.parse((replace as string[][]).reduce((t, [from, to]) => { if (!t.includes(from)) throw new Error('nothing to fix in ' + no); return t.replaceAll(from, to) }, JSON.stringify(c)))
}
const nos = Object.keys(cards).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
writeFileSync(out, '{\n' + nos.map(n => JSON.stringify(n) + ':' + JSON.stringify(cards[n])).join(',\n') + '\n}\n')
console.log(nos.length, 'cards;', Object.keys(failed).length, 'not plain data')
const why: Record<string, number> = {}
for (const r of Object.values(failed)) why[r.slice(0, 40)] = (why[r.slice(0, 40)] ?? 0) + 1
console.log(Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 15))
