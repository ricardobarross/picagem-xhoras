// types/database.types.ts
// Tipos manuais alinhados com supabase/migrations/0001_init.sql + 0002_simplify.sql
// + 0003_declared_income.sql + 0004_official_irs_brackets.sql.
// Em produção, substituir/gerar via:
//   npx supabase gen types typescript --project-id <id> > types/database.types.ts
//
// IMPORTANTE: usar sempre `type` (nunca `interface`) para os tipos de
// linha usados dentro de `Database`. Uma `interface` aqui faz a cadeia de
// tipos genéricos do @supabase/postgrest-js colapsar silenciosamente para
// `never` em `.insert()`/`.update()` — é por isto que o `supabase gen
// types` oficial gera sempre `type`, nunca `interface`.

// Tipo genérico de valor JSON, igual ao que `supabase gen types typescript`
// produz — usado nos parâmetros/retorno de funções RPC (jsonb).
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type PaymentMethod = 'card' | 'cash';
export type BonusPaymentType = 'lump_sum' | 'monthly_installments';
export type TransportFrequency = 'daily' | 'monthly';
export type PaidBy = 'employee' | 'employer';
export type IrsCalculationType = 'fixed_rate' | 'bracket';
export type ContractRegime = 'effective' | 'hourly';
export type IrsMaritalStatus = 'single' | 'married_1_earner' | 'married_2_earners';
// monthly = tabela de retenção na fonte mensal (Despacho anual, correto
// para simular o recibo do mês); annual = escala do art. 68º CIRS
// (declaração anual, anualizada ×14 pela app legada — ver migração 0012).
export type IrsScale = 'monthly' | 'annual';
// Qual das tabelas mensais de retenção (Continente) um conjunto de
// escalões representa: table_i = não casado sem dependentes / casado
// dois titulares; table_ii = não casado com dependentes; table_iii =
// casado único titular. 'annual' = escala anual legada (sem tabela).
export type IrsTableKey = 'annual' | 'table_i' | 'table_ii' | 'table_iii';
export type FiscalRegion = 'continente' | 'acores' | 'madeira';
export type SubsidyMode = 'full_in_month' | 'duodecimos';
// work = dia normal trabalhado; unjustified_absence = falta injustificada
// (hours_worked guarda as horas em falta); sick_leave = baixa médica (um
// registo = um dia inteiro, hours_worked não é usado); justified_absence =
// falta justificada (Art. 255º CT, um registo = um dia, sem desconto).
export type TimeEntryType = 'work' | 'unjustified_absence' | 'sick_leave' | 'justified_absence';

// Categoria do dia, derivada da data (dia da semana) — não é guardada em
// lado nenhum, é sempre calculada a partir de `entry_date`.
export type DayCategory = 'weekday' | 'saturday' | 'sunday' | 'holiday';

export type Profile = {
  id: string;
  full_name: string | null;
  job_title: string | null;
  company_name: string | null;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
};

export type UserSettings = {
  id: string;
  user_id: string;

  // Regime de trabalho: 'effective' (contrato sem termo / TCO) ou 'hourly' (prestador / à hora)
  contract_regime: ContractRegime;
  base_salary: number; // Ex: 1500€
  fixed_bonus: number; // Ex: 500€
  agreed_total_salary: number; // Ex: 2000€ (acordado, usado para auditoria de perdas)
  overtime_fixed_rate: number; // Ex: 12€/h
  extra_meal_value: number; // Ex: 9.50€

  // Teto mensal do subsídio de alimentação (€). 0 = sem teto. Pedido por
  // Ricardo (09/2026): nesta empresa nunca passa de 209,50€/mês — ver
  // migração 0015 e calculateGrossBreakdown.
  meal_allowance_monthly_cap: number;
  // Meta de horas extras do patrão: a cada 32h reais de horas extras no
  // período, soma-se +8h de horas extras bónus. Desligado por defeito —
  // checkbox porque pode ser temporário (ver migração 0015).
  overtime_bonus_enabled: boolean;

  // Perfil fiscal de retenção na fonte em Portugal (Art. 99º CIRS)
  irs_marital_status: IrsMaritalStatus;
  irs_dependents_count: number;
  irs_has_disability: boolean;
  fiscal_region: FiscalRegion;

  // Calendário de subsídios de Férias e Natal
  holiday_subsidy_month: number; // 1 = Janeiro, etc.
  christmas_subsidy_month: number; // 11 = Novembro, etc.
  subsidy_mode: SubsidyMode;

  // Migração 0024 (27/11/2026): data de admissão na empresa, para
  // proporcionar os subsídios de férias e de Natal no ano de admissão
  // (Art. 263º CT). null = ano completo (comportamento inalterado).
  admission_date: string | null;

  // Tarifário (usado no modo horista): dia útil é o valor base; sábado = dia útil + extra; domingo
  // = dia útil × multiplicador (por defeito 2, ou seja, o dobro).
  weekday_rate: number;
  saturday_extra_per_hour: number;
  sunday_multiplier: number;

  // Ciclo de pagamento: a folha fecha neste dia do mês (por defeito 20) e
  // paga-se no dia 1 do mês seguinte ao fecho.
  payroll_cutoff_day: number;

  meal_allowance_daily_value: number;
  meal_allowance_payment_method: PaymentMethod;
  meal_allowance_taxable: boolean;
  // Quando true, a alimentação não é paga nos meses em que o subsídio de
  // férias ou de Natal é pago — regra confirmada por Ricardo (06/10/2026:
  // "quando recebemos subsídio de férias não recebemos a alimentação").
  // Default false para não alterar o comportamento de outras contas
  // (migração 0017).
  no_meal_allowance_in_subsidy_month: boolean;

  bonus_payment_type: BonusPaymentType;
  bonus_lump_sum_month: number | null;

  transport_allowance_value: number;
  transport_allowance_frequency: TransportFrequency;
  // true = entra nos descontos (comportamento anterior); false = livre de
  // descontos, como a alimentação isenta (migração 0026).
  transport_allowance_taxable: boolean;

  health_insurance_value: number;
  health_insurance_paid_by: PaidBy;

  social_security_rate: number;
  irs_calculation_type: IrsCalculationType;
  irs_fixed_rate: number;

  // Se true, sábado/domingo entram na base declarada (SS + IRS). Por
  // defeito (false) só os dias úteis + subsídios tributáveis contam —
  // cada trabalhador negoceia isto de forma diferente com o patrão.
  declare_weekend_income: boolean;

  currency: string;
  created_at: string;
  updated_at: string;
};

