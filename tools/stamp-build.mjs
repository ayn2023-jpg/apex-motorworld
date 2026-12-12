import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Run in the release checkout. Both artifacts receive the same module URLs,
// even when a browser has cached an older version of a nested dependency.
const revision = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(revision ?? '')) throw new Error('Expected a commit SHA in GITHUB_SHA');
const root = new URL('../dist/', import.meta.url);
const stamp = url => url + (url.includes('?') ? '&' : '?') + 'build=' + revision.slice(0, 12);

async function stampModules(dir) {
  for (const entry of await readdir(new URL(dir, root), {withFileTypes: true})) {
    const path = join(dir, entry.name).replaceAll('\\', '/');
    if (entry.isDirectory()) {
      if (entry.name !== 'assets') await stampModules(path + '/');
      continue;
    }
    if (!entry.name.endsWith('.js')) continue;
    const file = new URL(path, root);
    const source = await readFile(file, 'utf8');
    const updated = source.replace(/(\bfrom\s*|\bimport\s*(?:\(\s*)?)(['"])(\.\.?\/[^'"\s]+?\.js(?:\?[^'"\s]*)?)\2/g,
      (_, prefix, quote, url) => prefix + quote + stamp(url) + quote);
    if (source !== updated) await writeFile(file, updated);
  }
}

await stampModules('./');
const index = new URL('index.html', root);
const html = await readFile(index, 'utf8');
await writeFile(index, html.replace(/(src|href)="([\w.-]+\.(?:css|js)(?:\?[^"]*)?)"/g,
  (_, attribute, url) => attribute + '="' + stamp(url).replaceAll('&', '&amp;') + '"'));
