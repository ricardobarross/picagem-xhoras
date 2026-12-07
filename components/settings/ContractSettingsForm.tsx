'use client';

// components/settings/ContractSettingsForm.tsx
// Formulário para configuração de Contrato Efetivo (Trabalho por Conta de Outrem em Portugal),
// recolha das perguntas fiscais de admissão (Art. 99º CIRS), remuneração real acordada
// e termos específicos de horas extras e subsídios.

import { useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import type {
  UserSettings,
  ContractRegime,
  IrsMaritalStatus,
  FiscalRegion,
  SubsidyMode,
  PaymentMethod,
  TransportFrequency,
} from '@/types/database.types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';

const MONTH_OPTIONS = [
  { value: 1, label: 'Janeiro' },
  { value: 2, label: 'Fevereiro' },
  { value: 3, label: 'Março' },
  { value: 4, label: 'Abril' },
  { value: 5, label: 'Maio' },
  { value: 6, label: 'Junho' },
  { value: 7, label: 'Julho' },
  { value: 8, label: 'Agosto' },
  { value: 9, label: 'Setembro' },
  { value: 10, label: 'Outubro' },
  { value: 11, label: 'Novembro' },
  { value: 12, label: 'Dezembro' },
];

export function ContractSettingsForm({
  userId,
  initialSettings,
}: {
  userId: string;
  initialSettings: UserSettings;
}) {
  const supabase = createClient();

  // Regime
  const [contractRegime, setContractRegime] = useState<ContractRegime>(
    initialSettings.contract_regime || 'effective',
  );

  // Remuneração Efetivo — sem valor de exemplo por defeito: cada conta
  // começa a 0€ e preenche os seus próprios dados (ver migração 0008).
  const [baseSalary, setBaseSalary] = useState(String(initialSettings.base_salary ?? 0));
  const [fixedBonus, setFixedBonus] = useState(String(initialSettings.fixed_bonus ?? 0));
  const [agreedTotalSalary, setAgreedTotalSalary] = useState(
    String(initialSettings.agreed_total_salary ?? 0),
  );

  // Horas Extras e Refeições
  const [overtimeFixedRate, setOvertimeFixedRate] = useState(
    String(initialSettings.overtime_fixed_rate ?? 0),
  );
  const [extraMealValue, setExtraMealValue] = useState(
    String(initialSettings.extra_meal_value ?? 0),
  );
  const [overtimeBonusEnabled, setOvertimeBonusEnabled] = useState<boolean>(
    initialSettings.overtime_bonus_enabled ?? false,
  );

  // Perfil Fiscal (Art. 99º CIRS)
  const [maritalStatus, setMaritalStatus] = useState<IrsMaritalStatus>(
    initialSettings.irs_marital_status || 'single',
  );
  const [dependentsCount, setDependentsCount] = useState(
    String(initialSettings.irs_dependents_count ?? 0),
  );
  const [hasDisability, setHasDisability] = useState<boolean>(
    initialSettings.irs_has_disability ?? false,
  );
  const [fiscalRegion, setFiscalRegion] = useState<FiscalRegion>(
    initialSettings.fiscal_region || 'continente',
  );

  // Subsídios Férias e Natal
  const [holidayMonth, setHolidayMonth] = useState<number>(
    initialSettings.holiday_subsidy_month ?? 1,
  );
  const [christmasMonth, setChristmasMonth] = useState<number>(
    initialSettings.christmas_subsidy_month ?? 11,
  );
  const [subsidyMode, setSubsidyMode] = useState<SubsidyMode>(
    initialSettings.subsidy_mode || 'full_in_month',
  );
  // Migração 0024 (27/11/2026): data de admissão, para proporcionar os
  // subsídios de férias/Natal no ano de admissão. '' = sem data (ano
  // completo, comportamento inalterado).
  const [admissionDate, setAdmissionDate] = useState(initialSettings.admission_date ?? '');

  // Subsídio de Alimentação Diário
  const [mealDailyValue, setMealDailyValue] = useState(
    String(initialSettings.meal_allowance_daily_value ?? 0),
  );
  const [mealPaymentMethod, setMealPaymentMethod] = useState<PaymentMethod>(
    initialSettings.meal_allowance_payment_method || 'card',
  );
  const [mealAllowanceCap, setMealAllowanceCap] = useState(
    String(initialSettings.meal_allowance_monthly_cap ?? 0),
  );
  const [noMealAllowanceInSubsidyMonth, setNoMealAllowanceInSubsidyMonth] = useState<boolean>(
    initialSettings.no_meal_allowance_in_subsidy_month ?? false,
  );

  // Subsídio de Transporte
  const [transportValue, setTransportValue] = useState(
    String(initialSettings.transport_allowance_value ?? 0),
  );
  const [transportFrequency, setTransportFrequency] = useState<TransportFrequency>(
    initialSettings.transport_allowance_frequency || 'monthly',
  );
  // Migração 0026: se o subsídio entra nos descontos ou é livre, como a
  // alimentação. Contas antigas (sem valor) ficam como tributável.
  const [transportTaxable, setTransportTaxable] = useState<boolean>(
    initialSettings.transport_allowance_taxable ?? true,
  );

  // Ciclo de Fecho
  const [cutoffDay, setCutoffDay] = useState(String(initialSettings.payroll_cutoff_day ?? 20));

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);

    const isEffective = contractRegime === 'effective';

    // Em regime Horista esta estrutura (base+prémio vs. ordenado real) não
    // se aplica — grava sempre 0 para não deixar valores de exemplo/de
    // outra conta por engano na linha desta conta (ver migração 0011).
    const base = isEffective ? Number(baseSalary.replace(',', '.')) || 0 : 0;
    const bonus = isEffective ? Number(fixedBonus.replace(',', '.')) || 0 : 0;
    const agreed = isEffective ? Number(agreedTotalSalary.replace(',', '.')) || (base + bonus) : 0;
    const otRate = isEffective ? Number(overtimeFixedRate.replace(',', '.')) || 0 : 0;
    const extraMeal = isEffective ? Number(extraMealValue.replace(',', '.')) || 0 : 0;
    const deps = parseInt(dependentsCount, 10) || 0;
    const mealVal = Number(mealDailyValue.replace(',', '.')) || 0;
    const mealCap = Number(mealAllowanceCap.replace(',', '.')) || 0;
    const transportVal = Number(transportValue.replace(',', '.')) || 0;
    const cutoff = parseInt(cutoffDay, 10) || 20;

    if (isEffective && base <= 0) return setError('O salário base tem de ser maior que 0.');
    if (cutoff < 1 || cutoff > 28) return setError('O dia de fecho tem de estar entre 1 e 28.');

    setSaving(true);
    const { error: updateError } = await supabase
      .from('user_settings')
      .update({
        contract_regime: contractRegime,
        base_salary: base,
        fixed_bonus: bonus,
        agreed_total_salary: agreed,
        overtime_fixed_rate: otRate,
        extra_meal_value: extraMeal,
        overtime_bonus_enabled: isEffective ? overtimeBonusEnabled : false,
        irs_marital_status: maritalStatus,
        irs_dependents_count: deps,
        irs_has_disability: hasDisability,
        fiscal_region: fiscalRegion,
        holiday_subsidy_month: holidayMonth,
        christmas_subsidy_month: christmasMonth,
        subsidy_mode: subsidyMode,
        admission_date: admissionDate || null,
        meal_allowance_daily_value: mealVal,
        meal_allowance_monthly_cap: mealCap,
        meal_allowance_payment_method: mealPaymentMethod,
        no_meal_allowance_in_subsidy_month: noMealAllowanceInSubsidyMonth,
        transport_allowance_value: transportVal,
        transport_allowance_frequency: transportFrequency,
        transport_allowance_taxable: transportTaxable,
        payroll_cutoff_day: cutoff,
      })
      .eq('user_id', userId);

    setSaving(false);
    if (updateError) return setError(updateError.message);
    setSaved(true);
  }

  return (
    <Card className="w-full max-w-2xl border-primary/20 shadow-md">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-xl">Regime de Contrato e Perfil de Admissão</CardTitle>
          <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            Portugal 🇵🇹
          </span>
        </div>
        <CardDescription>
          Configura os teus rendimentos oficiais, termos contratuais e perguntas fiscais de retenção na fonte.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="flex flex-col gap-6">
          {/* 1. Seleção de Regime */}
          <div className="rounded-lg border bg-muted/40 p-4">
            <label className="text-sm font-semibold">Tipo de Enquadramento Contratual</label>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label
                className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors ${
                  contractRegime === 'effective'
                    ? 'border-primary bg-primary/5 font-medium'
                    : 'border-input hover:bg-accent'
                }`}
              >
                <input
                  type="radio"
                  name="regime"
                  value="effective"
                  checked={contractRegime === 'effective'}
                  onChange={() => setContractRegime('effective')}
                  className="mt-1"
                />
                <div>
                  <p className="text-sm font-medium">Contrato Efetivo / Conta de Outrem</p>
                  <p className="text-xs text-muted-foreground">
                    Salário base + prémios + subsídios de férias e natal + proteção social.
                  </p>
                </div>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors ${
                  contractRegime === 'hourly'
                    ? 'border-primary bg-primary/5 font-medium'
                    : 'border-input hover:bg-accent'
                }`}
              >
                <input
                  type="radio"
                  name="regime"
                  value="hourly"
                  checked={contractRegime === 'hourly'}
                  onChange={() => setContractRegime('hourly')}
                  className="mt-1"
                />
                <div>
                  <p className="text-sm font-medium">Horista / Prestação de Serviços</p>
                  <p className="text-xs text-muted-foreground">
                    Cálculo estritamente baseado no valor-hora de dias úteis e fins de semana.
                  </p>
                </div>
              </label>
            </div>
          </div>

          {/* 2. e 3. Estrutura Salarial Real e Horas Extras com valor fixo —
              só fazem sentido em Contrato Efetivo (base+prémio vs. ordenado
              real). Em regime Horista ficam ocultos, para não ficarem
              valores de outra conta gravados por engano (ver migração 0011). */}
          {contractRegime === 'effective' && (
            <>
              <div>
                <h3 className="mb-3 text-sm font-semibold text-foreground">
                  Estrutura Remuneratória (Condições Acordadas)
                </h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="text-xs font-medium text-muted-foreground">
                      Salário Base no Recibo (€)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={baseSalary}
                      onChange={(e) => setBaseSalary(e.target.value)}
                      className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      placeholder="0,00"
                    />
                    <span className="text-[11px] text-muted-foreground">Declarado na folha oficial</span>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-muted-foreground">
                      Prémio Fixo Mensal (€)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={fixedBonus}
                      onChange={(e) => setFixedBonus(e.target.value)}
                      className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      placeholder="0,00"
                    />
                    <span className="text-[11px] text-muted-foreground">Gratificação regular</span>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-primary">
                      Ordenado Real Acordado (€)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={agreedTotalSalary}
                      onChange={(e) => setAgreedTotalSalary(e.target.value)}
                      className="mt-1 w-full rounded-md border border-primary/50 bg-background px-3 py-2 text-sm font-semibold"
                      placeholder="0,00"
                    />
                    <span className="text-[11px] text-muted-foreground">Base p/ auditoria de perdas</span>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border bg-muted/20 p-4">
                <h3 className="mb-3 text-sm font-semibold text-foreground">
                  Trabalho Suplementar e Refeições Extras
                </h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="text-xs font-medium text-muted-foreground">
                      Valor Pago por Hora Extra (€/h)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={overtimeFixedRate}
                      onChange={(e) => setOvertimeFixedRate(e.target.value)}
                      className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      placeholder="0,00"
                    />
                    <span className="text-[11px] text-muted-foreground">
                      Valor combinado com o empregador para cada hora extra
                    </span>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-muted-foreground">
                      Valor por Refeição Extra (€)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={extraMealValue}
                      onChange={(e) => setExtraMealValue(e.target.value)}
                      className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      placeholder="0,00"
                    />
                    <span className="text-[11px] text-muted-foreground">
                      Refeição extra em dias de horas extras
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex items-center gap-2 rounded-md border border-dashed border-input p-3">
                  <input
                    type="checkbox"
                    id="overtimeBonusEnabled"
                    checked={overtimeBonusEnabled}
                    onChange={(e) => setOvertimeBonusEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-input"
                  />
                  <label htmlFor="overtimeBonusEnabled" className="text-xs cursor-pointer">
                    <span className="font-medium">Meta de horas extras do patrão:</span> a cada 32h reais de horas
                    extras no período, soma +8h de horas extras bónus.{' '}
                    <span className="text-muted-foreground">(Pode ser temporária — desliga quando deixar de se aplicar.)</span>
                  </label>
                </div>
              </div>
            </>
          )}

          {/* 4. Perguntas de Admissão / Perfil Fiscal em Portugal (Art. 99º CIRS) */}
          <div>
            <h3 className="mb-3 text-sm font-semibold text-foreground">
              Perfil Fiscal de Retenção na Fonte (Art. 99º CIRS)
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Situação Familiar</label>
                <select
                  value={maritalStatus}
                  onChange={(e) => setMaritalStatus(e.target.value as IrsMaritalStatus)}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="single">Não casado (Solteiro / Divorciado / Viúvo)</option>
                  <option value="married_1_earner">Casado / União de Facto (Único titular)</option>
                  <option value="married_2_earners">Casado / União de Facto (Dois titulares)</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  Número de Dependentes a Cargo
                </label>
                <input
                  type="number"
                  min="0"
                  max="10"
                  value={dependentsCount}
                  onChange={(e) => setDependentsCount(e.target.value)}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">Região Fiscal</label>
                <select
                  value={fiscalRegion}
                  onChange={(e) => setFiscalRegion(e.target.value as FiscalRegion)}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="continente">Continente</option>
                  <option value="acores">Região Autónoma dos Açores</option>
                  <option value="madeira">Região Autónoma da Madeira</option>
                </select>
              </div>

              <div className="flex items-center gap-2 pt-6">
                <input
                  type="checkbox"
                  id="disability"
                  checked={hasDisability}
                  onChange={(e) => setHasDisability(e.target.checked)}
                  className="h-4 w-4 rounded border-input"
                />
                <label htmlFor="disability" className="text-xs font-medium cursor-pointer">
                  Grau de incapacidade fiscal comprovada (≥ 60%)
                </label>
              </div>
            </div>
          </div>

          {/* 5. Calendário de Subsídios de Férias e Natal */}
          <div className="rounded-lg border p-4">
            <h3 className="mb-3 text-sm font-semibold text-foreground">
              Mês de Pagamento dos Subsídios
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  Mês do Subsídio de Férias
                </label>
                <select
                  value={holidayMonth}
                  onChange={(e) => setHolidayMonth(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  {MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <span className="text-[11px] text-muted-foreground">Mais comum: Janeiro</span>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  Mês do Subsídio de Natal
                </label>
                <select
                  value={christmasMonth}
                  onChange={(e) => setChristmasMonth(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  {MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <span className="text-[11px] text-muted-foreground">Mais comum: Novembro</span>
              </div>

              <div className="sm:col-span-2">
                <label className="text-xs font-medium text-muted-foreground">
                  Modalidade de Recebimento de Subsídios
                </label>
                <select
                  value={subsidyMode}
                  onChange={(e) => setSubsidyMode(e.target.value as SubsidyMode)}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="full_in_month">Por inteiro no respetivo mês (Sem duodécimos)</option>
                  <option value="duodecimos">Em duodécimos (diluído mensalmente)</option>
                </select>
                <span className="text-[11px] text-muted-foreground">Confirma no teu contrato de trabalho</span>
              </div>

              <div className="sm:col-span-2">
                <label className="text-xs font-medium text-muted-foreground">
                  Data de Admissão
                </label>
                <input
                  type="date"
                  value={admissionDate}
                  onChange={(e) => setAdmissionDate(e.target.value)}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
                <span className="text-[11px] text-muted-foreground">
                  Opcional. Preenche só no ano em que entraste na empresa — os subsídios de
                  férias e de Natal desse ano ficam proporcionais (meses inteiros até 31/12,
                  com o dia 15 como corte). Sem data, os subsídios são sempre calculados como
                  ano completo.
                </span>
              </div>
            </div>
          </div>

          {/* 6. Subsídio de Refeição Diário */}
          <div>
            <h3 className="mb-3 text-sm font-semibold text-foreground">
              Subsídio de Refeição Normal (Dias de Trabalho)
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  Valor Diário do Subsídio (€)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={mealDailyValue}
                  onChange={(e) => setMealDailyValue(e.target.value)}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="6,00"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  Forma de Pagamento
                </label>
                <select
                  value={mealPaymentMethod}
                  onChange={(e) => setMealPaymentMethod(e.target.value as PaymentMethod)}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="card">Cartão de Refeição (isento até 10,20€/dia)</option>
                  <option value="cash">Dinheiro / Na Folha (isento até 6,00€/dia)</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">
                  Teto Mensal do Subsídio (€)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={mealAllowanceCap}
                  onChange={(e) => setMealAllowanceCap(e.target.value)}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="0,00 (0 = sem teto)"
                />
                <span className="text-[11px] text-muted-foreground">
                  Ex.: 209,50€ — deixa 0 se a empresa não tiver um teto mensal fixo
                </span>
              </div>
            </div>

            <div className="mt-4 flex items-center gap-2 rounded-md border border-dashed border-input p-3">
              <input
                type="checkbox"
                id="noMealAllowanceInSubsidyMonth"
                checked={noMealAllowanceInSubsidyMonth}
                onChange={(e) => setNoMealAllowanceInSubsidyMonth(e.target.checked)}
                className="h-4 w-4 rounded border-input"
              />
              <label htmlFor="noMealAllowanceInSubsidyMonth" className="text-xs cursor-pointer">
                <span className="font-medium">Sem alimentação no mês do subsídio:</span> não paga o subsídio de
                alimentação no mês em que o subsídio de férias é pago (o subsídio de Natal não afeta a alimentação).
              </label>
            </div>
          </div>

          {/* 7. Subsídio de Transporte */}
          <div>
            <h3 className="mb-3 text-sm font-semibold text-foreground">Subsídio de Transporte / Combustível</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Valor do Subsídio (€)</label>
                <input
                  type="number"
                  step="0.01"
                  value={transportValue}
                  onChange={(e) => setTransportValue(e.target.value)}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="0,00"
                />
                <span className="text-[11px] text-muted-foreground">Deixa 0 se não aplicável</span>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground">Periodicidade</label>
                <select
                  value={transportFrequency}
                  onChange={(e) => setTransportFrequency(e.target.value as TransportFrequency)}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="monthly">Mensal (valor fixo por mês)</option>
                  <option value="daily">Diário (× dias trabalhados no período)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="text-xs font-medium text-muted-foreground">Descontos</label>
                <select
                  value={transportTaxable ? 'taxable' : 'exempt'}
                  onChange={(e) => setTransportTaxable(e.target.value === 'taxable')}
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="taxable">Incluir na folha para desconto (IRS / Segurança Social)</option>
                  <option value="exempt">Livre de desconto (como a alimentação)</option>
                </select>
                <span className="text-[11px] text-muted-foreground">
                  Confirma no teu recibo se o subsídio entra no valor sujeito a IRS
                </span>
              </div>
            </div>
          </div>

          {/* Dia de Fecho da Folha */}
          <div>
            <label className="text-xs font-medium text-muted-foreground">
              Dia de Fecho da Folha de Ponto (por defeito dia 20)
            </label>
            <input
              type="number"
              min="1"
              max="28"
              value={cutoffDay}
              onChange={(e) => setCutoffDay(e.target.value)}
              className="mt-1 w-32 rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}
          {saved && (
            <div className="flex items-center justify-between rounded-md bg-green-500/10 p-3 text-sm text-green-600">
              <span>Configurações contratuais gravadas com sucesso!</span>
              {contractRegime === 'effective' && (
                <Link href="/perdas" className="font-semibold underline">
                  Ver Auditoria de Perdas →
                </Link>
              )}
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <Button type="submit" disabled={saving}>
              {saving ? 'A guardar...' : 'Guardar Configurações'}
            </Button>

            {contractRegime === 'effective' && (
              <Link
                href="/perdas"
                className="inline-flex items-center text-sm font-semibold text-primary hover:underline"
              >
                Consultar Auditoria de Direitos Sonegados →
              </Link>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
