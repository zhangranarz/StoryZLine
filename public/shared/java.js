// Lightweight Java endpoint scanner: finds Spring MVC / JAX-RS mappings and matches them
// against an eCommAPI path. It is a heuristic text scan, not a full Java parser.
// Shared by the browser page and the Node tests.
(function () {
'use strict';

const MAPPINGS = {
  RequestMapping: null, GetMapping: 'GET', PostMapping: 'POST', PutMapping: 'PUT',
  DeleteMapping: 'DELETE', PatchMapping: 'PATCH', Path: null,
};
const JAXRS_VERBS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']);

// Blank out comments but keep newlines and string literals, so offsets and line numbers stay valid.
function stripComments(src) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (c === '"' || c === "'") {
      const q = c;
      out += c;
      for (i++; i < src.length && src[i] !== q && src[i] !== '\n'; i++) {
        out += src[i];
        if (src[i] === '\\' && i + 1 < src.length) out += src[++i];
      }
      if (i < src.length) out += src[i];
    } else if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') { out += ' '; i++; }
      if (i < src.length) out += '\n';
    } else if (c === '/' && n === '*') {
      out += '  ';
      for (i += 2; i < src.length && !(src[i] === '*' && src[i + 1] === '/'); i++) out += src[i] === '\n' ? '\n' : ' ';
      out += '  ';
      i++;
    } else {
      out += c;
    }
  }
  return out;
}

// From an opening "(" at index i, return the index just after its matching ")".
function skipParens(s, i) {
  let depth = 0;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '"') { for (i++; i < s.length && s[i] !== '"'; i++) if (s[i] === '\\') i++; }
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i + 1;
  }
  return s.length;
}

// Splits at a separator that is outside strings, (), {}, [] (and <> for parameter lists).
function splitTop(s, sep, angles = false) {
  const out = [];
  let depth = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'") { for (i++; i < s.length && s[i] !== c; i++) if (s[i] === '\\') i++; }
    else if ('({['.includes(c) || (angles && c === '<')) depth++;
    else if (')}]'.includes(c) || (angles && c === '>')) depth--;
    else if (c === sep && depth === 0) { out.push(s.slice(from, i)); from = i + 1; }
  }
  out.push(s.slice(from));
  return out.map(x => x.trim());
}

// The text of a constant expression: "…" literals and constants joined with +. constant(name) gives
// a constant's value; a name it does not know stays as ${name}.
function textOf(expr, constant) {
  return splitTop(expr, '+').map(term => {
    const lit = term.match(/^"((?:[^"\\]|\\.)*)"$/);
    if (lit) return lit[1];
    if (/^\([\s\S]*\)$/.test(term)) return textOf(term.slice(1, -1), constant);
    if (!/^[A-Za-z_$][\w$]*(\s*\.\s*[A-Za-z_$][\w$]*)*$/.test(term)) return '';
    const name = term.replace(/\s+/g, '');
    const v = constant(name);
    return v == null ? '$' + '{' + name + '}' : v;
  }).join('');
}

function mappingPaths(args, constant = () => null) {
  if (args == null || !args.trim()) return [''];
  const parts = splitTop(args, ',').filter(Boolean);
  const named = key => parts.map(p => p.match(new RegExp('^' + key + '\\s*=\\s*([\\s\\S]+)$'))).filter(Boolean).map(m => m[1])[0];
  const expr = named('value') || named('path') || parts.find(p => !/^\w+\s*=/.test(p));
  if (!expr) return [''];
  const list = /^\{[\s\S]*\}$/.test(expr) ? splitTop(expr.slice(1, -1), ',').filter(Boolean) : [expr];
  return list.length ? list.map(e => textOf(e, constant)) : [''];
}

function joinPath(a, b) {
  const p = ('/' + a + '/' + b).replace(/\/+/g, '/');
  return p.length > 1 ? p.replace(/\/$/, '') : p;
}

function lineIndex(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
  return offset => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
}

