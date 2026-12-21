// Executed inside the offline runner. TypeScript comes from the trusted toolchain.
const ts = require('typescript')
const fs = require('node:fs')
const path = require('node:path')
const { target, title, intent: i, symbols: s } = JSON.parse(fs.readFileSync(0, 'utf8'))
const check = ok => { if (!ok) throw Error('Unresolved Playwright binding') }
const f = ts.factory
const id = f.createIdentifier
const str = f.createStringLiteral
const prop = (obj, name) => f.createPropertyAccessExpression(obj, name)
const call = (obj, args) => f.createCallExpression(obj, undefined, args)
const wait = (obj, args) => f.createAwaitExpression(call(obj, args))
const expr = f.createExpressionStatement
const literal = v => typeof v === 'string' ? str(v) : v < 0
  ? f.createPrefixUnaryExpression(ts.SyntaxKind.MinusToken, f.createNumericLiteral(-v))
  : f.createNumericLiteral(v)
function name(key) {
  const value = s[key].name.split('.').at(-1)
  check(/^[A-Za-z][A-Za-z0-9_]*$/.test(value) && !['constructor','prototype','then','evaluate','evaluateHandle'].includes(value))
  return value
}
const dest = path.resolve('/work',target)
const local = key => path.resolve('/work',s[key].path)
const cfg = ts.readConfigFile('tsconfig.json', ts.sys.readFile)
check(!cfg.error)
const options = ts.parseJsonConfigFileContent(cfg.config, ts.sys, process.cwd())
check(!options.errors.length)
const original = ts.createSourceFile(local(i.regression), fs.readFileSync(local(i.regression), 'utf8'), ts.ScriptTarget.Latest, true)
const imports = original.statements.filter(n => ts.isImportDeclaration(n) &&
  n.importClause?.namedBindings?.elements?.some(e => (e.propertyName || e.name).text === name(i.entry)) &&
  ts.resolveModuleName(n.moduleSpecifier.text, original.fileName, options.options, ts.sys).resolvedModule?.resolvedFileName === local(i.entry))
check(imports.length === 1)
let mod = imports[0].moduleSpecifier.text
if (mod.startsWith('.')) {
  mod = path.relative(path.dirname(dest),local(i.entry)).replace(/\.ts$/, '')
  if (!mod.startsWith('.')) mod = './' + mod
}
check(ts.resolveModuleName(mod,dest,options.options,ts.sys).resolvedModule?.resolvedFileName === local(i.entry))
function use(source, from, to) {
  return f.createImportDeclaration(undefined, f.createImportClause(false,undefined,
    f.createNamedImports([f.createImportSpecifier(false,from === to ? undefined : id(from),id(to))])),str(source))
}
const bindings = [f.createBindingElement(undefined,id(name(i.fixture)),id('subject'))]
let receiver = id('subject')
if (i.field) receiver = prop(receiver,name(i.field))
const actions = [f.createVariableStatement(undefined,f.createVariableDeclarationList([
  f.createVariableDeclaration('actual',undefined,undefined,wait(prop(receiver,name(i.method)),i.arguments.map(literal)))
],ts.NodeFlags.Const))]
if (i.track) {
  bindings.push(f.createBindingElement(undefined,id(name(i.data_fixture)),id('data')))
  actions.push(expr(wait(prop(id('data'),name(i.track)),[id('actual')])))
}
function render(negative) {
  let expect = call(id('expect'),[id('actual'),str('AITP reviewed outcome')])
  if (negative) expect = prop(expect,'not')
  const callback = f.createArrowFunction([f.createModifier(ts.SyntaxKind.AsyncKeyword)],undefined,[
    f.createParameterDeclaration(undefined,undefined,f.createObjectBindingPattern(bindings))
  ],undefined,undefined,f.createBlock([...actions,expr(call(prop(expect,'toBe'),[literal(i.expected)]))],true))
  const file = f.createSourceFile([use(mod,name(i.entry),'test'),use('@playwright/test','expect','expect'),
    expr(call(id('test'),[str(title),callback]))],f.createToken(ts.SyntaxKind.EndOfFileToken),ts.NodeFlags.None)
  return ts.createPrinter().printFile(file)
}
const source = render(false)
const host = ts.createCompilerHost(options.options)
const read = host.readFile
host.readFile = file => path.resolve(file) === dest ? source : read(file)
const program = ts.createProgram([...options.fileNames,dest],options.options,host)
const checker = program.getTypeChecker()
const tree = program.getSourceFile(dest)
check(!program.getSyntacticDiagnostics(tree).length && !program.getSemanticDiagnostics(tree).length)
function declaration(symbol, key) {
  check(symbol?.declarations?.length === 1)
  const d = symbol.declarations[0]
  const file = d.getSourceFile()
  check(file.fileName === local(key) && file.getLineAndCharacterOfPosition(d.getStart()).line+1 === s[key].line)
  return d
}
function instance(type, key) {
  check(!type.isUnionOrIntersection() && ts.isClassDeclaration(declaration(type.symbol,key)))
}
const callback = tree.statements[2].expression.arguments[1]
const [page,data] = callback.parameters[0].name.elements
instance(checker.getTypeAtLocation(page.name),i.page)
const action = callback.body.statements[0].declarationList.declarations[0].initializer.expression
const actual = checker.getAwaitedType(checker.getTypeAtLocation(action))
check(actual.flags & (typeof i.expected === 'string' ? ts.TypeFlags.StringLike : ts.TypeFlags.NumberLike))
if (i.field) {
  const field = action.expression.expression
  const d = declaration(checker.getSymbolAtLocation(field.name),i.field)
  check(ts.isPropertyDeclaration(d) && d.initializer && ts.isNewExpression(d.initializer))
  instance(checker.getTypeAtLocation(d.initializer),i.component)
  instance(checker.getTypeAtLocation(field),i.component)
}
for (const [key,member] of [[i.method,action.expression],[i.track, i.track && callback.body.statements[1].expression.expression.expression]]) {
  if (!key) continue
  const d = declaration(checker.getSymbolAtLocation(member.name),key)
  check(ts.isMethodDeclaration(d) && d.body && !d.questionToken && !d.typeParameters &&
    d.parameters.every(p=>ts.isIdentifier(p.name) && !p.dotDotDotToken) &&
    d.parameters.length === (key === i.method ? i.arguments.length : 1) &&
    !d.modifiers?.some(m=>m.kind !== ts.SyntaxKind.AsyncKeyword && m.kind !== ts.SyntaxKind.PublicKeyword))
}
// A declared fixture type alone is insufficient. Require a direct, unique constructor.
const entry = program.getSourceFile(local(i.entry)).statements.flatMap(n =>
  ts.isVariableStatement(n) ? [...n.declarationList.declarations] : []).filter(d=>d.name.text===name(i.entry))
