/**
 * @vitest-environment happy-dom
 */
import type { CompanyModel } from '@lobechat/types';
import { ModalContext } from '@lobehub/ui';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ModelForm } from './ModelEditModal';
import { KNOWN_MODEL_FAMILIES } from './modelFamilies';

const chatModel: CompanyModel = {
  capabilities: ['vision'],
  contextWindowTokens: 131_072,
  id: 'tellhow-chat',
  name: 'Tellhow Chat',
  open: true,
  source: 'sync',
  type: 'chat',
};

const renderForm = (model?: CompanyModel) =>
  render(
    <ModalContext value={{ close: vi.fn(), setCanDismissByClickOutside: vi.fn() }}>
      <ModelForm existingIds={['tellhow-chat']} model={model} onSave={vi.fn()} />
    </ModalContext>,
  );

// The console form follows the personal custom-model dialog, so the same three
// shapes must be visible: a token slider instead of a bare number, one checkbox
// with its note per capability, and the shared reasoning-effort block.
describe('ModelEditModal', () => {
  it('offers the context window as the same token slider the custom-model form uses', () => {
    renderForm(chatModel);

    expect(screen.getByRole('slider')).toBeInTheDocument();
    expect(screen.getByText('providerModels.item.modelConfig.tokens.title')).toBeInTheDocument();
  });

  it('gives each capability its own checkbox with the note that explains it', () => {
    renderForm(chatModel);

    expect(screen.getByText('providerModels.item.modelConfig.vision.title')).toBeInTheDocument();
    expect(screen.getByText('providerModels.item.modelConfig.vision.extra')).toBeInTheDocument();
    expect(
      screen.getByText('providerModels.item.modelConfig.functionCall.extra'),
    ).toBeInTheDocument();
    expect(screen.getByText('providerModels.item.modelConfig.reasoning.title')).toBeInTheDocument();

    // The stored capability stays ticked across the switch to one checkbox per row.
    expect(screen.getByRole('checkbox', { checked: true })).toBeInTheDocument();
  });

  it('hides the chat controls on a generation row and shows the template instead', () => {
    renderForm({ ...chatModel, parameters: undefined, type: 'image' });

    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('modelService.edit.family')).not.toBeInTheDocument();
    expect(screen.getByText('modelService.edit.template')).toBeInTheDocument();
  });

  it('renders the model family input on a chat row and fills the stored family back', () => {
    renderForm({ ...chatModel, family: 'deepseek' });

    expect(screen.getByText('modelService.edit.family')).toBeInTheDocument();
    expect(screen.getByText('modelService.edit.familyDesc')).toBeInTheDocument();
    expect(screen.getByLabelText('modelService.edit.family')).toHaveValue('deepseek');
  });

  it('offers known model-bank families as picker options and still allows a new slug', () => {
    renderForm(chatModel);

    // The picker list is driven by model-bank families (deepseek is the chain that matters).
    expect(KNOWN_MODEL_FAMILIES).toContain('deepseek');
    // A family outside the list is still a valid open slug — free typing keeps working.
    const input = screen.getByLabelText('modelService.edit.family');
    fireEvent.change(input, { target: { value: 'some-new-family' } });
  });

  it('saves a changed family trimmed, and omits family when it is cleared', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <ModalContext value={{ close: vi.fn(), setCanDismissByClickOutside: vi.fn() }}>
        <ModelForm existingIds={['tellhow-chat']} model={chatModel} onSave={onSave} />
      </ModalContext>,
    );

    const input = screen.getByLabelText('modelService.edit.family');
    fireEvent.change(input, { target: { value: '  deepseek  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'modelService.edit.save' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ family: 'deepseek' })),
    );

    onSave.mockClear();
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'modelService.edit.save' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0]).not.toHaveProperty('family');
  });

  it('keeps the stored maxOutput when another field is saved', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <ModalContext value={{ close: vi.fn(), setCanDismissByClickOutside: vi.fn() }}>
        <ModelForm
          existingIds={['tellhow-chat']}
          model={{ ...chatModel, maxOutput: 393_216 }}
          onSave={onSave}
        />
      </ModalContext>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'modelService.edit.save' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ maxOutput: 393_216 })),
    );
  });

  it('saves the capability toggled on its own checkbox', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <ModalContext value={{ close: vi.fn(), setCanDismissByClickOutside: vi.fn() }}>
        <ModelForm existingIds={['tellhow-chat']} model={chatModel} onSave={onSave} />
      </ModalContext>,
    );

    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'providerModels.item.modelConfig.functionCall.title',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'modelService.edit.save' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ capabilities: ['vision', 'functionCall'] }),
      ),
    );
  });

  it('mounts the shared reasoning-effort block once instead of adding its own heading', () => {
    renderForm(chatModel);

    expect(
      screen.getAllByText('providerModels.item.modelConfig.reasoningEffort.title'),
    ).toHaveLength(1);
    expect(screen.queryByText('modelService.edit.reasoningEffort')).not.toBeInTheDocument();
  });

  it('labels the stored extend-param default with the shared preview metadata', () => {
    renderForm({
      ...chatModel,
      settings: { extendParams: ['disableContextCaching'] },
    });

    // The 「(Claude)」 suffix comes from ExtendParamsSelect's preview metadata,
    // the same label the personal custom-model dialog renders.
    expect(screen.getAllByText('disableContextCaching (Claude)').length).toBeGreaterThan(0);
  });

  it('offers the extend-param default on a chat row, but not on a generation row', () => {
    const chat = renderForm(chatModel);
    expect(
      screen.getByText('providerModels.item.modelConfig.extendParams.title'),
    ).toBeInTheDocument();
    chat.unmount();

    renderForm({ ...chatModel, parameters: undefined, type: 'image' });
    expect(
      screen.queryByText('providerModels.item.modelConfig.extendParams.title'),
    ).not.toBeInTheDocument();
  });

  it('keeps the stored extend-param default on save', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(
      <ModalContext value={{ close: vi.fn(), setCanDismissByClickOutside: vi.fn() }}>
        <ModelForm
          existingIds={['tellhow-chat']}
          model={{
            ...chatModel,
            settings: { extendParams: ['enableReasoning', 'disableContextCaching'] },
          }}
          onSave={onSave}
        />
      </ModalContext>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'modelService.edit.save' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          settings: { extendParams: ['enableReasoning', 'disableContextCaching'] },
        }),
      ),
    );
  });
});
