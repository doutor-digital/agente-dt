import { useEffect, useState } from 'react';

/** `true` quando a consulta de mídia bate (ex.: `(min-width: 1280px)`). Acompanha a janela em tempo real. */
export function useMediaQuery(consulta: string): boolean {
  const [bate, setBate] = useState(() => (typeof window === 'undefined' ? false : window.matchMedia(consulta).matches));
  useEffect(() => {
    const m = window.matchMedia(consulta);
    const aoMudar = () => setBate(m.matches);
    aoMudar();
    m.addEventListener('change', aoMudar);
    return () => m.removeEventListener('change', aoMudar);
  }, [consulta]);
  return bate;
}
