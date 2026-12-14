import { spawn } from 'node:child_process';
import electron from 'electron';
const child = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, ELECTRON_DEV_URL: 'http://localhost:4300' } });
child.on('exit', (code) => process.exit(code ?? 0));
