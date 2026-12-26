/**
 * A git remote without what signs in to it, everything else kept as written.
 * Cloning with `https://me:ghp_…@host/a/b.git` leaves the token in the
 * remote: it stays on this machine. inlinr.com applies the same rule
 * (`src/lib/repo-identity.ts` in inlinr-web), so the project is the same.
 *
 * - http(s) and ftp(s): the whole user part goes, since a token is often the
 *   user name alone (`https://ghp_…@github.com/a/b`), and so does the query
 *   (`?private_token=…`), which names no repository.
 * - Any other scheme keeps its user, needed to reach it (`ssh://git@host`,
 *   `codecommit::eu-west-1://profile@repo`), and loses the password.
 * - `git@host:a/b` holds no secret; `user:token@host/a/b`, a web address
 *   without its scheme, does.
 */
export function withoutCredentials(remote: string): string {
  const s = remote.trim();
  const colon = s.indexOf("://");
  if (colon === -1) {
    return s.replace(/^[^/\\@:\s.]+:[^/\\@\s]+@(?=[^/\\@\s]+[:/])/, "");
  }
  const scheme = s.slice(0, colon);
  const web = /(?:https?|ftps?)$/i.test(scheme);
  const rest = s.slice(colon + 3);
  const end = rest.search(/[/?#]/);
  let authority = end === -1 ? rest : rest.slice(0, end);
  // A `/`, `?` or `#` left unescaped in a password ends the authority early:
  // what follows the colon is then no port, and the `@` is further on.
  if (!authority.includes("@") && /^[^[\]:]*:\D/.test(authority)) {
    authority = rest.slice(0, rest.lastIndexOf("@") + 1) || authority;
  }
  const at = authority.lastIndexOf("@");
  const user = web ? "" : authority.slice(0, Math.max(at, 0)).split(":")[0];
  const address = rest.slice(at + 1);
  return `${scheme}://${user ? `${user}@` : ""}${
    web ? address.replace(/[?#].*$/s, "") : address
  }`;
}
