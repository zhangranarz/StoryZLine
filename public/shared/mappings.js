// The endpoint mappings and the components of a whole repository.
// Mappings: like StoryZJava.findEndpoints for one file, plus what
// needs other files: path constants (ApiPaths.SUBMIT) and mappings on interfaces and parent classes.
// Components (Processor list): names in constants, and classes that are a Camel Processor through a parent.
// Files are read only when something refers to them. Shared by the browser page and the Node tests.
(function () {
'use strict';

const Java = typeof module === 'object' && module.exports ? require('./java') : window.StoryZJava;

// files: every path in the repository; read(path): Promise of the file's text, or null.
function createMapper({ files, read }) {
  const byName = new Map();
  for (const p of files) {
    if (!/\.java$/i.test(p)) continue;
    const name = p.split('/').pop();
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(p);
  }

  const parsed = new Map();
  function parse(path) {
    if (!parsed.has(path)) {
      parsed.set(path, Promise.resolve(read(path)).then(src => {
        if (src == null) return null;
        const code = Java.stripComments(src);
        const types = Java.mappedTypes(src);
        return {
          path, src, code, types,
          pkg: (code.match(/^\s*package\s+([\w.]+)\s*;/m) || [])[1] || '',
          imports: [...code.matchAll(/^\s*import\s+(static\s+)?([\w.$]+?)(\.\*)?\s*;/gm)].map(m => ({ isStatic: !!m[1], name: m[2], star: !!m[3] })),
          fields: Java.constantFields(src),
          methods: Java.findMethods(src).map(m => ({ ...m, type: Java.typeAt(types.filter(t => t.kind), m.bodyStart), abstract: m.bodyStart === m.bodyEnd })),
        };
      }));
    }
    return parsed.get(path);
  }

  // ---- Types: a name used in a file -> { file, type } ----

  const closeness = (a, b) => { const x = a.split('/'), y = b.split('/'); let n = 0; while (n < x.length && x[n] === y[n]) n++; return n; };

  // a.b.Outer.Inner -> the file of Outer (in the module nearest to `near`), and its nested type.
  async function byFullName(full, near) {
    const parts = full.split('.');
    for (let k = parts.length; k > 1; k--) {
      const rel = parts.slice(0, k).join('/') + '.java';
      const paths = (byName.get(parts[k - 1] + '.java') || []).filter(p => p === rel || p.endsWith('/' + rel));
      if (!paths.length) continue;
      paths.sort((a, b) => closeness(b, near) - closeness(a, near) || a.localeCompare(b));
      const file = await parse(paths[0]);
      const type = file && file.types.find(t => t.qualified === parts.slice(k - 1).join('.'));
      if (type) return { file, type };
    }
    return null;
  }

  async function locateType(name, file, within) {
    // In the same file: nested in an enclosing type, or at the top.
    const scope = within ? within.split('.') : [];
    for (let k = scope.length; k >= 0; k--) {
      const type = file.types.find(t => t.qualified === [...scope.slice(0, k), name].join('.'));
      if (type) return { file, type };
    }
    const [first, ...rest] = name.split('.');
    const tail = rest.length ? '.' + rest.join('.') : '';
    const single = file.imports.find(i => !i.star && i.name.split('.').pop() === first);
    if (single) return byFullName(single.name + tail, file.path);
    if (file.pkg) {
      const here = await byFullName(`${file.pkg}.${name}`, file.path);
      if (here) return here;
    } else {
      const path = [...file.path.split('/').slice(0, -1), first + '.java'].join('/');
      const there = files.includes(path) ? await parse(path) : null;
      const type = there && there.types.find(t => t.qualified === name);
      if (type) return { file: there, type };
    }
    for (const i of file.imports.filter(x => x.star)) {
      const t = await byFullName(`${i.name}.${name}`, file.path);
      if (t) return t;
    }
    return rest.length ? byFullName(name, file.path) : null;
  }

  // The parent types of a type, nearest first: its own parents, then theirs. Types outside the
  // repository (libraries) and @FeignClient interfaces (callers, not endpoints) are left out.
  async function parentsOf(ref, seen = new Set()) {
    const direct = [];
    for (const name of ref.type.supers) {
      const p = await locateType(name, ref.file, ref.type.qualified);
      const id = p && `${p.file.path}#${p.type.qualified}`;
      if (!p || p.type.feign || seen.has(id)) continue;
      seen.add(id);
      direct.push(p);
    }
    const out = [...direct];
    for (const p of direct) out.push(...await parentsOf(p, seen));
    return out;
  }

  // ---- Constants: a name used in a type -> its text (parts that can't be found stay as ${name}) ----

  async function fieldOf(ref, name, trail) {
    for (const r of [ref, ...await parentsOf(ref)]) {
      const f = r.file.fields.find(x => x.type === r.type.qualified && x.name === name);
      if (!f) continue;
      const id = `${r.file.path}#${f.type}#${name}`;
      if (trail.includes(id)) return null;
      return evaluate(c => Java.textOf(f.expr, n => c(n, f.type)), r.file, [...trail, id]);
    }
    return null;
  }

  async function constantValue(name, file, within, trail) {
    const parts = name.split('.');
    const field = parts.pop();
    if (parts.length) {
      const owner = await locateType(parts.join('.'), file, within);
      return owner ? fieldOf(owner, field, trail) : null;
    }
    const scope = within ? within.split('.') : [];
    for (let k = scope.length; k > 0; k--) {
      const type = file.types.find(t => t.qualified === scope.slice(0, k).join('.'));
      const v = type ? await fieldOf({ file, type }, field, trail) : null;
      if (v != null) return v;
    }
    for (const i of file.imports.filter(x => x.isStatic && (x.star || x.name.split('.').pop() === field))) {
      const owner = await byFullName(i.star ? i.name : i.name.split('.').slice(0, -1).join('.'), file.path);
      const v = owner ? await fieldOf(owner, field, trail) : null;
      if (v != null) return v;
    }
    return null;
  }

  // Runs fn(constant) twice: first to learn which constants it asks for, then with their values.
  async function evaluate(fn, file, trail = []) {
    const asked = new Map();
    const first = fn((name, type) => { asked.set(`${type}|${name}`, { name, type }); return null; });
    if (!asked.size) return first;
    const values = new Map();
    for (const [key, a] of asked) values.set(key, await constantValue(a.name, file, a.type, trail));
    return fn((name, type) => values.get(`${type}|${name}`));
  }

  const mappedCache = new Map();
  function mapped(file) {
    if (!mappedCache.has(file.path)) {
      mappedCache.set(file.path, evaluate(c => Java.mappedTypes(file.src, c), file));
    }
    return mappedCache.get(file.path);
  }

  // ---- Methods: the same method in a type and its parent ----

  const paramTypes = m => (m.params.trim() ? Java.splitTop(m.params, ',', true) : []).map(p => p
    .replace(/@[\w.]+(\s*\((?:[^()"]|"(?:[^"\\]|\\.)*"|\([^()]*\))*\))?/g, ' ').replace(/\bfinal\b/g, ' ')
    .replace(/<.*>/g, '').trim().replace(/\s*[\w$]+$/, '').replace(/^.*\./, '').replace(/\s+/g, ''));
  const methodsOf = ref => ref.file.methods.filter(m => m.type && m.type.qualified === ref.type.qualified);

  // The method of a list with the same name and parameter types as m. A type parameter in m (T, ID)
  // may be any type there.
  function sameMethod(list, m) {
    const want = paramTypes(m);
    const named = list.filter(x => x.name === m.name && paramTypes(x).length === want.length);
    const fits = x => paramTypes(x).every((t, i) => t === want[i] || /^[A-Z][A-Z0-9]*$/.test(want[i]));
    return named.find(x => paramTypes(x).join() === want.join()) || named.find(fits) || null;
  }

  // The endpoints of the types in one file: { rows, covers }. A row: { methods, path, cls, method, line,
  // file, via } with via '' | 'constant' | 'inherited' | 'constant, inherited'. decl: the id of a mapping on an
  // interface or abstract class; covers: the ids of those that a class here implements.
  async function rowsOf(path) {
    const file = await parse(path);
    if (!file) return null;
    const rows = [];
    const covers = [];
    const plain = new Map(file.types.map(t => [t.qualified, t]));
    const mappingId = (f, t, m) => `${f.path}#${t.qualified}#${m.declLine}`;

    for (const type of await mapped(file)) {
      const ref = { file, type };
      const isClass = (type.kind === 'class' || type.kind === 'record') && !type.abstract;
      const parents = await parentsOf(ref);
      // The path of the class: its own, else the nearest parent's.
      let bases = type.bases, baseFrom = type.bases ? plain.get(type.qualified) : null, baseInherited = false;
      for (const p of type.bases ? [] : parents) {
        const t = (await mapped(p.file)).find(x => x.qualified === p.type.qualified);
        if (!t.bases) continue;
        [bases, baseFrom, baseInherited] = [t.bases, p.type, true];
        break;
      }
      const add = (m, raw, where, method, line, inherited, decl) => {
        const constant = JSON.stringify([bases, m.paths]) !== JSON.stringify([baseFrom ? baseFrom.bases : null, raw ? raw.paths : m.paths]);
        const via = [constant && 'constant', (inherited || baseInherited) && 'inherited'].filter(Boolean).join(', ');
        for (const p of Java.joinPaths(bases, m.paths)) rows.push({ methods: m.methods.join(', '), path: p, cls: type.name, method, line, file: where.path, via, ...(decl ? { decl } : {}) });
      };
      const rawOf = (t, m) => t && t.mapped.find(x => x.at === m.at);

      const own = methodsOf(ref);
      const done = new Set();  // the methods (where the code is) that have their mapping
      for (const m of type.mapped) {
        add(m, rawOf(plain.get(type.qualified), m), file, m.methodName, m.declLine, false, type.kind && !isClass ? mappingId(file, type, m) : null);
        const decl = own.find(x => x.name === m.methodName && x.startLine <= m.declLine && m.declLine <= x.endLine);
        if (decl) done.add(decl);
      }
      if (!isClass) continue;

      // Mappings on parents' methods, nearest parent first.
      for (const p of parents) {
        const t = (await mapped(p.file)).find(x => x.qualified === p.type.qualified);
        for (const m of t.mapped) {
          const decl = methodsOf(p).find(x => x.name === m.methodName && x.startLine <= m.declLine && m.declLine <= x.endLine);
          if (!decl) continue;
          // Where the code is: this class, else a parent class (or a default method).
          let at = null;
          for (const r of [ref, ...parents]) {
            const x = sameMethod(methodsOf(r).filter(y => !y.abstract), decl);
            if (x) { at = { file: r.file, method: x }; break; }
          }
          if (!at) continue;
          covers.push(mappingId(p.file, t, m));
          if (done.has(at.method)) continue;  // it has its own mapping, or a nearer parent's
          add(m, rawOf(p.type, m), at.file, at.method.name, at.method.declLine, true, null);
          done.add(at.method);
        }
      }
    }
    return { rows, covers };
  }

  // ---- Components ----

  // Whether a type is a Camel Processor, itself or through its parent types in the repository.
  async function isProcessor(ref, seen = new Set()) {
    for (const name of ref.type.supers) {
      const parent = await locateType(name, ref.file, ref.type.qualified);
      if (parent) {
        const id = `${parent.file.path}#${parent.type.qualified}`;
        if (!seen.has(id) && seen.add(id) && await isProcessor(parent, seen)) return true;
        continue;
      }
      // A library type: Camel's, unless it is written or imported from somewhere else.
      const simple = name.split('.').pop();
      if (!/^(Async)?Processor$|^AsyncProcessorSupport$/.test(simple)) continue;
      const imported = name.includes('.') ? name : (ref.file.imports.find(i => !i.star && i.name.split('.').pop() === simple) || { name: 'org.apache.camel' }).name;
      if (imported.startsWith('org.apache.camel')) return true;
    }
    return false;
  }

  // The classes of a file for the Processor list: the file's main type (public, else the first), and
  // any other that is a component or a Processor: [{ pkg, cls (Outer.Inner), kind, line, component,
  // processor, file }]; null when the file can't be read.
  async function componentsOf(path) {
    const file = await parse(path);
    if (!file) return null;
    const types = await evaluate(c => Java.componentTypes(file.src, c), file);
    const top = types.filter(t => t.qualified === t.name);
    const main = top.find(t => t.isPublic) || top[0];
    const rows = [];
    for (const type of types) {
      const processor = type.kind !== 'interface' && await isProcessor({ file, type });
      if (type !== main && !type.component && !processor) continue;
      rows.push({ pkg: file.pkg, cls: type.qualified, kind: type.kind, line: type.line, component: type.component, processor, file: path });
    }
    return rows;
  }

  // ---- The API interface and the Controller behind an Endpoint ----

  const idOf = ref => `${ref.file.path}#${ref.type.qualified}`;
  const isConcrete = t => (t.kind === 'class' || t.kind === 'record' || t.kind === 'enum') && !t.abstract;
  const hasMethod = (ref, names) => methodsOf(ref).some(m => names.includes(m.name));

  // The fields of a type: name -> the type's name as written. Nested blocks and (…) are blanked first.
  function fieldsOf(ref) {
    let depth = 0;
    const body = ref.file.code.slice(ref.type.open + 1, ref.type.end).replace(/"(?:[^"\\\n]|\\.)*"/g, m => ' '.repeat(m.length)).replace(/[\s\S]/g, c => {
      if (c === '{' || c === '(') return depth++ ? ' ' : c;
      if (c === '}' || c === ')') return --depth ? ' ' : c;
      return depth ? ' ' : c;
    });
    return new Map([...body.matchAll(/(?<![\w$.@])([A-Z][\w$]*(?:\.[A-Z][\w$]*)*)(?:\s*<[^;={}]*>)?\s+([A-Za-z_$][\w$]*)\s*(?=[;=])/g)].map(m => [m[2], m[1]]));
  }

  // What the named methods of a type call on its (or its parents') fields, also through the type's
  // own helper methods: [{ ref (the field's type, in the repository), called }].
  async function fieldCalls(ref, names) {
    const fields = new Map();
    for (const r of [ref, ...await parentsOf(ref)]) for (const [n, t] of fieldsOf(r)) if (!fields.has(n)) fields.set(n, { t, r });
    const own = methodsOf(ref);
    const todo = own.filter(m => names.includes(m.name));
    const seen = new Set(todo);
    const calls = [];
    while (todo.length) {
      const m = todo.shift();
      const body = ref.file.code.slice(m.bodyStart, m.bodyEnd);
      for (const c of body.matchAll(/(?<![\w$.])(?:this\s*\.\s*)?([A-Za-z_$][\w$]*)\s*(?:\.|::)\s*([A-Za-z_$][\w$]*)/g)) {
        const f = fields.get(c[1]);
        const target = f && await locateType(f.t, f.r.file, f.r.type.qualified);
        if (target && !target.type.feign && target.file.path !== ref.file.path) calls.push({ ref: target, called: c[2] });
      }
      for (const c of body.matchAll(/(?<![\w$.])(?:this\s*\.\s*)?([A-Za-z_$][\w$]*)\s*\(/g)) {
        for (const x of own) if (x.name === c[1] && !seen.has(x)) { seen.add(x); todo.push(x); }
      }
    }
    return calls;
  }

  // The classes that implement (or extend) a type. Only files whose name has the type's own word in it
  // are read (PaymentApi: …Payment…), nearest first: a repository can't be searched by content.
  const MAX_READ = 60;
  async function implementersOf(ref) {
    const word = ref.type.name.replace(/^I(?=[A-Z][a-z])/, '').replace(/(Api|API|Controller|Service|Interface|Facade)$/, '');
    const key = (word.length >= 3 ? word : ref.type.name).toLowerCase();
    const paths = [...byName.entries()].filter(([name]) => name.toLowerCase().includes(key)).flatMap(([, list]) => list)
      .filter(p => p !== ref.file.path).sort((a, b) => closeness(b, ref.file.path) - closeness(a, ref.file.path) || a.localeCompare(b)).slice(0, MAX_READ);
    const out = [];
    for (let i = 0; i < paths.length; i += 6) {
      for (const file of await Promise.all(paths.slice(i, i + 6).map(parse))) {
        for (const type of file ? file.types.filter(isConcrete) : []) {
          if (type.supers.length && (await parentsOf({ file, type })).some(p => idOf(p) === idOf(ref))) out.push({ file, type });
        }
      }
    }
    return out;
  }

  // A class by its simple name, when the repository has exactly one.
  async function onlyClass(name) {
    const paths = byName.get(name + '.java') || [];
    const file = paths.length === 1 ? await parse(paths[0]) : null;
    const type = file && file.types.find(t => t.qualified === name);
    return type ? { file, type } : null;
  }

  // The API interface and the Controller behind the named methods of an Endpoint file, by
  //   'calls': the type of the field the methods call (same method name first, then a type named
  //            …Api or …Controller), and the class implementing it;
  //   'route': a bean their route calls with such a method (beans: [{ name, cls }], cls when known);
  //   'name':  XxxEndpoint -> XxxApi and XxxController, when they have such a method.
  // Returns { api, controller, several }: each of the first two null or { path, cls, how };
  // several: class names when more than one fits and none is chosen.
  async function behindEndpoint(path, names, beans = []) {
    const file = await parse(path);
    const found = { api: null, controller: null, several: [] };
    const type = file && (file.types.find(t => t.kind && hasMethod({ file, type: t }, names)) || null);
    if (!type) return found;
    const set = (part, ref, how) => { if (!found[part] && ref && ref.file.path !== path) found[part] = { path: ref.file.path, cls: ref.type.name, how, ref }; };
    // From one type to the pair: an interface and its class, or a class and its interface.
    const pair = async (ref, how) => {
      if (isConcrete(ref.type)) {
        set('controller', ref, how);
        set('api', (await parentsOf(ref)).find(p => p.type.kind === 'interface' && hasMethod(p, names)), how);
        return;
      }
      set('api', ref, how);
      if (found.controller) return;
      let impls = (await implementersOf(ref)).filter(x => x.file.path !== path);
      if (impls.length > 1) { const named = impls.filter(x => /Controller/.test(x.type.name)); if (named.length) impls = named; }
      if (impls.length === 1) set('controller', impls[0], how);
      else if (impls.length) found.several = impls.map(x => x.type.name);
    };

    const calls = await fieldCalls({ file, type }, names);
    const score = c => (names.includes(c.called) ? 2 : /(Api|API|Controller)$/.test(c.ref.type.name) ? 1 : 0);
    const top = Math.max(0, ...calls.map(score));
    const best = [...new Map(calls.filter(c => score(c) === top).map(c => [idOf(c.ref), c.ref])).values()];
    if (best.length === 1) await pair(best[0], 'calls');
    else if (best.length) found.several = best.map(r => r.type.name);

    for (const b of beans) {
      if (found.controller) break;
      const ref = b.cls ? await byFullName(b.cls.split('$')[0], path) : await onlyClass(b.name.charAt(0).toUpperCase() + b.name.slice(1));
      if (ref && hasMethod(ref, names)) await pair(ref, 'route');
    }

    const stem = type.name.replace(/(RestEndpoint|Endpoint|RestResource|Resource|Rest)$/, '');
    if (stem !== type.name && stem) {
      for (const n of [`${stem}Controller`, `${stem}ApiController`, `${stem}ControllerImpl`, `${stem}ApiImpl`]) {
        const ref = found.controller ? null : await onlyClass(n);
        if (ref && isConcrete(ref.type) && hasMethod(ref, names)) await pair(ref, 'name');
      }
      const api = found.api ? null : await onlyClass(`${stem}Api`);
      if (api && api.type.kind === 'interface' && hasMethod(api, names)) set('api', api, 'name');
    }
    if (found.controller) found.several = [];
    const plain = x => x && { path: x.path, cls: x.cls, how: x.how };
    return { api: plain(found.api), controller: plain(found.controller), several: found.several };
  }

  // Rows of several files. A mapping on an interface or abstract class is dropped when a class in
  // these files implements it: that class has the row.
  function merge(results) {
    const covered = new Set(results.filter(Boolean).flatMap(r => r.covers));
    const seen = new Set();
    return results.filter(Boolean).flatMap(r => r.rows).filter(r => !(r.decl && covered.has(r.decl))).map(({ decl, ...r }) => r).filter(r => {
      const key = JSON.stringify(r);
      return !seen.has(key) && seen.add(key);
    });
  }

  return { rowsOf, merge, componentsOf, behindEndpoint };
}

const api = { createMapper };
if (typeof module === 'object' && module.exports) module.exports = api;
else window.StoryZMappings = api;
})();
