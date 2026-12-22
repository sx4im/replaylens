// @vitest-environment jsdom
/// <reference lib="dom" />
import { expect, it } from 'vitest';
import { renderOfflineViewerHtml, serializeSafeJsonForHtml } from './viewer-template.js';

it('navigates all offline pages, filters and finding targets without losing focus', () => {
  const steps = Array.from({ length: 2001 }, (_, index) => ({
    id: 's-' + index,
    index,
    kind: 'user_message',
    summary: 'Step ' + index,
    isError: index === 2000,
    raw: { index },
  }));
  const json = serializeSafeJsonForHtml({
    steps,
    findingsReport: { findings: [{ stepIds: ['s-2000'], severity: 'warning' }] },
  });

  // Boot the same static HTML a user opens from disk, with synthetic data only.
  document.open();
  document.write(renderOfflineViewerHtml('Offline demo', json));
  document.close();

  const row = () => document.querySelector('[data-step].selected');
  const click = (selector: string) => {
    const control = document.querySelector<HTMLButtonElement>(selector);
    if (!control) throw new Error('Missing control ' + selector);
    control.click();
  };
  const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key }));

  const first = row();
  expect(first?.getAttribute('data-step')).toBe('s-0');
  press('j');
  expect(row()?.getAttribute('data-step')).toBe('s-1');
  expect(first?.isConnected).toBe(true);
  click('#al-next');
  const secondPage = row();
  expect(secondPage).not.toBe(first);
  press('k');
  expect(secondPage?.isConnected).toBe(false);
  press('j');
  expect(row()?.getAttribute('data-step')).toBe(secondPage?.getAttribute('data-step'));
  click('#al-prev');
  expect(row()?.getAttribute('data-step')).toBe('s-0');

  const search = document.querySelector<HTMLInputElement>('#al-search');
  if (!search) throw new Error('Missing timeline search');
  search.focus();
  search.value = 'no match';
  search.dispatchEvent(new Event('input'));
  expect(row()).toBeNull();
  expect(document.activeElement).toBe(search);
  click('[data-tab="findings"]');
  click('[data-jump="s-2000"]');
  expect(row()?.getAttribute('data-step')).toBe('s-2000');
  expect(document.activeElement).toBe(row());
  expect(document.querySelector('#al-detail')?.textContent).toContain('Step 2000');
  click('#al-err');
  expect(document.querySelectorAll('[data-step]')).toHaveLength(1);
  click('#al-raw-toggle');
  expect(document.activeElement?.id).toBe('al-raw-toggle');
  expect(document.querySelector('#al-detail pre')?.textContent).toContain('"index": 2000');
});

it('explains omitted raw payloads and snapshots in a compact replay', () => {
  const json = serializeSafeJsonForHtml({
    steps: [{ id: 's1', index: 0, kind: 'file_edit', summary: 'Edit example.ts' }],
    files: ['example.ts'],
    mutations: [{ filePath: 'example.ts', stepIndex: 0 }],
    fileSnapshots: {},
    exportMeta: { budgetEnforced: true },
  });
  document.open();
  document.write(renderOfflineViewerHtml('Compact replay', json));
  document.close();

  document.querySelector<HTMLButtonElement>('#al-raw-toggle')?.click();
  expect(document.querySelector('#al-detail')?.textContent).toContain('Raw JSON was omitted');
  document.querySelector<HTMLButtonElement>('[data-tab="diff"]')?.click();
  const diff = document.querySelector<HTMLElement>('#al-diff-body');
  expect(diff?.textContent).toContain('File snapshots were omitted');
  expect(diff?.tabIndex).toBe(0);
  expect(document.querySelector('h1')?.textContent).toContain('ReplayLens');
});
