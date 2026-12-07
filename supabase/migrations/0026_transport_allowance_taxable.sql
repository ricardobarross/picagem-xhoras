-- Subsídio de transporte/combustível: escolher se entra na folha sujeito a
-- descontos (comportamento atual) ou se é livre de descontos, tal como o
-- subsídio de alimentação. Pedido por Ricardo (07/12/2026).
-- Default true para não alterar o cálculo das contas que já têm o subsídio
-- configurado (até aqui era sempre tratado como tributável).
alter table user_settings
  add column if not exists transport_allowance_taxable boolean not null default true;

comment on column user_settings.transport_allowance_taxable is
  'true = subsídio de transporte/combustível entra no valor tributável (sujeito a descontos); false = livre de descontos, como a alimentação isenta. Default true (comportamento anterior). Pedido por Ricardo (12/2026).';