// Group consecutive annotations with the declaration that follows them.
function annotationGroups(code) {
  const groups = [];
  const re = /(?<![\w.@"$])@([A-Za-z_][\w.]*)/g;
  let m, group = null;
  while ((m = re.exec(code))) {
    if (m[1] === 'interface') continue;
    const at = m.index;
    let i = re.lastIndex;
    while (/\s/.test(code[i] || '')) i++;
    let args = null;
    if (code[i] === '(') {
      const end = skipParens(code, i);
      args = code.slice(i + 1, end - 1);
      i = end;
    }
    if (!group) group = { annotations: [], start: at };
    group.annotations.push({ name: m[1].split('.').pop(), args, offset: at });
    while (/\s/.test(code[i] || '')) i++;
    if (code[i] === '@') { re.lastIndex = i; continue; }

    // Read the declaration up to "{" or ";" at paren depth 0.
    let depth = 0, j = i;
    for (; j < code.length; j++) {
      const c = code[j];
      if (c === '"') { for (j++; j < code.length && code[j] !== '"'; j++) if (code[j] === '\\') j++; }
      else if (c === '(') depth++;
      else if (c === ')') depth--;
      else if ((c === '{' || c === ';') && depth <= 0) break;
    }
    group.decl = code.slice(i, j).replace(/\s+/g, ' ').trim();
    group.declOffset = i;
    group.bodyOffset = j;  // the "{" that opens the body, or ";" when there is none
    groups.push(group);
    group = null;
    re.lastIndex = j;
  }
  return groups;
}

// Offset of the "}" that closes the block opened at `open` (string and char literals skipped).
function blockEnd(code, open) {
  if (code[open] !== '{') return open;
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === '"' || c === "'") { for (i++; i < code.length && code[i] !== c && code[i] !== '\n'; i++) if (code[i] === '\\') i++; }
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return code.length - 1;
}

// Moves a start line up over the comment lines (Javadoc, //) directly above it.
function withLeadingComments(srcLines, line) {
  while (line > 1 && /^(\/\/|\/\*|\*)/.test(srcLines[line - 2].trim())) line--;
  return line;
}

// The same text with the contents of string and char literals blanked, for finding declarations.
function maskStrings(code) {
  return code.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, m => m[0] + ' '.repeat(m.length - 2) + m[0]);
}

// Every class, interface, enum and record: { name, qualified (Outer.Inner), kind, abstract, declAt,
// open, end (offsets of its name's keyword and of its braces), supers: [type names] }.
function declaredTypes(code) {
  const text = maskStrings(code);
  const types = [];
  for (const m of text.matchAll(/(?<![\w.$@])(class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/g)) {
    const after = m.index + m[0].length;
    let k = after;
    if (m[1] === 'record') {
      while (k < text.length && text[k] !== '(' && text[k] !== '{' && text[k] !== ';') k++;
      if (text[k] !== '(') continue;
      k = skipParens(text, k);
    }
    const open = text.indexOf('{', k);
    const head = open < 0 ? ';' : text.slice(k, open);
    if (/[;}=)]/.test(head.replace(/@\w+(\s*\([^)]*\))?/g, ''))) continue;
    const modifiers = text.slice(Math.max(text.lastIndexOf(';', m.index), text.lastIndexOf('{', m.index), text.lastIndexOf('}', m.index)) + 1, m.index);
    const flat = (text.slice(after, k) + head).replace(/\s+/g, ' ');
    const plain = [];  // the header without <type arguments>
    let depth = 0;
    for (const c of m[1] === 'record' ? head : flat) { if (c === '<') depth++; else if (c === '>') depth--; else if (!depth) plain.push(c); }
    const supers = plain.join('').replace(/\bpermits\b[\s\S]*/, '').split(/\b(?:extends|implements)\b/).slice(1)
      .flatMap(x => x.split(',')).map(x => x.trim()).filter(Boolean);
    types.push({ name: m[2], kind: m[1], abstract: /\babstract\b/.test(modifiers), declAt: m.index, open, end: blockEnd(code, open), supers });
  }
  for (const t of types) {
    const outer = types.filter(o => o.open < t.declAt && t.end < o.end).sort((a, b) => a.open - b.open);
    t.qualified = [...outer, t].map(o => o.name).join('.');
  }
  return types;
}
const typeAt = (types, offset) => types.filter(t => t.open < offset && offset <= t.end).sort((a, b) => b.open - a.open)[0] || null;

