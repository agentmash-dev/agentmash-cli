// The terminal theme lives in cli/theme/theme.mjs, which every harness's
// screens share. This path stays so that an import of agentmash/codex/theme.mjs
// from a published package, which has no exports map to stop it, keeps working.
export * from '../theme/theme.mjs';
