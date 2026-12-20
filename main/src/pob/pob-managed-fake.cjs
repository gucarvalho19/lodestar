'use strict';
/**
 * A made-up "official repository" for the managed PoB2 copy (pob-managed.cjs): a manifest and a handful of invented
 * files, served by a fetch that never touches the network. Used by `npm run test:pob-managed` and by the simulated
 * backend (LODESTAR_COPILOT_MOCK=1), so the settings screen can be driven without GitHub and without a real PoB2.
 * Nothing here is a Path of Building file: the contents are placeholders with the names validatePobPath looks for.
 */
const crypto = require('node:crypto');
const { REPO, HOST } = require('./pob-managed.cjs');

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

/** [part, name, content]; the parts map to the repository folders the way the real manifest does. */
function inventedFiles(version) {
  return [
    ['default', 'changelog.txt', `VERSION[${version}]\ninvented changelog\n`],
    ['program', 'Launch.lua', `-- invented launcher ${version}\n`],
    ['program', 'Modules/Main.lua', '-- invented\nreturn {}\n'],
    ['program', 'Modules/Build.lua', '-- invented\nreturn {}\n'],
    ['program', 'Data/ModItem.lua', `-- invented data ${version}\nreturn {}\n`],
    ['program', 'Data/Gems.lua', '-- invented, same in every version\nreturn {}\n'],
    // As in the real manifest: the SHA-1 is of the CRLF form and the server sends LF (CRLF_NAMES below).
    ['program', 'Data/Global.lua', '-- invented\n-- three lines\nreturn {}\n'],
    ['tree', 'TreeData/0_1/tree.lua', '-- invented tree\nreturn {}\n'],
    ['runtime', 'lua51.dll', 'not a real dll'],
    ['runtime', 'lua/xml.lua', '-- invented\nreturn {}\n'],
    // Left out by the install: an image, a font and the program itself.
    ['program', 'Assets/icon.png', 'png'],
    ['runtime', 'SimpleGraphic/Fonts/font.tga', 'tga'],
    ['runtime', 'Path{space}of{space}Building-PoE2.exe', 'exe'],
  ];
}

const PART_PATH = { default: '', program: 'src/', tree: 'src/', runtime: 'runtime/' };
/** Files whose manifest SHA-1 is taken from the text with CRLF line endings. */
const CRLF_NAMES = new Set(['Data/Global.lua']);
const manifestSha1 = (f) => sha1(Buffer.from(CRLF_NAMES.has(f.name) ? f.content.replace(/\n/g, '\r\n') : f.content));

function manifestOf(version, files) {
  const lines = [
    "<?xml version='1.0' encoding='UTF-8'?>",
    '<PoBVersion>',
    `\t<Version number="${version}" />`,
    `\t<Source part="default" url="https://${HOST}/${REPO}/{branch}/" />`,
    `\t<Source part="runtime" platform="win32" url="https://${HOST}/${REPO}/{branch}/runtime/" />`,
    `\t<Source part="program" url="https://${HOST}/${REPO}/{branch}/src/" />`,
    `\t<Source part="tree" url="https://${HOST}/${REPO}/{branch}/src/" />`,
  ];
  for (const f of files) {
    const runtime = f.part === 'runtime' && /\.(dll|exe)$/.test(f.name) ? ' runtime="win32"' : '';
    lines.push(`\t<File name="${f.name}" part="${f.part}"${runtime} sha1="${f.sha1 || manifestSha1(f)}" />`);
  }
  lines.push('</PoBVersion>', '');
  return lines.join('\n');
}

/**
 * @param {object} [o]
 * @param {string} [o.version] the version the master branch publishes
 * @param {number} [o.delayMs] wait before each answer (the simulated backend shows progress)
 * @returns a site: { fetch, calls, publish(version), set(name, content), manifest(xml|null), fail, status, tag }
 */
function createFakePobSite({ version = '9.1.0', delayMs = 0 } = {}) {
  const site = {
    calls: [],
    /** true: every request throws (no network). */
    fail: false,
    /** Answer of file requests instead of 200 (429, 500...), with `headers`. */
    status: null,
    headers: {},
    /** false: the release tag has no manifest (only master). */
    tag: true,
    /** Called before each file answer (tests: cancel in the middle, fail after N). */
    onFile: null,
    version,
    files: [],
    manifestOverride: null,
  };
  site.publish = (v) => {
    site.version = v;
    site.files = inventedFiles(v).map(([part, name, content]) => ({ part, name, content }));
    site.manifestOverride = null;
    return site;
  };
  /** Changes what the server sends for a file without changing the manifest (a corrupted download). */
  site.corrupt = (name, content) => {
    const f = site.files.find((x) => x.name === name);
    f.sha1 = manifestSha1(f);
    f.content = content;
  };
  site.add = (part, name, content) => void site.files.push({ part, name, content });
  site.manifestXml = () => site.manifestOverride ?? manifestOf(site.version, site.files);
  site.publish(version);

  const answer = (status, body, headers = {}) => {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    return {
      ok: status >= 200 && status < 300,
      status,
      url: '',
      redirected: false,
      headers: { get: (k) => headers[String(k).toLowerCase()] ?? null },
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    };
  };

  site.fetch = async (url, init = {}) => {
    site.calls.push({ url: String(url), headers: init.headers || {}, redirect: init.redirect });
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    if (init.signal?.aborted) throw new Error('aborted');
    if (site.fail) throw new Error('getaddrinfo ENOTFOUND');
    const prefix = `https://${HOST}/${REPO}/`;
    if (!String(url).startsWith(prefix)) return answer(404, 'outside the fake site');
    const rest = String(url).slice(prefix.length);
    const slash = rest.indexOf('/');
    const ref = rest.slice(0, slash);
    const file = decodeURIComponent(rest.slice(slash + 1));
    if (ref !== 'master' && !(site.tag && ref === `v${site.version}`)) return answer(404, 'no such ref');
    if (file === 'manifest.xml') return answer(200, site.manifestXml());
    if (site.onFile) await site.onFile(file, init);
    if (init.signal?.aborted) throw new Error('aborted');
    if (site.status) return answer(site.status, 'no', site.headers);
    const hit = site.files.find((f) => PART_PATH[f.part] + f.name.replace(/\{space\}/g, ' ') === file);
    return hit ? answer(200, hit.content) : answer(404, 'no such file');
  };
  return site;
}

module.exports = { createFakePobSite, manifestOf, inventedFiles };