// The types of a file with their mapping annotations: each declaredTypes entry plus bases (the paths
// of a class-level mapping, null without one), feign (a @FeignClient: a caller, not an endpoint) and
// mapped: [{ methods, paths (without the class's), methodName, line, declLine, startLine, endLine, at }].
// constant(name, type) gives the value of a constant used in type; unknown ones stay as ${name}.
function mappedTypes(src, constant = () => null) {
  const code = stripComments(src);
  const lineOf = lineIndex(code);
  const srcLines = src.split(/\r?\n/);
  const types = declaredTypes(code).map(t => ({ ...t, bases: null, feign: false, mapped: [] }));
  const none = { name: null, qualified: '', kind: '', abstract: false, supers: [], bases: null, feign: false, mapped: [] };

  for (const g of annotationGroups(code)) {
    const mapping = g.annotations.find(a => a.name in MAPPINGS);
    if (/\b(class|interface|enum|record)\s+\w+/.test(g.decl)) {
      const t = types.find(x => x.declAt >= g.declOffset && x.declAt < g.bodyOffset);
      if (t) {
        if (mapping) t.bases = mappingPaths(mapping.args, n => constant(n, t.qualified));
        t.feign = g.annotations.some(a => a.name === 'FeignClient');
        continue;
      }
    }
    const verbs = g.annotations.filter(a => JAXRS_VERBS.has(a.name)).map(a => a.name);
    if (!mapping && !verbs.length) continue;
    const owner = typeAt(types, g.declOffset) || none;
    if (mapping) {
      if (MAPPINGS[mapping.name]) verbs.push(MAPPINGS[mapping.name]);
      for (const v of (mapping.args || '').matchAll(/RequestMethod\.(\w+)/g)) verbs.push(v[1]);
    }
    owner.mapped.push({
      methods: verbs.length ? [...new Set(verbs)] : ['ANY'],
      paths: mapping ? mappingPaths(mapping.args, n => constant(n, owner.qualified)) : [''],
      methodName: (g.decl.match(/(\w+)\s*\(/) || [])[1] || null,
      line: lineOf((mapping || g.annotations[0]).offset),
      declLine: lineOf(g.declOffset),
      // The method's whole section: comments and annotations above it, down to its closing "}".
      startLine: withLeadingComments(srcLines, lineOf(g.start)),
      endLine: lineOf(blockEnd(code, g.bodyOffset)),
      at: g.declOffset,
    });
  }
  return none.mapped.length ? [none, ...types] : types;
}

const joinPaths = (bases, paths) => (bases || ['']).flatMap(b => paths.map(p => joinPath(b, p)));

function findEndpoints(src) {
  return mappedTypes(src)
    .flatMap(t => t.mapped.map(m => ({ ...m, className: t.name, paths: joinPaths(t.bases, m.paths) })))
    .sort((a, b) => a.at - b.at)
    .map(({ methods, paths, className, methodName, line, declLine, startLine, endLine }) =>
      ({ methods, paths, className, methodName, line, declLine, startLine, endLine }));
}

// The String constants of a file: [{ type (qualified), name, expr }] (static final, or any in an interface).
function constantFields(src) {
  const code = stripComments(src);
  const text = maskStrings(code);
  const types = declaredTypes(code);
  const out = [];
  for (const m of text.matchAll(/\bString\s+(?=[A-Za-z_$][\w$]*\s*=)/g)) {
    const owner = typeAt(types, m.index);
    if (!owner) continue;
    const before = text.slice(Math.max(text.lastIndexOf(';', m.index), text.lastIndexOf('{', m.index), text.lastIndexOf('}', m.index)) + 1, m.index);
    if (owner.kind !== 'interface' && !(/\bstatic\b/.test(before) && /\bfinal\b/.test(before))) continue;
    const from = m.index + m[0].length;
    const end = text.indexOf(';', from);
    for (const d of splitTop(code.slice(from, end < 0 ? undefined : end), ',')) {
      const f = d.match(/^([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)$/);
      if (f) out.push({ type: owner.qualified, name: f[1], expr: f[2].trim() });
    }
  }
  return out;
}

// The mappings of an Endpoint file, with what the Endpoint index knows better: rows found through
// constants or parent types ({ methods, path, method, line, via }) replace the method's own mapping.
function endpointsWith(src, rows) {
  const eps = findEndpoints(src);
  const known = (rows || []).filter(r => r.via);
  if (!known.length) return eps;
  const methods = findMethods(src);
  const className = typeName(src);
  const added = new Map();
  for (const r of known) {
    const named = methods.filter(m => m.name === r.method);
    const m = named.find(x => x.startLine <= r.line && r.line <= x.endLine) || (named.length === 1 ? named[0] : null);
    if (!m) continue;  // the file has changed since the scan
    const own = eps.find(e => e.methodName === m.name && e.declLine >= m.startLine && e.declLine <= m.endLine);
    const e = added.get(m) || { ...(own || { className, methodName: m.name, line: m.declLine, declLine: m.declLine, startLine: m.startLine, endLine: m.endLine }), methods: [], paths: [], own };
    for (const v of String(r.methods || '').split(/,\s*/).filter(Boolean)) if (!e.methods.includes(v)) e.methods.push(v);
    if (!e.paths.includes(r.path)) e.paths.push(r.path);
    added.set(m, e);
  }
  const better = [...added.values()];
  return [...eps.filter(e => !better.some(b => b.own === e)), ...better.map(({ own, ...e }) => e)].sort((a, b) => a.declLine - b.declLine);
}

// ---- Every method of a file, annotated or not ----

const NOT_A_METHOD = new Set(['if', 'for', 'while', 'switch', 'catch', 'synchronized', 'return', 'new',
  'else', 'throw', 'super', 'this', 'try', 'do', 'case', 'assert', 'yield']);

// Moves a start line up over the annotations and comments directly above a declaration:
// every line up to the previous blank line or the previous statement / block end.
function sectionStart(srcLines, line) {
  while (line > 1) {
    const t = srcLines[line - 2].trim();
    if (!t || /[;{}]$/.test(t) && !/^(\/\/|\/\*|\*)/.test(t)) break;
    line--;
  }
  return line;
}

// Returns [{ name, params, declLine, startLine, endLine, bodyStart, bodyEnd }] for each method
// and constructor declaration (bodyStart/bodyEnd are offsets of its "{" and "}", or of ";").
function findMethods(src) {
  const code = stripComments(src);
  const lineOf = lineIndex(code);
  const srcLines = src.split(/\r?\n/);
  const methods = [];
  const re = /[\w$>\]]\s+([A-Za-z_$][\w$]*)\s*\(/g;
  let m;
  while ((m = re.exec(code))) {
    const name = m[1];
    const nameAt = code.lastIndexOf(name, re.lastIndex - 1);
    const before = code.slice(Math.max(0, m.index - 30), nameAt).match(/([\w$]+)[\s>\]]*$/);
    if (NOT_A_METHOD.has(name) || (before && NOT_A_METHOD.has(before[1]))) continue;
    const open = code.indexOf('(', nameAt);
    let k = skipParens(code, open);
    while (/\s/.test(code[k] || '')) k++;
    if (code.startsWith('throws', k)) while (k < code.length && code[k] !== '{' && code[k] !== ';') k++;
    if (code[k] !== '{' && code[k] !== ';') continue;
    const end = blockEnd(code, k);
    const declLine = lineOf(nameAt);
    methods.push({
      name,
      params: code.slice(open + 1, skipParens(code, open) - 1).replace(/\s+/g, ' ').trim(),
      declLine,
      startLine: sectionStart(srcLines, declLine),
      endLine: lineOf(end),
      bodyStart: k,
      bodyEnd: end,
    });
    re.lastIndex = end + 1;  // skip the body: no method declarations inside it
  }
  return methods;
}

const typeName = src => (stripComments(src).match(/\b(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/) || [])[1] || null;
const samePath = (a, b) => {
  const norm = p => String(p).replace(/\{[^}]*\}/g, '{}').replace(/\/+$/, '').toLowerCase();
  return norm(a) === norm(b);
};
const section = m => m && { name: m.name || m.methodName, declLine: m.declLine, startLine: m.startLine, endLine: m.endLine };

// Names of fields, parameters and locals in `code` typed as one of `types`.
function typedVars(code, types) {
  return types.filter(Boolean).flatMap(type =>
    [...code.matchAll(new RegExp(`\\b${type}(?:<[^>]*>)?\\s+([A-Za-z_$][\\w$]*)\\s*[;=,)]`, 'g'))].map(x => x[1]));
}

// The calls inside `method` (from findMethods on `code`) worth following: static calls on one of
// `statics` (class names), calls on one of `vars` or, when there are none, calls to a method name
// accepted by `known`. Returns [{ called, receiver, line }].
function callsIn(code, lineOf, method, vars, known, statics = []) {
  if (method.bodyStart == null) return [];
  const body = code.slice(method.bodyStart, method.bodyEnd + 1);
  const calls = [];
  // receiver.method( or something().method( (the receiver is then a call result, e.g. new X().run()).
  for (const c of body.matchAll(/(?:([A-Za-z_$][\w$]*)|\))\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/g)) {
    const [, receiver, called] = c;
    const wanted = statics.includes(receiver) || (vars.length ? vars.includes(receiver) : known(called));
    if (!wanted) continue;
    calls.push({ called, receiver: receiver || '…', line: lineOf(method.bodyStart + c.index) });
  }
  return calls;
}

