import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { SettingsPanel } from './SettingsPanel';
import { defaultSettings } from '../lib/api';
import { t } from '../i18n';
import type { AiSettings } from '../lib/types';

const ai = { enabled: true, baseUrl: 'https://first.test/v1', model: 'old-model', apiKeyConfigured: true };

it('clears the model choice and loaded options when service credentials change', async () => {
  const user = userEvent.setup();
  const loadAiModels = vi.fn().mockResolvedValue(['old-model', 'second-model']);
  const saveAiSettings = vi.fn();
  render(<SettingsPanel initial={{ ...defaultSettings, ai }} category="advanced" onChange={vi.fn()} loadAiModels={loadAiModels} saveAiSettings={saveAiSettings} />);
  await user.click(screen.getByText(t('ui.settings.ai'), { selector: 'summary' }));
  const load = screen.getByRole('button', { name: t('ui.settings.loadModels') });
  await user.click(load);
  fireEvent.change(screen.getByRole('textbox', { name: t('settings.ai.serviceAddress') }), { target: { value: 'https://second.test/v1' } });
  const model = screen.getByRole('combobox', { name: t('settings.ai.model') });
  expect(model).toHaveTextContent(t('settings.ai.selectModel'));
  await user.click(model);
  expect(screen.queryByRole('option', { name: 'old-model' })).not.toBeInTheDocument();
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: t('ui.settings.saveGroup', { group: t('ui.settings.ai') }) }));
  expect(saveAiSettings).not.toHaveBeenCalled();
  await user.click(load);
  await user.click(model);
  await user.click(screen.getByRole('option', { name: 'second-model' }));
  fireEvent.change(screen.getByLabelText(t('settings.ai.apiKey')), { target: { value: 'new-key' } });
  expect(model).toHaveTextContent(t('settings.ai.selectModel'));
  await user.click(model);
  expect(screen.queryByRole('option', { name: 'second-model' })).not.toBeInTheDocument();
});

it('reports loaded models in the fixed feedback channel and separates loading from saving', async () => {
  const user = userEvent.setup(), onNotice = vi.fn();
  let finishLoad!: (models: string[]) => void;
  let finishSave!: (value: AiSettings) => void;
  render(<SettingsPanel initial={{ ...defaultSettings, ai }} category="advanced" onChange={vi.fn()} onNotice={onNotice}
    loadAiModels={() => new Promise(resolve => { finishLoad = resolve; })}
    saveAiSettings={() => new Promise(resolve => { finishSave = resolve; })} />);
  await user.click(screen.getByText(t('ui.settings.ai'), { selector: 'summary' }));
  const load = screen.getByRole('button', { name: t('ui.settings.loadModels') });
  await user.click(load);
  expect(load).toHaveAttribute('aria-busy', 'true');
  await act(async () => finishLoad(['old-model']));
  expect(onNotice).toHaveBeenLastCalledWith({ kind: 'success', message: t('ui.settings.modelsLoaded', { count: 1 }) });
  await user.click(screen.getByRole('button', { name: t('ui.settings.saveGroup', { group: t('ui.settings.ai') }) }));
  expect(load).toBeDisabled();
  expect(load).not.toHaveAttribute('aria-busy');
  expect(screen.getByRole('button', { name: t('common.saving') })).toBeDisabled();
  await act(async () => finishSave(ai));
  await waitFor(() => expect(load).toBeEnabled());
});
