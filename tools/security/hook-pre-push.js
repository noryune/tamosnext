#!/usr/bin/env node
'use strict';
/*
 * hook-pre-push.js — local push guard run by .githooks/pre-push (compensating control while GitHub Free private
 * offers no server-enforced branch or tag protection).
 * ----------------------------------------------------------------------------------
 * Reads Git's pre-push lines ("<local ref> <local sha> <remote ref> <remote sha>") and REFUSES:
 *   - any update of refs/heads/main (main changes only through a merged PR) — no override exists;
 *   - any deletion of a branch or tag — no override exists;
 *   - any non-fast-forward (force) update of a branch — no override exists;
 *   - any update or move of an existing tag — no override exists;
 *   - creation of a new tag, unless ALL of: TAMOS_NEW_TAG_GO names exactly that tag, the tag is
 *     an annotated v<MAJOR>.<MINOR>.<PATCH> tag, it does not exist on the remote, and the commit it peels to
 *     is already on the remote's main (origin/main must be fetched). This is a per-tag Owner GO for a NEW
 *     release tag only; it can never modify or delete an existing one.
 * Anything else (new or fast-forwarded feature branches) is allowed.
 *
 * LIMITATION: client-side only. `git push --no-verify`, a clone without the hooks, the GitHub web UI or the
 * API bypass it. It reduces mistakes; it is not branch or tag protection.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');

const ZERO = /^0+$/;
const remote = process.argv[2] || 'origin';

function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim() };
}

function decide(localRef, localSha, remoteRef, remoteSha, env) {
  const deleting = ZERO.test(localSha);
  const creating = ZERO.test(remoteSha);
  if (remoteRef === 'refs/heads/main') return 'direct push to main (merge a PR after Owner GO and green CI)';
  if (deleting) return 'deletion of ' + remoteRef;
  if (remoteRef.startsWith('refs/tags/')) {
    const tag = remoteRef.slice('refs/tags/'.length);
    if (!creating) return 'update or move of existing tag ' + tag;
    if (env.TAMOS_NEW_TAG_GO !== tag) return 'creation of tag ' + tag + ' without TAMOS_NEW_TAG_GO=' + tag;
    if (!/^v\d+\.\d+\.\d+$/.test(tag)) return 'tag ' + tag + ' is not a v<MAJOR>.<MINOR>.<PATCH> release tag';
    if (git(['cat-file', '-t', localSha]).out !== 'tag') return 'tag ' + tag + ' is not annotated';
    const peeled = git(['rev-parse', localSha + '^{commit}']);
    const main = git(['rev-parse', '--verify', 'refs/remotes/' + remote + '/main']);
    if (!peeled.ok || !main.ok) return 'cannot resolve tag ' + tag + ' or ' + remote + '/main (fetch first)';
    if (!git(['merge-base', '--is-ancestor', peeled.out, main.out]).ok) return 'tag ' + tag + ' does not point at a commit on ' + remote + '/main';
    return null;
  }
  if (!creating) {
    if (!git(['cat-file', '-e', remoteSha + '^{commit}']).ok) return remoteRef + ': remote tip is unknown locally (fetch first)';
    if (!git(['merge-base', '--is-ancestor', remoteSha, localSha]).ok) return 'non-fast-forward (force) update of ' + remoteRef;
  }
  return null;
}

const lines = fs.readFileSync(0, 'utf8').split(/\r?\n/).filter(Boolean);
let refused = 0;
for (const line of lines) {
  const [localRef, localSha, remoteRef, remoteSha] = line.split(/\s+/);
  let why;
  try { why = decide(localRef, localSha, remoteRef, remoteSha, process.env); } catch (e) { why = 'unexpected error: ' + e.message; }
  if (why) { console.error('pre-push: REFUSED — ' + why); refused++; }
}
process.exit(refused ? 1 : 0);
