#!/usr/bin/env node
/**
 * Refuses to publish while the docs hold passages the site leaves out
 * (`<!-- unannounced: … -->`). The package has the commands, the skills and the
 * MCP tools of what they speak of, and a version on npm cannot be taken back
 * from the machines that have it. release.yml runs it before it stages a
 * version, and npm runs it for a `npm publish` by hand (`prepublishOnly`).
 *
 * A release that is meant to carry something not announced says so for its own
 * version alone: AGENTMASH_RELEASE_ANYWAY=0.21.0, in the shell or as the
 * repository's variable of that name. README.md, "Releasing the CLI".
 */
import fs from 'node:fs';

const DOCS = ['README.md', 'PROTOCOL.md', 'docs/API.md'];
const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

const { version } = JSON.parse(read('cli/package.json'));
const marks = new Set(DOCS.flatMap((file) => [...read(file).matchAll(/<!-- unannounced: ([^>]*?) -->/g)].map((m) => m[1])));
if (marks.size > 0) {
  const what = [...marks].join(', ');
  if (process.env.AGENTMASH_RELEASE_ANYWAY === version) {
    console.log(`agentmash@${version} goes out with what is not announced yet: ${what}`);
  } else {
    console.error(
      `not published: the docs hold what is not announced yet (${what}), and agentmash@${version} would bring it to everybody who updates.\n` +
        `A fix that cannot wait is cut from the last tag. To publish this version all the same: AGENTMASH_RELEASE_ANYWAY=${version}`
    );
    process.exitCode = 1;
  }
}
