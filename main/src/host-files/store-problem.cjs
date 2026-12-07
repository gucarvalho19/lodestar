'use strict';
/**
 * Tells the player when config.json or state.json could not be read or saved (instead of losing settings silently).
 * Problems found before the interface language is known wait for ready().
 */
const { dialog } = require('electron');
const path = require('node:path');
const { tr } = require('../app/lang.cjs');
const { dlog } = require('../app/debug-log.cjs');

let isReady = false;
const waiting = [];
/** One warning per file and kind every 10 minutes: a full disk would otherwise warn every 5 s. */
const lastShown = new Map();

function message(p) {
  const name = path.basename(p.file);
  if (p.kind === 'corrupt') {
    return p.restored
      ? tr(`O arquivo ${name} estava danificado. O Lodestar voltou para a última cópia boa; o arquivo danificado ficou guardado na mesma pasta.`, `The file ${name} was damaged. Lodestar went back to the last good copy; the damaged file was kept in the same folder.`)
      : tr(`O arquivo ${name} estava danificado e não havia cópia para recuperar. O Lodestar começou com o padrão; o arquivo danificado ficou guardado na mesma pasta.`, `The file ${name} was damaged and there was no copy to recover. Lodestar started with the defaults; the damaged file was kept in the same folder.`);
  }
  return tr(`Não deu para salvar ${name} (disco cheio, arquivo bloqueado ou sem permissão). O que você mudou pode se perder ao fechar o Lodestar.`, `Could not save ${name} (disk full, file locked or no permission). What you changed may be lost when Lodestar closes.`);
}

function show(p) {
  const key = p.kind + '|' + p.file;
  if (Date.now() - (lastShown.get(key) || 0) < 10 * 60_000) return;
  lastShown.set(key, Date.now());
  void dialog.showMessageBox({ type: 'warning', title: 'Lodestar', message: message(p), buttons: ['OK'] }).catch(() => undefined);
}

function report(p) {
  dlog('arquivo de dados', p);
  if (isReady) show(p);
  else waiting.push(p);
}

function ready() {
  isReady = true;
  for (const p of waiting.splice(0)) show(p);
}

Object.assign(exports, { report, ready });