// Adds the methods of `callees` named by `calls` to `list` (once each), and an edge from `from`
// ({ layer, name, declLine }) to each of them to `edges`; returns the raw methods added.
function collect(list, callees, calls, edges, from, toLayer) {
  const added = [];
  for (const c of calls) {
    for (const target of callees.filter(x => x.name === c.called)) {
      const to = { layer: toLayer, name: target.name, declLine: target.declLine };
      if (!edges.some(e => e.from.layer === from.layer && e.from.declLine === from.declLine && e.to.layer === toLayer && e.to.declLine === to.declLine)) {
        edges.push({ from, to, kind: 'call', call: `${c.receiver}.${c.called}()` });
      }
      if (list.some(x => x.declLine === target.declLine)) continue;
      list.push({ ...section(target), call: `${c.receiver}.${c.called}()` });
      added.push(target);
    }
  }
  return added;
}

// The Command named by a method's @CommandHandler(command = "SubmitApiCommand", validator = "…")
// (or @CommandHandler("SubmitApiCommand")), read from the annotations above it.
// Returns { command, validator, line } (line: where the annotation starts) or null.
function commandHandlerOf(src, method) {
  const head = stripComments(src).split(/\r?\n/).slice(method.startLine - 1, method.declLine).join('\n');
  const m = head.match(/@(?:[\w.]+\.)?CommandHandler\s*\(([\s\S]*?)\)/);
  if (!m) return null;
  const attr = name => (m[1].match(new RegExp(`\\b${name}\\s*=\\s*"([^"]+)"`)) || [])[1] || null;
  const command = attr('command') || (m[1].match(/^\s*"([^"]+)"/) || [])[1] || null;
  const line = method.startLine + head.slice(0, m.index).split('\n').length - 1;
  return command ? { command, validator: attr('validator'), line } : null;
}

