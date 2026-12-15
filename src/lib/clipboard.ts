/** Copy through the desktop plugin when available, or the browser clipboard in previews. */
export async function copyText(value: string): Promise<void> {
  if ('__TAURI_INTERNALS__' in window) {
    const { writeText } = await import('@tauri-apps/plugin-clipboard-manager');
    await writeText(value);
    return;
  }
  await navigator.clipboard.writeText(value);
}
