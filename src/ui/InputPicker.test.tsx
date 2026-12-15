import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { InputPicker } from './InputPicker';
import { PathField } from './PathField';

describe('adjacent picker actions', () => {
  it('labels browsing visibly and does not commit a typed path merely by moving to its browse action', async () => {
    const user = userEvent.setup(), onBrowse = vi.fn(), onCommit = vi.fn();
    function Path() {
      const [value, setValue] = useState('/Downloads');
      return <><PathField label="Destination" value={value} onChange={setValue} onCommit={onCommit} onBrowse={onBrowse}/><button>Outside</button></>;
    }
    render(<Path/>);
    const input = screen.getByRole('textbox', { name: 'Destination' });
    await user.clear(input); await user.type(input, '/Archives');
    const browse = screen.getByRole('button', { name: '选择目录' });
    expect(browse).toHaveTextContent('选择目录');
    await user.click(browse);
    expect(onBrowse).toHaveBeenCalledOnce();
    expect(onCommit).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(onCommit).toHaveBeenCalledWith('/Archives');
  });

  it('lists a repeated path once and preserves disabled choices during pointer and keyboard selection', async () => {
    const user = userEvent.setup(), onChange = vi.fn();
    render(<PathField label="Destination" value="/Downloads" onChange={onChange} options={[
      { value: '/Downloads', label: 'Default folder' },
      { value: '/Downloads', label: 'Last folder' },
      { value: '/Offline', label: 'Unavailable folder', disabled: true },
      { value: '/Archives', label: 'Archives' },
    ]}/>);
    const trigger = screen.getByRole('combobox');
    await user.click(trigger);
    const list = screen.getByRole('listbox');
    expect(within(list).getAllByRole('option')).toHaveLength(3);
    expect(within(list).getAllByRole('option', { selected: true })).toHaveLength(1);
    await user.click(within(list).getByRole('option', { name: 'Unavailable folder' }));
    expect(onChange).not.toHaveBeenCalled();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith('/Archives');
    expect(trigger).toHaveFocus();
  });

  it('retains the highlighted folder when system locations arrive while the menu is open', async () => {
    const onChange = vi.fn();
    const previous = { value: '/Previous', label: 'Previous folder' };
    const props = { label: 'Destination', value: previous.value, onChange };
    const { rerender } = render(<PathField {...props} options={[previous]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox'));
    rerender(<PathField {...props} options={[{ value: '/Downloads', label: 'Downloads' }, previous]} />);
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith('/Previous');
  });

  it('closes an open path menu and disables both editing and browsing when the field becomes disabled', async () => {
    const onChange = vi.fn(), onBrowse = vi.fn();
    const props = { label: 'Destination', value: '/Downloads', onChange, onBrowse, options: [{ value: '/Archives', label: 'Archives' }] };
    const { rerender } = render(<PathField {...props}/>);
    await userEvent.click(screen.getByRole('combobox'));
    expect(screen.getByRole('listbox')).toBeVisible();
    rerender(<PathField {...props} disabled/>);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeDisabled();
    expect(screen.getByRole('combobox')).toBeDisabled();
    const browse = screen.getByRole('button', { name: '选择目录' });
    expect(browse).toBeDisabled();
    fireEvent.click(browse);
    expect(onBrowse).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps model selection separate from loading and prevents a busy action from being submitted twice', async () => {
    const onChange = vi.fn(), onLoad = vi.fn();
    const props = { label: 'Model', value: 'saved-model', editable: false, onChange,
      options: [{ value: 'saved-model', label: 'Saved model' }, { value: 'next-model', label: 'Next model' }],
      action: { label: 'Load models', showLabel: true, onClick: onLoad } };
    const { rerender } = render(<InputPicker {...props}/>);
    await userEvent.click(screen.getByRole('combobox', { name: 'Model' }));
    expect(onLoad).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('option', { name: 'Next model' }));
    expect(onChange).toHaveBeenCalledWith('next-model');
    await userEvent.click(screen.getByRole('button', { name: 'Load models' }));
    expect(onLoad).toHaveBeenCalledOnce();
    rerender(<InputPicker {...props} action={{ ...props.action, busy: true }}/>);
    const load = screen.getByRole('button', { name: 'Load models' });
    expect(load).toHaveAttribute('aria-busy', 'true');
    expect(load).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Model' })).toBeEnabled();
    fireEvent.click(load);
    expect(onLoad).toHaveBeenCalledOnce();
  });
});
