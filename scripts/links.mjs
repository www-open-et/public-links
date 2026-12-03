import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, open, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export function normalizeBusiness(name) {
  if (typeof name !== 'string' || name.length > 100) throw new Error('business is required (maximum 100 characters)');
  const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!slug || slug.length > 60 || ['assets', 'data', 'api', 'constructor', 'prototype', 'proto'].includes(slug)) {
    throw new Error('Business must normalize to 1–60 letters/digits and not be a reserved name');
  }
  return slug;
}

function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('JSON object required');
  const business = normalizeBusiness(input.business);
  if (typeof input.url !== 'string' || input.url.length > 4096) throw new Error('url is required (maximum 4096 characters)');
  let url;
  try { url = new URL(input.url); } catch { throw new Error('Invalid URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP(S) URL without credentials');
  for (const [key, limit] of [['title', 120], ['description', 500]]) {
    if (input[key] !== undefined && (typeof input[key] !== 'string' || input[key].length > limit)) throw new Error(`${key} exceeds ${limit} characters or is not text`);
  }
  return { business, url: url.href, title: input.title || '', description: input.description || '' };
}

const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const urlHash = url => createHash('sha256').update(url).digest('hex');

export function renderPage(template, link) {
  const payload = JSON.stringify(link).replace(/</g, '\\u003c');
  return template
    .replaceAll('href="./style.css"', 'href="/assets/style.css"')
    .replaceAll('src="./config.js"', 'src="/assets/config.js"')
    .replaceAll('src="./app.js"', 'src="/assets/app.js"')
    .replace('href="./"', 'href="/"')
    .replace('</head>', `<script id="static-link" type="application/json">${payload}</script>\n</head>`);
}

export async function createLink(input, options = {}) {
  const clean = validate(input);
  const root = resolve(options.root || process.cwd());
  const base = new URL(options.baseUrl || process.env.PUBLIC_BASE_URL || 'https://p.open.et');
  if (!['http:', 'https:'].includes(base.protocol) || base.pathname !== '/' || base.search || base.hash || base.username || base.password) {
    throw new Error('PUBLIC_BASE_URL must be an HTTP(S) origin without a path or credentials');
  }
  const lockPath = join(root, '.link-create.lock');
  let lock;
  try { lock = await open(lockPath, 'wx'); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another creation is running; retry shortly (lock exists)');
    throw error;
  }
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
    if (resolve(git(root, ['rev-parse', '--show-toplevel'])) !== root) throw new Error('Run from the project Git repository root');
    if (git(root, ['status', '--porcelain'])) throw new Error('Repository must be clean before creating links; commit your edits first');
    const registryPath = join(root, 'data/links.json');
    const original = await readFile(registryPath, 'utf8');
    const registry = JSON.parse(original);
    if (registry.version !== 1 || !registry.businesses || Array.isArray(registry.businesses)) throw new Error('Unsupported link registry');
    const hash = urlHash(clean.url);
    let business = Object.hasOwn(registry.businesses, clean.business) ? registry.businesses[clean.business] : null;
    const existing = business?.links.find(link => link.url_hash === hash && link.url === clean.url);
    let link = existing;
    if (!existing) {
      business ||= { name: input.business, next_id: 1, links: [] };
      const id = business.next_id;
      if (!Number.isSafeInteger(id) || id < 1 || id >= Number.MAX_SAFE_INTEGER) throw new Error('Invalid or exhausted business counter');
      const code = String(id).padStart(4, '0');
      link = { id, code, business: clean.business, url: clean.url, url_hash: hash, title: clean.title, description: clean.description, created_at: new Date().toISOString() };
      const relativePage = `public/${clean.business}/${code}/index.html`;
      const page = join(root, relativePage);
      const template = await readFile(join(root, 'site/index.html'), 'utf8');
      await mkdir(join(root, `public/${clean.business}/${code}`), { recursive: true });
      // Exclusive creation protects an existing page if the registry was manually damaged.
      await writeFile(page, renderPage(template, link), { flag: 'wx' });
      try {
        business.links.push(link);
        business.next_id = id + 1;
        registry.businesses[clean.business] = business;
        await writeFile(registryPath, `${JSON.stringify(registry, null, 2)}\n`);
        git(root, ['add', '--', 'data/links.json', relativePage]);
        git(root, ['commit', '-m', `links: add ${clean.business}/${code}`, '--', 'data/links.json', relativePage]);
      } catch (error) {
        await writeFile(registryPath, original);
        await rm(page, { force: true });
        git(root, ['reset', '--quiet', 'HEAD', '--', 'data/links.json', relativePage]);
        throw new Error(`Could not commit link; files rolled back: ${error.message}`);
      }
    }
    const commit = git(root, ['rev-parse', 'HEAD']);
    let pushed = false;
    let pushError;
    if (options.push ?? process.env.PUSH_ON_CREATE === 'true') {
      try { git(root, ['push']); pushed = true; }
      catch { pushError = 'Commit saved locally, but push failed. Fix the upstream/credentials and retry the same link or run git push.'; }
    }
    return {
      ...link, short_url: `${base.origin}/${link.business}/${link.code}/`,
      duplicate: Boolean(existing), commit, pushed,
      deployment_status: pushed ? 'pending' : 'not_pushed',
      ...(pushError ? { warning: pushError } : {}),
    };
  } finally {
    await lock.close();
    await rm(lockPath, { force: true });
  }
}
