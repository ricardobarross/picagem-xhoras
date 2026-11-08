'use client';

// components/layout/ValuesToggleButton.tsx
// Botão no cabeçalho para ocultar/mostrar os valores monetários da app —
// pedido por Ricardo para quando está a mostrar o sistema a alguém (um
// colega, por exemplo) e não quer expor quanto ganha.

import { Eye, EyeOff } from 'lucide-react';
import { useValuesVisibility } from '@/components/providers/ValuesVisibilityProvider';

export function ValuesToggleButton() {
  const { hidden, toggle } = useValuesVisibility();

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={hidden ? 'Mostrar valores' : 'Ocultar valores'}
      title={hidden ? 'Mostrar valores' : 'Ocultar valores'}
      className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent-dark)]"
    >
      {hidden ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
    </button>
  );
}
