import { describe, expect, it } from 'vitest';
import { EXPORT_PRIVACY_WARNING, redactPathsInString, redactValue } from './redact.js';

describe('export redaction and privacy warning', () => {
  it.each([
    ['AWS access key', 'AKIA' + '0'.repeat(16)],
    ['AWS session access key', 'ASIA' + '1'.repeat(16)],
    ['GitHub classic token', 'ghp_' + 'x'.repeat(36)],
    ['GitHub fine-grained token', 'github_pat_' + 'x'.repeat(22) + '_' + 'y'.repeat(59)],
    ['GitHub app token', 'ghs_' + 'x'.repeat(36)],
    ['OpenAI API key', 'sk-' + 'a'.repeat(48)],
    ['OpenAI project key', 'sk-proj-' + 'sample_'.repeat(20)],
    ['Anthropic API key', 'sk-ant-api03-' + 'a-b_'.repeat(24)],
  ])('masks a synthetic %s without consuming command delimiters', (_, token) => {
    const text = `TOKEN="${token}" && echo ${token}; done`;
    expect(redactValue(text)).toBe(text);
    expect(redactValue(text, undefined, { redactSecrets: true })).toBe(
      'TOKEN="<REDACTED_SECRET>" && echo <REDACTED_SECRET>; done',
    );
  });

  it('masks bearer credentials including punctuation and padding, leaving other text intact', () => {
    const text =
      'Authorization: bEaReR\tdemo.token+example/test_1-2~==\nnext: sk-test, task-1234567890123';
    expect(redactValue(text, undefined, { redactSecrets: true })).toBe(
      'Authorization: bEaReR\t<REDACTED_SECRET>\nnext: sk-test, task-1234567890123',
    );
  });

  it('handles Unicode, spaced home names and escaped Windows paths inside raw JSON', () => {
    const windows = 'C:\\Users\\Alex Smith\\Work\\app.ts';
    expect(redactPathsInString(windows)).toBe('<HOME>\\Work\\app.ts');
    expect(redactPathsInString("C:/Users/O'Neil/notes /Users/Tom & Jerry/app.ts")).toBe(
      '<HOME>/notes <HOME>/app.ts',
    );
    expect(redactPathsInString('/Users/Jo García/app.ts /home/小明/notes')).toBe(
      '<HOME>/app.ts <HOME>/notes',
    );
    expect(redactPathsInString('ls /home/alice && cat /root/.profile')).toBe(
      'ls <HOME> && cat <HOME>/.profile',
    );
    const raw = JSON.stringify({ file: windows });
    expect(redactPathsInString(raw)).toBe(JSON.stringify({ file: '<HOME>\\Work\\app.ts' }));
    expect(redactPathsInString(raw, 'c:/Users/Alex Smith/work')).toBe(
      JSON.stringify({ file: '<PROJECT>\\app.ts' }),
    );
  });

  it('keeps unknown event tags and all JSON keys when no project was discovered', () => {
    const raw: unknown = JSON.parse(
      '{"__proto__":"/home/joe/a.ts","unknownSteps":1,"kind":"unknown"}',
    );
    const output = redactValue(raw, 'unknown');
    expect(JSON.stringify(output)).toBe(
      '{"__proto__":"<HOME>/a.ts","unknownSteps":1,"kind":"unknown"}',
    );
  });

  it('provides an explicit warning about source code, prompts, and --redact-paths', () => {
    expect(EXPORT_PRIVACY_WARNING).toContain('source code');
    expect(EXPORT_PRIVACY_WARNING).toContain('prompts');
    expect(EXPORT_PRIVACY_WARNING).toContain('--redact-paths');
    expect(EXPORT_PRIVACY_WARNING).toContain('--redact-secrets');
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
