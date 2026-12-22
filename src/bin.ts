import { text } from 'node:stream/consumers';
import { run } from './cli.js';

process.exitCode = await run(process.argv.slice(2), {
  stdin: () => text(process.stdin),
  stdout: (chunk) => void process.stdout.write(chunk),
  stderr: (chunk) => void process.stderr.write(chunk),
});
