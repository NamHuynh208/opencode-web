// node themes.mjs <opencode checkout> <output dir>: one CSS file per opencode theme, light and dark, computed by opencode's own resolver.
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const [repo, out] = process.argv.slice(2);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL) {
      const base = fileURLToPath(new URL(specifier, context.parentURL));
      for (const file of [base + '.ts', path.join(base, 'index.ts')]) if (fs.existsSync(file)) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const dir = path.join(repo, 'packages/ui/src/theme');
const load = (file) => import(pathToFileURL(path.join(dir, file)).href);
const v1 = await load('resolve.ts');
const v2 = await load('v2/resolve.ts');
const names = Object.fromEntries([...fs.readFileSync(path.join(dir, 'context.tsx'), 'utf8').matchAll(/^    "?([\w-]+)"?: "(.+)",$/gm)].map((m) => [m[1], m[2]]));
fs.mkdirSync(out, { recursive: true });
const ids = [];
for (const file of fs.readdirSync(path.join(dir, 'themes'))) {
  const id = file.slice(0, -5);
  const theme = JSON.parse(fs.readFileSync(path.join(dir, 'themes', file), 'utf8'));
  const css = ['light', 'dark'].map((mode) => {
    const dark = mode === 'dark';
    const variant = dark ? theme.dark : theme.light;
    return `:root[data-color-scheme="${mode}"] {\n  color-scheme: ${mode};\n  --text-mix-blend-mode: ${dark ? 'plus-lighter' : 'multiply'};\n  ${v1.themeToCss(v1.resolveThemeVariant(variant, dark))}\n  ${v2.themeV2ToCss(v2.resolveThemeVariantV2(variant, dark))}\n}`;
  }).join('\n');
  fs.writeFileSync(path.join(out, `${id}.css`), css + '\n');
  ids.push([id, names[id] || theme.name || id]);
}
console.log(ids.length, JSON.stringify(ids.sort((a, b) => a[1].localeCompare(b[1]))));
