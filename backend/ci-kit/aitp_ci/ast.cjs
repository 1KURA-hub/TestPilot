// Only an inline, awaited interaction in the matched test or method is eligible.
const fs = require('node:fs');
const ts = require(require.resolve('typescript', {paths:[process.cwd()]}));
const crypto = require('node:crypto');
const {source, file, title, line, op, owner} = JSON.parse(fs.readFileSync(0, 'utf8'));
const parse = text => {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  if (tree.parseDiagnostics.length) throw Error('syntax');
  return tree;
};
const tree = parse(source);
const candidates = [];
// Pinned local receivers only. Never reconstruct or widen the containing scope.
const scoped = new Map([
  ['tests/e2e/src/components/composer.modal.ts:ComposerModal.submit', 'this.dialog'],
  ['tests/e2e/src/pages/profile.page.ts:ProfilePage.follow', 'profile'],
  ['tests/e2e/src/pages/notifications.page.ts:NotificationsPage.markRead', 'item'],
]).get(file+':'+owner);
const method = node => ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
  ? node.expression.name.text : '';
const lineOf = n => tree.getLineAndCharacterOfPosition(n.getStart(tree)).line + 1;
function inspect(n) {
  let body, receiver;
  if (!owner && ts.isCallExpression(n) && n.expression.getText(tree)==='test' &&
      n.arguments.length>=2 && ts.isStringLiteral(n.arguments[0]) && n.arguments[0].text===title) {
    body=n.arguments.at(-1).body;
    receiver='page';
  } else if (owner && ts.isMethodDeclaration(n) && ts.isClassDeclaration(n.parent) &&
      ts.isIdentifier(n.name) && n.parent.name?.text+'.'+n.name.text===owner) {
    body=n.body;
    receiver=scoped || 'this.page';
  }
  if (body) {
    for (const statement of body.statements || []) {
      if (!ts.isExpressionStatement(statement) || !ts.isAwaitExpression(statement.expression)) continue;
      const action=statement.expression.expression;
      if (!['click','check','press','fill','hover','selectOption','waitFor'].includes(method(action))) continue;
      const locator=action.expression.expression;
      if (!['locator','getByRole','getByText','getByLabel','getByTestId','getByPlaceholder'].includes(method(locator))
          || locator.expression.expression.getText(tree)!==receiver || lineOf(action)!==line
          || !locator.arguments.length || !ts.isStringLiteral(locator.arguments[0])) continue;
      // No factories, computed properties, spreads, callbacks or side effects.
      if (locator.arguments.length>2 || locator.questionDotToken || action.questionDotToken) continue;
      const opts=locator.arguments[1];
      const followPattern = scoped==='profile' && opts?.getText(tree)===String.raw`{ name: /^关注(?:\s|$)/ }`;
      if(opts && !followPattern && !(ts.isObjectLiteralExpression(opts) && opts.properties.every(p=>
          ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) &&
          (ts.isStringLiteral(p.initializer) || [ts.SyntaxKind.TrueKeyword,ts.SyntaxKind.FalseKeyword].includes(p.initializer.kind))))) continue;
      candidates.push({statement, locator, receiver});
    }
  }
  ts.forEachChild(n,inspect);
}
inspect(tree);
if(candidates.length!==1) throw Error('ambiguous target');
const {statement,locator,receiver}=candidates[0];
const old=locator.getText(tree);
const fingerprint=crypto.createHash('sha256').update(old).digest('hex');
if (!op) {
  process.stdout.write(JSON.stringify({old,fingerprint})); process.exit(0);
}
if(scoped && (op.within || op.strategy!=='button')) throw Error('preserve local scope');
if(op.fingerprint!==fingerprint || op.line!==line || op.file!==file) throw Error('stale location');
const q=JSON.stringify;
let start=locator.getStart(tree), end=locator.end;
let replacement;
if(op.op==='wait_for_visible') {
  start=end=statement.getStart(tree);
  replacement='await '+old+".waitFor({state:'visible',timeout:1500}); ";
} else {
  const v=q(op.value);
  const suffix={
    button:"getByRole('button',{name:"+v+",exact:true})",
    label:"getByLabel("+v+",{exact:true})", text:"getByText("+v+",{exact:true})",
    testid:"getByTestId("+v+")", placeholder:"getByPlaceholder("+v+",{exact:true})"
  }[op.strategy];
  if(!suffix) throw Error('strategy');
  const parent=op.within?receiver+".getByRole('region',{name:"+q(op.within)+",exact:true})":receiver;
  replacement=parent+'.'+suffix;
}
const updated=source.slice(0,start)+replacement+source.slice(end);
const assertions = root => {
  const list=[];
  function walk(n){
    if(ts.isCallExpression(n) && /\bexpect\b/.test(n.expression.getText(root)) && method(n).startsWith('to'))
      list.push(n.getText(root));
    ts.forEachChild(n,walk);
  }
  walk(root); return list;
};
if(q(assertions(tree))!==q(assertions(parse(updated)))) throw Error('assertions');
process.stdout.write(JSON.stringify({updated}));
