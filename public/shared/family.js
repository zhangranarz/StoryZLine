// Repositories that extend another one (spl-payments extends spl-core): a family is such a repository
// and its base(s), [{ project, repo }, …], the extending one first. What the first has wins.
// A file of the first is named by its path; one of a base by "@base/PROJECT/repo/path", so the files of a
// family can be looked up together. Pure functions, shared by the browser page and the Node tests.
(function () {
  'use strict';

  const MARK = '@base/';
  const sameRepo = (a, b) => !!a && !!b && a.project === b.project && a.repo === b.repo;
  const nameOf = r => `${r.project}/${r.repo}`;

  // "spl-core" (in the same project) or "PROJ/spl-core" -> { project, repo }; null when empty or not a name.
  function parseRepo(text, project) {
    const parts = String(text || '').trim().replace(/^\/+|\/+$/g, '').split(/\s*\/\s*/);
    if (!parts[0] || parts.length > 2) return null;
    return parts.length === 2 ? { project: parts[0], repo: parts[1] } : { project, repo: parts[0] };
  }

  // The family of a repository. baseOf(repository): its base, or null. A circle ends where it began.
  function familyOf(first, baseOf) {
    const out = [{ project: first.project, repo: first.repo }];
    for (let next = baseOf(first); next && !out.some(r => sameRepo(r, next)); next = baseOf(next)) out.push({ project: next.project, repo: next.repo });
    return out;
  }

  // A file's name as seen from `home`, and back: { project, repo, path }.
  function nameFrom(home, where, path) {
    return sameRepo(home, where) ? path : `${MARK}${encodeURIComponent(where.project)}/${encodeURIComponent(where.repo)}/${path}`;
  }
  function locate(file, home) {
    if (!file.startsWith(MARK)) return { project: home.project, repo: home.repo, path: file };
    const [project, repo, ...path] = file.slice(MARK.length).split('/');
    return { project: decodeURIComponent(project), repo: decodeURIComponent(repo), path: path.join('/') };
  }

  // package/Class.java of a file of the application, or templates/x.vm (.ftl), whatever its module; '' for other files.
  const classPath = p => (/(?:^|\/)src\/main\/(?:java\/(?=.+\.java$)|resources\/(?=.+\.(?:vm|ftl)$))(.+)$/.exec(p) || [])[1] || '';

  // Every file of a family (lists: [{ project, repo, files }], the extending one first), without the
  // classes and templates of a base that are also in a repository before it.
  function mergeFiles(lists) {
    const out = [];
    const classes = new Set();
    for (const list of lists) {
      const own = [];
      for (const p of list.files) {
        const cls = classPath(p);
        if (cls && classes.has(cls)) continue;
        if (cls) own.push(cls);
        out.push(nameFrom(lists[0], list, p));
      }
      for (const c of own) classes.add(c);
    }
    return out;
  }

  // Rows of a list of the whole family, each with its level (0: the extending repository, 1: its base, …).
  // keysOf(row): what it defines; a row that defines something a lower level also does is overridden (true);
  // the winning row gets overrides: the levels it replaces. same(a, b): a further condition, if any.
  function markOverrides(rows, keysOf, same = () => true) {
    const byKey = new Map();
    for (const r of rows) {
      r.overridden = false;
      r.overrides = [];
      for (const k of keysOf(r)) byKey.set(k, [...(byKey.get(k) || []), r]);
    }
    for (const list of byKey.values()) {
      for (const r of list) {
        const winner = list.filter(x => x.level < r.level && same(x, r)).sort((a, b) => a.level - b.level)[0];
        if (!winner) continue;
        r.overridden = true;
        if (!winner.overrides.includes(r.level)) winner.overrides = [...winner.overrides, r.level].sort();
      }
    }
    return rows;
  }

  // What the rows of each list define.
  const routeKeys = r => [r.id && `id ${r.id}`, ...(r.froms && r.froms.length ? r.froms : [r.from]).filter(Boolean).map(u => `from ${u.split('?')[0]}`)].filter(Boolean);
  const endpointKeys = r => (r.methods || 'ANY').split(/,\s*/).map(m => `${m} ${r.path.replace(/\{[^}]*\}/g, '{}')}`);

  const api = { sameRepo, nameOf, parseRepo, familyOf, nameFrom, locate, mergeFiles, markOverrides, routeKeys, endpointKeys };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.StoryZFamily = api;
})();
