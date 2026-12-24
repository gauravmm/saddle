#!/usr/bin/env node
// Estimate the share of UI implementation present on just one mobile platform.
// Count payload at source positions, not guard syntax, formatting or lines.
'use strict';
const ts = require('typescript');
const path = require('node:path');
const { readdirSync } = require('node:fs');

const ROOT = path.resolve(__dirname, '../../apps/saddle/src');
const MAX_PERCENT = 2;
const platforms = ['android', 'ios'];

// Match specific declarations, never whole mixed-platform screens.
const accepted = require('./ui-divergence-exceptions.json');

function measure(file, checker) {
  const source = path.relative(ROOT, file.fileName).split(path.sep).join('/');
  const excluded = accepted[source];
  const uses = new Map();
  // Follow file-private helpers from their references. Moving an exclusive
  // block into a named function must not make its body look shared.
  const helpers = new Map();
  for (const statement of file.statements) {
    if (statement.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    const declarations = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations
      : [statement];
    for (const decl of declarations) {
      if (!decl.name || !ts.isIdentifier(decl.name)) continue;
      if (ts.isFunctionDeclaration(decl) || (decl.initializer && ts.isFunctionLike(decl.initializer))) {
        const symbol = checker.getSymbolAtLocation(decl.name);
        if (symbol) helpers.set(symbol, decl);
      }
    }
  }
  const deferred = new Set(helpers.values());
  for (const [index, os] of platforms.entries()) {
    if (
      file.fileName.endsWith('.' + platforms[1 - index] + '.tsx') ||
      file.fileName.endsWith('.' + platforms[1 - index] + '.ts')
    )
      continue;
    const reached = new Set();
    const mark = pos => uses.set(pos, uses.has(pos) && uses.get(pos) !== os ? 'both' : os);
    // Unknown conditions keep both paths. Resolve simple local const aliases,
    // including named React Native imports, without executing project code.
    function platform(node) {
      if (!ts.isIdentifier(node)) return false;
      const decl = checker.getSymbolAtLocation(node)?.declarations?.[0];
      return decl && ts.isImportSpecifier(decl)
        ? (decl.propertyName ?? decl.name).text === 'Platform'
        : node.text === 'Platform';
    }
    function selected(node) {
      if (
        !ts.isCallExpression(node) ||
        !ts.isPropertyAccessExpression(node.expression) ||
        !platform(node.expression.expression) ||
        node.expression.name.text !== 'select' ||
        !node.arguments.length ||
        !ts.isObjectLiteralExpression(node.arguments[0])
      )
        return null;
      const options = node.arguments[0].properties;
      for (const key of [os, 'native', 'default']) {
        const entry = options.find(p => p.name?.text === key);
        if (entry) return entry.initializer ?? entry;
      }
      return undefined;
    }
    function value(node, depth = 0) {
      if (!node || depth > 12) return undefined;
      const read = child => value(child, depth + 1);
      if (ts.isParenthesizedExpression(node)) return read(node.expression);
      if (ts.isStringLiteral(node)) return node.text;
      if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
      if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
      const choice = selected(node);
      if (choice !== null) return read(choice);
      if (
        ts.isElementAccessExpression(node) &&
        platform(node.expression) &&
        read(node.argumentExpression) === 'OS'
      )
        return os;
      if (ts.isPropertyAccessExpression(node) && platform(node.expression) && node.name.text === 'OS')
        return os;
      if (ts.isIdentifier(node)) {
        const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
        if (decl && ts.isVariableDeclaration(decl) && ts.isVarConst(decl)) return read(decl.initializer);
      }
      if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
        const result = read(node.operand);
        if (result !== undefined) return !result;
      }
      if (!ts.isBinaryExpression(node)) return undefined;
      const left = read(node.left),
        right = read(node.right);
      switch (node.operatorToken.kind) {
        case ts.SyntaxKind.EqualsEqualsEqualsToken:
          return left !== undefined && right !== undefined ? left === right : undefined;
        case ts.SyntaxKind.ExclamationEqualsEqualsToken:
          return left !== undefined && right !== undefined ? left !== right : undefined;
        case ts.SyntaxKind.AmpersandAmpersandToken:
          return left === false || right === false ? false : left === true ? right : undefined;
        case ts.SyntaxKind.BarBarToken:
          return left === true || right === true ? true : left === false ? right : undefined;
      }
    }

    function visit(node) {
      if (!node || ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isInterfaceDeclaration(node))
        return;
      if (
        excluded &&
        (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) &&
        excluded.declarations.includes(node.name?.text)
      )
        return;
      if (
        ts.isJsxSelfClosingElement(node) &&
        excluded?.jsx?.includes(node.tagName.text)
      )
        return;
      if (deferred.has(node) && !reached.has(node)) return;
      if (ts.isIdentifier(node) && helpers.size) {
        const helper = helpers.get(checker.getSymbolAtLocation(node));
        if (helper && !reached.has(helper)) {
          reached.add(helper);
          visit(helper);
        }
      }
      if (ts.isBlock(node) || ts.isSourceFile(node)) {
        for (const statement of node.statements) if (visit(statement)) return true;
        return;
      }
      if (ts.isSwitchStatement(node) && value(node.expression) === os) {
        const cases = node.caseBlock.clauses;
        let start = cases.findIndex(c => value(c.expression) === os);
        if (start < 0) start = cases.findIndex(ts.isDefaultClause);
        if (start < 0) return;
        for (const clause of cases.slice(start)) {
          for (const stmt of clause.statements) {
            if (ts.isBreakStatement(stmt)) return;
            if (visit(stmt)) return true;
          }
        }
        return;
      }
      if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) {
        const yes = node.thenStatement ?? node.whenTrue,
          no = node.elseStatement ?? node.whenFalse;
        const condition = value(node.expression ?? node.condition);
        if (typeof condition === 'boolean') return visit(condition ? yes : no);
        visit(node.expression ?? node.condition);
        const a = visit(yes),
          b = visit(no);
        return a && b;
      }
      if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind;
        if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
          // Flatten equal operators. A runtime predicate is shared even
          // when it occurs before the platform test in a guard.
          const operands = [];
          function collect(part) {
            if (ts.isParenthesizedExpression(part)) collect(part.expression);
            else if (ts.isBinaryExpression(part) && part.operatorToken.kind === op) {
              collect(part.left);
              collect(part.right);
            } else operands.push(part);
          }
          collect(node);
          const payload = operands.pop();
          let reachable = true;
          for (const operand of operands) {
            const guard = value(operand);
            if (typeof guard !== 'boolean') visit(operand);
            else if (guard !== (op === ts.SyntaxKind.AmpersandAmpersandToken)) reachable = false;
          }
          if (reachable) visit(payload);
          return;
        }
      }
      const choice = selected(node);
      if (choice !== null) {
        visit(choice);
        return;
      }
      if (
        ts.isStringLiteralLike(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)
      ) {
        // Count each utility separately even when bundled into one className.
        if (!/(?:^|[\s:])(ios|android):/.test(node.text)) {
          mark(node.pos);
          return;
        }
        for (const word of node.text.matchAll(/\S+/g)) {
          const variant = word[0].match(/(?:^|:)(ios|android):/);
          if (!variant || variant[1] === os) mark(node.pos + word.index);
        }
      } else if (
        ts.isIdentifier(node) ||
        ts.isNumericLiteral(node) ||
        (ts.isJsxText(node) && node.text.trim())
      ) {
        mark(node.pos);
      }
      ts.forEachChild(node, child => {
        visit(child);
      });
      return ts.isReturnStatement(node) || ts.isThrowStatement(node);
    }
    visit(file);
  }
  return { total: uses.size, exclusive: [...uses.values()].filter(target => target !== 'both').length };
}

