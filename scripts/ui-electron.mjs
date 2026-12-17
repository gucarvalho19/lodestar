// Opens the Electron app on the new React UI served by Vite (`npm run ui:dev`, port 4310).
// Extra arguments go to Electron, e.g. `npm run ui:electron -- --remote-debugging-port=9344`.
// The main process is unchanged: it loads ELECTRON_DEV_URL + '#/copilot' when the app is not packaged.
import { spawn } from 'node:child_process';
import electron from 'electron';

const url = process.env.ELECTRON_DEV_URL || 'http://localhost:4310';
const child = spawn(electron, ['.', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, ELECTRON_DEV_URL: url } });
child.on('exit', (code) => process.exit(code ?? 0));
