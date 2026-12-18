/**
 * Whether a PGLite folder that fails to open may be moved aside and recreated.
 *
 * Only the throwaway dev folder qualifies. An explicit `PGLITE_DATA_DIR` holds
 * the owner's data, and a deployed app has no disk to rebuild on — both must
 * fail loudly instead of silently starting empty.
 */
export function canAutoResetDataDir(explicitDataDir: boolean, isVercel: boolean): boolean {
  return !explicitDataDir && !isVercel;
}