// Follows an eComm API through its code. Each source is a file's text, or null if not pulled.
//   API path -> Endpoint: the Endpoint methods whose mapping matches apiPath (exact, or the end of
//                         it); with no apiPath, every mapped Endpoint method.
//   Endpoint -> API, Controller: the method with the Endpoint method's own name in each file
//                         (processSubmitApi() -> processSubmitApi()); in a file without one, calls
//                         inside that Endpoint method on a field, parameter or
//                         variable typed as the API class or the Controller class (or, with no such
//                         variable, calls to any method those files have). Each called method is
//                         looked up by name in the API file and in the Controller file (its
//                         implementation when the Controller implements the API).
//   Controller -> Command: the same, from those Controller methods (or from the Endpoint method
//                         when no Controller file is pulled) into the Command file.
//   Endpoint, Controller -> Validator, Builder: the same, from the Endpoint method and those
//                         Controller methods into the Validator file and the (response) Builder file.
// Static calls (ClassName.method()) count too.
// Returns { rows, classes }. Each row: { methods, paths, match, endpoint, api[], controller[],
// command[], validator[], builder[], callLines[] (Endpoint lines), commandCallLines[] and
// commandFrom ('controller' or 'endpoint': the file those lines are in), validatorCallLines and
// builderCallLines ({ endpoint[], controller[] }) }.
function traceFlows({ endpoint: endpointSrc = null, api: apiSrc = null, controller: controllerSrc = null,
  command: commandSrc = null, validator: validatorSrc = null, builder: builderSrc = null, apiPath = '', endpointRows = [] } = {}) {
  const classes = {
    endpoint: endpointSrc && typeName(endpointSrc),
    api: apiSrc && typeName(apiSrc),
    controller: controllerSrc && typeName(controllerSrc),
    command: commandSrc && typeName(commandSrc),
    validator: validatorSrc && typeName(validatorSrc),
    builder: builderSrc && typeName(builderSrc),
  };
  if (!endpointSrc) return { rows: [], classes };

  const ownMethods = (src, cls) => (src ? findMethods(src).filter(x => x.name !== cls) : []);
  const callees = {
    api: ownMethods(apiSrc, classes.api),
    controller: ownMethods(controllerSrc, classes.controller),
    command: ownMethods(commandSrc, classes.command),
    validator: ownMethods(validatorSrc, classes.validator),
    builder: ownMethods(builderSrc, classes.builder),
  };
  const ep = { code: stripComments(endpointSrc) };
  ep.lineOf = lineIndex(ep.code);
  ep.vars = typedVars(ep.code, [classes.api, classes.controller]);
  ep.commandVars = typedVars(ep.code, [classes.command]);
  ep.validatorVars = typedVars(ep.code, [classes.validator]);
  ep.builderVars = typedVars(ep.code, [classes.builder]);
  const ctl = controllerSrc ? { code: stripComments(controllerSrc) } : null;
  if (ctl) {
    ctl.lineOf = lineIndex(ctl.code);
    ctl.commandVars = typedVars(ctl.code, [classes.command]);
    ctl.validatorVars = typedVars(ctl.code, [classes.validator]);
    ctl.builderVars = typedVars(ctl.code, [classes.builder]);
  }
  const statics = k => [classes[k]].filter(Boolean);
  const has = list => name => list.some(x => x.name === name);

  const epEps = endpointsWith(endpointSrc, endpointRows);
  const epMethods = findMethods(endpointSrc);
  const methodOf = e => epMethods.find(x => x.name === e.methodName && x.endLine >= e.declLine && x.startLine <= e.declLine);

  // Starting points: Endpoint mappings matching the API path, or all of them.
  const starts = [];
  if (normaliseApi(apiPath)) {
    for (const m of matchEndpoints(epEps, apiPath)) {
      const same = starts.find(s => s.ep.declLine === m.declLine);
      if (same) { if (!same.paths.includes(m.path)) same.paths.push(m.path); }
      else starts.push({ methods: m.methods, paths: [m.path], match: m.match, ep: m });
    }
  } else {
    for (const e of epEps) starts.push({ methods: e.methods, paths: e.paths, match: null, ep: e });
  }

  const rows = starts.map(s => {
    const endpoint = methodOf(s.ep) || s.ep;
    const row = {
      methods: s.methods, paths: s.paths, match: s.match, endpoint: section(endpoint),
      api: [], controller: [], command: [], validator: [], builder: [],
      callLines: [], commandCallLines: [],
      validatorCallLines: { endpoint: [], controller: [] }, builderCallLines: { endpoint: [], controller: [] },
      edges: [],  // who calls whom: [{ from, to, kind: 'call' | 'implements', call }]
    };
    const node = (layer, m) => ({ layer, name: m.name || m.methodName, declLine: m.declLine });
    const epNode = node('endpoint', endpoint);

    // Endpoint -> API and Controller: the method with the Endpoint method's own name (e.g.
    // processSubmitApi() in each file); in a file without one, the methods the Endpoint calls.
    const epCalls = callsIn(ep.code, ep.lineOf, endpoint, ep.vars,
      name => has(callees.api)(name) || has(callees.controller)(name), [...statics('api'), ...statics('controller')]);
    const sameName = callees => callees.filter(x => x.name === endpoint.name);
    let ctlTargets = [];
    row.linkedBy = {};  // per layer: 'name' (same name as the Endpoint method) or 'call'
    for (const k of ['api', 'controller']) {
      const named = sameName(callees[k]);
      let found;
      if (named.length) {
        found = named;
        for (const t of named) {
          row[k].push({ ...section(t), call: `same name: ${t.name}()` });
          row.edges.push({ from: epNode, to: node(k, t), kind: 'call', call: `same name: ${t.name}()` });
        }
        row.linkedBy[k] = 'name';
      } else {
        found = collect(row[k], callees[k], epCalls, row.edges, epNode, k);
        if (found.length) row.linkedBy[k] = 'call';
      }
      if (k === 'controller') ctlTargets = found;
    }
    // The Command named by the Controller method's @CommandHandler, if it has one.
    if (controllerSrc) {
      for (const m of ctlTargets) {
        const h = commandHandlerOf(controllerSrc, m);
        if (h) { row.commandHandler = { ...h, method: m.name, declLine: m.declLine, startLine: m.startLine }; break; }
      }
    }
    // Mark the Endpoint's lines that make those calls: calls to the shared name, or the calls followed.
    const byName = Object.values(row.linkedBy).includes('name');
    const byCall = Object.values(row.linkedBy).includes('call');
    row.callLines = [
      ...(byName ? callsIn(ep.code, ep.lineOf, endpoint, [], n => n === endpoint.name) : []),
      ...(byCall ? epCalls : []),
    ].map(c => c.line);
    // An API method reached by the Endpoint is implemented by the Controller method of the same name.
    for (const a of row.api) {
      for (const c of row.controller.filter(x => x.name === a.name)) {
        row.edges.push({ from: node('api', a), to: node('controller', c), kind: 'implements', call: 'implemented by' });
      }
    }

    // Controller (or, without one, Endpoint) -> Command.
    if (callees.command.length) {
      const fromController = Boolean(ctl && ctlTargets.length);
      const from = fromController ? { file: ctl, methods: ctlTargets } : { file: ep, methods: [endpoint] };
      row.commandFrom = fromController ? 'controller' : 'endpoint';
      for (const m of from.methods) {
        const calls = callsIn(from.file.code, from.file.lineOf, m, from.file.commandVars, has(callees.command), statics('command'));
        collect(row.command, callees.command, calls, row.edges, node(row.commandFrom, m), 'command');
        row.commandCallLines.push(...calls.map(c => c.line));
      }
    }

    // Endpoint and Controller -> Validator and Builder.
    for (const target of ['validator', 'builder']) {
      if (!callees[target].length) continue;
      const sources = [['endpoint', ep, [endpoint]], ['controller', ctl, ctl ? ctlTargets : []]];
      for (const [key, file, methods] of sources) {
        for (const m of methods) {
          const calls = callsIn(file.code, file.lineOf, m, file[`${target}Vars`], has(callees[target]), statics(target));
          collect(row[target], callees[target], calls, row.edges, node(key, m), target);
          row[`${target}CallLines`][key].push(...calls.map(c => c.line));
        }
      }
    }
    row.callLines = [...new Set(row.callLines)];
    row.commandCallLines = [...new Set(row.commandCallLines)];
    for (const target of ['validator', 'builder']) {
      for (const k of ['endpoint', 'controller']) row[`${target}CallLines`][k] = [...new Set(row[`${target}CallLines`][k])];
    }
    return row;
  });
  return { rows, classes };
}

