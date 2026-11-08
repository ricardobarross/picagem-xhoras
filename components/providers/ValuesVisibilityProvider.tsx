'use client';

// components/providers/ValuesVisibilityProvider.tsx
// Contexto global para ocultar/mostrar valores monetários em toda a app —
// útil quando Ricardo está a mostrar o sistema a alguém (um colega, por
// exemplo) e não quer expor quanto ganha. Preferência guardada em
// localStorage (mesmo padrão já usado em AppShell.tsx para a sidebar),
// porque é só uma preferência de UI deste dispositivo/navegador, não algo
// que precise de ir para a base de dados.

import { createContext, useContext, useEffect, useState } from 'react';

const STORAGE_KEY = 'xhoras-hide-values';

interface ValuesVisibilityContextValue {
  hidden: boolean;
  toggle: () => void;
}

const ValuesVisibilityContext = createContext<ValuesVisibilityContextValue | null>(null);

export function ValuesVisibilityProvider({ children }: { children: React.ReactNode }) {
  const [hidden, setHidden] = useState(false);

  // Só depois de montar no cliente — o servidor não tem localStorage, por
  // isso o primeiro render é sempre "visível" e só aqui é que pode mudar.
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (stored !== null) setHidden(stored === '1');
    } catch {
      // localStorage indisponível — mantém o valor por defeito (visível).
    }
  }, []);

  function toggle() {
    setHidden((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignora — preferência simplesmente não persiste
      }
      return next;
    });
  }

  return (
    <ValuesVisibilityContext.Provider value={{ hidden, toggle }}>
      {children}
    </ValuesVisibilityContext.Provider>
  );
}

export function useValuesVisibility(): ValuesVisibilityContextValue {
  const ctx = useContext(ValuesVisibilityContext);
  if (!ctx) {
    throw new Error('useValuesVisibility deve ser usado dentro de <ValuesVisibilityProvider>.');
  }
  return ctx;
}
