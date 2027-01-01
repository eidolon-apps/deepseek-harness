/** Workspace-relative paths, shown by the name people recognize. */

/** @param path - workspace-relative path. A trailing slash names a folder. @returns its last part. */
function fileName(path: string): string {
  return /[^/]+\/?$/u.exec(path)?.[0] ?? path
}

/** @param props - one path and the list it belongs to. @returns its name with the full path on hover. Equal names keep their paths. */
export function FileName({ path, among }: { path: string; among: readonly string[] }) {
  const name = fileName(path)
  return <span title={path}>{among.filter(other => fileName(other) === name).length > 1 ? path : name}</span>
}
