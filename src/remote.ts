const BARE_SECRET = /^[^/\\@:\s.]+:[^/\\@\s]+@(?=[^/\\@:\s]+\.[^/\\@:\s]+[:/])/;
const SECRET_PARAM =
  /[?&;](?:pat|[^=&;]*(?:token|secret|pass|pwd|auth|key|sig|jwt|cred)[^=&;]*)=[^&;]*/gi;

/**
 * A git remote without what signs in to it, everything else kept as written.
 * Cloning with `https://me:ghp_…@host/a/b.git` leaves the token in the
 * remote: it stays on this machine. inlinr.com applies the same rule
 * (`src/lib/repo-identity.ts` in inlinr-web), so the project is the same.
 *
 * - http(s) and ftp(s): the whole user part goes, since a token is often the
 *   user name alone (`https://ghp_…@github.com/a/b`).
 * - Any other scheme keeps its user, needed to reach it (`ssh://git@host`,
 *   `codecommit::eu-west-1://profile@repo`), and loses the password.
 * - A parameter named like a secret (`?private_token=…`) goes. The
 *   rest of the query stays: it can name the repository (`?p=b.git`).
 *   What follows a `#` in a web address never does, and goes.
 * - `git@host:a/b` holds no secret; `user:token@host/a/b`, a web address
 *   without its scheme, does. A dot in that user reads as a host
 *   (`git.corp.fr:me@corp.fr/b` is an ssh remote), so it stays as written.
 */
export function withoutCredentials(remote: string): string {
  const s = remote.trim();
  const colon = s.indexOf("://");
  if (colon === -1) return s.replace(BARE_SECRET, "");
  const scheme = s.slice(0, colon);
  const rest = s.slice(colon + 3);
  const end = rest.search(/[/?#]/);
  let authority = end === -1 ? rest : rest.slice(0, end);
  // A `/`, `?` or `#` left unescaped in a password ends the authority early:
  // what follows the colon is then no port, and the `@` is further on (one
  // right after a `/` is a scope in the path, `/@acme/b`).
  if (!authority.includes("@") && /^[^[\]:]*:(?!\d*$)/.test(authority)) {
    authority = rest.match(/^.*[^/]@/s)?.[0] ?? authority;
  }
  const at = authority.lastIndexOf("@");
  const web = /(?:https?|ftps?)$/i.test(scheme);
  const user = web ? "" : authority.slice(0, Math.max(at, 0)).split(":")[0];
  const afterUser = rest.slice(at + 1);
  const address = (web ? afterUser.replace(/#.*$/s, "") : afterUser).replace(
    /\?[^#]*/,
    (query) => query.replace(SECRET_PARAM, "").replace(/^[&;]/, "?"),
  );
  return `${scheme}://${user ? `${user}@` : ""}${address}`;
}