// Camel-style route files: the <route> element whose <from uri="…_name"/> names an Endpoint method,
// e.g. <from uri="direct:xx.xx_processSubmitApi"/> for processSubmitApi(). "_name" must end there
// (_processSubmitApiV2 is a different name); a <from> line wins over other mentions, and XML comments
// are ignored. Returns { [name]: [{ id, start, end, fromLine, uri }] }: the route's id and its lines.
function findRouteSections(src, names) {
  // Blank out <!-- comments --> but keep line breaks, so line numbers stay right.
  const text = String(src || '').replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ' '));
  const lineOf = lineIndex(text);
  const lines = text.split(/\r?\n/);

  // Every <route> element (not <routes> or <routeContext>), with nesting.
  const sections = [];
  const open = [];
  for (const m of text.matchAll(/<(\/?)route(?![-\w:.])([^>]*?)(\/?)>/g)) {
    const line = lineOf(m.index);
    if (m[1]) {
      const s = open.pop();
      if (s) { s.end = line; sections.push(s); }
    } else {
      const id = (m[2].match(/\bid\s*=\s*["']([^"']*)["']/) || [])[1] || '';
      const s = { id, start: line, end: line };
      if (m[3]) sections.push(s); else open.push(s);
    }
  }

  const found = {};
  for (const name of [...new Set(names.filter(Boolean))]) {
    const rx = new RegExp(`_${name.replace(/[$]/g, '\\$&')}(?![\\w$])`);
    let hits = lines.map((l, i) => (rx.test(l) ? i + 1 : 0)).filter(Boolean);
    const fromHits = hits.filter(n => /<from\b/i.test(lines[n - 1]));
    if (fromHits.length) hits = fromHits;
    const list = [];
    for (const n of hits) {
      // The innermost <route> around the line.
      const s = sections.filter(x => x.start <= n && n <= x.end).sort((a, b) => b.start - a.start)[0];
      if (!s || list.some(x => x.start === s.start)) continue;
      const uri = (lines[n - 1].match(/\bur[il]\s*=\s*["']([^"']*)["']/) || [])[1] || '';
      list.push({ id: s.id, start: s.start, end: s.end, fromLine: n, uri });
    }
    found[name] = list;
  }
  return found;
}

