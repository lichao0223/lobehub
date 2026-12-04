/**
 * @vitest-environment happy-dom
 */
import { ModalContext } from '@lobehub/ui';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DeleteWorkspaceForm } from './deleteWorkspaceModal';

const renderForm = (onConfirm: () => Promise<void>) => {
  const close = vi.fn();
  render(
    <ModalContext value={{ close, setCanDismissByClickOutside: vi.fn() }}>
      <DeleteWorkspaceForm name={'Alpha Team'} onConfirm={onConfirm} />
    </ModalContext>,
  );
  return {
    close,
    input: screen.getByRole('textbox'),
    button: screen.getByRole('button', { name: 'workspaces.delete' }),
  };
};

describe('DeleteWorkspaceForm', () => {
  it('keeps the delete button inert until the workspace name is typed back', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const { button, input } = renderForm(onConfirm);

    // i18n is key-passthrough under test, so the label is the locale key.
    expect(button).toBeDisabled();

    fireEvent.change(input, { target: { value: 'Alpha' } });
    expect(button).toBeDisabled();

    fireEvent.change(input, { target: { value: 'Alpha Team' } });
    expect(button).toBeEnabled();

    fireEvent.click(button);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  });

  it('stays open when the server refuses the delete', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error('WORKSPACE_HAS_ENVIRONMENTS'));
    const { button, close, input } = renderForm(onConfirm);

    fireEvent.change(input, { target: { value: 'Alpha Team' } });
    fireEvent.click(button);

    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(close).not.toHaveBeenCalled();
    // The typed name survives the refusal, so a retry needs no retyping.
    expect(input).toHaveValue('Alpha Team');
  });
});
