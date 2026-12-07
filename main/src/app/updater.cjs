'use strict';
/**
 * Updater: checks the latest GitHub Release of the project (PROJECT_REPO in user-agent.cjs), downloads the right EXE
 * (installer or portable) and runs it.
 *
 * - Installed version (NSIS): downloads the installer, runs it silently (/S) and reopens the app.
 * - Portable version: downloads the new portable into the same folder and opens it.
 * Only accepts the EXE published for that release (Lodestar-<version>-instalador.exe / -portatil.exe, see
 * scripts/publish-release.ps1), only downloads from this repository's releases on github.com, checks the size and the
 * SHA-256 reported by GitHub (without a SHA-256 the update is refused).
 * GitHub answering 404 means "no update" (no release yet, or the repository is still private), never an error on screen.
 */
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { tr } = require('./lang.cjs');
const { PRODUCT_NAME, PROJECT_REPO, APP_USER_AGENT } = require('./user-agent.cjs');

const RELEASES_API = `https://api.github.com/repos/${PROJECT_REPO}/releases/latest`;
/** Longest wait for the release check, and longest time the installer download may go without receiving any data. */
const CHECK_TIMEOUT_MS = 15000;
const DOWNLOAD_STALL_MS = 60 * 1000;
const HEADERS = { 'User-Agent': APP_USER_AGENT, Accept: 'application/vnd.github+json' };

function parseVersion(v) {
  return String(v || '')
    .replace(/^v/i, '')
    .split(/[.-]/)
    .slice(0, 3)
    .map((n) => parseInt(n, 10) || 0);
}

