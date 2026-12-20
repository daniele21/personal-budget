import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildValidArchivePayload } from '../../../domain/archive/__tests__/fixtures';

const mocks = vi.hoisted(() => ({
  assessCurrentRestoreImpact: vi.fn(),
  restorePreparedArchive: vi.fn(),
  downloadPortableArchive: vi.fn(),
}));

vi.mock('../../../services/archive/restoreService', () => ({
  assessCurrentRestoreImpact: mocks.assessCurrentRestoreImpact,
  restorePreparedArchive: mocks.restorePreparedArchive,
}));

vi.mock('../../../services/archive/archiveDownload', () => ({
  downloadPortableArchive: mocks.downloadPortableArchive,
}));

import { RestoreArchiveConfirmDialog } from '../RestoreArchiveConfirmDialog';

describe('RestoreArchiveConfirmDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  async function setup() {
    const user = userEvent.setup();
    const payload = await buildValidArchivePayload();
    const prepared = {
      data: payload.data,
      preferences: payload.preferences,
      attachments: new Map(payload.attachments.map((attachment) => [attachment.transactionId, attachment])),
      manifest: payload.manifest,
      warnings: [],
    };
    const safetyArchive = {
      blob: new Blob(['safety']),
      filename: 'aura-safety-before-restore-2026-07-22.aura',
      manifest: payload.manifest,
      encrypted: true,
      byteLength: 6,
    };
    mocks.assessCurrentRestoreImpact.mockResolvedValue({
      hasMeaningfulData: true,
      canCreateCompleteSafetyCopy: true,
    });
    mocks.restorePreparedArchive.mockImplementation(async (_prepared, options) => {
      const file = await options.onSafetyArchiveReady(safetyArchive);
      if (!file) throw new Error('Safety copy cancelled');
      options.onProgress('complete');
      return { restoreId: 'restore-test', safetyCopyCreated: true };
    });
    const onComplete = vi.fn();
    const onCancel = vi.fn();
    const view = render(
      <RestoreArchiveConfirmDialog
        isOpen
        prepared={prepared}
        archivePassphrase="import archive phrase"
        onCancel={onCancel}
        onComplete={onComplete}
      />,
    );

    await screen.findByText('Safety copy required');
    const restoreButton = screen.getByRole('button', { name: 'Prepare safety copy' });
    expect(restoreButton).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /current Aura data and attachments will be replaced/i }));
    await user.click(restoreButton);

    await waitFor(() => expect(mocks.restorePreparedArchive).toHaveBeenCalledWith(prepared, expect.objectContaining({
      confirmReplaceExisting: true,
      safetyCopyPassphrase: 'import archive phrase',
    })));
    const download = await screen.findByRole('button', { name: 'Download safety copy' });
    const replace = screen.getByRole('button', { name: 'Replace with verified archive' });
    expect(replace).toBeDisabled();
    expect(mocks.downloadPortableArchive).not.toHaveBeenCalled();
    await user.click(download);
    expect(mocks.downloadPortableArchive).toHaveBeenCalledWith(safetyArchive);
    expect(onComplete).not.toHaveBeenCalled();
    return { user, replace, onComplete, onCancel, unmount: view.unmount };
  }

  it('rejects a wrong file, permits retry, and requires explicit replacement after verification', async () => {
    const { user, replace, onComplete } = await setup();
    const input = screen.getByLabelText('Select saved safety copy');
    await user.upload(input, new File(['wrong!'], 'same-name.aura'));
    expect(await screen.findByRole('alert')).toHaveTextContent('does not match');
    expect(replace).toBeDisabled();
    expect(onComplete).not.toHaveBeenCalled();
    await user.upload(input, new File(['safety'], 'saved.aura'));
    await screen.findByText('Saved safety copy verified.');
    expect(replace).toBeEnabled();
    expect(onComplete).not.toHaveBeenCalled();
    await user.click(replace);
    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
  });

  it('cancels the handoff without completing the restore', async () => {
    const { user, onComplete, onCancel } = await setup();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(onCancel).toHaveBeenCalledOnce());
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('releases the pending handoff when the dialog unmounts', async () => {
    const { unmount, onComplete, onCancel } = await setup();
    unmount();
    await waitFor(() => expect(mocks.restorePreparedArchive).toHaveBeenCalledOnce());
    expect(onComplete).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });
});