export type IrsTaxBracket = {
  id: string;
  user_settings_id: string;
  min_income: number;
  max_income: number | null;
  rate: number;
  deduction: number;
  scale: IrsScale;
  dependent_deduction: number; // parcela adicional a abater, por dependente (só relevante em scale='monthly')
  created_at: string;
};

// Tabela de referência (não editável na app) com os escalões gerais de
// IRS do Continente por ano fiscal — usada só para pré-preencher
// `irs_tax_brackets` a partir do botão "Carregar escalões oficiais".
// Desde a migração 0012, guarda tanto a escala anual legada (table_key
// 'annual') como as três tabelas mensais de retenção na fonte (table_i/
// ii/iii), coexistindo no mesmo fiscal_year.
export type IrsOfficialBracket = {
  id: string;
  fiscal_year: number;
  min_income: number;
  max_income: number | null;
  rate: number;
  deduction: number;
  scale: IrsScale;
  table_key: IrsTableKey;
  dependent_deduction: number;
  created_at: string;
};

// Um registo por dia: a data, o tipo (trabalho/falta/baixa) e, para dias
// de trabalho ou falta injustificada, quantas horas. Sábado/domingo/dia
// útil é sempre deduzido de `entry_date`.
export type TimeEntry = {
  id: string;
  user_id: string;
  entry_date: string; // "YYYY-MM-DD"
  entry_type: TimeEntryType;
  // Obrigatório para 'work'/'unjustified_absence' (horas); null/ignorado
  // para 'sick_leave'/'justified_absence' (um registo = um dia inteiro).
  hours_worked: number | null;
  // Horas em falta sem justificação dentro de um dia normalmente
  // trabalhado (entry_type === 'work') — ex: saiu mais cedo, chegou
  // atrasado. Coexiste com hours_worked; default 0
  // (supabase/migrations/0016_*.sql). Pedido por Ricardo (12/10/2026).
  unjustified_absence_hours: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type SubsidyType = 'holiday' | 'christmas';

// Substituição, só para um ano específico, do mês em que um subsídio foi
// efetivamente pedido/recebido — para empresas onde não é automático nem
// sempre no mesmo mês (ver supabase/migrations/0010_*.sql). Sem registo
// para o ano em curso, usa-se o mês padrão em UserSettings.
export type SubsidyPaymentOverride = {
  id: string;
  user_id: string;
  reference_year: number;
  subsidy_type: SubsidyType;
  received_month: number; // 1 a 12
  received_day: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

// Redução intercalar de IRS num mês selecionável, por ano — migração
// 0020 (03/11/2026). O governo português corta por vezes as taxas de
// retenção na fonte de IRS a meio do ano (ex: Novembro/2026, -50%);
// como a percentagem e o mês variam de ano para ano, ficam
// configuráveis aqui em vez de fixos em código. Sem registo para um
// mês, não há redução (comportamento inalterado).
export type IrsReductionOverride = {
  id: string;
  user_id: string;
  reference_year: number;
  reference_month: number; // 1 a 12
  reduction_percentage: number; // 0 a 100
  notes: string | null;
  created_at: string;
  updated_at: string;
};

// Período de apuração de horas extras com data inicial/final explícitas —
// para quando o dia de fecho da folha muda de ciclo para ciclo (ver
// supabase/migrations/0014_*.sql). Ao cobrir a data de referência de um
// cálculo, substitui inteiramente o período que seria derivado de
// payroll_cutoff_day (lib/time-utils.ts::resolvePayPeriod). Histórico —
// um registo por ciclo — para relatórios de meses passados continuarem
// corretos mesmo que o fecho volte a mudar depois.
export type OvertimePeriodOverride = {
  id: string;
  user_id: string;
  start_date: string; // "YYYY-MM-DD"
  end_date: string; // "YYYY-MM-DD"
  notes: string | null;
  created_at: string;
  updated_at: string;
};

// Um recibo de vencimento real, por mês, para comparar com o que a app
// calcula que devia ser recebido. Todos os valores são opcionais — só se
// preenche o que se sabe/quer comparar. file_path aponta para o PDF no
// bucket de storage 'receipts' (null se não foi anexado ficheiro).
export type PayslipReceipt = {
  id: string;
  user_id: string;
  reference_year: number;
  reference_month: number; // 1 a 12
  received_base_salary: number | null;
  received_bonus: number | null;
  // Prémio extra pontual (bónus avulso, distinto da Gratificação regular
  // received_bonus) — ex.: os +150€ mencionados à parte pelo patrão. Pedido
  // por Ricardo (09/2026), migração 0015.
  received_bonus_extra: number | null;
  received_overtime: number | null;
  received_meal_allowance: number | null;
  received_holiday_subsidy: number | null;
  received_christmas_subsidy: number | null;
  received_social_security: number | null;
  received_irs: number | null;
  received_net_pay: number | null;
  file_path: string | null;
  file_name: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

// Estrutura mínima esperada pelo @supabase/postgrest-js (GenericSchema):
// cada tabela precisa de Row/Insert/Update/Relationships, e o schema de
// Tables/Views/Functions. Em produção, substituir tudo isto por
// `supabase gen types typescript`, que gera este ficheiro automaticamente
// a partir do schema real.
export type Database = {
  // Marcador usado pela cadeia de tipos genéricos do supabase-js/postgrest-js
  // para resolver corretamente as opções do cliente (ClientOptions) e, com
  // isso, os tipos de Row/Insert/Update por tabela. Sem isto, `.from(...)`
  // acaba a resolver para tipos genéricos (ex.: Insert vira `never`).
  // O `supabase gen types typescript` real já inclui este campo.
  __InternalSupabase: {
    PostgrestVersion: '13';
  };
  public: {
    Tables: {
      profiles: {
        Row: Profile;
        Insert: Partial<Profile> & { id: string };
        Update: Partial<Profile>;
        Relationships: [];
      };
      user_settings: {
        Row: UserSettings;
        Insert: Partial<UserSettings> & { user_id: string };
        Update: Partial<UserSettings>;
        Relationships: [];
      };
      irs_tax_brackets: {
        Row: IrsTaxBracket;
        Insert: Partial<IrsTaxBracket> & { user_settings_id: string; min_income: number; rate: number };
        Update: Partial<IrsTaxBracket>;
        Relationships: [];
      };
      time_entries: {
        Row: TimeEntry;
        Insert: Partial<TimeEntry> & { user_id: string; entry_date: string };
        Update: Partial<TimeEntry>;
        Relationships: [];
      };
      irs_official_brackets: {
        Row: IrsOfficialBracket;
        Insert: Partial<IrsOfficialBracket> & { fiscal_year: number; min_income: number; rate: number; deduction: number };
        Update: Partial<IrsOfficialBracket>;
        Relationships: [];
      };
      subsidy_payment_overrides: {
        Row: SubsidyPaymentOverride;
        Insert: Partial<SubsidyPaymentOverride> & {
          user_id: string;
          reference_year: number;
          subsidy_type: SubsidyType;
          received_month: number;
        };
        Update: Partial<SubsidyPaymentOverride>;
        Relationships: [];
      };
      irs_reduction_overrides: {
        Row: IrsReductionOverride;
        Insert: Partial<IrsReductionOverride> & {
          user_id: string;
          reference_year: number;
          reference_month: number;
        };
        Update: Partial<IrsReductionOverride>;
        Relationships: [];
      };
      payslip_receipts: {
        Row: PayslipReceipt;
        Insert: Partial<PayslipReceipt> & { user_id: string; reference_year: number; reference_month: number };
        Update: Partial<PayslipReceipt>;
        Relationships: [];
      };
      overtime_period_overrides: {
        Row: OvertimePeriodOverride;
        Insert: Partial<OvertimePeriodOverride> & { user_id: string; start_date: string; end_date: string };
        Update: Partial<OvertimePeriodOverride>;
        Relationships: [];
      };
    };
    // Convenção usada pelo próprio `supabase gen types typescript` para
    // "sem views": um mapped type sobre `never` (sem índice de
    // assinatura). Usar Record<string, never> aqui colapsaria Tables
    // inteiro para `never` ao ser intersetado em TablesAndViews.
    Views: { [_ in never]: never };
    Functions: {
      // supabase/migrations/0006_atomic_irs_brackets.sql — substitui os
      // escalões de IRS de um user_settings numa única transação atómica
      // (ver DescontosForm.tsx), em vez do antigo delete+insert em dois
      // pedidos HTTP separados.
      replace_irs_tax_brackets: {
        Args: {
          p_user_settings_id: string;
          p_brackets: Json;
        };
        Returns: undefined;
      };
    };
  };
};
