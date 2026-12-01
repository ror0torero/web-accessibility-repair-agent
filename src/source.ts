import { parse } from 'parse5';
import type { DefaultTreeAdapterTypes as HTML } from 'parse5';
import ts from 'typescript';
import { AppError } from './model.ts';
import type { Location } from './model.ts';

export interface Element {
  tag: string;
  attrs: Map<string, string>;
  text: string;
  location: Location;
  openingEnd: number;
  closingStart: number;
}

export interface Parsed {
  html: string;
  elements: Element[];
  supported: boolean;
  syntaxOK: boolean;
  tsx: boolean;
}

const htmlAttr = new Map([['htmlFor', 'for'], ['className', 'class'], ['tabIndex', 'tabindex'],
  ['defaultValue', 'value'], ['defaultChecked', 'checked'], ['readOnly', 'readonly']]);
const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const escapeMarkup = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function htmlText(node: HTML.ChildNode): string {
  if (node.nodeName === '#text') return (node as HTML.TextNode).value;
  return 'childNodes' in node ? node.childNodes.map(htmlText).join('') : '';
}

export function parseSource(source: string, file: string): Parsed {
  const location = (start: number, end: number): Location => ({
    file, start, end, line: source.slice(0, start).split('\n').length
  });
  const elements: Element[] = [];
  if (file.endsWith('.html')) {
    const errors: string[] = [];
    const doc = parse(source, { sourceCodeLocationInfo: true, onParseError: error => errors.push(error.code) });
    function visit(node: HTML.Node) {
      if ('tagName' in node && node.sourceCodeLocation?.startTag) {
        const loc = node.sourceCodeLocation;
        elements.push({
          tag: node.tagName, attrs: new Map(node.attrs.map(a => [a.name, a.value])),
          text: htmlText(node), location: location(loc.startOffset, loc.endOffset),
          openingEnd: loc.startTag!.endOffset, closingStart: loc.endTag?.startOffset ?? loc.endOffset
        });
      }
      if ('childNodes' in node) node.childNodes.forEach(visit);
    }
    visit(doc);
    return { html: source, elements, supported: true, syntaxOK: errors.every(code => code === 'missing-doctype'), tsx: false };
  }

  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const transpiled = ts.transpileModule(source, {
    fileName: file, reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.Preserve, isolatedModules: true }
  });
  const syntaxOK = !(transpiled.diagnostics ?? []).some(d => d.category === ts.DiagnosticCategory.Error);
  let supported = syntaxOK;
  const prefixes = ['aria-', 'data-'];
  const attrs = new Set(['id', 'class', 'for', 'title', 'type', 'role', 'tabindex', 'lang', 'dir', 'disabled',
    'href', 'src', 'alt', 'name', 'value', 'open', 'hidden', 'required', 'placeholder', 'checked', 'readonly']);

  function project(node: ts.Node): { html: string; text: string } {
    if (ts.isParenthesizedExpression(node)) return project(node.expression);
    if (ts.isJsxText(node)) {
      const text = node.getText(ast).replace(/\s+/g, ' ');
      return { html: escapeMarkup(text), text };
    }
    if (ts.isJsxExpression(node) && (!node.expression || ts.isStringLiteral(node.expression))) {
      const text = node.expression?.text ?? '';
      return { html: escapeMarkup(text), text };
    }
    if (ts.isJsxFragment(node)) {
      const children = node.children.map(project);
      return { html: children.map(c => c.html).join(''), text: children.map(c => c.text).join('') };
    }
    if (!ts.isJsxElement(node) && !ts.isJsxSelfClosingElement(node)) {
      supported = false;
      return { html: '', text: '' };
    }
    const opening = ts.isJsxElement(node) ? node.openingElement : node;
    const tag = opening.tagName.getText(ast);
    if (!/^[a-z][a-z0-9-]*$/.test(tag) || tag.includes('-') || ['script', 'style', 'template'].includes(tag)) {
      supported = false;
      return { html: '', text: '' };
    }
    const values = new Map<string, string>();
    for (const prop of opening.attributes.properties) {
      if (!ts.isJsxAttribute(prop)) {
        supported = false;
        continue;
      }
      const original = prop.name.getText(ast);
      const name = htmlAttr.get(original) ?? original;
      const initial = prop.initializer;
      const expression = initial && ts.isJsxExpression(initial) ? initial.expression : undefined;
      if (!attrs.has(name) && !prefixes.some(prefix => name.startsWith(prefix))) {
        supported = false;
        continue;
      }
      if (!initial || expression?.kind === ts.SyntaxKind.TrueKeyword) values.set(name, '');
      else if (initial && ts.isStringLiteral(initial)) values.set(name, initial.text);
      else if (expression && (ts.isStringLiteral(expression) || ts.isNumericLiteral(expression))) values.set(name, expression.text);
      else if (expression?.kind !== ts.SyntaxKind.FalseKeyword) supported = false;
    }
    const children = ts.isJsxElement(node) ? node.children.map(project) : [];
    const text = children.map(c => c.text).join('');
    elements.push({
      tag, attrs: values, text, location: location(node.getStart(ast), node.getEnd()),
      openingEnd: opening.getEnd(), closingStart: ts.isJsxElement(node) ? node.closingElement.getStart(ast) : node.getEnd()
    });
    const attributes = [...values].map(([key, value]) => ' ' + key + '="' + escapeMarkup(value) + '"').join('');
    return { html: '<' + tag + attributes + '>' + (voidTags.has(tag) ? '' : children.map(c => c.html).join('') + '</' + tag + '>'), text };
  }

  const declaration = ast.statements.length === 1 ? ast.statements[0] : undefined;
  if (!declaration || !ts.isFunctionDeclaration(declaration) || declaration.parameters.length
    || !declaration.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword)
    || declaration.body?.statements.length !== 1 || !ts.isReturnStatement(declaration.body.statements[0])
    || !declaration.body.statements[0].expression) {
    throw new AppError('unsupported_tsx', 'Declare a default function that returns static JSX.', 422);
  }
  const projected = project(declaration.body.statements[0].expression);
  const html = elements.some(element => element.tag === 'html')
    ? '<!doctype html>' + projected.html
    : '<!doctype html><html lang="en"><head><title>TSX audit</title></head><body>' + projected.html + '</body></html>';
  return { html, elements, supported, syntaxOK, tsx: true };
}
