// Lines with a secret under its name, and lines that only look like one: one
// list, held to by the hooks' masking (secrets.test.mjs) and the server's
// (server/test/redact.test.ts), so the two cannot part. Every value here is
// made up for it.

/** [what it is, the text, the text as it leaves]: the value goes, its name stays. */
export const MASKED_LINES = [
  ['a name with nothing after it, above the same name with its value', 'password:\npassword: hunter2longer', 'password:\npassword: [hidden]'],
  ['the same with Windows line ends', 'password:\r\npassword: hunter2longer\r\n', 'password:\r\npassword: [hidden]\r\n'],
  ['the usual YAML line', 'DB_PASSWORD: hunter2longer', 'DB_PASSWORD: [hidden]'],
  ['a bare name', 'password: hunter2longer', 'password: [hidden]'],
  [
    'docker-compose',
    'services:\n  db:\n    image: postgres:16\n    environment:\n      POSTGRES_USER: app\n      POSTGRES_PASSWORD: hunter2longer\n      POSTGRES_DB: app\n    ports:\n      - 5432:5432\n',
    'services:\n  db:\n    image: postgres:16\n    environment:\n      POSTGRES_USER: app\n      POSTGRES_PASSWORD: [hidden]\n      POSTGRES_DB: app\n    ports:\n      - 5432:5432\n',
  ],
  ['a list of pairs', '- API_TOKEN: a1b2c3d4\n- PORT: 3000', '- API_TOKEN: [hidden]\n- PORT: 3000'],
  ['a list of assignments', '      - DB_PASSWORD=hunter2longer', '      - DB_PASSWORD=[hidden]'],
  ['a comment after it', 'client_secret: abc123def  # rotate in May', 'client_secret: [hidden]  # rotate in May'],
  ['a quoted name', "'x-api-key': k9Xv2QpL", "'x-api-key': [hidden]"],
  ['a name in double quotes', '"DB_PASSWORD": hunter2longer', '"DB_PASSWORD": [hidden]'],
  ['a dotted name', 'spring.datasource.token: a1b2c3d4', 'spring.datasource.token: [hidden]'],
  ['a tab before and blanks after', '\tADMIN_PWD:\thunter22  ', '\tADMIN_PWD:\t[hidden]  '],
  ['signs and no digit', 'ADMIN_PASSWORD: correct!horse', 'ADMIN_PASSWORD: [hidden]'],
  ['a sign first', 'ADMIN_PASSWORD: $ecret&word', 'ADMIN_PASSWORD: [hidden]'],
  ['a dollar sign and small letters', 'ADMIN_PASSWORD: $ecret123', 'ADMIN_PASSWORD: [hidden]'],
  ['other letters', 'ADMIN_PASSWORD: пароль2026', 'ADMIN_PASSWORD: [hidden]'],
  ['a line of a diff', '-  DB_PASSWORD: hunter2longer\n+  DB_PASSWORD: ${DB_PASSWORD}', '-  DB_PASSWORD: [hidden]\n+  DB_PASSWORD: ${DB_PASSWORD}'],
  ['an anchor before the value', 'POSTGRES_PASSWORD: &pg hunter2longer', 'POSTGRES_PASSWORD: &pg [hidden]'],
  ['a variable with the password as its default', 'POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-hunter2longer}', 'POSTGRES_PASSWORD: [hidden]'],
  ['a quoted value', 'api_key: "abcd1234efgh"', 'api_key: "[hidden]"'],
  ['a value with a slash in it, which is no path to a file', 'DB_PASSWORD: ab/cd1234.efgh', 'DB_PASSWORD: [hidden]'],
  ['nor with an end like one', 'DB_PASSWORD: hunter2longer.ts', 'DB_PASSWORD: [hidden]'],
  ['the last line of a JSON object', '{\n  "user": "bob",\n  "client_secret": "abcd1234efgh"\n}', '{\n  "user": "bob",\n  "client_secret": "[hidden]"\n}'],
  // what stands in quotes goes whole, whatever is in it
  ['a passphrase in quotes', 'DB_PASSWORD="correct horse battery 9"\nPORT=5432', 'DB_PASSWORD="[hidden]"\nPORT=5432'],
  ['one with the other mark in it', 'client_secret: "it\'s correct, horse"', 'client_secret: "[hidden]"'],
  ['one with its own mark escaped', "ADMIN_PASSWORD='correct \\'horse\\' 9'", "ADMIN_PASSWORD='[hidden]'"],
  ['one in the middle of an object', '{"api_key": "correct, horse & 9", "user": "ana"}', '{"api_key": "[hidden]", "user": "ana"}'],
  ['one on a later line', "const STRIPE_SECRET =\n  'the \"correct\" horse';", "const STRIPE_SECRET =\n  '[hidden]';"],
  // a value on a later line, where the line end is no end of it
  ['a long line a formatter broke', "const STRIPE_SECRET =\n  'abcd1234efgh';", "const STRIPE_SECRET =\n  '[hidden]';"],
  ['and in an object', '  "client_secret":\n    "abcd1234efgh",\n  "a": 1', '  "client_secret":\n    "[hidden]",\n  "a": 1'],
  ['a code as a mail says it', 'Your verification code is:\n\n483920\n\nIt lasts ten minutes.', 'Your verification code is:\n\n[hidden]\n\nIt lasts ten minutes.'],
  ['a code under its name', 'login code\n4821', 'login code\n[hidden]'],
  ['a name with no value in a .env, above one with a value', 'DB_TOKEN=\nAPI_TOKEN=abcd1234\nPORT=5432', 'DB_TOKEN=\nAPI_TOKEN=[hidden]\nPORT=5432'],
  ['a quoted name under a name', '"token":\n  "token": "abcd1234efgh"', '"token":\n  "token": "[hidden]"'],
];

