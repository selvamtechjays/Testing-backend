/**
 * The only environment variables the agent CLI may see (DEC-355): enough to find its executable and home
 * directory. The database URL, session secret and every other server variable are left out. The OAuth token
 * and the output-token cap are added explicitly by the CLI client, never copied from here.
 */
export const CLI_ENV_ALLOWLIST = [
  'PATH',
  'Path',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'SystemRoot',
  'TMPDIR',
  'TEMP',
  'TMP',
] as const;

/** Keeps only the allowlisted, defined variables of `env`. */
export function pickAllowedEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const name of CLI_ENV_ALLOWLIST) {
    const value = env[name];
    if (value !== undefined) picked[name] = value;
  }
  return picked;
}
