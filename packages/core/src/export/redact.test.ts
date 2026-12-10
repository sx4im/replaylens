import { describe, expect, it } from 'vitest';
import { EXPORT_PRIVACY_WARNING, redactPathsInString, redactValue } from './redact.js';

describe('export path redaction and privacy warning (T-061)', () => {
  it('provides an explicit warning about source code, prompts, and --redact-paths', () => {
    expect(EXPORT_PRIVACY_WARNING).toContain('source code');
    expect(EXPORT_PRIVACY_WARNING).toContain('prompts');
    expect(EXPORT_PRIVACY_WARNING).toContain('--redact-paths');
  });

  it('replaces project paths and POSIX/macOS/Windows home directories across nested structures', () => {
    const project = '/home/alice/work/secret-app';
    const sample = {
      projectPath: '/home/alice/work/secret-app',
      fileSnapshots: {
        '/home/alice/work/secret-app/src/auth.ts': [
          {
            filePath: '/home/alice/work/secret-app/src/auth.ts',
            note: 'Also checked /Users/bob/notes.txt and C:\\Users\\carol\\proj\\a.ts and C:/Users/dave/x.ts',
          },
        ],
      },
      command: 'cat /home/alice/.ssh/config && ls /home/alice/work/secret-app/README.md',
    };

    const redacted = redactValue(sample, project);
    const json = JSON.stringify(redacted);

    expect(json).not.toContain('alice');
    expect(json).not.toContain('bob');
    expect(json).not.toContain('carol');
    expect(json).not.toContain('dave');
    expect(json).not.toContain('secret-app');
    expect(redacted.projectPath).toBe('<PROJECT>');
    expect(Object.keys(redacted.fileSnapshots)).toEqual(['<PROJECT>/src/auth.ts']);
    expect(redacted.command).toBe('cat <HOME>/.ssh/config && ls <PROJECT>/README.md');
    expect(redactPathsInString('C:\\Users\\eve\\repo\\index.ts', 'C:\\Users\\eve\\repo')).toBe(
      '<PROJECT>\\index.ts',
    );
  });
});
