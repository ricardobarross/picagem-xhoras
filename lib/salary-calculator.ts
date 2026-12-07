// lib/salary-calculator.ts
// Motor de cálculo do salário líquido a partir dos registos diários de
// horas (TimeEntry[]) e da configuração remuneratória (UserSettings).
//
// Suporta dois regimes:
//   1. 'effective': Contrato Efetivo / Trabalho por Conta de Outrem em Portugal:
//      - Vencimento base mensal (ex: 1500€)
//      - Prémio fixo regular (ex: 500€)
//      - Horas extras remuneradas a taxa fixa acordada (ex: 12€/h)
//      - Refeições extras (ex: 9.50€)
//      - Subsídios de Férias e Natal por inteiro no mês estipulado (ex: Jan/Nov)
//   2. 'hourly': Prestação de serviços / trabalho por hora:
//      - Dia útil: weekday_rate €/h
//      - Sábado: weekday_rate + saturday_extra_per_hour
//      - Domingo: weekday_rate × sunday_multiplier

import type { TimeEntry, UserSettings, IrsTaxBracket, SubsidyPaymentOverride, IrsReductionOverride } from '@/types/database.types';
import { getDayCategory } from './time-utils';

export interface HoursBreakdown {
  weekday: number;
  saturday: number;
  sunday: number;
  holiday: number; // Feriados obrigatórios que caem em dia útil (ver getDayCategory)
  total: number;
  standardHours: number; // Horas dentro do horário normal (até 8h/dia útil)
  overtimeHours: number; // Horas além das 8h, em fim de semana, ou em feriado
  // Nº de dias distintos com horas extras reais (dia útil prolongado além
  // das 8h, ou qualquer hora em fim de semana/feriado) — usado para a
  // refeição extra (1 por dia com horas extra, não 1 por cada 3h extra).
  // Pedido por Ricardo (09/2026).
  overtimeDays: number;
}

export interface AbsencesBreakdown {
  unjustifiedAbsenceHours: number; // Faltas Hora Injustificada
  sickLeaveDays: number; // Baixa médica (dias inteiros)
  justifiedAbsenceDays: number; // Falta justificada (Art. 255º CT — sem perda de retribuição)
}

export interface GrossBreakdown {
  fromWeekdayHours: number;
  fromSaturdayHours: number;
  fromSundayHours: number;
  fromHolidayHours: number;
  mealAllowance: number;
  // Nº de dias efetivamente usados para calcular mealAllowance (antes do
  // teto) — migração 0021 (02/11/2026): pode ser diferente de
  // daysWorkedInPeriod (usado para o transporte), porque a alimentação só
  // conta dias de semana completos (sem sábado/domingo, sem falta parcial).
  // Exposto para a UI mostrar o nº de dias correto na linha de Sub. de
  // Refeição, em vez de recalcular (e desatualizar) a sua própria contagem.
  mealAllowanceDaysInPeriod: number;
  transportAllowance: number;
  totalTaxable: number; // entra para a base de IRS ("valor declarado")
  totalNonTaxable: number; // isento / não declarado (recebido sem descontos)
  totalGross: number; // taxable + nonTaxable — o que a pessoa recebe no total
  // Base de incidência da Segurança Social. Confirmado com os recibos
  // reais partilhados por Ricardo (04/09/2026, recibos de mai/jul/set/nov
  // 2025): o "Valor sujeito a SS" de cada mês é sempre o Vencimento Base
  // (líquido de faltas/baixa) + Subsídio de Férias/Natal + Prémio de
  // Produção quando pago — e exclui sempre a "Gratificação" (o prémio
  // fixo/variável usado para camuflar excedentes). Ex: novembro/2025,
  // Valor sujeito a SS = 3.081,41€ = 1.250,00 (base) + 1.210,41 (subsídio
  // de Natal) + 621,00 (prémio de produção); ficou de fora só a
  // Gratificação de 300,00€. No regime efetivo, ssTaxableBase inclui por
  // isso o salário base e os subsídios de férias/Natal — mas continua a
  // excluir o prémio fixo, horas extras e refeições extras (ainda
  // tratados como "Gratificação"/camuflagem, tal como no recibo real).
  // Base usada para o IRS (totalTaxable) mantém-se inalterada. No regime
  // horista mantém-se igual ao totalTaxable, como sempre foi.
  ssTaxableBase: number;
  weekendIncome: number; // fromSaturdayHours + fromSundayHours, para referência no dashboard
  weekendDeclared: boolean; // eco de settings.declare_weekend_income, para a UI

  // Campos específicos de Contrato Efetivo
  baseSalary: number;
  fixedBonus: number;
  overtimeIncome: number;
  // Horas de bónus incluídas em overtimeIncome por via da meta do patrão
  // (a cada 32h reais de horas extras, +8h bónus) — só quando
  // settings.overtime_bonus_enabled está ligado; 0 no regime horista ou
  // quando desligado. Pedido por Ricardo (09/2026), migração 0015.
  overtimeBonusHours: number;
  extraMealsIncome: number;
  // Parte do subsídio de alimentação normal que ultrapassa o teto mensal
  // (meal_allowance_monthly_cap) — paga pela empresa junto com a
  // Gratificação/Prémio, não como alimentação isenta (pedido por Ricardo,
  // 19/10/2026). 0 quando não há teto configurado ou quando o valor
  // bruto não o ultrapassa. Já somada a totalBonusAndExtras/totalTaxable;
  // mostrada como linha própria na Dashboard, mas contabilizada junto da
  // Gratificação.
  mealAllowanceExcess: number;
  holidaySubsidy: number;
  christmasSubsidy: number;
  // Migração 0024 (27/11/2026): fator de proporção aplicado aos subsídios
  // de férias/Natal no ano de admissão (ver calculateAdmissionProrationFactor).
  // 1 = ano completo (sem data de admissão preenchida, ou admitido em ano
  // anterior) — comportamento inalterado. < 1 só no ano em que a pessoa
  // entrou na empresa a meio do ano.
  subsidyProrationFactor: number;
  contractRegime: 'effective' | 'hourly';