// Lines of a route/configuration file (any text format, e.g. XML) that belong to an eComm API.
// In order, the first that finds something:
//   'path': lines holding a path pattern that matches the API path: the whole of one of them
//           matching the end of the other, so a context path like /spl-banking may be on either
//           side ({var} and * match one segment, ** any number; at least two fixed segments);
//   'text': lines containing the longest run (at least three segments, or all) of the API path;
//   'name': with no API path, lines mentioning one of `names` (e.g. the Endpoint class).
// Returns { lines, how }.
function findRouteLines(src, apiPath, names = []) {
  const lines = String(src || '').split(/\r?\n/);
  const api = normaliseApi(apiPath);
  const hits = new Set();
  const segment = s => (s === '**' ? '.*' : s === '*' ? '[^/]+'
    : s.replace(/\{[^}]*\}/g, '\u0000').replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\u0000/g, '[^/]+'));
  if (api && api !== '/') {
    lines.forEach((line, i) => {
      for (const t of line.matchAll(/\/[A-Za-z0-9_\-.{}*~$/]+/g)) {
        const segs = t[0].split('/').filter(Boolean);
        const fixed = list => list.filter(s => !/[*{}]/.test(s)).length;
        if (fixed(segs) < 2) continue;
        // The pattern matches the end of the API, or the API matches the end of the pattern.
        let found = new RegExp(`(^|/)${segs.map(segment).join('/')}$`, 'i').test(api);
        for (let k = 1; !found && fixed(segs.slice(k)) >= 2; k++) {
          found = new RegExp(`^/${segs.slice(k).map(segment).join('/')}$`, 'i').test(api);
        }
        if (found) { hits.add(i + 1); break; }
      }
    });
    if (hits.size) return { lines: [...hits], how: 'path' };
    const segs = api.split('/').filter(Boolean);
    for (let n = segs.length; n >= Math.min(3, segs.length) && !hits.size; n--) {
      for (let s = 0; s + n <= segs.length; s++) {
        const needle = segs.slice(s, s + n).join('/').toLowerCase();
        lines.forEach((line, i) => { if (line.toLowerCase().includes(needle)) hits.add(i + 1); });
      }
    }
    return { lines: [...hits].sort((a, b) => a - b), how: hits.size ? 'text' : null };
  }
  for (const name of names.filter(Boolean)) {
    const rx = new RegExp(`\\b${name.replace(/[$]/g, '\\$&')}\\b`);
    lines.forEach((line, i) => { if (rx.test(line)) hits.add(i + 1); });
  }
  return { lines: [...hits].sort((a, b) => a - b), how: hits.size ? 'name' : null };
}

