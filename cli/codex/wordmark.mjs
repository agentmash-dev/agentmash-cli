// The wordmark lives in cli/theme/wordmark.mjs, which every harness's screens
// share. This path stays so that an import of agentmash/codex/wordmark.mjs from
// a published package, which has no exports map to stop it, keeps working.
export * from '../theme/wordmark.mjs';