  // Faltas/baixa (só têm efeito no regime efetivo — confirmado com recibos
  // reais de mai/jul/set 2025, Metalomecânica 3 Triângulos: "Faltas Hora
  // Injustificada" desconta ao valor/hora legal (base×12/2080, arredondado
  // a 2 casas antes de multiplicar — dá exatamente os 7,21€/h do recibo) e
  // "Baixa" desconta ao valor/dia (base/30, dá exatamente os 41,67€/dia do
  // recibo). Ambas reduzem o Vencimento Base e por isso também a base de
  // SS/IRS. Falta justificada não desconta nada (Art. 255º CT), fica só
  // registada para referência.
  unjustifiedAbsenceHours: number;
  unjustifiedAbsenceDeduction: number;
  sickLeaveDays: number;
  sickLeaveDeduction: number;
  justifiedAbsenceDays: number;
}

export interface DeductionsBreakdown {
  socialSecurity: number;
  // Soma de regularIrs + subsidyIrs — mantido para quem só precisa do
  // total (ex: netPay = totalGross - totalDeductions).
  irs: number;
  // Discriminação do IRS entre remuneração normal e subsídios de
  // férias/Natal, que têm sempre retenção AUTÓNOMA (Art. 99º-C, nº5 do
  // CIRS) — nunca podem ser somados à remuneração do mês para efeitos de
  // cálculo do imposto. Confirmado no recibo real de Ricardo (set/2026,
  // Nº 1538): dois descontos de IRS distintos no mesmo recibo (671,00€
  // sobre 3.275€ de remuneração normal + 88,00€ sobre 1.500€ de Subsídio
  // de Férias, sozinho). Usado pela UI para mostrar, tal como no recibo
  // real, duas linhas de IRS quando há subsídio no mês (migração 0017).
  regularIrsBase: number;
  regularIrs: number;
  subsidyIrsBase: number; // soma do subsídio de férias + Natal pagos no mês
  subsidyIrs: number;
  // Percentagem de redução intercalar de IRS efetivamente aplicada este
  // mês (0 = nenhuma) — migração 0020 (03/11/2026). Exposto para a UI
  // mostrar uma nota informativa sem recalcular nada. Aplicada a
  // regularIrs e subsidyIrs (ambas as retenções, não só a normal —
  // confirmado para a redução de Novembro/2026, que incide também sobre
  // o subsídio de Natal quando pago em Novembro).
  irsReductionApplied: number;
  totalDeductions: number;
}

export interface PayslipSummary {
  hours: HoursBreakdown;
  gross: GrossBreakdown;
  deductions: DeductionsBreakdown;
  netPay: number;
  // Migração 0025 (27/11/2026): valor líquido REAL que as horas extras
  // (reais + bónus do patrão) trouxeram este período, calculado por
  // diferença — netPay com as horas extras menos netPay SEM elas, tudo o
  // resto igual — dividido pelo nº de horas. Isto capta automaticamente o
  // efeito dos escalões de IRS: a tabela de retenção portuguesa aplica a
  // taxa do escalão sobre TODO o valor tributável, não só sobre o que
  // ultrapassa o limiar — se as horas extras empurrarem o bruto do mês
  // para o escalão seguinte, o líquido por hora fica abaixo da taxa bruta
  // configurada (confirmado com Ricardo, 27/11/2026: "atingi um escalão
  // de desconto maior... minhas horas extras líquidas diminuem o valor").
  // 0 no regime horista (não há bónus de horas extras separado nesse
  // regime) ou quando não há horas extras no período.
  overtimeNetHourlyRate: number;
  // Valor líquido total atribuível às horas extras deste período (antes
  // de dividir pelas horas) — netPay atual menos netPay sem as horas
  // extras.
  overtimeNetTotal: number;
}

// ---------------------------------------------------------------------
// 1. Horas por categoria de dia e separação normal/extra
// ---------------------------------------------------------------------

export function calculateHoursBreakdown(entries: TimeEntry[]): HoursBreakdown {
  const breakdown: HoursBreakdown = {
    weekday: 0,
    saturday: 0,
    sunday: 0,
    holiday: 0,
    total: 0,
    standardHours: 0,
    overtimeHours: 0,
    overtimeDays: 0,
  };

  const overtimeDaysSet = new Set<string>();

  for (const entry of entries) {
    // Faltas/baixa/falta justificada não são horas trabalhadas — são
    // contabilizadas à parte em calculateAbsencesBreakdown.
    if ((entry.entry_type ?? 'work') !== 'work') continue;
    const category = getDayCategory(entry.entry_date);
    const hoursWorked = entry.hours_worked ?? 0;
    breakdown[category] += hoursWorked;
    breakdown.total += hoursWorked;

    if (category === 'weekday') {
      const normal = Math.min(8, hoursWorked);
      const extra = Math.max(0, hoursWorked - 8);
      breakdown.standardHours += normal;
      breakdown.overtimeHours += extra;
      if (extra > 0) overtimeDaysSet.add(entry.entry_date);
    } else {
      // Fim de semana e feriados contam como horas extra / suplementares no regime padrão
      breakdown.overtimeHours += hoursWorked;
      if (hoursWorked > 0) overtimeDaysSet.add(entry.entry_date);
    }
  }

  breakdown.overtimeDays = overtimeDaysSet.size;

  return breakdown;
}

