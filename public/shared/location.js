// Turns a user-supplied file location into a Bitbucket raw-content URL.
// Supports Bitbucket Server / Data Center and Bitbucket Cloud.
// Shared by the browser page and the Node tests, so it must not use Node-only APIs.
(function () {
  'use strict';

  class LocationError extends Error {}

  function isCloud(cfg) {
    return /(^|\.)bitbucket\.org$/i.test(new URL(cfg.baseUrl).hostname);
  }

  function encodePath(path) {
    return path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  }

  function cleanPath(path) {
    const p = decodeURIComponent(path).replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
    if (!p) throw new LocationError('File path is empty.');
    if (p.split('/').some(s => s === '..')) throw new LocationError('File path must not contain "..".');
    return p;
  }

  function checkBaseUrl(cfg) {
    if (!cfg.baseUrl) throw new LocationError('Enter the Bitbucket URL in the login section.');
    if (!/^https?:\/\/[^/\s]+/i.test(cfg.baseUrl)) throw new LocationError('The Bitbucket URL must start with http:// or https://.');
  }

  // Returns { project, repo, ref, path, browseUrl, rawUrl }.
  function resolveLocation(location, cfg) {
    const input = String(location || '').trim();
    if (!input) throw new LocationError('Enter the EndPoint Java file location.');
    checkBaseUrl(cfg);

    const base = new URL(cfg.baseUrl);
    const baseStr = cfg.baseUrl.replace(/\/+$/, '');
    const cloud = isCloud(cfg);
    let project, repo, ref, path;

    if (/^https?:\/\//i.test(input)) {
      const u = new URL(input);
      // Only ever send the login to the configured Bitbucket host.
      if (u.hostname.toLowerCase() !== base.hostname.toLowerCase()) {
        throw new LocationError(`URL host "${u.hostname}" does not match the Bitbucket URL host "${base.hostname}".`);
      }
      if (cloud) {
        // https://bitbucket.org/{workspace}/{repo}/src/{ref}/{path}
        const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:src|raw)\/([^/]+)\/(.+)$/);
        if (!m) throw new LocationError('Unrecognised Bitbucket Cloud URL. Expected https://bitbucket.org/<workspace>/<repo>/src/<branch>/<path>.');
        [, project, repo, ref, path] = m;
        ref = decodeURIComponent(u.searchParams.get('at') || ref);
      } else {
        // https://host[/context]/projects/{P}/repos/{r}/browse/{path}?at=refs/heads/{branch}
        // https://host[/context]/users/{u}/repos/{r}/browse/{path}
        const m = u.pathname.match(/\/(projects|users)\/([^/]+)\/repos\/([^/]+)\/(?:browse|raw)\/(.+)$/);
        if (!m) throw new LocationError('Unrecognised Bitbucket URL. Expected .../projects/<KEY>/repos/<repo>/browse/<path>.');
        project = m[1] === 'users' ? `~${m[2]}` : m[2];
        repo = m[3];
        path = m[4];
        ref = u.searchParams.get('at') || cfg.branch || '';
      }
    } else {
      // A plain path inside the default project/repo.
      if (!cfg.project || !cfg.repo) {
        throw new LocationError('Paste a full Bitbucket file URL, or fill in the default project and repo to use plain paths.');
      }
      project = cfg.project;
      repo = cfg.repo;
      path = input;
      ref = cfg.branch || '';
    }

    path = cleanPath(path);
    const p = encodeURIComponent(project);
    const r = encodeURIComponent(repo);
    let rawUrl, browseUrl;

    if (cloud) {
      if (!ref) throw new LocationError('Bitbucket Cloud needs a branch: fill in the default branch or paste a full URL.');
      rawUrl = `https://api.bitbucket.org/2.0/repositories/${p}/${r}/src/${encodeURIComponent(ref)}/${encodePath(path)}`;
      browseUrl = `${baseStr}/${p}/${r}/src/${encodeURIComponent(ref)}/${encodePath(path)}`;
    } else {
      const at = ref ? `?at=${encodeURIComponent(ref)}` : '';
      rawUrl = `${baseStr}/rest/api/1.0/projects/${p}/repos/${r}/raw/${encodePath(path)}${at}`;
      browseUrl = `${baseStr}/projects/${p}/repos/${r}/browse/${encodePath(path)}${at}`;
    }

    return { project, repo, ref, path, rawUrl, browseUrl };
  }

  // Joins parts into the Bitbucket "browse" URL of a file:
  // Bitbucket URL + project + repository + location + path + file name + extension (+ branch).
  // extension: added unless the file name already ends with it; "" adds none. Without an
  // extension part, a file name that has no extension gets ".java".
  function buildFileUrl(parts) {
    const cfg = { baseUrl: String(parts.baseUrl || '').trim() };
    checkBaseUrl(cfg);
    const project = String(parts.project || '').trim();
    const repo = String(parts.repo || '').trim();
    const branch = String(parts.branch || '').trim();
    if (!project || !repo) throw new LocationError('Fill in Project and Repository.');
    let name = String(parts.fileName || '').trim().replace(/^[\\/]+/, '');
    if (!name) throw new LocationError('Fill in File.');
    if (parts.extension === undefined) {
      if (!/\.[A-Za-z0-9]+$/.test(name)) name += '.java';
    } else {
      const ext = String(parts.extension).trim().replace(/^\.?/, '.');
      if (ext !== '.') {
        if (!/^\.[A-Za-z0-9_-]+$/.test(ext)) throw new LocationError('Extension may only contain letters, digits, "-" and "_", e.g. .java');
        if (!name.toLowerCase().endsWith(ext.toLowerCase())) name += ext;
      }
    }
    const segments = [parts.location, parts.path, name]
      .flatMap(s => String(s || '').replace(/\\/g, '/').split('/'))
      .map(s => s.trim())
      .filter(Boolean);
    if (segments.includes('..')) throw new LocationError('Path must not contain "..".');
    const filePath = segments.map(encodeURIComponent).join('/');
    const base = cfg.baseUrl.replace(/\/+$/, '');
    const p = encodeURIComponent(project);
    const r = encodeURIComponent(repo);
    if (isCloud(cfg)) {
      if (!branch) throw new LocationError('Bitbucket Cloud needs a branch.');
      return `${base}/${p}/${r}/src/${encodeURIComponent(branch)}/${filePath}`;
    }
    // "/" is allowed in a query string; leaving it readable keeps branch names like release/1.2 legible.
    const at = branch ? `?at=${encodeURIComponent(branch).replace(/%2F/gi, '/')}` : '';
    return `${base}/projects/${p}/repos/${r}/browse/${filePath}${at}`;
  }

  // The folder of the Command classes for a Controller file: the Controller's folder without its
  // last "api" folder (and anything after it), plus processing/impl. For example
  // banking-api/src/main/java/com/api/SubmitController.java -> banking-api/src/main/java/com/processing/impl
  function commandPathFrom(controllerFilePath) {
    const segs = String(controllerFilePath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    segs.pop();  // the file name
    const i = segs.map(x => x.toLowerCase()).lastIndexOf('api');
    return [...(i >= 0 ? segs.slice(0, i) : segs), 'processing', 'impl'].join('/');
  }

  // The REST URL listing every file under a folder (all levels), first page. where: { project, repo, ref, folder }.
  // Bitbucket Server: /files (paths relative to the folder); Cloud: /src with max_depth (full paths).
  function fileListUrl(where, cfg) {
    checkBaseUrl(cfg);
    const p = encodeURIComponent(where.project);
    const r = encodeURIComponent(where.repo);
    const folder = encodePath(String(where.folder || ''));
    if (isCloud(cfg)) {
      const ref = encodeURIComponent(where.ref || 'HEAD');
      return `https://api.bitbucket.org/2.0/repositories/${p}/${r}/src/${ref}/${folder ? folder + '/' : ''}?max_depth=50&pagelen=100`;
    }
    const at = where.ref ? `&at=${encodeURIComponent(where.ref)}` : '';
    return `${cfg.baseUrl.replace(/\/+$/, '')}/rest/api/1.0/projects/${p}/repos/${r}/files${folder ? '/' + folder : ''}?limit=1000${at}`;
  }

  // Reads one page of a file listing: { files: [paths from the repository root], next: next page's URL or null }.
  function parseFileList(body, url, cloud, folder = '') {
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      throw new LocationError('Bitbucket did not return a file listing.');
    }
    if (cloud) {
      const values = Array.isArray(data.values) ? data.values : [];
      return { files: values.filter(v => v.type === 'commit_file').map(v => String(v.path)), next: data.next || null };
    }
    if (!Array.isArray(data.values)) throw new LocationError('Bitbucket did not return a file listing.');
    const prefix = String(folder || '').replace(/^\/+|\/+$/g, '');
    const files = data.values.map(v => (prefix ? `${prefix}/${v}` : String(v)));
    let next = null;
    if (data.isLastPage === false && data.nextPageStart != null) {
      const u = new URL(url);
      u.searchParams.set('start', data.nextPageStart);
      next = u.toString();
    }
    return { files, next };
  }

  // Whether a file fits an entry of a folder box: a folder name ("util"), also with * ("remit*"), or
  // folders in a row ("base/remittance"), at any level of its path; or a file name pattern
  // ("*Processor.java"), in any folder, or anywhere under one ("base/*Processor.java"). Case is not minded.
  function folderTest(entry) {
    const parts = entry.split('/').filter(Boolean).map(globToRegExp);
    const file = /\.(java|xml|vm|ftl)$/i.test(entry) ? parts.pop() : null;
    return p => {
      const folders = p.split('/');
      const name = folders.pop();
      if (file && !file.test(name)) return false;
      if (!parts.length) return !!file;
      return folders.some((_, i) => parts.every((rx, k) => i + k < folders.length && rx.test(folders[i + k])));
    };
  }

  // The files ending in ext that fit one of the entries, each once: those of the first entry first, so
  // a limit on how many are read leaves out the less likely ones.
  // ext: one ending, or a list of them.
  function filesInFolders(paths, entries, ext) {
    const files = paths.filter(p => [].concat(ext).some(x => p.toLowerCase().endsWith(x)));
    return [...new Set(entries.flatMap(e => files.filter(folderTest(e))))];
  }

  // Folders with files named …Processor.java, …Util.java or …Utils.java that none of the entries cover:
  // [{ name, count, kinds, entry }], kinds being the file name patterns found there ("*Util.java"),
  // most files first. A version or "impl" folder counts for the one above it (remittance/v2 -> remittance).
  // entry: what to add to the box: the folder, or only its files of these kinds when it holds mostly others.
  const HELPER_FILE = /(Processor|Utils?)\.java$/;
  function helperFolders(paths, entries) {
    const tests = entries.map(folderTest);
    const found = new Map();
    for (const p of paths) {
      const kind = HELPER_FILE.exec(p);
      if (!kind || isTestFile(p) || tests.some(t => t(p))) continue;
      const folders = p.split('/').slice(0, -1);
      while (folders.length > 1 && /^(v?\d[\d._]*|impl)$/i.test(folders[folders.length - 1])) folders.pop();
      const name = folders.pop();
      if (!name) continue;
      if (!found.has(name)) found.set(name, { name, count: 0, kinds: new Set() });
      found.get(name).count++;
      found.get(name).kinds.add(`*${kind[0]}`);
    }
    const all = new Map();  // every Java file under a folder, at any depth
    for (const p of paths) {
      if (!p.endsWith('.java') || isTestFile(p)) continue;
      for (const f of new Set(p.toLowerCase().split('/').slice(0, -1))) all.set(f, (all.get(f) || 0) + 1);
    }
    const broad = (name, n) => { const total = all.get(name.toLowerCase()); return total > 10 && total > 5 * n; };
    return [...found.values()].map(({ name, count, kinds: set }) => {
      const kinds = [...set].sort();
      return { name, count, kinds, entry: broad(name, count) ? kinds.map(k => `${name}/${k}`).join(', ') : name };
    }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  // A file of the tests (src/test/...), not of the application.
  function isTestFile(path) {
    return /(^|\/)src\/test\//i.test(path);
  }

  // The Java file of a class named in an XML file (e.g. a Spring <bean class>), in the same module:
  // the XML's folders before src/main (or before resources), then src/main/java and the package.
  //   spl-src/src/main/resources/AA.xml + com.base.procssor.ValidateSubmitProcessor
  //   -> spl-src/src/main/java/com/base/procssor/ValidateSubmitProcessor.java
  // An inner class (a.b.Outer$Inner) is in Outer.java. Returns null for a name that is not a class.
  function javaPathFor(xmlFilePath, className) {
    const cls = String(className || '').trim();
    if (!/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(cls)) return null;
    const segs = String(xmlFilePath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    segs.pop();  // the file name
    let root;
    const lower = segs.map(s => s.toLowerCase());
    const src = lower.findIndex((s, i) => s === 'src' && lower[i + 1] === 'main');
    if (src >= 0) root = segs.slice(0, src);
    else if (lower.includes('resources')) root = segs.slice(0, lower.lastIndexOf('resources'));
    else root = segs;
    const parts = cls.split('.');
    parts[parts.length - 1] = parts[parts.length - 1].split('$')[0];
    return [...root, 'src', 'main', 'java', ...parts].join('/') + '.java';
  }

  // Looks classes up in a repository's whole file list. The result is a function (xmlPath, className) ->
  //   { path, how: 'module', others }  in the module of the XML file (see javaPathFor)
  //   { path, how: 'repo', others }    same package and class in another module; of several, the
  //                                    nearest to the XML file (others: the rest)
  //   { path, how: 'name' }            the only class of that name, in another package
  //   { several: [paths] }             more than one class of that name: not a choice to make here
  //   null                             no such class. Test files count only when there is nothing else.
  function javaFinder(paths) {
    const byName = new Map();
    for (const p of paths) {
      if (!/\.java$/.test(p)) continue;
      const name = p.slice(p.lastIndexOf('/') + 1);
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(p);
    }
    const notTests = list => { const main = list.filter(p => !isTestFile(p)); return main.length ? main : list; };
    return (xmlPath, className) => {
      const expected = javaPathFor(xmlPath, className);
      if (!expected) return null;
      const parts = className.trim().split('$')[0].split('.');
      const name = parts[parts.length - 1] + '.java';
      const all = byName.get(name) || [];
      const rel = parts.slice(0, -1).join('/') + '/' + name;
      const same = parts.length > 1 ? all.filter(p => p === rel || p.endsWith('/' + rel)) : [];
      if (all.includes(expected)) return { path: expected, how: 'module', others: same.filter(p => p !== expected && !isTestFile(p)) };
      const near = p => { const a = p.split('/'), b = xmlPath.split('/'); let n = 0; while (n < a.length && a[n] === b[n]) n++; return n; };
      const [path, ...others] = notTests(same).sort((a, b) => near(b) - near(a) || a.localeCompare(b));
      if (path) return { path, how: 'repo', others };
      const named = notTests(all);
      return named.length === 1 ? { path: named[0], how: 'name', others: [] } : named.length ? { several: named } : null;
    };
  }

  // The module of a file: its folders before src/main (or src/test), else before resources.
  function moduleOf(path) {
    const m = /^(.*?)(?:^|\/)(?:src\/(?:main|test)|resources)\//i.exec(path);
    return m ? m[1] : path.split('/').slice(0, -1).join('/');
  }
  // The name a template is called by: its path under the resources folder, else from its template(s) folder.
  function templateName(path) {
    const m = /(?:^|\/)resources\/(.+)$/i.exec(path) || /(?:^|\/)(templates?\/.+)$/i.exec(path);
    return m ? m[1] : path.split('/').pop();
  }

  // Looks templates (and other resources) up in a file list, like javaFinder: (xmlPath, "templates/x.vm") ->
  //   { path, how: 'module' | 'repo', others }  a file whose path ends in that name, in the module of the
  //                                             XML file or another one (others: the rest)
  //   { path, how: 'name', others: [] }         only the file name fits, and only one file has it
  //   { several: [paths] } or null
  function templateFinder(paths) {
    const byName = new Map();
    for (const p of paths) {
      if (/\.java$/i.test(p)) continue;
      const name = p.slice(p.lastIndexOf('/') + 1);
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(p);
    }
    return (xmlPath, resource) => {
      const every = byName.get(resource.split('/').pop()) || [];
      const main = every.filter(p => !isTestFile(p));
      const all = main.length ? main : every;
      const home = moduleOf(xmlPath);
      const rank = p => (moduleOf(p) === home ? 0 : 2) + (templateName(p) === resource ? 0 : 1);
      const [path, ...others] = all.filter(p => p === resource || p.endsWith('/' + resource)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
      if (path) return { path, how: moduleOf(path) === home ? 'module' : 'repo', others };
      return all.length === 1 ? { path: all[0], how: 'name', others: [] } : all.length ? { several: all } : null;
    };
  }

  // A cheap authenticated request that confirms the URL and login work.
  function loginCheckUrl(cfg) {
    checkBaseUrl(cfg);
    return isCloud(cfg)
      ? 'https://api.bitbucket.org/2.0/user'
      : `${cfg.baseUrl.replace(/\/+$/, '')}/rest/api/1.0/projects?limit=1`;
  }

  // Turns the proxy's reply ({ status, contentType, body }) into an error message, or null if it is usable.
  function responseProblem(reply, notFound) {
    const hints = {
      401: 'Bitbucket rejected the login. Check the user ID and password (or access token).',
      403: 'This login has no read access here.',
      404: notFound,
      429: 'Bitbucket asked to slow down (too many requests), also after waiting. Try again in a few minutes.',
      407: 'The company proxy asked for a login (407 Proxy Authentication Required). With the Python server, start it with --proxy direct (on the VPN) or --proxy http://user:password@proxy-host:port.',
    };
    if (reply.status < 200 || reply.status >= 300) return hints[reply.status] || `Bitbucket returned HTTP ${reply.status}.`;
    if (/text\/html/i.test(reply.contentType || '')) {
      return 'Bitbucket returned an HTML page instead of data. Usually this means it redirected to a login page: check the login, or your Bitbucket may require SSO (then use an HTTP access token as the password).';
    }
    return null;
  }

  // A file name with "*" (e.g. payment*.xml) stands for every file in its folder that fits it.
  function hasWildcard(name) {
    return String(name || '').includes('*');
  }

  // "*" matches any run of characters; the rest of the name is literal. Case is not minded.
  function globToRegExp(pattern) {
    const literal = s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('^' + String(pattern).split('*').map(literal).join('.*') + '$', 'i');
  }

  // The REST URL listing a folder's first page. where: { project, repo, ref, folder }.
  function folderListUrl(where, cfg) {
    checkBaseUrl(cfg);
    const p = encodeURIComponent(where.project);
    const r = encodeURIComponent(where.repo);
    const folder = encodePath(String(where.folder || ''));
    if (isCloud(cfg)) {
      if (!where.ref) throw new LocationError('Bitbucket Cloud needs a branch.');
      return `https://api.bitbucket.org/2.0/repositories/${p}/${r}/src/${encodeURIComponent(where.ref)}/${folder ? folder + '/' : ''}?pagelen=100`;
    }
    const at = where.ref ? `&at=${encodeURIComponent(where.ref)}` : '';
    return `${cfg.baseUrl.replace(/\/+$/, '')}/rest/api/1.0/projects/${p}/repos/${r}/browse${folder ? '/' + folder : ''}?limit=1000${at}`;
  }

  // Reads one page of a folder listing: { files: [file names, no folders], next: next page's URL or null }.
  function parseFolderListing(body, url, cloud) {
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      throw new LocationError('Bitbucket did not return a folder listing.');
    }
    if (cloud) {
      const values = Array.isArray(data.values) ? data.values : [];
      return { files: values.filter(v => v.type === 'commit_file').map(v => String(v.path).split('/').pop()), next: data.next || null };
    }
    const page = data.children;
    if (!page || !Array.isArray(page.values)) throw new LocationError('That path is not a folder in Bitbucket.');
    const files = page.values.filter(v => v.type === 'FILE').map(v => v.path && (v.path.name || v.path.toString)).filter(Boolean);
    let next = null;
    if (page.isLastPage === false && page.nextPageStart != null) {
      const u = new URL(url);
      u.searchParams.set('start', page.nextPageStart);
      next = u.toString();
    }
    return { files, next };
  }

  const api = {
    resolveLocation, buildFileUrl, commandPathFrom, loginCheckUrl, responseProblem, isCloud, LocationError,
    hasWildcard, globToRegExp, folderListUrl, parseFolderListing, javaPathFor, javaFinder, fileListUrl, parseFileList, filesInFolders, helperFolders, isTestFile, templateName, templateFinder,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.StoryZLocation = api;
})();
