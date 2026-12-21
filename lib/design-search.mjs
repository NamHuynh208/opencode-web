// The ui-ux-pro-max skill's own search script over its own data (lib/ui-ux-pro-max), as a tool: the page has no shell.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./ui-ux-pro-max/scripts/search.py', import.meta.url));
const PYTHON = process.platform === 'win32' ? 'python' : 'python3';

export const DOMAINS = ['style', 'color', 'chart', 'landing', 'product', 'ux', 'typography', 'google-fonts', 'icons', 'gsap', 'react', 'web'];
export const STACKS = ['react', 'nextjs', 'vue', 'svelte', 'astro', 'nuxtjs', 'nuxt-ui', 'angular', 'laravel', 'swiftui', 'react-native', 'flutter', 'jetpack-compose', 'html-tailwind', 'shadcn', 'threejs', 'javafx', 'wpf', 'winui', 'avalonia', 'uno', 'uwp'];

export function designSearch(args) {
  const query = typeof args.query === 'string' ? args.query.trim().slice(0, 500) : '';
  if (!query) throw new Error('query is required');
  const options = [];
  // Only these reach the script: never --persist or --output-dir, which write files.
  if (args.designSystem === true) {
    options.push('--design-system', '--format', 'markdown');
    for (const dial of ['variance', 'motion', 'density']) if (Number.isInteger(args[dial])) options.push(`--${dial}`, String(args[dial]));
  } else if (STACKS.includes(args.stack)) options.push('--stack', args.stack);
  else if (DOMAINS.includes(args.domain)) options.push('--domain', args.domain);
  if (Number.isInteger(args.maxResults)) options.push('--max-results', String(args.maxResults));
  return new Promise((resolve, reject) => {
    execFile(PYTHON, ['-B', SCRIPT, ...options, '--', query], { timeout: 20000, maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, PYTHONUTF8: '1' } }, (e, stdout, stderr) => {
      if (e) reject(new Error(String(stderr).trim().split('\n').at(-1) || e.message));
      else resolve(stdout.trim());
    });
  });
}