// ---------------------------------------------------------------------
// 2b. Faltas e baixa no período
// ---------------------------------------------------------------------

export function calculateAbsencesBreakdown(entries: TimeEntry[]): AbsencesBreakdown {
  const breakdown: AbsencesBreakdown = {
    unjustifiedAbsenceHours: 0,
    sickLeaveDays: 0,
    justifiedAbsenceDays: 0,
  };

  for (const entry of entries) {
    if (entry.entry_type === 'unjustified_absence') {
      breakdown.unjustifiedAbsenceHours += entry.hours_worked ?? 0;
    } else if (entry.entry_type === 'sick_leave') {
      breakdown.sickLeaveDays += 1; // um registo = um dia inteiro de baixa
    } else if (entry.entry_type === 'justified_absence') {
      breakdown.justifiedAbsenceDays += 1;
    }

    // Horas em falta sem justificação dentro de um dia normalmente
    // trabalhado (ex: saiu mais cedo, chegou atrasado) — coexistem com
    // hours_worked, independentemente do entry_type. Pedido por Ricardo
    // (12/10/2026), migração 0016.
    breakdown.unjustifiedAbsenceHours += entry.unjustified_absence_hours ?? 0;
  }

  return breakdown;
}

// Resolve em que mês cada subsídio (férias/Natal) se aplica num dado ano:
// usa o override em subsidy_payment_overrides para esse ano/tipo quando
// existe, senão cai para o mês padrão configurado em UserSettings. Útil
// para empresas (como a de Ricardo) onde o subsídio de férias não é
// automático e muda de mês de ano para ano.
export function resolveSubsidyMonths(
  settings: UserSettings,
  overrides: SubsidyPaymentOverride[],
  year: number,
): { holiday: number; christmas: number } {
  const holidayOverride = overrides.find((o) => o.reference_year === year && o.subsidy_type === 'holiday');
  const christmasOverride = overrides.find((o) => o.reference_year === year && o.subsidy_type === 'christmas');
  return {
    holiday: holidayOverride?.received_month ?? (settings.holiday_subsidy_month || 1),
    christmas: christmasOverride?.received_month ?? (settings.christmas_subsidy_month || 11),
  };
}

// Resolve a percentagem de redução intercalar de IRS aplicável num dado
// ano/mês — migração 0020 (03/11/2026). Sem registo em
// irs_reduction_overrides para esse ano/mês, devolve 0 (sem redução,
// comportamento inalterado). Mesmo padrão de resolveSubsidyMonths.
export function resolveIrsReduction(
  overrides: IrsReductionOverride[],
  year: number,
  month: number,
): number {
  const override = overrides.find((o) => o.reference_year === year && o.reference_month === month);
  return override?.reduction_percentage ?? 0;
}

// ---------------------------------------------------------------------
// 2–3. Rendimento bruto
// ---------------------------------------------------------------------