function normaliseApi(api) {
  let s = String(api || '').trim();
  if (!s) return '';
  try { if (/^https?:\/\//i.test(s)) s = new URL(s).pathname; } catch { /* keep as typed */ }
  s = s.split(/[?#]/)[0].replace(/\/+/g, '/');
  if (!s.startsWith('/')) s = '/' + s;
  return s.length > 1 ? s.replace(/\/$/, '') : s;
}

function pathRegex(path) {
  const parts = path.split(/(\{[^}]*\}|\$\{[^}]*\})/).map(seg => {
    if (/^\$?\{/.test(seg)) return '[^/]+';
    return seg.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\\*\\\*|\\\*/g, '[^/]*');
  });
  return parts.join('');
}

// exact: the path matches the whole eCommAPI; suffix: it matches the end of it
// (the eCommAPI usually carries a context path such as /spl-banking that the code omits).
function matchEndpoints(endpoints, api) {
  const target = normaliseApi(api);
  if (!target) return [];
  const out = [];
  for (const ep of endpoints) {
    for (const p of ep.paths) {
      if (p === '/') continue;
      const rx = pathRegex(p);
      if (new RegExp(`^${rx}$`, 'i').test(target)) out.push({ ...ep, path: p, match: 'exact' });
      else if (new RegExp(`/${rx.replace(/^\//, '')}$`, 'i').test(target)) out.push({ ...ep, path: p, match: 'suffix' });
    }
  }
  return out.sort((a, b) => (a.match === b.match ? b.path.length - a.path.length : a.match === 'exact' ? -1 : 1));
}

// How well a matching path fits: more segments first, then fewer {variables}, as Spring chooses
// (/pay/submit before /pay/{id}). The name of a variable makes no difference.
function pathRank(path) {
  const segments = path.split('/').filter(Boolean);
  return segments.length * 100 - segments.filter(s => /[{*]/.test(s)).length;
}

// The Endpoint index (Repository tab: one row per mapping, { path, methods, cls, method, file, ... })
// searched for an API, by the same rules as an Endpoint file: exact matches first, then the longest
// end-of-path matches. Each result is its row with match: 'exact' | 'suffix'.
function searchIndex(rows, api) {
  return matchEndpoints((rows || []).map(r => ({ ...r, paths: [r.path] })), api).map(({ paths, ...m }) => m);
}

// The Components index (Repository tab, Processor list: { name, cls, file, line }, name null without
// @Component) searched for a class. Both return { row } for one match, { several: rows } when more
// than one class fits (never a guess), or null.
const simpleName = cls => String(cls || '').split('.').pop().split('$')[0];
function pickOne(rows) {
  return rows.length === 1 ? { row: rows[0] } : rows.length ? { several: rows } : null;
}

// By class: the same package and class (exact: true), else the class name alone.
function findClass(rows, cls) {
  const outer = String(cls || '').split('$')[0];
  const same = (rows || []).filter(r => r.cls === outer);
  if (same.length) return { ...pickOne(same), exact: true };
  return pickOne((rows || []).filter(r => simpleName(r.cls) === simpleName(cls)));
}

// By bean name, as a last resort: submitPaymentProcessor -> a class named SubmitPaymentProcessor. A
// class whose @Component gives it another name is left out: it is not registered under this one.
function findClassForBean(rows, bean) {
  const name = String(bean || '');
  if (!name) return null;
  const cls = name.charAt(0).toUpperCase() + name.slice(1);
  return pickOne((rows || []).filter(r => !r.name && simpleName(r.cls) === cls));
}

// Lines that mention the eCommAPI text or its last path segment.
function textHits(src, api) {
  const target = normaliseApi(api);
  if (!target || target === '/') return [];
  const needles = [target, target.split('/').filter(Boolean).pop()].filter(n => n && n.length >= 3);
  const lower = needles.map(n => n.toLowerCase());
  const hits = [];
  src.split(/\r?\n/).forEach((line, i) => {
    const l = line.toLowerCase();
    if (lower.some(n => l.includes(n))) hits.push(i + 1);
  });
  return hits;
}

function analyse(src, api) {
  const endpoints = findEndpoints(src);
  return {
    packageName: (src.match(/^\s*package\s+([\w.]+)\s*;/m) || [])[1] || null,
    endpoints,
    matches: matchEndpoints(endpoints, api),
    textHits: textHits(src, api),
    normalisedApi: normaliseApi(api),
  };
}

// Annotations that make a class a Spring bean, with its name as their value.
const COMPONENTS = new Set(['Component', 'Service', 'Repository', 'Controller', 'RestController', 'Configuration', 'Named']);

// Spring's name for a component without one: the class name with a lower-case first letter, but as
// it is when it starts with two capitals (AMLCheck); Outer.Inner for a nested class.
function defaultBeanName(qualified) {
  return /^[A-Z]{2}/.test(qualified) ? qualified : qualified.charAt(0).toLowerCase() + qualified.slice(1);
}

// The types of a file with what makes them a component: each declaredTypes entry plus line, isPublic and
// component: null or { name, explicit (false: Spring's default name), annotation, line }.
// constant(name, type) gives the value of a constant; a name with an unknown one keeps it as ${name}.
function componentTypes(src, constant = () => null) {
  const code = stripComments(String(src || ''));
  const lineOf = lineIndex(code);
  const groups = annotationGroups(code);
  return declaredTypes(code).map(t => {
    const g = groups.find(x => t.declAt >= x.declOffset && t.declAt < x.bodyOffset);
    const ann = g && g.annotations.find(a => COMPONENTS.has(a.name));
    const name = ann ? mappingPaths(ann.args, n => constant(n, t.qualified))[0] : '';
    const before = code.slice(0, t.declAt);
    return {
      ...t, line: lineOf(t.declAt), isPublic: /\bpublic\b[^;{}]*$/.test(before),
      component: ann ? { name: name || defaultBeanName(t.qualified), explicit: !!name, annotation: ann.name, line: lineOf(ann.offset) } : null,
    };
  });
}

const api = { analyse, findEndpoints, findMethods, traceFlows, commandHandlerOf, findRouteSections, findRouteLines, matchEndpoints, pathRank, searchIndex, mappedTypes, joinPaths, constantFields, typeAt, splitTop, textOf, findClass, findClassForBean, normaliseApi, stripComments, componentTypes };
if (typeof module === 'object' && module.exports) module.exports = api;
else window.StoryZJava = api;
})();