check(entry.length===1 && ts.isCallExpression(entry[0].initializer))
const extend = entry[0].initializer
const base = checker.getSymbolAtLocation(extend.expression.expression)?.declarations
check(base?.length === 1 && ts.isImportSpecifier(base[0]) &&
  (base[0].propertyName || base[0].name).text === 'test' &&
  base[0].parent.parent.parent.moduleSpecifier.text === '@playwright/test')
check(extend.expression.name?.text==='extend' && ts.isObjectLiteralExpression(extend.arguments[0]))
for (const [key,binding] of [[i.fixture,page],[i.data_fixture,data]]) {
  if (!key) continue
  const pairs = extend.arguments[0].properties.filter(p=>p.name?.text===name(key))
  check(pairs.length===1 && extend.arguments[0].properties.every(ts.isPropertyAssignment))
  const arrow = pairs[0].initializer
  check(local(key) === local(i.entry) && arrow.getSourceFile().getLineAndCharacterOfPosition(arrow.getStart()).line+1 === s[key].line)
  check(ts.isArrowFunction(arrow) && ts.isBlock(arrow.body) && arrow.parameters[1].name.text==='use')
  const [setup, cleanup] = arrow.body.statements
  let first = setup.expression
  let allocation
  if (ts.isVariableStatement(setup)) {
    check(arrow.body.statements.length === 2 && setup.declarationList.flags & ts.NodeFlags.Const &&
      setup.declarationList.declarations.length === 1 && ts.isTryStatement(cleanup) &&
      !cleanup.catchClause && cleanup.finallyBlock && cleanup.tryBlock.statements.length === 1)
    allocation = setup.declarationList.declarations[0]
    first = cleanup.tryBlock.statements[0].expression
  } else check(arrow.body.statements.length === 1 && key !== i.data_fixture)
  check(first && ts.isAwaitExpression(first) && ts.isCallExpression(first.expression) && first.expression.expression.text==='use')
  const argument = first.expression.arguments[0]
  if (allocation) check(ts.isIdentifier(argument) && checker.getSymbolAtLocation(argument).valueDeclaration === allocation)
  const value = allocation ? allocation.initializer : argument
  check(ts.isNewExpression(value) && ts.isIdentifier(value.expression) &&
    checker.getTypeAtLocation(value).symbol === checker.getTypeAtLocation(binding.name).symbol)
}
process.stdout.write(JSON.stringify({source,negative:render(true)}))
