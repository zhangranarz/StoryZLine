// Reads the value of a field, e.g. serviceVersionNumber, out of a Velocity (.vm) or FreeMarker (.ftl) template.
// A template is not valid JSON or XML until it is filled in, so the field is looked for by its name, at any
// depth. Pure functions, shared by the browser page and the Node tests.
(function () {
  'use strict';

  const blank = m => m.replace(/[^\n]/g, ' ');

  // The text without comments (line numbers stay right). "##" starts a comment in Velocity only.
  function withoutComments(src, velocity) {
    const text = src.replace(/<#--[\s\S]*?-->|<!--[\s\S]*?-->/g, blank);
    return velocity ? text.replace(/#\*[\s\S]*?\*#/g, blank).replace(/##[^\n]*/g, blank) : text;
  }

  // The value that starts at `at`: "2.3", '2.3', \"2.3\" (JSON in a string) or 2.3. Quotes and commas inside
  // ${…} do not end it. Returns { raw, end }.
  function readValue(text, at) {
    const start = at + /^\s*/.exec(text.slice(at))[0].length;
    const open = (/^\\*["']/.exec(text.slice(start, start + 9)) || [''])[0];
    let i = start + open.length, depth = 0;
    for (; i < text.length; i++) {
      if (/^[$#]!?\{/.test(text.slice(i, i + 3)) && !depth) { depth = 1; i = text.indexOf('{', i); continue; }
      if (depth) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; continue; }
      if (open ? text.startsWith(open, i) : /[,}\]\n\r<>)]/.test(text[i])) break;
    }
    return { raw: text.slice(start + open.length, i).trim(), end: i + open.length };
  }

  // The values a field has in a template: [{ value, line, from }], each value once.
  // from: '' when written in the template; 'variable' when set there with #set or <#assign>; 'default' for the
  // fallback of ${x!"2.3"}; 'run time' when value is an expression, only known when the application runs.
  function fieldValues(src, field, velocity = true) {
    let text = withoutComments(String(src || ''), velocity);
    const lineAt = i => text.slice(0, i).split('\n').length;
    const name = field.replace(/[$.]/g, '\\$&');

    // Variables with a plain text or number: #set($v = "2.3"), <#assign v = "2.3">.
    const vars = new Map();
    text = text.replace(/#set\s*\(\s*\$!?\{?([\w.-]+)\}?\s*=\s*(?:"([^"$]*)"|'([^']*)'|([\d.]+))\s*\)|<#(?:assign|global|local)\s+([\w.]+)\s*=\s*(?:"([^"$]*)"|'([^'$]*)'|([\d.]+))\s*\/?>/g, (m, v1, a1, b1, c1, v2, a2, b2, c2, at) => {
      const v = v1 || v2;
      vars.set(v, [...(vars.get(v) || []), { value: [a1, b1, c1, a2, b2, c2].find(x => x !== undefined), line: lineAt(at) }]);
      return blank(m);
    });

    const out = [];
    const add = (value, line, from) => { if (!out.some(x => x.value === value)) out.push({ value, line, from }); };
    const addRaw = (raw, at) => {
      const line = lineAt(at);
      const expr = /^\$!?\{([\s\S]*)\}$/.exec(raw) || /^\$!?([A-Za-z][\w.-]*)$/.exec(raw);
      const known = expr && vars.get(expr[1].trim());
      if (known) { for (const k of known) add(k.value, line, 'variable'); return; }
      const fallback = expr && /^[^!?]*(?:!\s*|\?default\(\s*)(?:"([^"$]*)"|'([^'$]*)'|([\d.]+))\s*\)?$/.exec(expr[1]);
      if (fallback) add(fallback[1] ?? fallback[2] ?? fallback[3], line, 'default');
      else add(raw, line, /\$!?[A-Za-z{]|#(if|else|end)\b|<#/.test(raw) ? 'run time' : '');
    };

    // "field": value, field = value (an XML attribute), map.put("field", value).
    const before = `(?<![\\w.$-])`;
    const places = [];
    for (const m of text.matchAll(new RegExp(`${before}(?:\\\\*["'])?${name}(?:\\\\*["'])?\\s*[:=](?!=)|\\bput\\(\\s*["']${name}["']\\s*,`, 'gi'))) {
      places.push({ at: m.index, raw: readValue(text, m.index + m[0].length).raw });
    }
    // <field>value</field>, with or without a namespace.
    for (const m of text.matchAll(new RegExp(`<((?:[\\w-]+:)?${name})(?:\\s[^>]*)?>([\\s\\S]*?)</\\1\\s*>`, 'gi'))) places.push({ at: m.index, raw: m[2].trim() });
    for (const p of places.sort((a, b) => a.at - b.at)) addRaw(p.raw, p.at);

    // Only set as a variable of that name.
    if (!out.length) for (const k of vars.get(field) || []) add(k.value, k.line, 'variable');
    return out;
  }

  const isVelocity = path => !/\.ftl$/i.test(path);
  const serviceVersions = (src, path) => fieldValues(src, 'serviceVersionNumber', isVelocity(path));

  const api = { fieldValues, serviceVersions };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.StoryZTemplate = api;
})();
