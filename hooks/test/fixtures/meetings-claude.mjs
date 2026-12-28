// `claude` for the tests of the pass over meeting notes. It writes down how it
// was run, then does what the file MEETINGS_CLAUDE_PLAN names says, a list
// with one entry a run, the last one for every run after it:
//   { pick }      answers with that, as `claude -p --output-format json` does
//   { echo }      prints a line of the note, as no JSON at all
//   { error }     answers with an error, in Claude Code's own words, and a line of the note after them
//   { exit }      prints a line of the note to stderr and exits with that code
//   { hang }      never answers, and is gone after two minutes should nobody end it
import fs from 'node:fs';
import path from 'node:path';

const file = process.env.MEETINGS_CLAUDE_PLAN;
const args = process.argv.slice(2);
if (args[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: JSON.parse(fs.readFileSync(file, 'utf8')).loggedIn !== false }));
  process.exit(0);
}
let text = '';
for await (const chunk of process.stdin) text += chunk;
const runs = `${file}.runs`;
const before = fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8').trim().split('\n').length : 0;
const { NODE_OPTIONS, ...env } = process.env;
fs.appendFileSync(runs, `${JSON.stringify({ args, text, pid: process.pid, cwd: process.cwd(), beside: fs.readdirSync('.'), above: fs.existsSync(path.join('..', '.git')), disabled: env.AGENTMASH_DISABLE, project: env.CLAUDE_PROJECT_DIR ?? null })}\n`);

const { plan } = JSON.parse(fs.readFileSync(file, 'utf8'));
const does = plan[Math.min(before, plan.length - 1)];
const line = text.startsWith('{') ? JSON.parse(text).meeting?.notes_and_summary.split('\n').find(Boolean) : text;
const usage = { input_tokens: 10, output_tokens: 10 };
if (does.hang) setTimeout(() => {}, 120_000);
else if (does.echo) console.log(line);
else if (does.exit) {
  console.error(line);
  process.exitCode = does.exit;
} else if (does.error) {
  console.log(JSON.stringify({ type: 'result', is_error: true, result: `${does.error} ${line}` }));
  process.exitCode = 1;
} else console.log(JSON.stringify({ type: 'result', is_error: false, result: '', structured_output: does.pick, usage }));
