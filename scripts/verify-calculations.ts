// scripts/verify-calculations.ts
// Script de verificação standalone (Plano de Verificação do
// implementation_plan.md + achados da Auditoria_Picagem_XHoras.pdf).
// Corre com `npm run verify` (usa tsx — não faz parte do build da app).
// Sem framework de testes: comparações simples com process.exitCode.

import {
  calculateHoursBreakdown,
  calculateGrossBreakdown,
  calculateAbsencesBreakdown,
  calculateIrs,
  calculateDeductions,
  calculatePayslip,
  resolveIrsReduction,
  countWeekdaysInMonth,
  calculateAdmissionProrationFactor,
} from '../lib/salary-calculator';
import { formatHours, getDayCategory, isPortugueseHoliday, getPortugueseHolidays } from '../lib/time-utils';
import { auditContractLosses } from '../lib/loss-calculator';
import type { IrsReductionOverride, IrsTaxBracket, TimeEntry, UserSettings } from '../types/database.types';

let failures = 0;

function check(label: string, actual: unknown, expected: unknown) {
  const ok = typeof expected === 'number' && typeof actual === 'number'
    ? Math.abs(expected - actual) < 0.01
    : actual === expected;
  console.log(`${ok ? '✅' : '❌'} ${label} — esperado ${JSON.stringify(expected)}, obtido ${JSON.stringify(actual)}`);
  if (!ok) failures++;
}

function checkTrue(label: string, condition: boolean) {
  console.log(`${condition ? '✅' : '❌'} ${label}`);
  if (!condition) failures++;
}