function exceedsCap(exclusive, total) {
  return !total || exclusive * 100 > total * MAX_PERCENT;
}

function report() {
  const files = readdirSync(ROOT, { recursive: true }).filter(
    p =>
      /\.tsx?$/.test(p) && !/\.d\.ts$/.test(p) && !/^(stories|licenses|locales)\//.test(p) && p !== 'i18n.ts',
  );
  const program = ts.createProgram(
    files.map(p => path.join(ROOT, p)),
    { noLib: true, noResolve: true, jsx: ts.JsxEmit.Preserve },
  );
  const checker = program.getTypeChecker();

  const rows = program.getSourceFiles().map(file => ({
    file: path.relative(ROOT, file.fileName),
    ...measure(file, checker),
  }));
  const total = rows.reduce((n, row) => n + row.total, 0);
  const exclusive = rows.reduce((n, row) => n + row.exclusive, 0);
  const label = 'Platform-specific TypeScript';
  console.log(`${label}: ${exclusive}/${total} (${((100 * exclusive) / total).toFixed(3)}%)`);
  console.table(rows.sort((a, b) => b.exclusive - a.exclusive).slice(0, 10));
  if (exceedsCap(exclusive, total)) {
    console.error(`${label} exceeds its divergence budget. Review platform-only code before pushing.`);
    process.exitCode = 1;
  }
}

if (require.main === module) report();
module.exports = { measure, exceedsCap };
