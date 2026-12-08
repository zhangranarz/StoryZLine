// Reads Camel XML routes into their steps, and follows direct:/seda:/vm: calls from route to route.
// Shared by the browser page and the Node tests, so it must not use Node-only APIs.
(function () {
  'use strict';

  // Elements that hold an expression or a setting of their parent, not a step of their own.
  const EXPRESSIONS = new Set([
    'simple', 'constant', 'header', 'exchangeProperty', 'variable', 'xpath', 'jsonpath', 'xquery', 'groovy', 'method',
    'ref', 'el', 'ognl', 'spel', 'mvel', 'tokenize', 'language', 'javaScript', 'js', 'python', 'csimple', 'datasonnet',
    'joor', 'java', 'expression', 'exception', 'handled', 'continued', 'onWhen', 'retryWhile', 'redeliveryPolicy',
    'correlationExpression', 'completionPredicate', 'completionSizeExpression', 'completionTimeoutExpression',
    'description', 'routeProperty', 'inputType', 'outputType',
  ]);
  // Steps that send to another endpoint through their uri attribute.
  const SENDERS = new Set(['to', 'toD', 'wireTap', 'inOnly', 'inOut', 'enrich', 'pollEnrich']);

  const decode = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const local = name => name.replace(/^.*:/, '');

  // A small XML reader: elements with attributes, text and line numbers. Comments are blanked out
  // first (line breaks kept), so line numbers match the file.
  function parseXml(src) {
    const text = String(src || '').replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ' '));
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
    const lineOf = offset => {
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= offset) lo = mid; else hi = mid - 1; }
      return lo + 1;
    };
    const root = { name: '#root', attrs: {}, line: 1, children: [], text: '' };
    const stack = [root];
    const tag = /<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
    let last = 0;
    for (const m of text.matchAll(tag)) {
      const top = stack[stack.length - 1];
      const between = text.slice(last, m.index);
      last = m.index + m[0].length;
      if (between.trim()) top.text += decode(between);
      if (m[1] !== undefined) { top.text += m[1]; continue; }  // CDATA
      if (m[3] === undefined) continue;                         // <?xml ?>, <!DOCTYPE>
      const name = local(m[3]);
      if (m[2]) {
        for (let i = stack.length - 1; i > 0; i--) if (stack[i].name === name) { stack.length = i; break; }
        continue;
      }
      const attrs = {};
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[local(a[1])] = decode(a[2] !== undefined ? a[2] : a[3]);
      const node = { name, attrs, line: lineOf(m.index), children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    }
    return root;
  }

  // An expression element as text: "simple ${header.x} == 'A'", "constant 400", "handled constant true".
  function expressionText(e) {
    const own = e.text.replace(/\s+/g, ' ').trim();
    const inner = e.children.map(expressionText).filter(Boolean).join(' ');
    if (e.name === 'exception') return own;
    return [e.name, own, inner].filter(Boolean).join(' ');
  }

  function toStep(n) {
    const a = n.attrs;
    const step = { kind: n.name, line: n.line, target: '', detail: '', children: [] };
    const exprs = n.children.filter(c => EXPRESSIONS.has(c.name));
    if (n.name === 'marshal' || n.name === 'unmarshal') {
      const format = n.children[0];
      step.target = a.ref || (format ? format.name + (format.attrs.library ? ` (${format.attrs.library})` : '') : '');
      return step;
    }
    if (n.name === 'bean') {
      step.target = (a.ref || a.beanType || '') + (a.method ? `.${a.method}()` : '');
      step.bean = { bean: a.ref || a.beanType || '', method: a.method || '' };
    } else if (n.name !== 'log') {
      step.target = a.uri || a.url || a.ref || a.name || a.type || a.exceptionType || a.method || '';
    }
    step.detail = a.message || '';
    const rest = exprs.map(expressionText).filter(Boolean).join('; ');
    step.detail = [step.detail, rest].filter(Boolean).join('; ');
    step.children = steps(n.children);
    const b = beanCall(step);
    if (b) step.bean = b;
    return step;
  }

  function steps(nodes) {
    return nodes.filter(c => !EXPRESSIONS.has(c.name)).map(toStep);
  }

  // Every <route> in a Camel XML file: { id, line, from, fromLine, steps: [{ kind, line, target, detail, children, bean? }] }.
  function parseRoutes(src) {
    const routes = [];
    const walk = node => {
      for (const c of node.children) {
        if (c.name !== 'route') { walk(c); continue; }
        // Usually one <from>; from and fromLine are the first, froms all of them.
        const froms = c.children.filter(x => x.name === 'from').map(x => ({ uri: x.attrs.uri || x.attrs.url || '', line: x.line }));
        routes.push({
          id: c.attrs.id || '', line: c.line,
          from: froms.length ? froms[0].uri : '', fromLine: froms.length ? froms[0].line : c.line, froms,
          steps: steps(c.children.filter(x => x.name !== 'from')),
        });
      }
    };
    walk(parseXml(src));
    return routes;
  }

  // Every From URI of a route, or of a Routes index row (froms as texts; only from in an older index).
  function fromUris(r) {
    return (r.froms && r.froms.length ? r.froms.map(x => (typeof x === 'string' ? x : x.uri)) : [r.from]).filter(Boolean);
  }

  // The endpoint name of an in-Camel call (direct:, direct-vm:, seda:, vm:), else null.
  function internalName(uri) {
    const m = /^(?:direct|direct-vm|seda|vm):(?:\/\/)?([^?]+)/i.exec(String(uri || '').trim());
    return m ? m[1] : null;
  }

  // The bean and method a step calls: <bean ref method>, or uri bean:name?method=m.
  function beanCall(step) {
    if (step.kind === 'bean') return step.bean;
    if (!SENDERS.has(step.kind)) return null;
    const m = /^bean:([^?]+)(?:\?(?:.*&)?method=([^&]+))?/i.exec(step.target);
    return m ? { bean: m[1], method: m[2] ? decodeURIComponent(m[2]).replace(/\(.*$/, '') : '' } : null;
  }

  // A route's steps with every direct:/seda:/vm: call followed into the route that starts with it.
  // all: [{ route, file }] (routes of every Route file). A followed call gets .follow
  // ({ id, from, file, line, steps }); one with no such route gets .missing; one back into a route
  // already on the way gets .loop; deeper than maxDepth gets .deep.
  // Every step gets .file: the file it is in (startFile for the start route's own steps).
  function followRoutes(start, all, startFile, maxDepth = 8) {
    // A call is matched to the route whose <from uri> has its name, else to the route with that id.
    const index = new Map();
    const byId = new Map();
    for (const x of all) {
      for (const name of fromUris(x.route).map(internalName)) if (name && !index.has(name)) index.set(name, x);
      if (x.route.id && !byId.has(x.route.id)) byId.set(x.route.id, x);
    }
    let followed = 0;
    const walk = (list, trail, file) => list.map(s => {
      const out = { ...s, file, children: walk(s.children, trail, file) };
      const name = SENDERS.has(s.kind) ? internalName(s.target) : null;
      if (name) {
        const hit = index.get(name) || byId.get(name);
        const by = index.get(name) ? 'from' : 'id';
        if (!hit) out.missing = name;
        else if (trail.includes(hit.route)) out.loop = { id: hit.route.id, file: hit.file, line: hit.route.line, by, ref: !!hit.ref };
        else if (trail.length > maxDepth) out.deep = true;
        else {
          followed++;
          out.follow = {
            id: hit.route.id, from: hit.route.from, file: hit.file, line: hit.route.line, by, ref: !!hit.ref,
            steps: walk(hit.route.steps, [...trail, hit.route], hit.file),
          };
        }
      }
      return out;
    });
    const result = walk(start.steps, [start], startFile);
    return { steps: result, followed };
  }

  // Spring bean definitions as written in a file: <bean id="x" class="a.b.C"/> (also <beans:bean>, and
  // the names in name="x, y"), <bean id="x" parent="y"/> and <alias name="y" alias="x"/>:
  // [{ id, cls, parent, aliasOf, profile, line }]. profile: of the <beans profile="…"> around it.
  function beanDefs(src) {
    const defs = [];
    const walk = (node, profile) => {
      for (const c of node.children) {
        const { id, name, parent, alias } = c.attrs;
        if (c.name === 'bean' && (c.attrs.class || parent)) {
          const ids = [id, ...String(name || '').split(/[\s,;]+/)].filter(Boolean);
          for (const x of new Set(ids)) defs.push({ id: x, cls: (c.attrs.class || '').trim(), parent: parent || '', aliasOf: '', profile, line: c.line });
        } else if (c.name === 'alias' && name && alias) {
          defs.push({ id: alias, cls: '', parent: '', aliasOf: name, profile, line: c.line });
        }
        const own = c.name === 'beans' && c.attrs.profile ? c.attrs.profile.trim().split(/[\s,;]+/).join(', ') : '';
        walk(c, [profile, own].filter(Boolean).join(' & '));
      }
    };
    walk(parseXml(src), '');
    return defs;
  }

  // Two profile texts that can be active together: either has none, or they share a name.
  const profilesMeet = (a, b) => !a || !b || a.split(/, | & /).some(x => b.split(/, | & /).includes(x));

  // The definitions of one or more files (each with its own .file), with the class of a bean that has
  // only a parent, and of an alias, taken from the bean it names: in the same file first, and of a
  // profile that can be active with it. Adds via ('', 'parent' or 'alias'), chain (the files
  // of the beans it went through, without its own); cls stays '' when that bean is not there.
  function resolveBeans(defs) {
    const byId = new Map();
    for (const d of defs) byId.set(d.id, [...(byId.get(d.id) || []), d]);
    const origin = (d, trail) => {
      const name = d.aliasOf || (d.cls ? '' : d.parent);
      if (!name) return [d];
      const fits = (byId.get(name) || []).filter(x => !trail.includes(x) && profilesMeet(x.profile, d.profile));
      for (const next of [...fits.filter(x => x.file === d.file), ...fits.filter(x => x.file !== d.file)]) {
        const path = origin(next, [...trail, next]);
        if (path) return [d, ...path];
      }
      return null;
    };
    return defs.map(d => {
      const path = origin(d, [d]);
      return {
        ...d, cls: path ? path[path.length - 1].cls : '', via: d.aliasOf ? 'alias' : d.cls ? '' : 'parent',
        chain: path ? [...new Set(path.slice(1).map(x => x.file))].filter(x => x !== d.file) : [],
      };
    });
  }

  // The beans of one file whose class is known.
  function parseBeans(src) {
    return resolveBeans(beanDefs(src)).filter(b => b.cls);
  }

  // The bean a step uses: { name } to look up in the bean definitions, or { cls } when the step names
  // the class itself; with the method it calls ('process' for a Processor), else ''.
  //   <to uri="bean:x?method=m"/>, <bean ref="x" method="m"/>, <bean beanType="a.b.C"/>,
  //   <process ref="x"/>, <to uri="class:a.b.C"/>, <to uri="ref:x"/>
  function beanRef(step) {
    if (step.kind === 'process' && step.target) return { name: step.target, method: 'process' };
    if (step.kind === 'bean' && step.bean && step.bean.bean) {
      const b = step.bean.bean;
      return /\./.test(b) ? { cls: b, method: step.bean.method } : { name: b, method: step.bean.method };
    }
    if (!SENDERS.has(step.kind)) return null;
    const b = beanCall(step);
    if (b) return { name: b.bean, method: b.method };
    const m = /^(class|ref):([^?]+)(?:\?(?:.*&)?method=([^&]+))?/i.exec(step.target);
    if (!m) return null;
    const method = m[3] ? decodeURIComponent(m[3]).replace(/\(.*$/, '') : '';
    return m[1].toLowerCase() === 'class' ? { cls: m[2], method } : { name: m[2], method };
  }

  // The Velocity or FreeMarker template a step uses: <to uri="velocity:templates/x.vm?encoding=UTF-8"/> or
  // "freemarker:templates/x.ftl" -> { scheme: "velocity", resource: "templates/x.vm", dynamic }; null for other
  // steps. Also velocity://, velocity:classpath: and velocity:file:.
  // dynamic: part of the name (${…} or {{…}}) is only known when the application runs.
  function templateRef(step) {
    const m = SENDERS.has(step.kind) && /^(velocity|freemarker):(?:\/\/)?((?:\$\{[^}]*\}|\{\{[^}]*\}\}|[^?])*)/i.exec(String(step.target || '').trim());
    if (!m || /^(https?|bean|ref):/i.test(m[2])) return null;
    const resource = m[2].replace(/^(classpath|file):/i, '').replace(/^(\.?\/)+/, '').trim();
    return resource ? { scheme: m[1].toLowerCase(), resource, dynamic: /\$\{|\{\{/.test(resource) } : null;
  }

  // The templates a route uses, at any depth, each once: [{ resource, dynamic, line }].
  function routeTemplates(route) {
    const out = [];
    const walk = list => {
      for (const s of list) {
        const t = templateRef(s);
        if (t && !out.some(x => x.resource === t.resource)) out.push({ ...t, line: s.line });
        walk(s.children);
      }
    };
    walk(route.steps || []);
    return out;
  }

  // The other routes a route calls: the endpoint names of its direct:/seda:/vm: sends, at any depth
  // (inside choice, doTry, …), each once, in order.
  function routeCalls(route) {
    const out = [];
    const walk = list => {
      for (const s of list) {
        const name = SENDERS.has(s.kind) ? internalName(s.target) : null;
        if (name && !out.includes(name)) out.push(name);
        walk(s.children);
      }
    };
    walk(route.steps || []);
    return out;
  }

  // The beans a route uses by name (bean:x, <bean ref="x">, <process ref="x">, ref:x), at any depth,
  // each once, in order. Steps naming a class (class:a.b.C, beanType) are left out: no lookup needed.
  function routeBeans(route) {
    const out = [];
    const walk = list => {
      for (const s of list) {
        const b = beanRef(s);
        if (b && b.name && !out.includes(b.name)) out.push(b.name);
        walk(s.children);
      }
    };
    walk(route.steps || []);
    return out;
  }

  // The release number in a name, as [1, 2] for R1.2_submitRoute, or null: after R, Rel, Release, V, Ver or
  // Version (R1.2, r1_2, V2, submitRouteR1.2, payment-v-1.1), else a dotted number alone (payment-spl-1.1).
  function releaseIn(name) {
    const text = String(name || '');
    const m = /(?:(?<![A-Za-z0-9])(?:release|rel|version|ver|r|v)|(?<=[a-z])(?:Release|Rel|Version|Ver|R|V))[-_. ]?(\d+(?:[._-]\d+(?![A-Za-z\d]))*)/.exec(text)
      || /(?<![A-Za-z0-9])(?:RELEASE|Release|REL|Rel|VERSION|Version|VER|Ver|R|V)[-_. ]?(\d+(?:[._-]\d+(?![A-Za-z\d]))*)/.exec(text)
      || /(?<![A-Za-z0-9.])(\d+(?:\.\d+)+)(?![A-Za-z\d])/.exec(text);
    return m ? m[1].split(/[._-]/).map(Number) : null;
  }

  // A route's release: from its id, else its From URI (direct: and the like), its file's name, or the nearest
  // folder that is named after a release (routes/R1.2/submit.xml). Of "1" and "1.1", the fuller one.
  function routeRelease({ id, uri, path }) {
    const folders = String(path || '').split('/');
    const file = folders.pop().replace(/\.[A-Za-z]+$/, '');
    const folder = folders.reverse().find(f => /^(release|rel|version|ver|r|v)?[-_. ]?\d+([._-]\d+)*$/i.test(f) && releaseIn(f));
    const all = [id, internalName(uri), file, folder].map(releaseIn).filter(Boolean);
    return all.reduce((a, b) => (b.length > a.length && a.every((n, i) => n === b[i]) ? b : a), all[0]) || null;
  }

  function compareReleases(a, b) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
    return 0;
  }

  // Routes ({ id, uri, path }) newest release first, by number (1.10 after 1.9); those without a release last,
  // in the order given. Each gets release ("1.10" or "") and latest: whether it has the highest release
  // (several can), false when all have the same one or there is only one route.
  function sortByRelease(routes) {
    const list = routes.map(route => ({ route, rel: routeRelease(route) }));
    list.sort((a, b) => (a.rel && b.rel ? compareReleases(b.rel, a.rel) : (a.rel ? 0 : 1) - (b.rel ? 0 : 1)));
    const top = list.length ? list[0].rel : null;
    const isTop = x => !!(top && x.rel && compareReleases(x.rel, top) === 0);
    const differ = !list.every(isTop);
    return list.map(x => ({ ...x.route, release: x.rel ? x.rel.join('.') : '', latest: differ && isTop(x) }));
  }

  const api = { releaseIn, routeRelease, sortByRelease, parseXml, parseRoutes, followRoutes, fromUris, internalName, beanCall, beanDefs, resolveBeans, profilesMeet, parseBeans, beanRef, routeCalls, routeBeans, templateRef, routeTemplates };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.StoryZCamel = api;
})();