function isNewer(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

/** EXE name published for a version: Lodestar-<version>-portatil.exe for the portable, -instalador.exe otherwise. */
function assetName(version, kind) {
  return `${PRODUCT_NAME}-${version}-${kind === 'portable' ? 'portatil' : 'instalador'}.exe`;
}

/**
 * The release EXE for this kind of install. Only the exact name of this product and of the release version (the tag
 * without "v") is accepted: an EXE of another product (such as the Guia do Exilado ones), of another version or a side file
 * (.blockmap) is ignored.
 */
function pickAsset(release, kind) {
  const version = String(release?.tag_name || '').replace(/^v/i, '');
  if (!version) return undefined;
  const want = assetName(version, kind).toLowerCase();
  return (release?.assets || []).find((a) => String(a?.name || '').toLowerCase() === want);
}

/**
 * Download address accepted: https on github.com (default port), inside this repository's releases. GitHub then
 * redirects to its file server; what arrives is checked by size and SHA-256.
 */
function checkDownloadUrl(href) {
  const url = new URL(href);
  const prefix = `/${PROJECT_REPO}/releases/download/`.toLowerCase();
  if (url.protocol !== 'https:' || url.host !== 'github.com' || !url.pathname.toLowerCase().startsWith(prefix)) {
    throw new Error(tr('Endereço de download inesperado', 'Unexpected download address'));
  }
  return url;
}

class Updater {
  constructor(emit, log) {
    this.emit = emit;
    this.log = log || (() => {});
    this.current = process.env.GDE_FAKE_VERSION || app.getVersion();
    this.portableFile = process.env.PORTABLE_EXECUTABLE_FILE || null;
    this.kind = !app.isPackaged ? 'dev' : this.portableFile ? 'portable' : 'installed';
    this.status = { state: 'idle', current: this.current, kind: this.kind };
    this.release = null;
    this.busy = false;
  }

  set(patch) {
    this.status = { ...this.status, ...patch };
    this.emit(this.status);
  }

  async check() {
    if (this.busy) return this.status;
    this.set({ state: 'checking', error: undefined });
    try {
      const res = await fetch(RELEASES_API, { headers: HEADERS, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
      // 404 = no update, silently: the repository has no release yet or is still private (an anonymous call to the
      // GitHub API sees a private repository as missing). Not an error for the player; a release found earlier is dropped.
      if (res.status === 404) {
        this.release = null;
        this.set({ state: 'none', latest: undefined, url: undefined, notes: undefined, checkedAt: Date.now() });
        this.log('update check', { current: this.current, status: 404 });
        return this.status;
      }
      if (!res.ok) throw new Error(tr('GitHub respondeu ', 'GitHub replied ') + res.status);
      const rel = await res.json();
      this.release = rel;
      const latest = String(rel.tag_name || '').replace(/^v/i, '');
      const available = isNewer(latest, this.current);
      this.set({
        state: available ? 'available' : 'none',
        latest,
        url: rel.html_url,
        notes: String(rel.body || '').slice(0, 4000),
        checkedAt: Date.now(),
      });
      this.log('update check', { current: this.current, latest, available });
    } catch (err) {
      this.set({ state: 'error', error: String(err.message || err) });
      this.log('update erro', String(err.message || err));
    }
    return this.status;
  }

  pickAsset() {
    return pickAsset(this.release, this.kind);
  }

  async download(asset, dest) {
    const url = checkDownloadUrl(asset.browser_download_url);
    // Aborts only a stalled download (no data for a while): a slow connection that keeps progressing is not cut.
    const ctl = new AbortController();
    let stall = setTimeout(() => ctl.abort(), DOWNLOAD_STALL_MS);
    const alive = () => {
      clearTimeout(stall);
      stall = setTimeout(() => ctl.abort(), DOWNLOAD_STALL_MS);
    };
    let res;
    try {
      res = await fetch(url, { headers: { 'User-Agent': HEADERS['User-Agent'] }, redirect: 'follow', signal: ctl.signal });
    } catch (err) {
      clearTimeout(stall);
      throw err;
    }
    if (!res.ok || !res.body) {
      clearTimeout(stall);
      throw new Error(tr('Falha no download (', 'Download failed (') + res.status + ')');
    }
    const total = Number(res.headers.get('content-length')) || asset.size || 0;
    const tmp = dest + '.part';
    const hash = crypto.createHash('sha256');
    let done = 0;
    let lastEmit = 0;
    const meter = new Transform({
      transform: (chunk, _enc, next) => {
        alive();
        hash.update(chunk);
        done += chunk.length;
        if (Date.now() - lastEmit > 250) {
          lastEmit = Date.now();
          this.set({ state: 'downloading', progress: total ? done / total : 0 });
        }
        next(null, chunk);
      },
    });
    try {
      // pipeline reports any failure (connection lost, disk full, folder without write access) and closes the file.
      await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(tmp));
      if (asset.size && done !== asset.size) throw new Error(tr('Download incompleto', 'Incomplete download'));
      // The SHA-256 reported by GitHub is mandatory: without it there is no way to know the downloaded EXE is the published one.
      const digest = String(asset.digest || '');
      if (!digest.startsWith('sha256:')) throw new Error(tr('A Release não informa o SHA-256 do arquivo; atualização recusada por segurança.', 'The release does not provide the file SHA-256; update refused for safety.'));
      if (digest.slice(7).toLowerCase() !== hash.digest('hex')) throw new Error(tr('Arquivo corrompido (SHA-256 diferente)', 'Corrupted file (SHA-256 mismatch)'));
      clearTimeout(stall);
      fs.renameSync(tmp, dest);
    } catch (err) {
      clearTimeout(stall);
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* the partial file stays; the next try overwrites it */
      }
      throw err;
    }
  }

  async install() {
    if (this.busy) return;
    if (this.kind === 'dev') {
      this.set({ state: 'error', error: tr('Atualização automática só funciona no EXE.', 'Automatic update only works in the packaged app.') });
      return;
    }
    if (!this.release) await this.check();
    const asset = this.pickAsset();
    if (!asset) {
      this.set({ state: 'error', error: tr('A release não tem o EXE esperado.', 'The release does not have the expected EXE.') });
      return;
    }
    this.busy = true;
    try {
      this.set({ state: 'downloading', progress: 0, error: undefined });
      const dir = this.kind === 'portable' ? path.dirname(this.portableFile) : app.getPath('temp');
      // basename: the file always lands in dir, whatever the release lists as its name.
      const dest = path.join(dir, path.basename(asset.name));
      await this.download(asset, dest);
      this.set({ state: 'installing' });
      this.log('update instalando', { kind: this.kind, file: asset.name });
      const args = this.kind === 'installed' ? ['/S', '--force-run'] : [];
      const child = spawn(dest, args, { detached: true, stdio: 'ignore' });
      // Only closes the app once the new EXE really started (a blocked or removed file fails here).
      await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject));
      child.unref();
      setTimeout(() => app.quit(), 600);
    } catch (err) {
      this.set({ state: 'error', error: String(err.message || err) });
      this.log('update erro', String(err.message || err));
    } finally {
      this.busy = false;
    }
  }
}

module.exports = { Updater, RELEASES_API, isNewer, assetName, pickAsset, checkDownloadUrl };
