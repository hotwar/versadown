import { useEffect, useLayoutEffect, useState } from 'react';

type Scene = ReturnType<typeof import('./WinterScene').createWinterScene>;

/** The sidebar and sky share one clock. Other palettes never load the artwork or renderer. */
export function useWinterScene(enabled: boolean) {
  const [scene, setScene] = useState<Scene | null>(null);

  useEffect(() => {
    if (!enabled) {
      setScene(null);
      return;
    }
    let current = true;
    void import('./WinterScene').then(({ createWinterScene }) => {
      if (current) setScene(createWinterScene());
    });
    return () => { current = false; };
  }, [enabled]);

  const active = enabled ? scene : null;
  useLayoutEffect(() => active?.start(), [active]);
  return active;
}
