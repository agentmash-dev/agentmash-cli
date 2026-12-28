// The LOGOS keys the slides use -> the vendors' own files in assets/logos.
// Shared by the story page (assets.mjs reads the files) and the landing page
// (site/wrapped.ts lets vite bundle them), so both draw the same marks.
export const LOGO_FILES = {
  'claude-code': 'claude-code.svg',
  claude: 'claude.svg',
  codex: 'codex.svg',
  chatgpt: 'chat-gpt.svg',
  cursor: 'cursor-light.svg',
  gemini: 'gemini.svg',
  antigravity: 'antigravity.svg',
  agentmash: 'agentmash.svg',
};
