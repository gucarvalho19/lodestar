'use strict';
// Entry point of the copilot voice front (main process).

const { createVoice } = require('./voice.cjs');
const { registerVoiceIpc, VOICE_CHANNELS } = require('./voice-ipc.cjs');
const { registerPushToTalk, createPushToTalk } = require('./push-to-talk.cjs');
const { normalizeVoiceConfig, DEFAULTS, SECRETS } = require('./config.cjs');

module.exports = { createVoice, registerVoiceIpc, VOICE_CHANNELS, registerPushToTalk, createPushToTalk, normalizeVoiceConfig, VOICE_DEFAULTS: DEFAULTS, VOICE_SECRETS: SECRETS };
