import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_FILTERS, FilterBar } from './FilterBar.js';

describe('FilterBar (T-034)', () => {
  afterEach(cleanup);

  it('toggles step kind chips, file filter, errorsOnly, search query, and resets', () => {
    const onChange = vi.fn();
    render(
      <FilterBar
        filters={EMPTY_FILTERS}
        kindCounts={{ file_read: 4, shell: 2 }}
        files={['/workspace/src/app.ts', '/workspace/src/util.ts']}
        totalSteps={6}
        filteredSteps={6}
        findingCount={1}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /SHELL/i }));
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, kinds: ['shell'] });

    fireEvent.click(screen.getByRole('button', { name: /Errors/i }));
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, errorsOnly: true });

    fireEvent.click(screen.getByRole('button', { name: 'Filter by file' }));
    fireEvent.click(screen.getByRole('option', { name: 'app.ts' }));
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, file: '/workspace/src/app.ts' });

    // Re-open and close cleanly on Escape
    fireEvent.click(screen.getByRole('button', { name: 'Filter by file' }));
    expect(screen.getByRole('listbox', { name: 'Filter by file' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('listbox', { name: 'Filter by file' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Search steps/i), {
      target: { value: 'vitest' },
    });
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_FILTERS, q: 'vitest' });
  });

  it('shows Reset button when filters are active and clears back to EMPTY_FILTERS', () => {
    const onChange = vi.fn();
    render(
      <FilterBar
        filters={{ ...EMPTY_FILTERS, errorsOnly: true }}
        kindCounts={{ shell: 2 }}
        files={[]}
        totalSteps={2}
        filteredSteps={1}
        findingCount={0}
        onChange={onChange}
      />,
    );

    expect(screen.getByText('1 / 2 steps')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Reset/i }));
    expect(onChange).toHaveBeenCalledWith(EMPTY_FILTERS);
  });
});
