import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Source tests use the repository sample. Published builds use the copy next to dist/.
const here = path.dirname(fileURLToPath(import.meta.url));
export const demoFilePath = path.resolve(
  here,
  path.basename(here) === 'src' ? '../../../examples' : '../examples',
  'sample-session.jsonl',
);
