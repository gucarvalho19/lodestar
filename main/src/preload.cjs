'use strict';
const { contextBridge, ipcRenderer } = require('electron');

function on(channel) {
  return (cb) => {
    const fn = (_e, payload) => cb(payload);
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  };
}

contextBridge.exposeInMainWorld('exilado', {
  isElectron: true,
  copilot: {
    status: (probe) => ipcRenderer.invoke('copilot:status', probe),
    dismissPobChange: () => ipcRenderer.invoke('copilot:dismiss-pob-change'),
    providers: (...args) => ipcRenderer.invoke('copilot:providers', ...args),
    save: (...args) => ipcRenderer.invoke('copilot:save', ...args),
    test: (...args) => ipcRenderer.invoke('copilot:test', ...args),
    poe2dbKey: (key) => ipcRenderer.invoke('copilot:poe2db-key', key),
    poe2dbTest: (key) => ipcRenderer.invoke('copilot:poe2db-test', key),
    effort: (value) => ipcRenderer.invoke('copilot:effort', value),
    jevSet: (cfg) => ipcRenderer.invoke('copilot:jev-set', cfg),
    jevKey: (key) => ipcRenderer.invoke('copilot:jev-key', key),
    jevTest: (key) => ipcRenderer.invoke('copilot:jev-test', key),
    call: (...args) => ipcRenderer.invoke('copilot:call', ...args),
    list: (...args) => ipcRenderer.invoke('copilot:list', ...args),
    get: (...args) => ipcRenderer.invoke('copilot:get', ...args),
    delete: (...args) => ipcRenderer.invoke('copilot:delete', ...args),
    send: (...args) => ipcRenderer.invoke('copilot:send', ...args),
    confirm: (...args) => ipcRenderer.invoke('copilot:confirm', ...args),
    cancel: (...args) => ipcRenderer.invoke('copilot:cancel', ...args),
    listen: on('copilot:event'),
    notes: {
      list: (req) => ipcRenderer.invoke('copilot:notes', req),
      add: (req) => ipcRenderer.invoke('copilot:note-add', req),
      update: (req) => ipcRenderer.invoke('copilot:note-update', req),
      remove: (req) => ipcRenderer.invoke('copilot:note-remove', req),
      restore: (req) => ipcRenderer.invoke('copilot:note-restore', req),
      clearOrphan: (req) => ipcRenderer.invoke('copilot:notes-clear-orphan', req),
      listen: on('copilot:notes-changed'),
    },
  },
  config: {
    get: () => ipcRenderer.invoke('config:get'),
    set: (cfg) => ipcRenderer.invoke('config:set', cfg),
  },
  state: {
    get: () => ipcRenderer.invoke('state:get'),
    set: (data) => ipcRenderer.invoke('state:set', data),
  },
  clipboard: { write: (text) => ipcRenderer.invoke('clipboard:write', text) },
  files: {
    saveExport: (fileName, content) => ipcRenderer.invoke('export:save', { fileName, content }),
    openExports: () => ipcRenderer.invoke('shell:openExports'),
    openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  },
  pob: {
    validate: (pobPath) => ipcRenderer.invoke('pob:validate', pobPath),
    pickFolder: () => ipcRenderer.invoke('pob:pick-folder'),
  },
  update: {
    get: () => ipcRenderer.invoke('update:get'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    onStatus: on('update:status'),
  },
});
