/**
 * @vitest-environment happy-dom
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ActionButtons } from './ActionButtons';

vi.mock('@lobehub/ui', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ActionIconGroup: ({ items }: { items: { key?: string }[] }) => (
    <div data-items={items.map((item) => item.key).join(',')} data-testid="action-group" />
  ),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('ActionButtons', () => {
  it('offers continue-edit when a handler is given', () => {
    render(<ActionButtons onContinueEdit={vi.fn()} onDelete={vi.fn()} />);

    expect(screen.getByTestId('action-group').dataset.items).toBe('continueEdit,delete');
  });

  it('leaves continue-edit out when the model takes no reference image', () => {
    render(<ActionButtons onDelete={vi.fn()} />);

    expect(screen.getByTestId('action-group').dataset.items).toBe('delete');
  });
});
