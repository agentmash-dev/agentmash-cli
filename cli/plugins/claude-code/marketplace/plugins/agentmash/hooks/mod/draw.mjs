// The mod's trees: view.mjs's lines and sentences, drawn with the elements of
// whichever surface asks (`E`, what `$.ui.resolve(e)` answers). Only elements
// every surface draws are used (Box, Text, Button, Link), so one tree serves
// the terminal, the desktop app and the VS Code panel (reference.md, "Render
// sites"; interface.md, "Build a tree from elements").
//
// The design rules hold here: no border around text, no capsule around a
// label, no numbered labels. The one mark is a status dot beside a name. A
// Button's hotkey is a single digit so that, in the terminal, a bare digit in
// an empty prompt presses it without the band having to take the keyboard
// (types: Button.hotkey, "a bare digit in an empty one answers a band
// Button"); the desktop app and VS Code ignore hotkeys and take a click.

const DOT = { live: '●', idle: '○' };

/** Props with the ones left unset taken out: a surface may refuse a prop it was handed as undefined. */
const set = (props) => Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined && v !== false));

/** One line of the pane. */
function line(E, l, i) {
  if (!l.text) return E.Text({ children: [' '] });
  const text = E.Text(set({ bold: l.bold, dimColor: l.dim, children: [l.text] }));
  if (!l.dot) return text;
  return E.Box({
    key: `row-${i}`,
    flexDirection: 'row',
    columnGap: 1,
    children: [E.Text(set({ color: l.dot === 'live' ? 'green' : undefined, dimColor: l.dot !== 'live', children: [DOT[l.dot]] })), text],
  });
}

/** The pane: its lines, then the cabinet link when there is one. */
export function drawPane(E, { lines, link }) {
  const children = lines.map((l, i) => line(E, l, i));
  if (link) children.push(E.Text({ children: [' '] }), E.Link({ href: link, label: 'Open this space on agentmash.dev' }));
  return E.Box({ flexDirection: 'column', children });
}

/**
 * The band's one row. `row` is one of:
 *   { kind: 'news', text }                         a line, nothing to press
 *   { kind: 'hold', text, left, onPick, onAsk, onAnyway, login }
 *   { kind: 'asked', text, onAnyway }               after an ask: the edit waits for the person
 */
export function drawBand(E, row) {
  if (row.kind === 'hold') {
    return E.Box({
      flexDirection: 'column',
      children: [
        E.Text({ children: [row.text] }),
        E.Box({
          flexDirection: 'row',
          columnGap: 2,
          children: [
            E.Button({ key: 'pick-another', label: 'Pick another file', hotkey: '1', plain: true, onPress: row.onPick }),
            E.Button({ key: 'ask-agent', label: `Ask ${row.login}'s agent`, hotkey: '2', plain: true, onPress: row.onAsk }),
            E.Button({ key: 'edit-anyway', label: 'Edit anyway', hotkey: '3', plain: true, onPress: row.onAnyway }),
            E.Text({ dimColor: true, children: [`Goes ahead in ${Math.max(0, row.left)} s.`] }),
          ],
        }),
      ],
    });
  }
  if (row.kind === 'asked') {
    return E.Box({
      flexDirection: 'row',
      columnGap: 2,
      children: [E.Text({ children: [row.text] }), E.Button({ key: 'edit-anyway-now', label: 'Edit anyway', hotkey: '3', plain: true, onPress: row.onAnyway })],
    });
  }
  return E.Text(set({ dimColor: row.dim, children: [row.text] }));
}
