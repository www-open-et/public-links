import { cp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
await mkdir('dist/assets', { recursive: true });
await cp('public', 'dist', { recursive: true });
await cp('site', 'dist/assets', { recursive: true });
const template = await readFile('site/index.html', 'utf8');
await writeFile('dist/index.html', template.replaceAll('./style.css', '/assets/style.css').replaceAll('./config.js', '/assets/config.js').replaceAll('./app.js', '/assets/app.js'));
const ga = process.env.GA_MEASUREMENT_ID || '';
if (ga && !/^G-[A-Z0-9]+$/.test(ga)) throw new Error('Invalid GA_MEASUREMENT_ID');
await writeFile('dist/assets/config.js', `window.LINK_CONFIG = ${JSON.stringify({
  gaMeasurementId: ga, brand: 'open.et',
  sponsorLabel: process.env.SPONSOR_LABEL || 'Your message belongs here',
  sponsorText: process.env.SPONSOR_TEXT || 'Discover something worth sharing. Contact us to feature your brand.',
  sponsorUrl: process.env.SPONSOR_URL || '',
}, null, 2)};\n`);
const domain = process.env.PUBLIC_DOMAIN || 'p.open.et';
if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(domain)) throw new Error('Invalid PUBLIC_DOMAIN');
await writeFile('dist/CNAME', `${domain}\n`);
await writeFile('dist/.nojekyll', '');
console.log('Static site built in dist/ — no visitor API calls');
