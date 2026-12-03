import { createLink } from './links.mjs';
const [business, url, title = ''] = process.argv.slice(2);
if (!business || !url) {
  console.error('Usage: npm run link:create -- kb-jobs https://example.com "Optional title"');
  process.exitCode = 1;
} else {
  try { console.log(JSON.stringify(await createLink({ business, url, title }), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