/** Text that stays as it is, on both sides. */
export const KEPT_LINES = [
  // docker-compose and Kubernetes
  'environment:\n  DB_PASSWORD: ${DB_PASSWORD}\n  API_TOKEN: $API_TOKEN_1\n  ADMIN_PWD: ${ADMIN_PWD:?set it}\n  REDIS_SECRET: ${REDIS_SECRET:-changeme}',
  'secret:\n  secretName: db-credentials-v2\ntoken:\n  valueFrom:\n    secretKeyRef:\n      name: db2',
  'password:\n  valueFrom:\n    secretKeyRef:\n      key: db2',
  'db_password:\n  file: ./db_password1.txt',
  'DB_TOKEN: *alias1',
  'DB_TOKEN: &anchor1',
  'wifi_token: !secret wifi_token1',
  'api_secret: !vault |\n  $ANSIBLE_VAULT;1.1;AES256',
  'DB_TOKEN: {{ x1 }}',
  'DB_TOKEN: {{db_token_1}}',
  'token: /run/secrets/api_token1',
  'token: ./secrets/token1.txt',
  // a teammate says where to look
  'look here:\ntoken: src/auth/token2.ts\nsecret: packages/@acme/keys-v2/secret.test.tsx',
  // GitHub Actions
  'env:\n  GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n  NPM_TOKEN: ${{secrets.NPM_TOKEN_2}}\npermissions:\n  id-token: write\n  contents: read',
  'with:\n  token: ${{ steps.app1.outputs.token }}\n  node-version: 20',
  // TypeScript and other code
  'interface Session {\n  token: string;\n  secret: Uint8Array;\n  apiKey?: string;\n}',
  'type Keys = {\n  secret: Uint8Array\n  token: BigUint64Array\n  apiKey: Uint8Array<ArrayBuffer>\n}',
  'const options = {\n  token: process.env.X1,\n  secret: config.secret2,\n  apiKey: readKey1(),\n};',
  'export default {\n  token: process.env.X1\n}',
  '  apiKey: import.meta.env.VITE_KEY1',
  '  token: this.token2',
  'token: hashOf(a1b2c3)',
  'class Login:\n    token: str\n    secret: Ed25519PrivateKey\n    api_key: Optional[str]',
  'PASSWORD_HINT: hunter2longer',
  'const token =\n  await readToken1();',
  // pages, templates and prose
  'token: <your-token-1>',
  'token: %API_TOKEN1%',
  'token: https://auth.example.com/oauth2/v1/token',
  '- token: **required**\n- secret: _optional_',
  'max_tokens: 4096abcd',
  'token: 123456789',
  'secret: sh0rt',
  'secret: in the vault under app1',
  'Keep the token: it is a1b2c3d4 long',
  'the login code\n2026-12-27 shipped it',
  'She said the secret:\n\nnothing at all',
];