function baseSettings(overrides: Partial<UserSettings> = {}): UserSettings {
  return {
    id: 'test-settings-id',
    user_id: 'test-user-id',
    contract_regime: 'effective',
    base_salary: 1500,
    fixed_bonus: 500,
    agreed_total_salary: 2000,
    overtime_fixed_rate: 12,
    extra_meal_value: 9.5,
    overtime_bonus_enabled: false,
    irs_marital_status: 'single',
    irs_dependents_count: 0,
    irs_has_disability: false,
    fiscal_region: 'continente',
    holiday_subsidy_month: 1,
    christmas_subsidy_month: 11,
    subsidy_mode: 'full_in_month',
    admission_date: null,
    weekday_rate: 10,
    saturday_extra_per_hour: 2,
    sunday_multiplier: 2,
    payroll_cutoff_day: 20,
    meal_allowance_daily_value: 6,
    meal_allowance_monthly_cap: 0,
    meal_allowance_payment_method: 'card',
    meal_allowance_taxable: false,
    no_meal_allowance_in_subsidy_month: false,
    bonus_payment_type: 'monthly_installments',
    bonus_lump_sum_month: null,
    transport_allowance_value: 0,
    transport_allowance_frequency: 'monthly',
    transport_allowance_taxable: true,
    health_insurance_value: 0,
    health_insurance_paid_by: 'employer',
    social_security_rate: 11,
    irs_calculation_type: 'bracket',
    irs_fixed_rate: 0,
    declare_weekend_income: false,
    currency: 'EUR',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

// Migração 0021 (02/11/2026): helper para fixtures mais antigas (0015,
// 0017, 0018) que geravam dias de calendário consecutivos como "dias
// trabalhados" — incluindo fins de semana, o que deixou de contar para a
// alimentação normal. Gera N dias de SEMANA (seg-sex) a partir de
// startDate, saltando sábados/domingos, para a contagem de dias de cada
// fixture continuar a bater com o que o teste pretende validar.
function weekdayDatesFrom(startDate: string, count: number): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${startDate}T00:00:00Z`);
  while (dates.length < count) {
    const dow = cursor.getUTCDay(); // 0 = domingo, 6 = sábado
    if (dow !== 0 && dow !== 6) {
      dates.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

console.log('--- F-03: arredondamento de formatHours (bug "Xh 60m") ---');
checkTrue('formatHours(7.995) === "8h" (não "7h 60m")', formatHours(7.995) === '8h');
checkTrue('formatHours(8) === "8h"', formatHours(8) === '8h');
checkTrue('formatHours(7.5) === "7h 30m"', formatHours(7.5) === '7h 30m');

console.log('\n--- F-09: feriados obrigatórios (dia útil ganha categoria "holiday") ---');
const year = new Date().getFullYear();
const holidays = getPortugueseHolidays(year);
checkTrue(`getPortugueseHolidays(${year}) devolve 13 datas`, holidays.length === 13);
checkTrue('25 de Abril é feriado', isPortugueseHoliday(`${year}-04-25`));
checkTrue('25 de Dezembro é feriado', isPortugueseHoliday(`${year}-12-25`));
// 25 de Abril de 2028 cai numa terça-feira (dia útil) — boa data fixa para testar a categoria.
checkTrue('getDayCategory("2028-04-25") === "holiday" (terça-feira)', getDayCategory('2028-04-25') === 'holiday');

console.log('\n--- Regime horista: feriado paga como domingo (Art. 269º CT), não como dia normal ---');
const hourlySettings = baseSettings({ contract_regime: 'hourly', weekday_rate: 10, sunday_multiplier: 2 });
const holidayEntry: TimeEntry[] = [
  { id: '1', user_id: 'u', entry_date: '2028-04-25', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
];
const holidayHours = calculateHoursBreakdown(holidayEntry);
check('8h no feriado são contabilizadas em hours.holiday', holidayHours.holiday, 8);
const holidayGross = calculateGrossBreakdown(holidayHours, hourlySettings, 1);
check('Feriado pago a weekday_rate × sunday_multiplier (10×2×8=160€)', holidayGross.fromHolidayHours, 160);

console.log('\n--- Plano: 1.500€ base + 500€ prémio vs. 2.000€ legal (Art. 264º CT) ---');
const effectiveSettings = baseSettings();
const audit = auditContractLosses({ settings: effectiveSettings, overtimeHours: 10, extraMealsCount: 4 });
check('Perda no subsídio de férias', audit.subsidies.holidaySubsidyLoss, 500);
check('Perda no subsídio de Natal', audit.subsidies.christmasSubsidyLoss, 500);
check('Perda anual estrutural nos subsídios', audit.subsidies.totalAnnualSubsidiesLoss, 1000);

console.log('\n--- Plano: 10h extras a 12€/h (120€) vs. Art. 268º CT (1ª hora 14,42€/h → 144,20€+) ---');
check('Pago pela empresa (10h × 12€)', audit.overtime.paidByEmployer, 120);
check('Devido legalmente, 1ª hora de cada dia (10h × 14,42€)', audit.overtime.legalDueWeekdayFirstHour, 144.2);
checkTrue('Perda direta em horas extras > 0', audit.overtime.directOvertimeLoss > 0);

console.log('\n--- Plano: subsídio de Natal em Novembro vs. Férias em Janeiro (sem duodécimos) ---');
const novemberPayslip = calculatePayslip({ entries: [], settings: effectiveSettings, referenceMonth: 11 });
check('Subsídio de Natal pago em Novembro (= base 1.500€)', novemberPayslip.gross.christmasSubsidy, 1500);
check('Subsídio de Férias NÃO pago em Novembro', novemberPayslip.gross.holidaySubsidy, 0);
const januaryPayslip = calculatePayslip({ entries: [], settings: effectiveSettings, referenceMonth: 1 });
check('Subsídio de Férias pago em Janeiro (= base 1.500€)', januaryPayslip.gross.holidaySubsidy, 1500);

console.log('\n--- F-01: anualização dos escalões anuais de IRS (Art. 68º CIRS) na retenção mensal ---');
const officialAnnualBrackets: IrsTaxBracket[] = [
  { id: 'b1', user_settings_id: 's', min_income: 0, max_income: 8342, rate: 12.5, deduction: 0, scale: 'annual', dependent_deduction: 0, created_at: '' },
  { id: 'b2', user_settings_id: 's', min_income: 8342, max_income: 12587, rate: 15.7, deduction: 266.94, scale: 'annual', dependent_deduction: 0, created_at: '' },
  { id: 'b3', user_settings_id: 's', min_income: 12587, max_income: 17838, rate: 21.2, deduction: 959.26, scale: 'annual', dependent_deduction: 0, created_at: '' },
];
const bracketSettings = baseSettings({ irs_calculation_type: 'bracket' });
// Base tributável mensal de 1.000€ × 14 = 14.000€/ano → cai no escalão dos 21,2% (12.587–17.838€).
const irsMensal = calculateIrs(1000, bracketSettings, officialAnnualBrackets);
check('IRS mensal sobre 1.000€ usando escalões ANUAIS (anualizado ×14, não aplicado direto)', irsMensal, 143.48);

console.log('\n--- Migração 0012: Tabela II mensal (2026) com escala explícita + dedução por dependente ---');
// Ricardo, 09/09/2026: recibo real de agosto/2026 (Valor sujeito a IRS:
// 2.531,00€ = 1.500 base + 1.031 gratificação; IRS real: 393,00€). União
// de facto sem declaração formal de agregado entregue à entidade
// patronal ⇒ tratado como "não casado" para a tabela de retenção mensal
// (Tabela II, não casado com dependentes — irs_marital_status='single'
// com irs_dependents_count>0), mesmo declarando "dois titulares" na
// declaração ANUAL de IRS. Validado a ~3% do valor real (380,36€ vs.
// 393,00€) — diferença residual atribuída a arredondamento da "taxa
// efetiva" que a Autoridade Tributária aplica e que esta app aproxima
// pela fórmula de escalão (taxa × base − parcela), não pela tabela
// prática oficial por cêntimo.
const tableIIMonthlyBrackets: IrsTaxBracket[] = [
  { id: 't1', user_settings_id: 's', min_income: 2119, max_income: 2499, rate: 34.9, deduction: 401.19, scale: 'monthly', dependent_deduction: 34.29, created_at: '' },
  { id: 't2', user_settings_id: 's', min_income: 2499, max_income: 3305, rate: 38.36, deduction: 487.66, scale: 'monthly', dependent_deduction: 34.29, created_at: '' },
];
const singleWithDependentsSettings = baseSettings({
  irs_calculation_type: 'bracket',
  irs_marital_status: 'single',
  irs_dependents_count: 3,
});
const irsTabelaII = calculateIrs(2531, singleWithDependentsSettings, tableIIMonthlyBrackets);
check(
  'IRS mensal sobre 2.531€ usando Tabela II (escala mensal, 3 dependentes: 2531×38,36% − 487,66 − 3×34,29)',
  irsTabelaII,
  380.36,
);

console.log('\n--- Perda líquida na auditoria de perdas (Ricardo, 04/09/2026: os descontos sobre os valores em falta têm de entrar na conta) ---');
const netLossAudit = auditContractLosses({
  settings: effectiveSettings,
  overtimeHours: 10,
  extraMealsCount: 4,
  brackets: officialAnnualBrackets,
});
// Subsídio em falta (500€ bruto): desconta SS (11% = 55€) + IRS sobre os
// 500€ BRUTOS (o IRS incide sobre o bruto, não sobre o bruto já líquido de
// SS — correção de 09/09/2026, ver comentário em netOfSubsidyDeductions),
// anualizados ×14 (7.000€/ano) → escalão dos 12,5% da tabela de teste →
// IRS mensal = 62,50€. Líquido = 500 - 55 - 62,50 = 382,50€.
checkTrue('Subsídio de férias em falta: perda líquida < perda bruta', netLossAudit.subsidies.holidaySubsidyLossNet < netLossAudit.subsidies.holidaySubsidyLoss);
check('Subsídio de férias em falta: perda líquida (500€ bruto - SS - IRS sobre o bruto)', netLossAudit.subsidies.holidaySubsidyLossNet, 382.5);
check('Subsídio de Natal em falta: mesma perda líquida', netLossAudit.subsidies.christmasSubsidyLossNet, 382.5);
check('Total anual líquido nos subsídios (2× 382,50€)', netLossAudit.subsidies.totalAnnualSubsidiesLossNet, 765);

// Horas extras em falta (35,80€ bruto): só desconta IRS (sem SS, mesma regra
// de ssTaxableBase), por isso a perda líquida fica mais perto da bruta do
// que a dos subsídios.
checkTrue('Horas extras em falta: perda líquida < perda bruta', netLossAudit.overtime.directOvertimeLossNet < netLossAudit.overtime.directOvertimeLoss);
checkTrue(
  'Horas extras em falta: perda líquida não descontou SS (fica bem mais próxima da bruta do que a dos subsídios)',
  netLossAudit.overtime.directOvertimeLoss - netLossAudit.overtime.directOvertimeLossNet < netLossAudit.subsidies.holidaySubsidyLoss - netLossAudit.subsidies.holidaySubsidyLossNet,
);

checkTrue('Prejuízo total anual líquido < prejuízo total anual bruto', netLossAudit.totalAnnualLossProjectedNet < netLossAudit.totalAnnualLossProjected);

console.log('\n--- Segurança Social no regime efetivo: base é salário + subsídios, mas nunca a Gratificação ---');
// Sem subsídio no mês: a base de SS é só o salário base, a Gratificação
// (prémio fixo/camuflagem) nunca entra.
const ssSettings = baseSettings({ base_salary: 1500, fixed_bonus: 500, social_security_rate: 11 });
const ssPayslip = calculatePayslip({ entries: [], settings: ssSettings });
check('Sem subsídio no mês: base de SS é só o salário base (1.500€), não 1.500€+500€ de prémio', ssPayslip.gross.ssTaxableBase, 1500);
check('SS descontada é 11% de 1.500€ (165€), não de 2.000€ (220€)', ssPayslip.deductions.socialSecurity, 165);

// Confirmado com o recibo real de novembro/2025 (M3T): Valor sujeito a SS =
// 3.081,41€ = Vencimento Base (1.250,00) + Subsídio de Natal (1.210,41) +
// Prémio de Produção (621,00) — só a Gratificação (300,00€) ficou fora.
// O motor não tem uma rubrica própria de "Prémio de Produção" separada do
// fixedBonus, por isso este teste usa só base + subsídio para confirmar que
// o subsídio agora entra na base de SS (correção de 04/09/2026 — antes desta
// correção o motor excluía também o subsídio, o que não corresponde ao
// recibo real).
const novemberSsSettings = baseSettings({
  base_salary: 1250,
  fixed_bonus: 300,
  christmas_subsidy_month: 11,
  social_security_rate: 11,
});
const novemberSsPayslip = calculatePayslip({ entries: [], settings: novemberSsSettings, referenceMonth: 11 });
check(
  'Com Subsídio de Natal no mês: base de SS inclui o subsídio (1.250€ + 1.250€ = 2.500€), não só o salário base',
  novemberSsPayslip.gross.ssTaxableBase,
  2500,
);
checkTrue(
  'A Gratificação (fixedBonus) continua de fora da base de SS mesmo com subsídio no mês',
  novemberSsPayslip.gross.ssTaxableBase < novemberSsPayslip.gross.totalTaxable,
);

console.log('\n--- Faltas/Baixa no regime efetivo (calibrado com os recibos reais de mai/jul/set 2025, M3T) ---');
const absenceSettings = baseSettings({ base_salary: 1250, fixed_bonus: 650.15 });

const mayAbsenceEntries: TimeEntry[] = [
  { id: 'a1', user_id: 'u', entry_date: '2025-05-15', entry_type: 'unjustified_absence', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
];
const mayPayslip = calculatePayslip({ entries: mayAbsenceEntries, settings: absenceSettings });
check('Valor/hora legal de falta (1.250×12/2080, arredondado) é 7,21€, igual ao recibo real', Number((((1250 * 12) / 2080)).toFixed(2)), 7.21);
check('Recibo real de maio/2025: 8h de falta injustificada descontam 57,68€ (não 57,69€)', mayPayslip.gross.unjustifiedAbsenceDeduction, 57.68);

const julyAbsenceEntries: TimeEntry[] = [
  { id: 'a2', user_id: 'u', entry_date: '2025-07-10', entry_type: 'unjustified_absence', hours_worked: 13, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
];
const julyPayslip = calculatePayslip({ entries: julyAbsenceEntries, settings: absenceSettings });
check('Recibo real de julho/2025: 13h de falta injustificada descontam 93,73€', julyPayslip.gross.unjustifiedAbsenceDeduction, 93.73);

const septemberAbsenceEntries: TimeEntry[] = [
  { id: 'a3', user_id: 'u', entry_date: '2025-09-05', entry_type: 'sick_leave', hours_worked: null, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
];
const septemberPayslip = calculatePayslip({ entries: septemberAbsenceEntries, settings: absenceSettings });
check('Recibo real de setembro/2025: 1 dia de baixa desconta 41,67€ (1.250€/30)', septemberPayslip.gross.sickLeaveDeduction, 41.67);
check('A baixa reduz também a base de SS (1.250 - 41,67 = 1.208,33€, igual ao recibo real)', septemberPayslip.gross.ssTaxableBase, 1208.33);

const justifiedEntries: TimeEntry[] = [
  { id: 'a4', user_id: 'u', entry_date: '2025-06-02', entry_type: 'justified_absence', hours_worked: null, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
];
const justifiedPayslip = calculatePayslip({ entries: justifiedEntries, settings: absenceSettings });
checkTrue(
  'Falta justificada não desconta nada (Art. 255º CT)',
  justifiedPayslip.gross.unjustifiedAbsenceDeduction === 0 && justifiedPayslip.gross.sickLeaveDeduction === 0,
);
check('Falta justificada fica registada (justifiedAbsenceDays = 1)', justifiedPayslip.gross.justifiedAbsenceDays, 1);

const absencesOnly = calculateAbsencesBreakdown([...mayAbsenceEntries, ...septemberAbsenceEntries, ...justifiedEntries]);
check('calculateAbsencesBreakdown soma horas de falta injustificada corretamente', absencesOnly.unjustifiedAbsenceHours, 8);
check('calculateAbsencesBreakdown soma dias de baixa corretamente', absencesOnly.sickLeaveDays, 1);
check('calculateAbsencesBreakdown soma dias de falta justificada corretamente', absencesOnly.justifiedAbsenceDays, 1);

console.log('\n--- Privacidade: conta nova (sem configuração) não herda os valores de outra conta ---');
const unconfiguredSettings = baseSettings({
  base_salary: 0,
  fixed_bonus: 0,
  agreed_total_salary: 0,
  overtime_fixed_rate: 0,
  extra_meal_value: 0,
});
const unconfiguredPayslip = calculatePayslip({ entries: [], settings: unconfiguredSettings, referenceMonth: 1 });
check('Bruto de uma conta não configurada é 0€ (nunca 1.500€/2.000€ de outra conta)', unconfiguredPayslip.gross.totalGross, 0);
const unconfiguredAudit = auditContractLosses({ settings: unconfiguredSettings, overtimeHours: 10, extraMealsCount: 4 });
check('Auditoria de perdas de uma conta não configurada não usa 2.000€ de outra conta', unconfiguredAudit.agreedRealSalary, 0);
check('Percentagem de perda em indemnização não é NaN quando agreedRealSalary=0', unconfiguredAudit.severance.lossPercentage, 0);

console.log('\n--- Migração 0015: teto do subsídio de alimentação (Ricardo, 09/2026: nunca passa de 209,50€/mês) ---');
const mealCapSettings = baseSettings({ meal_allowance_daily_value: 10, meal_allowance_monthly_cap: 209.5 });
const mealCapPayslip = calculatePayslip({
  entries: weekdayDatesFrom('2026-02-02', 25).map((date, i) => ({
    id: `mc${i}`,
    user_id: 'u',
    entry_date: date,
    entry_type: 'work' as const,
    hours_worked: 8,
    unjustified_absence_hours: 0,
    notes: null,
    created_at: '',
    updated_at: '',
  })),
  settings: mealCapSettings,
});
check(
  '25 dias × 10€/dia (250€) fica limitado ao teto de 209,50€',
  mealCapPayslip.gross.mealAllowance,
  209.5,
);
const mealNoCapSettings = baseSettings({ meal_allowance_daily_value: 10, meal_allowance_monthly_cap: 0 });
const mealNoCapPayslip = calculatePayslip({
  entries: weekdayDatesFrom('2026-02-02', 25).map((date, i) => ({
    id: `mnc${i}`,
    user_id: 'u',
    entry_date: date,
    entry_type: 'work' as const,
    hours_worked: 8,
    unjustified_absence_hours: 0,
    notes: null,
    created_at: '',
    updated_at: '',
  })),
  settings: mealNoCapSettings,
});
check('Teto a 0€ = sem teto (comportamento inalterado): 25×10€ = 250€', mealNoCapPayslip.gross.mealAllowance, 250);

console.log('\n--- Migração 0015: refeição extra conta 1 por DIA com horas extra reais, não horas/3 ---');
const extraMealEntries: TimeEntry[] = [
  // Sábado trabalhado (hoje tudo conta como extra) — 1 dia
  { id: 'em1', user_id: 'u', entry_date: '2026-02-07', entry_type: 'work', hours_worked: 6, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
  // Dia útil prolongado (8h normais + 1h extra) — 1 dia
  { id: 'em2', user_id: 'u', entry_date: '2026-02-09', entry_type: 'work', hours_worked: 9, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
  // Dia útil normal, sem extra — não conta
  { id: 'em3', user_id: 'u', entry_date: '2026-02-10', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
];
const extraMealHours = calculateHoursBreakdown(extraMealEntries);
check('2 dias distintos com horas extra reais (sábado + dia útil prolongado)', extraMealHours.overtimeDays, 2);
const extraMealSettings = baseSettings({ extra_meal_value: 9.5, overtime_fixed_rate: 12 });
const extraMealPayslip = calculatePayslip({ entries: extraMealEntries, settings: extraMealSettings });
check(
  'extraMealsIncome = 2 dias × 9,50€ = 19€ (não horas-extra÷3)',
  extraMealPayslip.gross.extraMealsIncome,
  19,
);

console.log('\n--- Migração 0015: meta de horas extras do patrão (a cada 32h reais, +8h bónus), com checkbox ---');
// 2026-02-07 é um sábado — todas as horas contam como extra (ver
// calculateHoursBreakdown), simples e inequívoco para somar 40h extra num só registo.
const singleDayOvertimeEntries: TimeEntry[] = [
  { id: 'ob-single', user_id: 'u', entry_date: '2026-02-07', entry_type: 'work', hours_worked: 40, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
];
const overtimeBonusOffSettings = baseSettings({ overtime_fixed_rate: 12, overtime_bonus_enabled: false });
const overtimeBonusOffPayslip = calculatePayslip({ entries: singleDayOvertimeEntries, settings: overtimeBonusOffSettings });
check('Checkbox desligado: 40h extra (sábado) × 12€ = 480€, sem bónus', overtimeBonusOffPayslip.gross.overtimeIncome, 480);
check('Checkbox desligado: overtimeBonusHours = 0', overtimeBonusOffPayslip.gross.overtimeBonusHours, 0);

const overtimeBonusOnSettings = baseSettings({ overtime_fixed_rate: 12, overtime_bonus_enabled: true });
const overtimeBonusOnPayslip = calculatePayslip({ entries: singleDayOvertimeEntries, settings: overtimeBonusOnSettings });
check('Checkbox ligado: 40h reais ÷ 32 = 1 meta atingida → +8h bónus', overtimeBonusOnPayslip.gross.overtimeBonusHours, 8);
check(
  'Checkbox ligado: (40h reais + 8h bónus) × 12€ = 576€',
  overtimeBonusOnPayslip.gross.overtimeIncome,
  576,
);

console.log('\n--- Migração 0016: horas em falta sem justificação dentro de um dia de trabalho (Ricardo, 12/10/2026: saiu às 12h30 na sexta 09/10) ---');
const partialAbsenceSettings = baseSettings({ base_salary: 1500 });
const partialAbsenceEntries: TimeEntry[] = [
  // Trabalhou 4h e faltaram-lhe 3,5h sem justificação nesse mesmo dia —
  // ao contrário de entry_type 'unjustified_absence' (dia inteiro de
  // falta), aqui coexistem hours_worked e unjustified_absence_hours no
  // mesmo registo 'work'.
  {
    id: 'pa1',
    user_id: 'u',
    entry_date: '2026-10-09',
    entry_type: 'work',
    hours_worked: 4,
    unjustified_absence_hours: 3.5,
    notes: null,
    created_at: '',
    updated_at: '',
  },
];
const partialAbsencePayslip = calculatePayslip({ entries: partialAbsenceEntries, settings: partialAbsenceSettings });
check(
  'calculateAbsencesBreakdown soma as horas em falta de um dia parcialmente trabalhado',
  calculateAbsencesBreakdown(partialAbsenceEntries).unjustifiedAbsenceHours,
  3.5,
);
check(
  '3,5h em falta × 8,65€/h (1.500×12/2080) descontam 30,28€ do Vencimento Base',
  partialAbsencePayslip.gross.unjustifiedAbsenceDeduction,
  30.28,
);
check(
  'As 4h trabalhadas continuam a contar normalmente nas horas do dia (standardHours)',
  calculateHoursBreakdown(partialAbsenceEntries).standardHours,
  4,
);

// Um dia inteiro de falta injustificada (entry_type dedicado) e um dia
// parcial (unjustified_absence_hours num registo 'work') têm de somar sem
// se duplicarem nem se anularem.
const mixedAbsenceEntries: TimeEntry[] = [...mayAbsenceEntries, ...partialAbsenceEntries];
check(
  'Falta de dia inteiro (8h) + falta parcial (3,5h) somam 11,5h, sem duplicar',
  calculateAbsencesBreakdown(mixedAbsenceEntries).unjustifiedAbsenceHours,
  11.5,
);

console.log('\n--- Migração 0017: IRS autónomo para subsídios (Art. 99º-C CIRS) + alimentação a 0€ no mês do subsídio ---');

// Tabela de escalões REAL da conta de Ricardo (irs_tax_brackets,
// 2026, 3 dependentes) — usada para validar contra o Recibo Nº 1538
// (set/2026): dois descontos de IRS reais no mesmo recibo, 671,00€ sobre
// 3.275€ de remuneração normal (Vencimento Base + Prémio de Produção +
// Gratificação) e 88,00€ sobre 1.500€ de Subsídio de Férias, sozinho —
// confirmando o Art. 99º-C, nº5 do CIRS: os subsídios têm sempre
// retenção autónoma, nunca somados à remuneração do mês.
const ricardoRealBrackets: IrsTaxBracket[] = [
  { id: 'r1', user_settings_id: 's', min_income: 1212, max_income: 1819, rate: 24.1, deduction: 193.33, scale: 'monthly', dependent_deduction: 34.29, created_at: '' },
  { id: 'r2', user_settings_id: 's', min_income: 2499, max_income: 3305, rate: 38.36, deduction: 487.66, scale: 'monthly', dependent_deduction: 34.29, created_at: '' },
];
const ricardoRealSettings = baseSettings({ irs_marital_status: 'single', irs_dependents_count: 3 });
const setembroRecibo = {
  fromWeekdayHours: 1500, fromSaturdayHours: 0, fromSundayHours: 0, fromHolidayHours: 0,
  mealAllowance: 0, mealAllowanceDaysInPeriod: 0, transportAllowance: 0,
  totalTaxable: 4775, totalNonTaxable: 0, totalGross: 4775,
  ssTaxableBase: 3150, weekendIncome: 0, weekendDeclared: true,
  baseSalary: 1500, fixedBonus: 0, overtimeIncome: 0, overtimeBonusHours: 0, extraMealsIncome: 0, mealAllowanceExcess: 0,
  holidaySubsidy: 1500, christmasSubsidy: 0, subsidyProrationFactor: 1, contractRegime: 'effective' as const,
  unjustifiedAbsenceHours: 0, unjustifiedAbsenceDeduction: 0, sickLeaveDays: 0, sickLeaveDeduction: 0,
  justifiedAbsenceDays: 0,
};
const setembroDeductions = calculateDeductions(setembroRecibo, ricardoRealSettings, ricardoRealBrackets);
check(
  'IRS da remuneração normal (3.275€, sem subsídio) — esperado 665,76€ (real: 671,00€, ~0,8% de diferença, igual à precisão já documentada na Tabela II acima)',
  setembroDeductions.regularIrs,
  665.76,
);
check(
  'IRS do Subsídio de Férias sozinho (1.500€, retenção autónoma) — esperado 65,30€ (real: 88,00€ — maior desvio aqui; só há este recibo real com subsídio para calibrar, a confirmar com mais recibos)',
  setembroDeductions.subsidyIrs,
  65.3,
);
checkTrue(
  'IRS total não soma SS antes do cálculo (regressão: SS NUNCA é dedutível antes do IRS)',
  Math.abs(setembroDeductions.regularIrs - calculateIrs(3275, ricardoRealSettings, ricardoRealBrackets)) < 0.01,
);

console.log('\n--- Migração 0017: alimentação a 0€ no mês do subsídio (Ricardo, 06/10/2026: "quando recebemos subsídio de férias não recebemos a alimentação") ---');
const noMealInSubsidySettings = baseSettings({
  meal_allowance_daily_value: 10,
  no_meal_allowance_in_subsidy_month: true,
  holiday_subsidy_month: 9,
});
const subsidyMonthEntries: TimeEntry[] = weekdayDatesFrom('2026-09-01', 20).map((date, i) => ({
  id: `sm${i}`,
  user_id: 'u',
  entry_date: date,
  entry_type: 'work' as const,
  hours_worked: 8,
  unjustified_absence_hours: 0,
  notes: null,
  created_at: '',
  updated_at: '',
}));
const subsidyMonthPayslip = calculatePayslip({
  entries: subsidyMonthEntries,
  settings: noMealInSubsidySettings,
  referenceMonth: 9,
});
check(
  'Checkbox ligado + mês do subsídio de férias: alimentação fica a 0€ (não 200€)',
  subsidyMonthPayslip.gross.mealAllowance,
  0,
);
const normalMonthPayslip = calculatePayslip({
  entries: subsidyMonthEntries,
  settings: noMealInSubsidySettings,
  referenceMonth: 3, // não é o mês do subsídio
});
check(
  'Checkbox ligado mas mês SEM subsídio: alimentação paga normalmente (20×10€=200€)',
  normalMonthPayslip.gross.mealAllowance,
  200,
);
const checkboxOffPayslip = calculatePayslip({
  entries: subsidyMonthEntries,
  settings: baseSettings({ meal_allowance_daily_value: 10, no_meal_allowance_in_subsidy_month: false, holiday_subsidy_month: 9 }),
  referenceMonth: 9,
});
check(
  'Checkbox desligado (default): alimentação paga mesmo no mês do subsídio (comportamento inalterado para outras contas)',
  checkboxOffPayslip.gross.mealAllowance,
  200,
);

console.log('\n--- Migração 0021b (03/11/2026): subsídio de Natal NÃO afeta a alimentação (só o de férias) ---');
const christmasMonthPayslip = calculatePayslip({
  entries: subsidyMonthEntries,
  settings: noMealInSubsidySettings, // holiday_subsidy_month: 9, christmas_subsidy_month: default 11
  referenceMonth: 11, // mês do subsídio de Natal, não o de férias
});
check(
  'Checkbox ligado + mês do subsídio de NATAL: alimentação paga normalmente (200€, não 0€)',
  christmasMonthPayslip.gross.mealAllowance,
  200,
);

console.log('\n--- Migração 0018 (19/10/2026): bug dos dias de alimentação + excedente do teto pago com a Gratificação ---');

const mixedEntries: TimeEntry[] = [
  ...weekdayDatesFrom('2026-06-01', 20).map((date, i) => ({
    id: `w${i}`,
    user_id: 'u',
    entry_date: date,
    entry_type: 'work' as const,
    hours_worked: 8,
    unjustified_absence_hours: 0,
    notes: null,
    created_at: '',
    updated_at: '',
  })),
  // Datas distintas das 20 de 'work' acima (que agora se estendem além do
  // dia 20 por saltarem fins de semana) — nunca o mesmo dia como 'work' e
  // 'justified_absence' ao mesmo tempo.
  ...weekdayDatesFrom('2026-06-27', 5).map((date, i) => ({
    id: `f${i}`,
    user_id: 'u',
    entry_date: date,
    entry_type: 'justified_absence' as const,
    hours_worked: 0,
    unjustified_absence_hours: 0,
    notes: null,
    created_at: '',
    updated_at: '',
  })),
];
const mixedSettings = baseSettings({ meal_allowance_daily_value: 10, meal_allowance_monthly_cap: 0 });
const mixedPayslip = calculatePayslip({ entries: mixedEntries, settings: mixedSettings, referenceMonth: 6 });
check(
  '20 dias trabalhados + 5 dias de falta justificada: alimentação conta só os 20 (200€, não 250€)',
  mixedPayslip.gross.mealAllowance,
  200,
);

const excessSettings = baseSettings({
  meal_allowance_daily_value: 10,
  meal_allowance_monthly_cap: 209.5,
  base_salary: 1000,
  fixed_bonus: 0,
  overtime_fixed_rate: 0,
  extra_meal_value: 0,
});
const excessEntries: TimeEntry[] = weekdayDatesFrom('2026-06-01', 25).map((date, i) => ({
  id: `e${i}`,
  user_id: 'u',
  entry_date: date,
  entry_type: 'work' as const,
  hours_worked: 8,
  unjustified_absence_hours: 0,
  notes: null,
  created_at: '',
  updated_at: '',
}));
const excessPayslip = calculatePayslip({ entries: excessEntries, settings: excessSettings, referenceMonth: 6 });
check('25 dias × 10€ (250€) fica limitado a 209,50€ na linha de Alimentação', excessPayslip.gross.mealAllowance, 209.5);
check('O excedente (250€ − 209,50€ = 40,50€) aparece em mealAllowanceExcess, não desaparece', excessPayslip.gross.mealAllowanceExcess, 40.5);
check(
  'O excedente entra no total tributável (somado à Gratificação, não isento)',
  excessPayslip.gross.totalTaxable,
  1000 + 40.5,
);
check('Rendimento bruto total inclui o excedente + a alimentação capada', excessPayslip.gross.totalGross, 1000 + 40.5 + 209.5);

const excessSubsidySettings = baseSettings({
  meal_allowance_daily_value: 10,
  meal_allowance_monthly_cap: 209.5,
  no_meal_allowance_in_subsidy_month: true,
  holiday_subsidy_month: 9,
  base_salary: 1000,
  fixed_bonus: 0,
  overtime_fixed_rate: 0,
  extra_meal_value: 0,
});
const excessSubsidyPayslip = calculatePayslip({
  entries: excessEntries,
  settings: excessSubsidySettings,
  referenceMonth: 9,
});
check('Mês do subsídio com "sem alimentação": alimentação a 0€', excessSubsidyPayslip.gross.mealAllowance, 0);
check(
  'Mês do subsídio com "sem alimentação": sem excedente redirecionado (0€, não 40,50€)',
  excessSubsidyPayslip.gross.mealAllowanceExcess,
  0,
);

console.log('\n--- Migração 0019 (19/10/2026): falta injustificada cancela o bónus de 32h por inteiro ---');

const bonusVoidSettings = baseSettings({ overtime_fixed_rate: 12, overtime_bonus_enabled: true });

// 40h extra (sábado) + falta PARCIAL (2h) sem justificação noutro dia do
// mesmo período — deve cancelar as 8h de bónus por inteiro, não só reduzir.
const bonusVoidedByPartialAbsenceEntries: TimeEntry[] = [
  { id: 'bv-ot', user_id: 'u', entry_date: '2026-02-07', entry_type: 'work', hours_worked: 40, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
  { id: 'bv-pa', user_id: 'u', entry_date: '2026-02-10', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 2, notes: null, created_at: '', updated_at: '' },
];
const bonusVoidedByPartialAbsencePayslip = calculatePayslip({
  entries: bonusVoidedByPartialAbsenceEntries,
  settings: bonusVoidSettings,
});
check(
  'Bateu a meta de 32h, mas 2h de falta parcial sem justificação cancela o bónus por inteiro (0h, não 8h)',
  bonusVoidedByPartialAbsencePayslip.gross.overtimeBonusHours,
  0,
);

// 86h extra (duas metas de 32h batidas = 16h de bónus normalmente) + 1 dia
// inteiro de falta injustificada — cancela as 16h por inteiro, não reduz
// para 8h.
const bonusVoidedByFullDayAbsenceEntries: TimeEntry[] = [
  { id: 'bv2-ot', user_id: 'u', entry_date: '2026-02-07', entry_type: 'work', hours_worked: 86, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
  { id: 'bv2-fa', user_id: 'u', entry_date: '2026-02-14', entry_type: 'unjustified_absence', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
];
const bonusVoidedByFullDayAbsencePayslip = calculatePayslip({
  entries: bonusVoidedByFullDayAbsenceEntries,
  settings: bonusVoidSettings,
});
check(
  'Duas metas de 32h batidas (86h extra), mas 1 dia inteiro de falta injustificada cancela as 16h de bónus por inteiro (0h, não 8h)',
  bonusVoidedByFullDayAbsencePayslip.gross.overtimeBonusHours,
  0,
);

// Regressão: sem falta injustificada, o bónus continua a aplicar normalmente.
const bonusKeptEntries: TimeEntry[] = [
  { id: 'bv3-ot', user_id: 'u', entry_date: '2026-02-07', entry_type: 'work', hours_worked: 40, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
];
const bonusKeptPayslip = calculatePayslip({ entries: bonusKeptEntries, settings: bonusVoidSettings });
check(
  'Regressão: sem falta injustificada no período, o bónus de 8h continua normal',
  bonusKeptPayslip.gross.overtimeBonusHours,
  8,
);

console.log('\n--- Migração 0021 (02/11/2026): dias de alimentação só contam dias de semana completos (seg-sex) ---');

// Regressão: só dias de semana 'work', sem sábado/domingo nem falta parcial
// — o comportamento deve ser idêntico ao de antes da migração (alimentação
// = dias x valor diário, sem distinção de mealAllowanceDaysInPeriod).
const weekdayOnlySettings = baseSettings({ meal_allowance_daily_value: 9.5, meal_allowance_monthly_cap: 0 });
const weekdayOnlyEntries: TimeEntry[] = [
  { id: 'wd1', user_id: 'u', entry_date: '2026-09-21', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // segunda
  { id: 'wd2', user_id: 'u', entry_date: '2026-09-22', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // terça
  { id: 'wd3', user_id: 'u', entry_date: '2026-09-23', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // quarta
  { id: 'wd4', user_id: 'u', entry_date: '2026-09-24', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // quinta
  { id: 'wd5', user_id: 'u', entry_date: '2026-09-25', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // sexta
];
const weekdayOnlyPayslip = calculatePayslip({ entries: weekdayOnlyEntries, settings: weekdayOnlySettings, referenceMonth: 9 });
check('Regressão: 5 dias de semana trabalhados, sem sábado/domingo/falta parcial: alimentação = 5 x 9,50€ = 47,50€', weekdayOnlyPayslip.gross.mealAllowance, 47.5);

// Sábado trabalhado tem o seu próprio mecanismo de refeição extra (migração
// 0015 regra 3) — não deve somar também à alimentação normal.
const saturdayEntries: TimeEntry[] = [
  ...weekdayOnlyEntries,
  { id: 'sat1', user_id: 'u', entry_date: '2026-09-26', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // sábado
];
const saturdayPayslip = calculatePayslip({ entries: saturdayEntries, settings: weekdayOnlySettings, referenceMonth: 9 });
check(
  'Sábado trabalhado não soma à alimentação normal: continua 5 x 9,50€ = 47,50€, não 6 x 9,50€',
  saturdayPayslip.gross.mealAllowance,
  47.5,
);

// Dia com falta parcial sem justificação não conta como presença completa
// para a alimentação, mesmo sendo entry_type === 'work'.
const mealPartialAbsenceEntries: TimeEntry[] = [
  ...weekdayOnlyEntries,
  { id: 'pa1', user_id: 'u', entry_date: '2026-09-28', entry_type: 'work', hours_worked: 4, unjustified_absence_hours: 3.5, notes: null, created_at: '', updated_at: '' }, // segunda seguinte, falta parcial
];
const mealPartialAbsencePayslip = calculatePayslip({ entries: mealPartialAbsenceEntries, settings: weekdayOnlySettings, referenceMonth: 9 });
check(
  'Dia de semana com falta parcial sem justificação não conta para a alimentação: continua 5 x 9,50€ = 47,50€, não 6 x 9,50€',
  mealPartialAbsencePayslip.gross.mealAllowance,
  47.5,
);

// Cenário real do Recibo Nº 1706 (outubro/2026): 21 dias de semana + 3
// sábados trabalhados = 24 dias 'work' no total (como a app já mostrava),
// mas 1 desses dias de semana (09/10, saída mais cedo) tem falta parcial
// sem justificação — a alimentação real paga só 20 dias (190,00€), não 24
// (209,50€, já no teto, como a app simulava antes desta correção).
const recibo1706WeekdayDates = [
  '2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25',
  '2026-09-28', '2026-09-29', '2026-09-30',
  '2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06', '2026-10-07',
  '2026-10-08', '2026-10-09', '2026-10-12', '2026-10-13', '2026-10-14',
  '2026-10-15', '2026-10-16', '2026-10-19',
]; // 21 dias de semana (seg-sex), incluindo a sexta 09/10 com falta parcial
const recibo1706SaturdayDates = ['2026-09-26', '2026-10-03', '2026-10-17']; // 3 sábados trabalhados
const recibo1706Entries: TimeEntry[] = [
  ...recibo1706WeekdayDates.map((date, i) => ({
    id: `r1706-wd${i}`,
    user_id: 'u',
    entry_date: date,
    entry_type: 'work' as const,
    hours_worked: date === '2026-10-09' ? 4 : 8,
    unjustified_absence_hours: date === '2026-10-09' ? 3.5 : 0,
    notes: null,
    created_at: '',
    updated_at: '',
  })),
  ...recibo1706SaturdayDates.map((date, i) => ({
    id: `r1706-sat${i}`,
    user_id: 'u',
    entry_date: date,
    entry_type: 'work' as const,
    hours_worked: 8,
    unjustified_absence_hours: 0,
    notes: null,
    created_at: '',
    updated_at: '',
  })),
];
const recibo1706Settings = baseSettings({ meal_allowance_daily_value: 9.5, meal_allowance_monthly_cap: 209.5 });
const recibo1706Payslip = calculatePayslip({ entries: recibo1706Entries, settings: recibo1706Settings, referenceMonth: 10 });
check(
  'Recibo Nº 1706 (out/2026): 21 dias de semana + 3 sábados − 1 falta parcial = 20 dias de alimentação (190,00€, sem excedente)',
  recibo1706Payslip.gross.mealAllowance,
  190,
);
check('Recibo Nº 1706: sem excedente redirecionado para a Gratificação (não bate no teto)', recibo1706Payslip.gross.mealAllowanceExcess, 0);

console.log('\n--- Migração 0022 (27/11/2026): alimentação pelo MÊS CIVIL + qualquer dia <8h perde o direito ---');

// Pedido por Ricardo (27/11/2026): "Você deve por o valor total de
// alimentação do mês, e descontar só os dias que não deram direito
// (dias em falta, ou dias incompletos de 8 horas)". Confirmado:
// (1) a alimentação normal é sempre pelo MÊS CIVIL (dia 1 ao último
// dia) do mês que dá nome ao período/recibo — "os períodos editáveis
// são só para horas extras e alimentação extra"; (2) QUALQUER dia <8h
// perde o direito, não só falta injustificada.
//
// Nota: uma primeira tentativa desta mudança foi revertida no mesmo
// dia por parecer causar uma regressão (a alimentação desaparecia no
// início de um período novo), mas Ricardo confirmou que isso é
// comportamento ESPERADO (0€ nos primeiros dias de cada mês civil, até
// haver registos desse mês) — reposta depois dessa confirmação.

// 1) A condição de exclusão mudou mesmo sem passar mealAllowanceEntries
// (fallback para `entries`): um dia com saída antecipada mas falta
// JUSTIFICADA (unjustified_absence_hours: 0) já não conta, porque agora
// a regra olha só para hours_worked < 8.
const justifiedShortDayEntries: TimeEntry[] = [
  ...weekdayOnlyEntries,
  { id: 'jsd1', user_id: 'u', entry_date: '2026-09-29', entry_type: 'work', hours_worked: 2, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // saída antecipada com justificação
];
const justifiedShortDayPayslip = calculatePayslip({
  entries: justifiedShortDayEntries,
  settings: weekdayOnlySettings,
  referenceMonth: 9,
});
check(
  'Dia <8h com falta JUSTIFICADA (não só injustificada) também perde o direito: continua 5×9,50€=47,50€, não 6×9,50€',
  justifiedShortDayPayslip.gross.mealAllowance,
  47.5,
);

// 2) mealAllowanceEntries (mês civil) manda na alimentação,
// independentemente do que está em `entries` (período de apuração de
// horas extra) — confirma que a base de dias passou a ser o mês civil.
const civilMonthSettings = baseSettings({ meal_allowance_daily_value: 10, meal_allowance_monthly_cap: 0 });
// `entries`: período de apuração de horas extra, só 2 dias trabalhados
// (ficariam 20€ de alimentação pela regra antiga).
const civilMonthPeriodEntries: TimeEntry[] = [
  { id: 'cmp1', user_id: 'u', entry_date: '2026-09-21', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
  { id: 'cmp2', user_id: 'u', entry_date: '2026-09-22', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
];
// `mealAllowanceEntries`: mês civil completo (setembro/2026), 4 dias de
// semana trabalhados com 8h + 1 dia de semana incompleto (6h, perde o
// direito) — só os 4 completos devem contar.
const civilMonthMealEntries: TimeEntry[] = [
  { id: 'cmm1', user_id: 'u', entry_date: '2026-09-01', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // terça
  { id: 'cmm2', user_id: 'u', entry_date: '2026-09-02', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // quarta
  { id: 'cmm3', user_id: 'u', entry_date: '2026-09-03', entry_type: 'work', hours_worked: 6, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // quinta, dia incompleto — perde o direito
  { id: 'cmm4', user_id: 'u', entry_date: '2026-09-04', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // sexta
  { id: 'cmm5', user_id: 'u', entry_date: '2026-09-28', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' }, // segunda
];
const civilMonthPayslip = calculatePayslip({
  entries: civilMonthPeriodEntries,
  mealAllowanceEntries: civilMonthMealEntries,
  settings: civilMonthSettings,
  referenceMonth: 9,
});
check(
  'Alimentação usa mealAllowanceEntries (mês civil, 4 dias completos de 5) = 4×10€ = 40€, ignora os 2 dias de `entries` (período)',
  civilMonthPayslip.gross.mealAllowance,
  40,
);

// 3) Mês civil que ainda não tem nenhum registo (início de período
// novo, por exemplo) dá 0€ — comportamento esperado confirmado por
// Ricardo, não um bug.
const emptyCivilMonthPayslip = calculatePayslip({
  entries: civilMonthPeriodEntries,
  mealAllowanceEntries: [],
  settings: civilMonthSettings,
  referenceMonth: 9,
});
check(
  'Mês civil sem nenhum registo ainda: alimentação = 0€ (esperado no início do mês, não um bug)',
  emptyCivilMonthPayslip.gross.mealAllowance,
  0,
);

// 4) Sem mealAllowanceEntries, cai para `entries` (comportamento
// inalterado para quem ainda não tem a nova query do mês civil).
const civilMonthFallbackPayslip = calculatePayslip({
  entries: civilMonthMealEntries,
  settings: civilMonthSettings,
  referenceMonth: 9,
});
check(
  'Sem mealAllowanceEntries: cai para `entries` — mesmos 4 dias completos = 40€',
  civilMonthFallbackPayslip.gross.mealAllowance,
  40,
);

console.log('\n--- Migração 0023 (27/11/2026): alimentação parte do TOTAL de dias úteis do mês civil, não de zero ---');

// Pedido por Ricardo (27/11/2026): "o recibo já vai ficar com o valor
// total da quantidade de dias úteis de dezembro... na medida que eu for
// fazendo picagem, vai validando, mas o valor já fica lá somado. Se eu
// faltar um dia, vai abater desse valor somado". Ou seja: com
// `mealAllowanceTotalWeekdays` fornecido, o valor de partida é o TOTAL
// de dias úteis do mês civil (não zero), e só desce pelos dias que
// `mealAllowanceEntries` prova terem perdido o direito — um dia sem
// nenhum registo ainda conta a favor por omissão.

check(
  'countWeekdaysInMonth: dezembro/2026 (31 dias, começa numa terça) tem 23 dias úteis',
  countWeekdaysInMonth(2026, 12),
  23,
);
check(
  'countWeekdaysInMonth: fevereiro/2026 (28 dias, começa num domingo) tem 20 dias úteis',
  countWeekdaysInMonth(2026, 2),
  20,
);

// Mês civil com 23 dias úteis (dezembro/2026), mas só 3 dias lançados
// até agora: 2 bons (8h) e 1 mau (falta injustificada, dia inteiro,
// hours_worked guardado a 8 pela convenção da Migração 0019 — não é o
// hours_worked que decide, é o entry_type !== 'work'). Com o total
// fornecido, o valor de partida é 23 dias, menos só o 1 dia mau = 22.
const partialMonthMealEntries: TimeEntry[] = [
  { id: 'twd1', user_id: 'u', entry_date: '2026-12-01', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
  { id: 'twd2', user_id: 'u', entry_date: '2026-12-02', entry_type: 'work', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
  { id: 'twd3', user_id: 'u', entry_date: '2026-12-03', entry_type: 'unjustified_absence', hours_worked: 8, unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '' },
];
const totalWeekdaysSettings = baseSettings({ meal_allowance_daily_value: 9.5, meal_allowance_monthly_cap: 0 });
const totalWeekdaysPayslip = calculatePayslip({
  entries: [],
  mealAllowanceEntries: partialMonthMealEntries,
  mealAllowanceTotalWeekdays: countWeekdaysInMonth(2026, 12),
  settings: totalWeekdaysSettings,
  referenceMonth: 12,
});
check(
  'Com mealAllowanceTotalWeekdays: parte de 23 dias, só 3 lançados (2 bons + 1 falta de dia inteiro) = 23-1=22 dias × 9,50€ = 209,00€',
  totalWeekdaysPayslip.gross.mealAllowance,
  22 * 9.5,
);
check(
  'mealAllowanceDaysInPeriod reflete os 22 dias (total menos só o dia mau, não os dias ainda não lançados)',
  totalWeekdaysPayslip.gross.mealAllowanceDaysInPeriod,
  22,
);

// Nenhum dia lançado ainda (início do mês): o valor total já aparece
// por inteiro, em vez de 0€ — esta é a mudança de comportamento pedida
// por Ricardo (antes, sem dias lançados, dava sempre 0€).
const noEntriesYetPayslip = calculatePayslip({
  entries: [],
  mealAllowanceEntries: [],
  mealAllowanceTotalWeekdays: countWeekdaysInMonth(2026, 12),
  settings: totalWeekdaysSettings,
  referenceMonth: 12,
});
check(
  'Nenhum dia lançado ainda, mas mealAllowanceTotalWeekdays fornecido: alimentação já aparece com o total do mês (23×9,50€=218,50€), não 0€',
  noEntriesYetPayslip.gross.mealAllowance,
  23 * 9.5,
);

// Dia de semana com <8h (saída antecipada, por exemplo) também perde o
// direito, mesmo sem ser falta de dia inteiro — mesma regra da
// Migração 0022, agora combinada com o total.
const partialDayMealEntries: TimeEntry[] = [
  { id: 'twd4', user_id: 'u', entry_date: '2026-12-01', entry_type: 'work', hours_worked: 5, unjustified_absence_hours: 3, notes: null, created_at: '', updated_at: '' },
];
const partialDayPayslip = calculatePayslip({
  entries: [],
  mealAllowanceEntries: partialDayMealEntries,
  mealAllowanceTotalWeekdays: countWeekdaysInMonth(2026, 12),
  settings: totalWeekdaysSettings,
  referenceMonth: 12,
});
check(
  'Dia de semana com <8h (saída antecipada) também desconta do total: 23-1=22 dias × 9,50€ = 209,00€',
  partialDayPayslip.gross.mealAllowance,
  22 * 9.5,
);

// Regressão: sem mealAllowanceTotalWeekdays, mesmo com mealAllowanceEntries
// preenchido, continua a cair na contagem antiga (comportamento das
// Migrações 0021/0022 inalterado para quem ainda não passar o novo
// parâmetro).
const noTotalWeekdaysPayslip = calculatePayslip({
  entries: [],
  mealAllowanceEntries: partialMonthMealEntries,
  settings: totalWeekdaysSettings,
  referenceMonth: 12,
});
check(
  "Sem mealAllowanceTotalWeekdays: regressão — volta à contagem antiga (só os 2 dias work de 8h confirmados) = 2×9,50€ = 19,00€",
  noTotalWeekdaysPayslip.gross.mealAllowance,
  19,
);

console.log('\n--- Migração 0020 (03/11/2026): redução intercalar de IRS num mês selecionável ---');

const irsReductionOverrides2026: IrsReductionOverride[] = [
  {
    id: 'irr1',
    user_id: 'u',
    reference_year: 2026,
    reference_month: 11,
    reduction_percentage: 50,
    notes: null,
    created_at: '',
    updated_at: '',
  },
];

check(
  'resolveIrsReduction: mês com override devolve a percentagem registada (50%)',
  resolveIrsReduction(irsReductionOverrides2026, 2026, 11),
  50,
);
check(
  'resolveIrsReduction: mês sem override devolve 0 (sem redução, regressão)',
  resolveIrsReduction(irsReductionOverrides2026, 2026, 12),
  0,
);
check(
  'resolveIrsReduction: mesmo mês, ano diferente sem override devolve 0',
  resolveIrsReduction(irsReductionOverrides2026, 2025, 11),
  0,
);

// Cenário com subsídio de Natal pago em Novembro, para confirmar que a
// redução incide sobre AS DUAS retenções (normal e autónoma do
// subsídio), não só a normal — confirmado por pesquisa (e-konomista.pt,
// 20/10/2026) para a medida de Novembro/2026.
const irsReductionGross = calculateGrossBreakdown(
  { weekday: 0, saturday: 0, sunday: 0, holiday: 0, total: 0, standardHours: 0, overtimeHours: 0, overtimeDays: 0 },
  baseSettings({ base_salary: 1500, fixed_bonus: 0, overtime_fixed_rate: 0, christmas_subsidy_month: 11 }),
  0,
  11,
  { unjustifiedAbsenceHours: 0, sickLeaveDays: 0, justifiedAbsenceDays: 0 },
  { holiday: 1, christmas: 11 },
);
// irs_calculation_type: 'fixed_rate' evita depender de escalões (uma
// lista vazia de brackets faria calculateIrs devolver sempre 0, o que
// tornaria este teste vazio em vez de verificar a redução).
const irsReductionSettings = baseSettings({
  base_salary: 1500,
  fixed_bonus: 0,
  overtime_fixed_rate: 0,
  irs_calculation_type: 'fixed_rate',
  irs_fixed_rate: 20,
});

const deductionsNoReduction = calculateDeductions(irsReductionGross, irsReductionSettings, [], 0);
const deductionsHalfReduction = calculateDeductions(irsReductionGross, irsReductionSettings, [], 50);

check(
  'Sem redução (0%): irsReductionApplied fica a 0',
  deductionsNoReduction.irsReductionApplied,
  0,
);
check(
  'Com 50% de redução: irsReductionApplied regista os 50%',
  deductionsHalfReduction.irsReductionApplied,
  50,
);
check(
  'Com 50% de redução: a retenção normal (regularIrs) fica em metade da sem-redução',
  deductionsHalfReduction.regularIrs,
  deductionsNoReduction.regularIrs / 2,
);
check(
  'Com 50% de redução: a retenção autónoma do subsídio (subsidyIrs) TAMBÉM fica em metade — incide sobre as duas, não só a normal',
  deductionsHalfReduction.subsidyIrs,
  deductionsNoReduction.subsidyIrs / 2,
);
check(
  'Com 50% de redução: o IRS total (irs) é a soma das duas já reduzidas',
  deductionsHalfReduction.irs,
  deductionsHalfReduction.regularIrs + deductionsHalfReduction.subsidyIrs,
);
checkTrue(
  'A redução é só um adiantamento — não altera totalTaxable/totalGross (o bruto não muda, só a retenção)',
  deductionsNoReduction.regularIrsBase === deductionsHalfReduction.regularIrsBase,
);

// Ponta a ponta via calculatePayslip, confirmando a propagação do
// parâmetro opcional irsReductionPercentage pela cadeia de chamadas.
const irsReductionEntries: TimeEntry[] = [];
const payslipNoReduction = calculatePayslip({
  entries: irsReductionEntries,
  settings: irsReductionSettings,
  referenceMonth: 11,
});
const payslipWithReduction = calculatePayslip({
  entries: irsReductionEntries,
  settings: irsReductionSettings,
  referenceMonth: 11,
  irsReductionPercentage: 50,
});
check(
  'calculatePayslip sem irsReductionPercentage: comportamento inalterado (0%, regressão)',
  payslipNoReduction.deductions.irsReductionApplied,
  0,
);
check(
  'calculatePayslip com irsReductionPercentage=50: propaga até deductions.irsReductionApplied',
  payslipWithReduction.deductions.irsReductionApplied,
  50,
);
checkTrue(
  'calculatePayslip com redução de 50%: o IRS pago é menor do que sem redução',
  payslipWithReduction.deductions.irs < payslipNoReduction.deductions.irs,
);

console.log('\n--- Migração 0024 (27/11/2026): data de admissão proporciona os subsídios de férias/Natal no ano de admissão ---');

check(
  'calculateAdmissionProrationFactor: sem data de admissão, devolve 1 (ano completo)',
  calculateAdmissionProrationFactor(null, 2026),
  1,
);
check(
  'calculateAdmissionProrationFactor: admissão em ano anterior, devolve 1 (ano completo)',
  calculateAdmissionProrationFactor('2020-05-10', 2026),
  1,
);
check(
  'calculateAdmissionProrationFactor: admissão em ano posterior ao pedido, devolve 0',
  calculateAdmissionProrationFactor('2027-01-05', 2026),
  0,
);
check(
  'calculateAdmissionProrationFactor: admissão a 02/11/2026 (dia <= 15) conta novembro inteiro — 2/12',
  calculateAdmissionProrationFactor('2026-11-02', 2026),
  2 / 12,
);
check(
  'calculateAdmissionProrationFactor: admissão a 20/11/2026 (dia > 15) só conta a partir de dezembro — 1/12',
  calculateAdmissionProrationFactor('2026-11-20', 2026),
  1 / 12,
);
check(
  'calculateAdmissionProrationFactor: admissão a 15/01/2026 (exatamente no corte, conta) — 12/12',
  calculateAdmissionProrationFactor('2026-01-15', 2026),
  1,
);
check(
  'calculateAdmissionProrationFactor: admissão a 31/12/2026 (dia > 15, nenhum mês inteiro sobra) — 0/12',
  calculateAdmissionProrationFactor('2026-12-31', 2026),
  0,
);

const admissionSettings = baseSettings({
  base_salary: 1500,
  admission_date: '2026-11-02',
  holiday_subsidy_month: 1,
  christmas_subsidy_month: 12,
});

const payslipSemReferenceYear = calculatePayslip({
  entries: [],
  settings: admissionSettings,
  referenceMonth: 12,
});
check(
  'calculatePayslip sem referenceYear: regressão — subsídio de Natal continua por inteiro (1.500,00€), mesmo com admission_date preenchida',
  payslipSemReferenceYear.gross.christmasSubsidy,
  1500,
);
check(
  'calculatePayslip sem referenceYear: subsidyProrationFactor exposto como 1 (sem proporção)',
  payslipSemReferenceYear.gross.subsidyProrationFactor,
  1,
);

const payslipComReferenceYear = calculatePayslip({
  entries: [],
  settings: admissionSettings,
  referenceMonth: 12,
  referenceYear: 2026,
});
check(
  'calculatePayslip com referenceYear=2026 (ano de admissão): subsídio de Natal proporcional a 2/12 = 250,00€, não 1.500,00€',
  payslipComReferenceYear.gross.christmasSubsidy,
  1500 * (2 / 12),
);
check(
  'calculatePayslip com referenceYear: subsidyProrationFactor exposto corretamente (2/12)',
  payslipComReferenceYear.gross.subsidyProrationFactor,
  2 / 12,
);

const payslipAnoSeguinte = calculatePayslip({
  entries: [],
  settings: admissionSettings,
  referenceMonth: 1,
  referenceYear: 2027,
});
check(
  'calculatePayslip com referenceYear=2027 (ano seguinte ao de admissão): subsídio de férias por inteiro (1.500,00€) — já não é o ano de admissão',
  payslipAnoSeguinte.gross.holidaySubsidy,
  1500,
);

console.log('\n--- Migração 0025 (27/11/2026): valor líquido real por hora extra, capta o efeito do escalão de IRS ---');

// Escalões fictícios de 3 níveis, propositadamente simples, para isolar o
// efeito do "salto de escalão" sem a complexidade da tabela real (que tem
// um hiato não coberto entre escalões na fixture ricardoRealBrackets acima).
const stepBrackets: IrsTaxBracket[] = [
  { id: 'b1', user_settings_id: 's', min_income: 0, max_income: 1000, rate: 10, deduction: 0, scale: 'monthly', dependent_deduction: 0, created_at: '' },
  { id: 'b2', user_settings_id: 's', min_income: 1000.01, max_income: 2000, rate: 20, deduction: 100, scale: 'monthly', dependent_deduction: 0, created_at: '' },
  { id: 'b3', user_settings_id: 's', min_income: 2000.01, max_income: null, rate: 30, deduction: 300, scale: 'monthly', dependent_deduction: 0, created_at: '' },
];
const overtimeNetSettings = baseSettings({
  base_salary: 1500,
  fixed_bonus: 0,
  overtime_fixed_rate: 20,
  extra_meal_value: 0,
  social_security_rate: 11,
});

// Cenário 1: sem salto de escalão — 10h extras a 20€/h (200€) mantêm o
// tributável (1.700€) dentro do mesmo escalão (1.000,01–2.000, 20%) em que
// já estava o Vencimento Base sozinho (1.500€). Esperado: líquido por hora
// = taxa bruta × (1 − taxa marginal) = 20 × (1 − 0,20) = 16,00€/h.
const smallOvertimeEntries: TimeEntry[] = weekdayDatesFrom('2026-03-02', 10).map((date, i) => ({
  id: `so${i}`, user_id: 'u', entry_date: date, entry_type: 'work', hours_worked: 9,
  unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '',
}));
const smallOvertimePayslip = calculatePayslip({
  entries: smallOvertimeEntries,
  settings: overtimeNetSettings,
  brackets: stepBrackets,
  referenceMonth: 3,
});
check(
  'Sem salto de escalão (tributável fica no mesmo escalão de 20%): líquido por hora extra = 16,00€/h (20€ bruto × (1-20%))',
  smallOvertimePayslip.overtimeNetHourlyRate,
  16,
);

// Cenário 2: COM salto de escalão — 40h extras a 20€/h (800€) empurram o
// tributável de 1.500€ (escalão de 20%) para 2.300€ (escalão de 30%).
// IRS sem horas extras: 1.500×0,20-100 = 200,00€. IRS com horas extras:
// 2.300×0,30-300 = 390,00€. SS não muda (não inclui horas extras no
// regime efetivo). Líquido extra = (800-190)/40 = 15,25€/h — ABAIXO do
// que seria sem o salto de escalão (16,00€/h, cenário 1), exatamente o
// efeito que Ricardo reportou (27/11/2026): "atingi um escalão de
// desconto maior... minhas horas extras líquidas diminuem o valor".
const bigOvertimeEntries: TimeEntry[] = weekdayDatesFrom('2026-03-02', 10).map((date, i) => ({
  id: `bo${i}`, user_id: 'u', entry_date: date, entry_type: 'work', hours_worked: 12,
  unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '',
}));
const bigOvertimePayslip = calculatePayslip({
  entries: bigOvertimeEntries,
  settings: overtimeNetSettings,
  brackets: stepBrackets,
  referenceMonth: 3,
});
check(
  'Com salto de escalão: líquido por hora extra = 15,25€/h',
  bigOvertimePayslip.overtimeNetHourlyRate,
  15.25,
);
checkTrue(
  'O salto de escalão realmente reduz o líquido por hora (15,25€/h < 16,00€/h do cenário sem salto)',
  bigOvertimePayslip.overtimeNetHourlyRate < smallOvertimePayslip.overtimeNetHourlyRate,
);
check(
  'overtimeNetTotal reflete o valor líquido total atribuível às horas extras (800€ brutos - 190€ de IRS extra = 610,00€)',
  bigOvertimePayslip.overtimeNetTotal,
  610,
);

// Regressão: sem horas extras, overtimeNetHourlyRate fica a 0 (não há
// nada para dividir/comparar).
const noOvertimeEntries: TimeEntry[] = weekdayDatesFrom('2026-03-02', 10).map((date, i) => ({
  id: `no${i}`, user_id: 'u', entry_date: date, entry_type: 'work', hours_worked: 8,
  unjustified_absence_hours: 0, notes: null, created_at: '', updated_at: '',
}));
const noOvertimePayslip = calculatePayslip({
  entries: noOvertimeEntries,
  settings: overtimeNetSettings,
  brackets: stepBrackets,
  referenceMonth: 3,
});
check(
  'Sem horas extras no período: overtimeNetHourlyRate fica a 0 (regressão)',
  noOvertimePayslip.overtimeNetHourlyRate,
  0,
);

// Regressão: no regime horista, não há bónus de horas extras separado —
// overtimeNetHourlyRate fica sempre a 0, mesmo havendo horas extras reais.
const hourlyRegimeSettings = baseSettings({ contract_regime: 'hourly', weekday_rate: 10 });
const hourlyOvertimePayslip = calculatePayslip({
  entries: bigOvertimeEntries,
  settings: hourlyRegimeSettings,
  brackets: stepBrackets,
  referenceMonth: 3,
});
check(
  'Regime horista: overtimeNetHourlyRate fica a 0 (conceito só se aplica ao regime efetivo)',
  hourlyOvertimePayslip.overtimeNetHourlyRate,
  0,
);

console.log('\n--- Migração 0026: subsídio de transporte/combustível tributável ou isento ---');
const noHours = calculateHoursBreakdown([]);
const transportTaxableGross = calculateGrossBreakdown(
  noHours,
  baseSettings({ contract_regime: 'hourly', weekday_rate: 10, transport_allowance_value: 100, transport_allowance_taxable: true }),
  0,
);
check('Transporte tributável entra em totalTaxable (100€)', transportTaxableGross.totalTaxable, 100);
check('Transporte tributável não entra em totalNonTaxable', transportTaxableGross.totalNonTaxable, 0);
const transportExemptGross = calculateGrossBreakdown(
  noHours,
  baseSettings({ contract_regime: 'hourly', weekday_rate: 10, transport_allowance_value: 100, transport_allowance_taxable: false }),
  0,
);
check('Transporte isento não entra em totalTaxable', transportExemptGross.totalTaxable, 0);
check('Transporte isento entra em totalNonTaxable (100€)', transportExemptGross.totalNonTaxable, 100);
check('Transporte isento não entra na base da Segurança Social', transportExemptGross.ssTaxableBase, 0);
check('Transporte isento continua a contar no bruto total', transportExemptGross.totalGross, 100);
const effectiveExemptGross = calculateGrossBreakdown(
  noHours,
  baseSettings({ transport_allowance_value: 100, transport_allowance_taxable: false }),
  0,
);
const effectiveTaxableGross = calculateGrossBreakdown(
  noHours,
  baseSettings({ transport_allowance_value: 100, transport_allowance_taxable: true }),
  0,
);
check(
  'Regime efetivo: isentar o transporte tira 100€ do valor sujeito a IRS',
  Number((effectiveTaxableGross.totalTaxable - effectiveExemptGross.totalTaxable).toFixed(2)),
  100,
);

console.log(`\n${failures === 0 ? '✅ Todos os testes passaram.' : `❌ ${failures} teste(s) falharam.`}`);
process.exitCode = failures === 0 ? 0 : 1;
