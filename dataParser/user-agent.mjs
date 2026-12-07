// How the data import scripts name themselves: product, version and the project page, never a browser name.
import fs from 'node:fs';

const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const USER_AGENT = `Lodestar/${version} (+https://github.com/gucarvalho19/lodestar)`;
