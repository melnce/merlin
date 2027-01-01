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
  const consts = new Map<string, ts.Expression>()
  let found: ts.Expression | undefined
  for (const s of src.statements) {
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) consts.set(d.name.text, d.initializer)
    if (ts.isExpressionStatement(s) && ts.isCallExpression(s.expression)) {
      const c = s.expression
      if (!ts.isIdentifier(c.expression) || c.expression.text !== 'registerIrCard') throw new Error('calls ' + c.expression.getText())
      if (c.arguments.length > 2) throw new Error('extra arguments')
      found = c.arguments[1]
    }
  }
  const val = (e: ts.Expression): unknown => {
    if (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) return val(e.expression)
    if (ts.isStringLiteralLike(e)) return e.text
    if (ts.isNumericLiteral(e)) return Number(e.text)
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken) return -(val(e.operand) as number)
    if (e.kind === ts.SyntaxKind.TrueKeyword) return true
    if (e.kind === ts.SyntaxKind.FalseKeyword) return false
    if (e.kind === ts.SyntaxKind.NullKeyword) return null
    if (ts.isElementAccessExpression(e) && e.expression.getText() === 'compiledEffects') return shared(String(val(e.argumentExpression)))
    if (ts.isCallExpression(e) && e.expression.getText() === 'getCompiledCard') return shared(String(val(e.arguments[0])))
    if (ts.isCallExpression(e) && e.expression.getText() === 'structuredClone') return val(e.arguments[0])
    if (ts.isIdentifier(e)) { const x = consts.get(e.text); if (!x) throw new Error('unknown name ' + e.text); return val(x) }
    if (ts.isPropertyAccessExpression(e)) { const o = val(e.expression) as Record<string, unknown>; if (!(e.name.text in o)) throw new Error('no ' + e.getText()); return o[e.name.text] }
    if (ts.isElementAccessExpression(e)) { const o = val(e.expression) as Record<string, unknown>, k = String(val(e.argumentExpression)); if (!(k in o)) throw new Error('no ' + e.getText()); return o[k] }
    if (ts.isArrayLiteralExpression(e)) return e.elements.flatMap(x => ts.isSpreadElement(x) ? val(x.expression) as unknown[] : [val(x)])
    if (ts.isObjectLiteralExpression(e)) {
      const o: Record<string, unknown> = {}
      for (const p of e.properties) {
        if (ts.isSpreadAssignment(p)) Object.assign(o, val(p.expression))
        else if (ts.isShorthandPropertyAssignment(p)) { if (!TEXT.has(p.name.text)) o[p.name.text] = val(p.name) }
        else if (ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name)) { if (!TEXT.has((p.name as ts.Identifier).text)) o[(p.name as ts.Identifier).text] = val(p.initializer) }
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
const nos = Object.keys(cards).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
writeFileSync(out, '{\n' + nos.map(n => JSON.stringify(n) + ':' + JSON.stringify(cards[n])).join(',\n') + '\n}\n')
console.log(nos.length, 'cards;', Object.keys(failed).length, 'not plain data')
const why: Record<string, number> = {}
for (const r of Object.values(failed)) why[r.slice(0, 40)] = (why[r.slice(0, 40)] ?? 0) + 1
console.log(Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 15))
