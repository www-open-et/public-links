import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createLink, normalizeBusiness } from '../scripts/links.mjs';

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
async function fixture(t) {
  const root = await mkdtemp(join(process.env.TMPDIR || tmpdir(), 'open-links-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'data'));
  await mkdir(join(root, 'site'));
  await writeFile(join(root, 'data/links.json'), '{"version":1,"businesses":{}}\n');
  await writeFile(join(root, '.gitignore'), '.link-create.lock\n');
  await writeFile(join(root, 'site/index.html'), await readFile(new URL('../site/index.html', import.meta.url)));
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.name', 'Link Tests');
  git(root, 'config', 'user.email', 'tests@example.invalid');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'Initial fixture');
  return root;
}

test('normalizes business and rejects unsafe destinations', async t => {
  assert.equal(normalizeBusiness('kb-jobs'), 'kbjobs');
  assert.throws(() => normalizeBusiness('!!!'));
  assert.throws(() => normalizeBusiness('assets'));
  const root = await fixture(t);
  await assert.rejects(createLink({ business: 'kb', url: 'javascript:alert(1)' }, { root }), /HTTP/);
});

test('separate counters, URL deduplication, real files and commits', async t => {
  const root = await fixture(t);
  const options = { root, push: false };
  const first = await createLink({ business: 'kb-jobs', url: 'https://example.com', title: '</script><script>alert(1)</script>' }, options);
  assert.equal(first.short_url, 'https://p.open.et/kbjobs/0001/');
  assert.equal(first.deployment_status, 'not_pushed');
  const page = await readFile(join(root, 'public/kbjobs/0001/index.html'), 'utf8');
  assert.ok(!page.includes('<script>alert(1)</script>'));
  assert.ok(page.includes('id="static-link"'));
  const duplicate = await createLink({ business: 'KB Jobs', url: 'https://example.com/' }, options);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.commit, first.commit);
  const second = await createLink({ business: 'kb-jobs', url: 'https://example.com/second' }, options);
  assert.equal(second.code, '0002');
  const other = await createLink({ business: 'another', url: 'https://example.com/' }, options);
  assert.equal(other.code, '0001');
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.equal(git(root, 'rev-list', '--count', 'HEAD'), '4');
  const registry = JSON.parse(await readFile(join(root, 'data/links.json')));
  assert.equal(registry.businesses.kbjobs.next_id, 3);
  assert.ok(!Number.isNaN(Date.parse(registry.businesses.kbjobs.links[0].created_at)));
});

test('dirty repository and lock protect existing work', async t => {
  const root = await fixture(t);
  const input = { business: 'kb', url: 'https://example.com' };
  await writeFile(join(root, 'uncommitted.txt'), 'user work');
  await assert.rejects(createLink(input, { root }), /clean/);
  assert.equal(await readFile(join(root, 'uncommitted.txt'), 'utf8'), 'user work');
  await rm(join(root, 'uncommitted.txt'));
  await writeFile(join(root, '.link-create.lock'), 'other process');
  await assert.rejects(createLink(input, { root }), /Another creation/);
  assert.equal(await readFile(join(root, '.link-create.lock'), 'utf8'), 'other process');
});

test('failed commit restores registry, generated page and index', async t => {
  const root = await fixture(t);
  const original = await readFile(join(root, 'data/links.json'), 'utf8');
  await writeFile(join(root, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  await assert.rejects(createLink({ business: 'kb', url: 'https://example.com' }, { root }), /rolled back/);
  assert.equal(await readFile(join(root, 'data/links.json'), 'utf8'), original);
  await assert.rejects(access(join(root, 'public/kb/0001/index.html')));
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('failed push preserves commit and duplicate retry does not consume an ID', async t => {
  const root = await fixture(t);
  const input = { business: 'kb', url: 'https://example.com' };
  const first = await createLink(input, { root, push: true });
  assert.equal(first.pushed, false);
  assert.match(first.warning, /push failed/);
  const retry = await createLink(input, { root, push: true });
  assert.equal(retry.duplicate, true);
  assert.equal(retry.commit, first.commit);
});

test('HTTP service authenticates and serializes concurrent creates', async t => {
  const root = await fixture(t);
  const token = 'integration-test-token-at-least-32-characters';
  const child = spawn(process.execPath, [fileURLToPath(new URL('../scripts/server.mjs', import.meta.url))], {
    cwd: root, env: { ...process.env, PORT: '0', HOST: '127.0.0.1', API_TOKEN: token, PUSH_ON_CREATE: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());
  const port = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Service exited: ${code}`)));
    child.stdout.on('data', data => {
      const match = String(data).match(/127\.0\.0\.1:(\d+)/);
      if (match) resolve(Number(match[1]));
    });
  });
  const endpoint = `http://127.0.0.1:${port}/v1/links`;
  const send = (url, auth = token) => fetch(endpoint, {
    method: 'POST', headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ business: 'kb-jobs', url }),
  });
  assert.equal((await send('https://example.com', 'wrong')).status, 401);
  const responses = await Promise.all([send('https://example.com/a'), send('https://example.com/b')]);
  assert.deepEqual(responses.map(r => r.status), [201, 201]);
  const links = await Promise.all(responses.map(r => r.json()));
  assert.deepEqual(links.map(l => l.code).sort(), ['0001', '0002']);
  const duplicate = await send('https://example.com/a');
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).duplicate, true);
  const oversized = await fetch(endpoint, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: 'x'.repeat(9000) });
  assert.equal(oversized.status, 413);
});
