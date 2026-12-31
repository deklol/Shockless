// Runs tests/*.test.ts. Node 20's --test doesn't expand globs and Windows shells don't either, so
// list the files here.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const files = readdirSync('tests').filter((f) => f.endsWith('.test.ts')).sort().map((f) => join('tests', f));
const run = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...files], { stdio: 'inherit' });
process.exit(run.status ?? 1);
