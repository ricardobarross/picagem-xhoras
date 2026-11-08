// components/ui/collapsible.tsx
// Secção retrátil baseada em <details>/<summary> nativos do HTML — sem
// JavaScript, funciona em Server Components, e cada secção lembra-se do seu
// próprio estado aberto/fechado no DOM enquanto a página está carregada.
// Usado para encurtar páginas longas no telemóvel (Configurações, e as
// secções secundárias do Dashboard): o título e o resumo de uma linha ficam
// sempre visíveis; o conteúdo só é montado quando a secção é expandida.

import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Collapsible({
  title,
  summary,
  defaultOpen = false,
  plain = false,
  className,
  children,
}: {
  title: React.ReactNode;
  summary?: React.ReactNode;
  defaultOpen?: boolean;
  /** Para envolver conteúdo que já tem o seu próprio cartão (ex.: os
   * formulários de Configurações, que já são <Card>) — a secção retrátil
   * passa a ser só uma linha de título/resumo por cima, sem duplicar a
   * moldura (borda/fundo) do cartão interno. */
  plain?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <details
      className={cn(
        plain ? 'group' : 'group rounded-xl border bg-card text-card-foreground shadow-sm',
        className,
      )}
      {...(defaultOpen ? { open: true } : {})}
    >
      <summary
        className={cn(
          'flex cursor-pointer items-center justify-between gap-3 select-none',
          plain ? 'px-1 py-2' : 'px-5 py-4',
        )}
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[15px] font-semibold leading-tight tracking-tight">{title}</span>
          {summary && (
            <span className="truncate text-[12.5px] leading-tight text-muted-foreground group-open:hidden">
              {summary}
            </span>
          )}
        </div>
        <ChevronDown className="h-[18px] w-[18px] flex-shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
      </summary>
      <div className={plain ? 'pt-2' : 'border-t px-5 py-4'}>{children}</div>
    </details>
  );
}