// Migração 0024 (27/11/2026): fator de proporção dos subsídios de
// férias/Natal no ano de admissão (Art. 263º CT). Pedido por Ricardo
// para o caso do amigo dele, admitido a 02/11/2026 na M3T — confirmado:
// meses inteiros desde a admissão até 31/12, com corte no dia 15 (o mês
// de admissão conta como completo se a entrada foi até ao dia 15
// inclusive; depois disso só conta a partir do mês seguinte). Sem data
// preenchida, ou admissão em ano anterior ao `year` pedido, devolve 1
// (ano completo, comportamento inalterado). Admissão em ano POSTERIOR
// ao `year` pedido devolve 0 (ainda não trabalhava nesse ano).
export function calculateAdmissionProrationFactor(
  admissionDate: string | null | undefined,
  year: number,
): number {
  if (!admissionDate) return 1;
  const parsed = new Date(`${admissionDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return 1;
  const admissionYear = parsed.getFullYear();
  if (admissionYear < year) return 1;
  if (admissionYear > year) return 0;
  const admissionMonth = parsed.getMonth() + 1; // 1 a 12
  const admissionDay = parsed.getDate();
  const firstCountedMonth = admissionDay <= 15 ? admissionMonth : admissionMonth + 1;
  const monthsCounted = 12 - firstCountedMonth + 1;
  return Math.max(0, Math.min(12, monthsCounted)) / 12;
}

export function calculateGrossBreakdown(
  hours: HoursBreakdown,
  settings: UserSettings,
  daysWorkedInPeriod: number,
  referenceMonth?: number, // 1 a 12
  absences: AbsencesBreakdown = { unjustifiedAbsenceHours: 0, sickLeaveDays: 0, justifiedAbsenceDays: 0 },
  // Substitui, só para este cálculo, em que mês cada subsídio é pago —
  // usado quando há um registo em subsidy_payment_overrides para o ano em
  // curso (empresas onde o subsídio não é automático nem sempre no mesmo
  // mês). Sem override, usa-se sempre settings.holiday_subsidy_month /
  // settings.christmas_subsidy_month, como antes.
  subsidyMonths: { holiday: number; christmas: number } = {
    holiday: settings.holiday_subsidy_month || 1,
    christmas: settings.christmas_subsidy_month || 11,
  },
  // Migração 0021 (02/11/2026): dias de alimentação podem ser uma
  // contagem mais restrita do que os dias "trabalhados" usados para o
  // subsídio de transporte (daysWorkedInPeriod) — por defeito são os
  // mesmos (comportamento inalterado quando não especificado).
  // calculatePayslip passa uma contagem própria (ver mais abaixo).
  mealAllowanceDaysInPeriod: number = daysWorkedInPeriod,
  // Migração 0024 (27/11/2026): ver calculateAdmissionProrationFactor.
  // 1 = sem proporção (comportamento inalterado).
  subsidyProrationFactor: number = 1,
): GrossBreakdown {
  const isEffective = settings.contract_regime === 'effective';

  // Mês em que é pago o subsídio de FÉRIAS, independente do regime —
  // usado para a regra de alimentação abaixo. O subsídio de Natal NÃO
  // afeta a alimentação (corrigido por Ricardo, 03/11/2026: "isso na
  // empresa só acontece com o subsídio de férias, o de Natal é pago
  // normalmente") — a versão anterior suprimia a alimentação em
  // qualquer um dos dois meses, o que estava errado.
  const isSubsidyMonth = referenceMonth !== undefined && referenceMonth === subsidyMonths.holiday;

  // Subsídios de transporte e alimentação padrão. O subsídio de
  // alimentação tem um teto mensal opcional (0 = sem teto, comportamento
  // inalterado) — pedido por Ricardo (09/2026): nesta empresa nunca passa
  // de 209,50€/mês, independentemente de quantos dias se trabalhe.
  //
  // Além disso, em meses com subsídio de férias/Natal, a alimentação pode
  // não ser paga de todo (regra confirmada por Ricardo, 06/10/2026, com o
  // pessoal da empresa — "quando recebemos subsídio de férias não
  // recebemos a alimentação"; confirmado no recibo real de set/2026, Nº
  // 1538, sem linha de alimentação nesse mês). Opcional (checkbox,
  // migração 0017) para não alterar o comportamento de outras contas.
  const rawMealAllowance = settings.meal_allowance_daily_value * mealAllowanceDaysInPeriod;
  const mealAllowanceCap = settings.meal_allowance_monthly_cap || 0;
  const cappedMealAllowance =
    mealAllowanceCap > 0 ? Math.min(rawMealAllowance, mealAllowanceCap) : rawMealAllowance;
  const mealAllowance =
    settings.no_meal_allowance_in_subsidy_month && isSubsidyMonth ? 0 : cappedMealAllowance;
  const transportAllowance =
    settings.transport_allowance_frequency === 'daily'
      ? settings.transport_allowance_value * daysWorkedInPeriod
      : settings.transport_allowance_value;
  // Migração 0026: o subsídio de transporte/combustível pode ser livre de
  // descontos, como a alimentação. Sem valor gravado (contas antigas) conta
  // como tributável, que era o comportamento anterior.
  const transportIsTaxable = settings.transport_allowance_taxable !== false;
  const taxableTransport = transportIsTaxable ? transportAllowance : 0;
  const nonTaxableTransport = transportIsTaxable ? 0 : transportAllowance;

  if (isEffective) {
    // Sem fallback para um valor "de exemplo": um utilizador que ainda não
    // configurou o regime efetivo (base_salary = 0) deve ver 0€, nunca os
    // valores de outra conta — o aviso "rateMissing" no dashboard já cobre
    // este caso pedindo para preencher Configurações.
    const baseSalary = settings.base_salary || 0;
    const fixedBonus = settings.fixed_bonus || 0;
    const overtimeRate = settings.overtime_fixed_rate || 0;

    // Meta de horas extras do patrão: a cada 32h reais de horas extras no
    // período, soma-se +8h de horas extras bónus — opcional (checkbox),
    // porque pode ser temporário. Pedido por Ricardo (09/2026), migração 0015.
    // Regra adicional (Ricardo, 19/10/2026): qualquer falta injustificada no
    // período — de dia inteiro ou parcial (unjustified_absence_hours, migração
    // 0016) — cancela as 8h de bónus POR INTEIRO, mesmo que a meta de 32h
    // tenha sido batida mais de uma vez nesse período. absences.unjustifiedAbsenceHours
    // já soma os dois tipos de falta injustificada.
    const overtimeBonusHours =
      settings.overtime_bonus_enabled && absences.unjustifiedAbsenceHours === 0
        ? Math.floor(hours.overtimeHours / 32) * 8
        : 0;
    const effectiveOvertimeHours = hours.overtimeHours + overtimeBonusHours;
    const overtimeIncome = effectiveOvertimeHours * overtimeRate;

    // Refeições extras: 1 por dia com horas extras reais (dia útil
    // prolongado, fim de semana ou feriado trabalhado) — não pelas horas
    // bónus do patrão, que não correspondem a um dia de trabalho real.
    // Entra sempre como "Prémio" (totalBonusAndExtras), nunca como
    // "Alimentação" — pedido por Ricardo (09/2026).
    const extraMealValue = settings.extra_meal_value || 0;
    const estimatedExtraMeals = hours.overtimeDays;
    const extraMealsIncome = estimatedExtraMeals * extraMealValue;

    // Excedente do teto do subsídio de alimentação: o que ultrapassa
    // meal_allowance_monthly_cap não é pago como alimentação isenta — é
    // pago junto com a Gratificação (confirmado por Ricardo, 19/10/2026).
    // Não se aplica no mês em que a alimentação já fica a 0€ por inteiro
    // (regra da migração 0017) — nesse caso o valor simplesmente não é
    // pago, não é redirecionado.
    const mealAllowanceExcess =
      mealAllowanceCap > 0 && !(settings.no_meal_allowance_in_subsidy_month && isSubsidyMonth)
        ? Math.max(0, rawMealAllowance - mealAllowanceCap)
        : 0;

    // Subsídios de Férias e Natal se o mês coincidir
    let holidaySubsidy = 0;
    let christmasSubsidy = 0;
    if (referenceMonth !== undefined) {
      if (referenceMonth === subsidyMonths.holiday) {
        holidaySubsidy = baseSalary * subsidyProrationFactor; // A empresa paga apenas sobre o base
      }
      if (referenceMonth === subsidyMonths.christmas) {
        christmasSubsidy = baseSalary * subsidyProrationFactor; // A empresa paga apenas sobre o base
      }
    }

    // No modelo da empresa do utilizador:
    // Horas extras, refeições extras e o excedente do teto de alimentação
    // vêm camuflados dentro da rubrica de prémio/gratificação
    const totalBonusAndExtras = fixedBonus + overtimeIncome + extraMealsIncome + mealAllowanceExcess;

    // Faltas injustificadas (por hora) e baixa (por dia) descontam ao
    // Vencimento Base — confirmado com os recibos reais (ver comentário em
    // GrossBreakdown). O valor/hora e o valor/dia são arredondados a 2
    // casas antes de multiplicar pelas horas/dias, tal como aparece
    // discriminado no recibo (7,21€/h e 41,67€/dia para um base de 1.250€).
    const legalHourlyRate = Number((((baseSalary * 12) / 2080)).toFixed(2)); // Art. 271º CT
    const dailyRate = Number((baseSalary / 30).toFixed(2));
    const unjustifiedAbsenceDeduction = Number((absences.unjustifiedAbsenceHours * legalHourlyRate).toFixed(2));
    const sickLeaveDeduction = Number((absences.sickLeaveDays * dailyRate).toFixed(2));
    const totalAbsenceDeductions = Number((unjustifiedAbsenceDeduction + sickLeaveDeduction).toFixed(2));

    // Tributação: Base + Prémio + Subsídios tributáveis + Subsídios de férias/natal - Faltas/Baixa
    const nonTaxableMeal = settings.meal_allowance_taxable ? 0 : mealAllowance;
    const taxableMeal = settings.meal_allowance_taxable ? mealAllowance : 0;

    const totalTaxable =
      baseSalary +
      totalBonusAndExtras +
      taxableMeal +
      taxableTransport +
      holidaySubsidy +
      christmasSubsidy -
      totalAbsenceDeductions;
    const totalNonTaxable = nonTaxableMeal + nonTaxableTransport;
    const totalGross = totalTaxable + totalNonTaxable;

    return {
      fromWeekdayHours: baseSalary,
      fromSaturdayHours: hours.saturday * overtimeRate,
      fromSundayHours: hours.sunday * overtimeRate,
      fromHolidayHours: hours.holiday * overtimeRate,
      mealAllowance,
      mealAllowanceDaysInPeriod,
      transportAllowance,
      totalTaxable,
      totalNonTaxable,
      totalGross,
      ssTaxableBase: baseSalary + holidaySubsidy + christmasSubsidy - totalAbsenceDeductions,
      weekendIncome: (hours.saturday + hours.sunday) * overtimeRate,
      weekendDeclared: true,
      baseSalary,
      fixedBonus,
      overtimeIncome,
      overtimeBonusHours,
      extraMealsIncome,
      mealAllowanceExcess,
      holidaySubsidy,
      christmasSubsidy,
      subsidyProrationFactor,
      contractRegime: 'effective',
      unjustifiedAbsenceHours: absences.unjustifiedAbsenceHours,
      unjustifiedAbsenceDeduction,
      sickLeaveDays: absences.sickLeaveDays,
      sickLeaveDeduction,
      justifiedAbsenceDays: absences.justifiedAbsenceDays,
    };
  }

  // --- Modo Horista / Prestação de Serviços (Original) ---
  const weekdayRate = settings.weekday_rate;
  const saturdayRate = weekdayRate + settings.saturday_extra_per_hour;
  const sundayRate = weekdayRate * settings.sunday_multiplier;
  // Não há uma coluna própria para a taxa de feriado (ver migrações) — a
  // lei equipara o descanso em feriado ao de domingo (Art. 269º CT), por
  // isso reutiliza-se o mesmo multiplicador do domingo.
  const holidayRate = weekdayRate * settings.sunday_multiplier;

  const fromWeekdayHours = hours.weekday * weekdayRate;
  const fromSaturdayHours = hours.saturday * saturdayRate;
  const fromSundayHours = hours.sunday * sundayRate;
  const fromHolidayHours = hours.holiday * holidayRate;

  const weekendIncome = fromSaturdayHours + fromSundayHours;
  const premiumIncome = weekendIncome + fromHolidayHours;
  const weekendDeclared = settings.declare_weekend_income;

  const declaredHoursIncome = fromWeekdayHours + (weekendDeclared ? premiumIncome : 0);
  const undeclaredHoursIncome = weekendDeclared ? 0 : premiumIncome;

  const nonTaxableMeal = settings.meal_allowance_taxable ? 0 : mealAllowance;
  const taxableMeal = settings.meal_allowance_taxable ? mealAllowance : 0;

  const totalTaxable = declaredHoursIncome + taxableMeal + taxableTransport;
  const totalNonTaxable = nonTaxableMeal + nonTaxableTransport + undeclaredHoursIncome;

  return {
    fromWeekdayHours,
    fromSaturdayHours,
    fromSundayHours,
    fromHolidayHours,
    mealAllowance,
    mealAllowanceDaysInPeriod,
    transportAllowance,
    totalTaxable,
    totalNonTaxable,
    totalGross: totalTaxable + totalNonTaxable,
    ssTaxableBase: totalTaxable,
    weekendIncome,
    weekendDeclared,
    baseSalary: 0,
    fixedBonus: 0,
    overtimeIncome: 0,
    overtimeBonusHours: 0,
    extraMealsIncome: 0,
    mealAllowanceExcess: 0,
    holidaySubsidy: 0,
    christmasSubsidy: 0,
    subsidyProrationFactor: 1,
    contractRegime: 'hourly',
    // Faltas/baixa só têm efeito no regime efetivo (ver comentário em
    // GrossBreakdown) — no regime horista quem não trabalha simplesmente
    // não recebe por essas horas, sem rubrica de desconto própria.
    unjustifiedAbsenceHours: 0,
    unjustifiedAbsenceDeduction: 0,
    sickLeaveDays: 0,
    sickLeaveDeduction: 0,
    justifiedAbsenceDays: 0,
  };
}

// ---------------------------------------------------------------------
// 4. Descontos (Segurança Social + IRS)
// ---------------------------------------------------------------------

export function calculateIrs(
  taxableBase: number,
  settings: UserSettings,
  brackets: IrsTaxBracket[],
): number {
  if (taxableBase <= 0) return 0;

  if (settings.irs_calculation_type === 'fixed_rate') {
    return taxableBase * (settings.irs_fixed_rate / 100);
  }

  if (brackets.length === 0) return 0;

  // Escala explícita gravada em cada escalão (coluna `scale`, migração
  // 0012) — já não se adivinha pela grandeza dos valores. A heurística
  // antiga ("menor limiar > 3000 ou maior limiar > 5000 ⇒ é anual") ficava
  // errada com a Tabela I mensal real: o seu último escalão começa em
  // 20.221€, o que a classificava como anual mesmo sendo mensal.
  //
  // Diagnóstico do bug reportado por Ricardo (09/09/2026, "muito desconto
  // no IRS"): a app usava sempre a escala ANUAL do art. 68º CIRS
  // (anualizada ×14) como aproximação da tabela MENSAL oficial de retenção
  // na fonte — são tabelas diferentes (a mensal varia por estado civil e
  // nº de dependentes, a anual não) e a anualização ×14 sobrestima bastante
  // o desconto real do recibo.
  const isAnnualScale = brackets[0]?.scale === 'annual';

  if (isAnnualScale) {
    // Escala anual legada: anualização fiscal para folha de pagamento
    // (base × 14 meses). Não tem parcela por dependente (essa só existe
    // nas tabelas mensais oficiais).
    const annualBase = taxableBase * 14;
    const bracket = brackets
      .filter((b) => annualBase >= b.min_income && (b.max_income === null || annualBase <= b.max_income))
      .sort((a, b) => b.min_income - a.min_income)[0];

    if (!bracket) return 0;
    const annualTax = Math.max(0, annualBase * (bracket.rate / 100) - bracket.deduction);
    return Math.round((annualTax / 14) * 100) / 100;
  }

  // Tabela mensal de retenção na fonte (Tabela I/II/III, Continente):
  // imposto = base declarada × taxa − dedução do escalão − (nº de
  // dependentes × parcela adicional a abater por dependente). A parcela
  // por dependente vem gravada no próprio escalão porque varia consoante a
  // tabela (21,43€ na Tabela I, 34,29€ na II, 42,86€ na III).
  const bracket = brackets
    .filter((b) => taxableBase >= b.min_income && (b.max_income === null || taxableBase <= b.max_income))
    .sort((a, b) => b.min_income - a.min_income)[0];

  if (!bracket) return 0;
  const dependentsDeduction = (settings.irs_dependents_count || 0) * (bracket.dependent_deduction || 0);
  return Math.max(0, taxableBase * (bracket.rate / 100) - bracket.deduction - dependentsDeduction);
}

export function calculateDeductions(
  gross: GrossBreakdown,
  settings: UserSettings,
  brackets: IrsTaxBracket[] = [],
  // Migração 0020 (03/11/2026): redução intercalar de IRS (ex: -50% em
  // Novembro/2026), resolvida fora desta função via resolveIrsReduction
  // e passada aqui já como percentagem — 0 = sem redução, comportamento
  // inalterado.
  irsReductionPercentage: number = 0,
): DeductionsBreakdown {
  const ssRate = settings.social_security_rate || 11;
  const socialSecurity = gross.ssTaxableBase * (ssRate / 100);

  // O IRS incide sobre o rendimento tributável BRUTO — a Segurança Social
  // NÃO é dedutível antes do IRS. (Correção: o código anterior assumia o
  // contrário, "SS dedutível antes do IRS", nunca validado contra um
  // recibo real. Confirmado em dois recibos reais de Ricardo: ago/2026,
  // "Valor sujeito a IRS" = 2.531€ = 1.500+1.031, sem desconto de SS; e
  // set/2026, Nº 1538, "Valor sujeito a IRS" = 4.775€ = soma exata das
  // remunerações, de novo sem desconto de SS.)
  //
  // Os subsídios de férias e de Natal têm sempre retenção AUTÓNOMA (Art.
  // 99º-C, nº5 do CIRS): nunca somados à remuneração do mês — cada um usa
  // o seu próprio valor, isolado, na tabela de retenção mensal. O
  // restante (Vencimento Base + Prémio + Gratificação) é tributado junto,
  // numa base só. Confirmado com o recibo real de set/2026 (Nº 1538):
  // dois descontos de IRS distintos no mesmo recibo.
  const regularIrsBase = Math.max(0, gross.totalTaxable - gross.holidaySubsidy - gross.christmasSubsidy);
  const regularIrs = calculateIrs(regularIrsBase, settings, brackets);
  const subsidyIrsBase = gross.holidaySubsidy + gross.christmasSubsidy;
  const subsidyIrsFull =
    calculateIrs(gross.holidaySubsidy, settings, brackets) +
    calculateIrs(gross.christmasSubsidy, settings, brackets);

  // Redução intercalar de IRS (migração 0020): aplica-se às DUAS
  // retenções (normal e autónoma dos subsídios), confirmado por
  // pesquisa (e-konomista.pt, 20/10/2026) para a medida de
  // Novembro/2026. É só um adiantamento — não reduz o IRS anual devido,
  // o acerto fica para a declaração do ano seguinte; aqui só reduz a
  // retenção mensal mostrada/descontada.
  const reductionFactor = 1 - Math.max(0, Math.min(100, irsReductionPercentage)) / 100;
  const regularIrsReduced = regularIrs * reductionFactor;
  const subsidyIrsReduced = subsidyIrsFull * reductionFactor;
  const irs = regularIrsReduced + subsidyIrsReduced;

  return {
    socialSecurity,
    irs,
    regularIrsBase,
    regularIrs: regularIrsReduced,
    subsidyIrsBase,
    subsidyIrs: subsidyIrsReduced,
    irsReductionApplied: irsReductionPercentage > 0 ? irsReductionPercentage : 0,
    totalDeductions: socialSecurity + irs,
  };
}

// ---------------------------------------------------------------------
// 5. Função de alto nível — usada pela Dashboard
// ---------------------------------------------------------------------

// Migração 0023 (27/11/2026): total de dias úteis (segunda a sexta,
// feriados incluídos) de um mês civil inteiro.
export function countWeekdaysInMonth(year: number, month: number): number {
  const daysInMonth = new Date(year, month, 0).getDate();
  let count = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    const weekday = new Date(year, month - 1, day).getDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
  }
  return count;
}

export function calculatePayslip(params: {
  entries: TimeEntry[];
  settings: UserSettings;
  brackets?: IrsTaxBracket[];
  referenceMonth?: number; // 1 a 12
  // Migração 0024 (27/11/2026): ano civil do período, para proporcionar
  // os subsídios de férias/Natal no ano de admissão (ver
  // calculateAdmissionProrationFactor). Omitido = sem proporção (1),
  // comportamento inalterado.
  referenceYear?: number;
  subsidyMonths?: { holiday: number; christmas: number };
  // Migração 0020 (03/11/2026): percentagem de redução intercalar de
  // IRS já resolvida (ver resolveIrsReduction) — 0/omitido = sem
  // redução, comportamento inalterado.
  irsReductionPercentage?: number;
  // Migração 0022 (27/11/2026, reinstaurada no mesmo dia após
  // confirmação de Ricardo): registos do MÊS CIVIL (dia 1 ao último dia
  // do mês que dá nome ao período/recibo, ou seja o mês de FIM do
  // período — "os períodos editáveis são só para horas extras e
  // alimentação extra, a alimentação normal é sempre de 01 a 30").
  // Omitido/undefined = cai para `entries` (período), para não quebrar
  // chamadas antigas sem esta query.
  mealAllowanceEntries?: TimeEntry[];
  // Migração 0023 (27/11/2026): total de dias úteis do MÊS CIVIL inteiro
  // (dia 1 ao último dia do mês, incluindo dias ainda não lançados na
  // Picagem) — confirmado por Ricardo: "o recibo já vai ficar com o
  // valor total da quantidade de dias úteis de dezembro... se eu faltar
  // um dia, vai abater desse valor somado". Ou seja, o valor aparece
  // logo no início do mês (dias ainda não lançados contam como "dão
  // direito" por omissão) e só desce quando um dia lançado em
  // `mealAllowanceEntries` prova o contrário (falta ou <8h). Omitido =
  // cai para a contagem antiga (só conta dias já confirmados como bons
  // em `mealAllowanceEntries`/`entries`) — comportamento inalterado
  // para quem ainda não tiver esta query.
  mealAllowanceTotalWeekdays?: number;
}): PayslipSummary {
  const {
    entries,
    settings,
    brackets = [],
    referenceMonth,
    referenceYear,
    subsidyMonths,
    irsReductionPercentage = 0,
    mealAllowanceEntries,
    mealAllowanceTotalWeekdays,
  } = params;

  // Migração 0024 (27/11/2026): fator de proporção dos subsídios de
  // férias/Natal no ano de admissão. Sem referenceYear, assume 1 (sem
  // proporção) — comportamento inalterado para quem ainda não passar o
  // novo parâmetro.
  const subsidyProrationFactor =
    referenceYear !== undefined
      ? calculateAdmissionProrationFactor(settings.admission_date, referenceYear)
      : 1;

  // Bug confirmado (investigação de 05-06/10/2026, corrigido em 19/10/2026):
  // contava TODOS os tipos de registo (incluindo faltas/baixa), inflando a
  // alimentação. Só os dias efetivamente trabalhados ('work') contam.
  const daysWorkedInPeriod = new Set(
    entries.filter((e) => e.entry_type === 'work').map((e) => e.entry_date),
  ).size;

  // Migração 0021 (02/11/2026): dias de alimentação só contam dias de
  // semana completos. Confirmado com o recibo real Nº 1706 (out/2026):
  // no período 21/09–20/10 a app tinha 24 dias 'work' (21 dias de semana
  // + 3 sábados trabalhados), mas o recibo real só pagou 20 dias de
  // alimentação — exatamente os 21 dias de semana menos o dia 09/10
  // (saiu mais cedo, falta parcial sem justificação esse dia). Sábado/
  // domingo trabalhado já tem a sua própria "Refeição Extra"
  // (overtimeDays, migração 0015 regra 3) — não soma também à
  // alimentação normal, e um dia com falta parcial não conta como
  // presença completa.
  // Migração 0022 (27/11/2026): fonte passa a ser o MÊS CIVIL
  // (mealAllowanceEntries) quando fornecido — confirmado por Ricardo:
  // "a alimentação é de 01 a 30, os períodos editáveis são só para
  // horas extras e alimentação extra". Sem este parâmetro, cai para
  // `entries` (período) — comportamento inalterado para quem ainda não
  // tiver a nova query. A condição de exclusão também mudou: já não é
  // só falta injustificada, é QUALQUER dia com menos de 8h trabalhadas
  // (falta justificada, baixa parcial, saída antecipada, etc.) —
  // confirmado por Ricardo: "qualquer dia <8h perde o direito".
  //
  // Nota (27/11/2026): uma primeira tentativa desta mudança foi
  // revertida no mesmo dia por parecer um bug — a alimentação
  // desaparecia no início de um período novo (dias já lançados ainda
  // no mês civil anterior ao referenceMonth). Ricardo confirmou que
  // isso é COMPORTAMENTO CORRETO, não um bug: no início de um mês
  // civil novo é normal a alimentação começar em 0€ e ir subindo à
  // medida que os dias desse mês são lançados — por isso a mudança foi
  // reposta.
  let mealAllowanceDaysInPeriod: number;
  if (mealAllowanceTotalWeekdays !== undefined && mealAllowanceEntries) {
    const badWeekdays = new Set(
      mealAllowanceEntries
        .filter((e) => {
          const category = getDayCategory(e.entry_date);
          if (category === 'saturday' || category === 'sunday') return false;
          if (e.entry_type !== 'work') return true;
          return (e.hours_worked ?? 0) < 8;
        })
        .map((e) => e.entry_date),
    ).size;
    mealAllowanceDaysInPeriod = Math.max(0, mealAllowanceTotalWeekdays - badWeekdays);
  } else {
    mealAllowanceDaysInPeriod = new Set(
      (mealAllowanceEntries ?? entries)
        .filter((e) => {
          if (e.entry_type !== 'work') return false;
          const category = getDayCategory(e.entry_date);
          if (category === 'saturday' || category === 'sunday') return false;
          if ((e.hours_worked ?? 0) < 8) return false;
          return true;
        })
        .map((e) => e.entry_date),
    ).size;
  }

  const hours = calculateHoursBreakdown(entries);
  const absences = calculateAbsencesBreakdown(entries);
  const gross = subsidyMonths
    ? calculateGrossBreakdown(
        hours,
        settings,
        daysWorkedInPeriod,
        referenceMonth,
        absences,
        subsidyMonths,
        mealAllowanceDaysInPeriod,
        subsidyProrationFactor,
      )
    : calculateGrossBreakdown(
        hours,
        settings,
        daysWorkedInPeriod,
        referenceMonth,
        absences,
        undefined,
        mealAllowanceDaysInPeriod,
        subsidyProrationFactor,
      );
  const deductions = calculateDeductions(gross, settings, brackets, irsReductionPercentage);
  const netPay = gross.totalGross - deductions.totalDeductions;

  // Migração 0025 (27/11/2026): valor líquido real por hora extra, por
  // diferença (ver comentário em PayslipSummary). Só faz sentido no
  // regime efetivo — no regime horista não há uma rubrica de "horas
  // extras" separada (fim de semana/feriado já são pagos a uma taxa
  // própria por hora, sem bónus adicional, e horas extras num dia útil
  // não têm premium nesse regime).
  let overtimeNetHourlyRate = 0;
  let overtimeNetTotal = 0;
  if (settings.contract_regime === 'effective' && hours.overtimeHours > 0) {
    const baselineHours: HoursBreakdown = { ...hours, overtimeHours: 0, overtimeDays: 0 };
    const baselineGross = subsidyMonths
      ? calculateGrossBreakdown(
          baselineHours,
          settings,
          daysWorkedInPeriod,
          referenceMonth,
          absences,
          subsidyMonths,
          mealAllowanceDaysInPeriod,
          subsidyProrationFactor,
        )
      : calculateGrossBreakdown(
          baselineHours,
          settings,
          daysWorkedInPeriod,
          referenceMonth,
          absences,
          undefined,
          mealAllowanceDaysInPeriod,
          subsidyProrationFactor,
        );
    const baselineDeductions = calculateDeductions(baselineGross, settings, brackets, irsReductionPercentage);
    const baselineNetPay = baselineGross.totalGross - baselineDeductions.totalDeductions;
    // Horas extras reais + horas de bónus do patrão (migração 0015/0019),
    // que são precisamente as que a diferença acima está a isolar — a
    // baseline zera hours.overtimeHours, o que já zera overtimeBonusHours
    // automaticamente (floor(0/32)*8=0), por isso a diferença de bónus
    // está incluída sem precisar de somar à parte.
    const effectiveOvertimeHours = hours.overtimeHours + gross.overtimeBonusHours;
    overtimeNetTotal = Number((netPay - baselineNetPay).toFixed(2));
    overtimeNetHourlyRate =
      effectiveOvertimeHours > 0 ? Number((overtimeNetTotal / effectiveOvertimeHours).toFixed(2)) : 0;
  }

  return {
    hours,
    gross,
    deductions,
    netPay,
    overtimeNetHourlyRate,
    overtimeNetTotal,
  };
}
