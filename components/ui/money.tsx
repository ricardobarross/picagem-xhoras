'use client';

// components/ui/money.tsx
// Substituto drop-in para `euro(value)`: formata em euros (pt-PT) ou, se a
// preferência "ocultar valores" estiver ativa (ValuesVisibilityProvider),
// mostra uma máscara em vez do valor real. Usado em todo o lado onde antes
// se chamava a função local `euro()`.

import { useValuesVisibility } from '@/components/providers/ValuesVisibilityProvider';

export function Money({
  value,
  className,
}: {
  value: number;
  className?: string;
}) {
  const { hidden } = useValuesVisibility();

  if (hidden) {
    return (
      <span className={className} aria-label="valor oculto">
        € ••••
      </span>
    );
  }

  return (
    <span className={className}>
      {value.toLocaleString('pt-PT', { style: 'currency', currency: 'EUR' })}
    </span>
  );
}
