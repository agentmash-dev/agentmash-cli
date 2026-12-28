// One process of several that use the same sign-in at the same moment: waits
// for the file it is given to appear, then calls the note-taker once.
//   node meetings-refresh.mjs <provider> <server> <file to wait for>
import fs from 'node:fs';
import { openClient } from '../../meetings_client.mjs';
import { signInStore } from '../../meetings.mjs';

const [provider, server, go] = process.argv.slice(2);
process.stdout.write('ready\n');
while (!fs.existsSync(go)) await new Promise((resolve) => setTimeout(resolve, 2));
const client = openClient({ provider, server, store: signInStore(provider), gapMs: 0 });
await client.callTool('get_account_info').then(
  () => process.stdout.write('ok\n'),
  (err) => process.stdout.write(`${err.code ?? err}\n`)
);
