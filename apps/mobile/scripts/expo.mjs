// Runs the Expo CLI from a normalized working directory.
//
// On Windows, a terminal opened as `c:\dev\LOWS` (lowercase drive letter)
// makes Metro see the project root and the real paths of the npm workspace
// symlinks (`C:\dev\LOWS\packages\core`) as different folders, and bundling
// fails with `Unable to resolve "@lows/core"`. Starting Expo with an
// upper-case drive letter keeps every path consistent.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const cwd = process.cwd().replace(/^[a-z]:/, (d) => d.toUpperCase());
const cli = createRequire(`${cwd}/package.json`).resolve('expo/bin/cli');
const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
