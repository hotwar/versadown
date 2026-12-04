import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { Dialog, PathField, SelectField, TooltipProvider, useFeedback } from './index';

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('fixed feedback ownership', () => {
  it('keeps an error until explicitly dismissed or replaced', () => {
    const { result } = renderHook(useFeedback);
    act(() => { result.current.publish('Unavailable', 'error'); });
    act(() => { result.current.publish('Saved', 'success'); result.current.publish('Refreshing', 'working'); result.current.publish('Warning', 'warning'); });
    expect(result.current.feedback?.message).toBe('Unavailable');
    act(() => { result.current.publish('Retrying', 'working', { replace: true }); });
    expect(result.current.feedback?.message).toBe('Retrying');
  });
  it('expires success without clearing a later error or a newer message', () => {
    vi.useFakeTimers();
    const { result } = renderHook(useFeedback);
    let first = 0;
    act(() => { first = result.current.publish('Saved', 'success'); });
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current.feedback).toBeNull();
    act(() => { result.current.publish('Failed', 'error'); result.current.clear(first); });
    act(() => { vi.advanceTimersByTime(6000); });
    expect(result.current.feedback?.message).toBe('Failed');
  });
});

describe('shared fields', () => {
  it('supports keyboard selection, skips disabled options and keeps dialog focus', () => {
    const onChange = vi.fn(), onClose = vi.fn();
    render(<Dialog open title="Settings" onClose={onClose}><SelectField label="Language" value="en" onChange={onChange}
      options={[{ value: 'en', label: 'English' }, { value: 'fr', label: 'French', disabled: true }, { value: 'zh', label: 'Chinese' }]}/></Dialog>);
    const field = screen.getByRole('combobox', { name: 'Language' });
    field.focus();
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('zh');
    expect(field).toHaveFocus();
    fireEvent.click(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
  it('lets the caller commit a typed path and choose an existing path', () => {
    const onChange = vi.fn(), onCommit = vi.fn();
    function PathHarness() {
      const [value, setValue] = useState('/downloads');
      return <PathField label="Destination" value={value} onChange={next => { onChange(next); setValue(next); }} onCommit={onCommit} options={[{ value: '/previous', label: 'Previous folder' }]}/>;
    }
    render(<PathHarness/>);
    const input = screen.getByLabelText('Destination');
    fireEvent.change(input, { target: { value: '/new' } });
    expect(onChange).toHaveBeenCalledWith('/new');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCommit).toHaveBeenCalledWith('/new');
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('option', { name: 'Previous folder' }));
    expect(onChange).toHaveBeenLastCalledWith('/previous');
    expect(onCommit).toHaveBeenLastCalledWith('/previous');
  });
});

describe('dialog and tooltip accessibility', () => {
  it('traps keyboard navigation and restores the launching control', () => {
    const opener = document.createElement('button');
    document.body.append(opener); opener.focus();
    const { unmount } = render(<Dialog open title="Task" onClose={vi.fn()}><button>First</button><button>Last</button></Dialog>);
    const last = screen.getByRole('button', { name: 'Last' });
    last.focus(); fireEvent.keyDown(last, { key: 'Tab' });
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    expect(document.activeElement).not.toBe(last);
    unmount(); expect(opener).toHaveFocus(); opener.remove();
  });
  it('excludes controls inside hidden panels from the dialog focus loop', () => {
    render(<Dialog open title="Task" onClose={vi.fn()}><button>Visible action</button><div style={{ display: 'none' }}><button>Hidden action</button></div><button tabIndex={-1}>Programmatic action</button></Dialog>);
    const visible = screen.getByRole('button', { name: 'Visible action' });
    visible.focus(); fireEvent.keyDown(visible, { key: 'Tab' });
    const close = screen.getByRole('button', { name: '关闭' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(visible).toHaveFocus();
  });
  it('uses one tooltip channel for legacy title, hover and keyboard focus', () => {
    vi.useFakeTimers();
    const { unmount } = render(<TooltipProvider><button title="Action help" aria-describedby="other">Action</button></TooltipProvider>);
    const target = screen.getByRole('button', { name: 'Action' });
    fireEvent.pointerOver(target);
    act(() => { vi.advanceTimersByTime(450); });
    expect(screen.getByRole('tooltip')).toHaveTextContent('Action help');
    expect(target).not.toHaveAttribute('title');
    expect(target.getAttribute('aria-describedby')).toContain('other');
    fireEvent.pointerOut(target);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.focusIn(target);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Action help');
    fireEvent.keyDown(target, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(target).toHaveAttribute('aria-describedby', 'other');
    unmount(); expect(target).toHaveAttribute('title', 'Action help');
  });
  it('does not leave a tooltip behind after its task row is removed', async () => {
    vi.useFakeTimers();
    const { rerender } = render(<TooltipProvider><button data-tooltip="File details">Task</button></TooltipProvider>);
    fireEvent.pointerOver(screen.getByRole('button'));
    rerender(<TooltipProvider>{null}</TooltipProvider>);
    act(() => { vi.advanceTimersByTime(450); });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    rerender(<TooltipProvider><button data-tooltip="File details">Task</button></TooltipProvider>);
    fireEvent.focusIn(screen.getByRole('button'));
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    await act(async () => { rerender(<TooltipProvider>{null}</TooltipProvider>); });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });
  it('renders the tooltip within a native dialog top layer', () => {
    render(<TooltipProvider><dialog open><button data-tooltip="Folder action">Folder</button></dialog></TooltipProvider>);
    fireEvent.focusIn(screen.getByRole('button'));
    expect(screen.getByRole('dialog')).toContainElement(screen.getByRole('tooltip'));
  });
});
