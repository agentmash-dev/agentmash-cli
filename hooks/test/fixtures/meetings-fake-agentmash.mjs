// Our own server, as far as a pass over meeting notes asks it: the person's
// spaces, repositories, people, open tasks and decisions. Decisions are the
// examples of docs/plans/context/contract.md, so this answers what the real
// one does. It keeps every request whole, for looking whether anything of a
// note was in one.
import fs from 'node:fs';
import http from 'node:http';

const contract = fs.readFileSync(new URL('../../../docs/plans/context/contract.md', import.meta.url), 'utf8');
/** An example of the contract by its name, with the decisions it only names filled in. */
export function example(name) {
  const text = new RegExp(`<!-- example: ${name} -->\\n\`\`\`json\\n([\\s\\S]*?)\\n\`\`\``).exec(contract)[1];
  return JSON.parse(text, (_, value) => (value === '<D-14>' ? example('save-answer').decisions[0].decision : value));
}

export const SPACE = 'sp_acmegrowth000000000000';
const members = (...logins) => logins.map((login) => ({ login, display_name: `${login} example`, is_you: login === 'alice' }));

export async function startAgentmash({ decisions = 'on' } = {}) {
  const requests = [];
  const state = {
    decisions,
    broken: false,
    spaces: [{ id: SPACE, name: 'acme growth', rooms: [{ room_ref: 'rm_0a1b2c3d4e', repo: 'acme/growth', you_open: true }], members: members('alice', 'bob') }], // not who a decision goes to: the lists say that
    repos: [
      { repo: 'acme/growth', room_ref: 'rm_0a1b2c3d4e', you_open: true, in_space: true, space_id: SPACE },
      { repo: 'acme/lone', room_ref: 'rm_1111111111', you_open: true, in_space: false, space_id: null },
      { repo: 'acme/theirs', room_ref: 'rm_2222222222', you_open: true, in_space: true, space_id: null },
      { repo: 'acme/unlinked', room_ref: null, you_open: false, in_space: false, space_id: null },
    ],
  };
  const answer = (url) => {
    const route = url.pathname.replace('/api/v1/lobby', '');
    if (state.broken) return [503, { error: 'down' }];
    if (route === '/spaces') return [200, { you: 'alice', spaces: state.spaces }];
    if (route === '/spaces/repos') return [200, { you: 'alice', repos: state.repos }];
    if (route === `/spaces/${SPACE}/tasks`) return [200, { tasks: [{ id: 'T-7', title: 'Move the footer', status: 'todo' }, { id: 'T-8', title: 'Old one', status: 'done' }] }];
    if (route === '/decisions' && state.decisions === 'on') {
      const space = url.searchParams.get('space') === SPACE;
      if (!space && url.searchParams.get('room') !== 'rm_1111111111') return [404, { code: 'space_not_found' }];
      return [200, space ? example('decisions-answer') : { place: {}, members: members('alice', 'carol'), items: [], next: null, source: 'live' }];
    }
    return [404, { error: 'no such path', code: 'not_found' }];
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      const [status, json] = answer(new URL(req.url, 'http://localhost'));
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { ...state, state, requests, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => (server.closeAllConnections?.(), server.close(resolve))) };
}
