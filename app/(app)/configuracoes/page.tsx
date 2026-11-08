import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { Collapsible } from '@/components/ui/collapsible';
import { ProfileForm } from '@/components/settings/ProfileForm';
import { ContractSettingsForm } from '@/components/settings/ContractSettingsForm';
import { RatesForm } from '@/components/settings/RatesForm';
import { DescontosForm } from '@/components/settings/DescontosForm';
import { SubsidyOverridesForm } from '@/components/settings/SubsidyOverridesForm';
import { IrsReductionForm } from '@/components/settings/IrsReductionForm';
import { OvertimePeriodOverridesForm } from '@/components/settings/OvertimePeriodOverridesForm';
import type {
  IrsReductionOverride,
  IrsTaxBracket,
  OvertimePeriodOverride,
  Profile,
  SubsidyPaymentOverride,
  UserSettings,
} from '@/types/database.types';

export default async function ConfiguracoesPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: settings } = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', user.id)
    .single();

  if (!settings) {
    return (
      <p className="text-sm text-muted-foreground">
        Ainda não há configurações guardadas para esta conta.
      </p>
    );
  }

  const typedSettings = settings as UserSettings;

  const { data: brackets } = await supabase
    .from('irs_tax_brackets')
    .select('*')
    .eq('user_settings_id', typedSettings.id)
    .order('min_income', { ascending: true });

  const { data: subsidyOverrides } = await supabase
    .from('subsidy_payment_overrides')
    .select('*')
    .eq('user_id', user.id);

  const { data: profile } = await supabase.from('profiles').select('*').eq('id', user.id).single();

  const { data: overtimePeriodOverrides } = await supabase
    .from('overtime_period_overrides')
    .select('*')
    .eq('user_id', user.id);

  const { data: irsReductionOverrides } = await supabase
    .from('irs_reduction_overrides')
    .select('*')
    .eq('user_id', user.id);

  const isEffective = typedSettings.contract_regime === 'effective';

  return (
    <div className="flex flex-col items-center gap-8 py-8">
      <div className="text-center max-w-xl">
        <h1 className="text-2xl font-bold tracking-tight">Configurações de Remuneração e Contrato</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Gere os teus termos contratuais, perfil fiscal em Portugal, escalões de IRS e taxas de Segurança Social.
        </p>
      </div>

      {/* Cada secção fica fechada por defeito — pedido por Ricardo
          (08/11/2026): "a página de Configurações tá muito extensa" —
          para encurtar a página, sobretudo no telemóvel. Os formulários em
          si não foram tocados: o <Collapsible plain> é só uma linha de
          título/resumo por cima do cartão que cada formulário já é. */}

      {/* Nome e empresa mostrados no cabeçalho da app e no Laudo de Auditoria */}
      <Collapsible
        plain
        className="w-full max-w-xl"
        title="Perfil"
        summary={(profile as Profile | null)?.full_name?.trim() || 'Sem nome definido ainda'}
      >
        <ProfileForm userId={user.id} initialProfile={(profile as Profile) ?? null} />
      </Collapsible>

      {/* Formulário Principal: Contrato Efetivo e Perfil Fiscal */}
      <Collapsible
        plain
        className="w-full max-w-xl"
        title="Contrato e Perfil Fiscal"
        summary={isEffective ? 'Contrato Efetivo' : 'Horista'}
      >
        <ContractSettingsForm userId={user.id} initialSettings={typedSettings} />
      </Collapsible>

      {/* Se o trabalhador estiver em regime horista, mostra o formulário de tarifas horárias */}
      {!isEffective && (
        <Collapsible
          plain
          className="w-full max-w-xl"
          title="Tarifas Horárias"
          summary={`Dia útil: ${typedSettings.weekday_rate.toLocaleString('pt-PT', { style: 'currency', currency: 'EUR' })}/h`}
        >
          <RatesForm userId={user.id} initialSettings={typedSettings} />
        </Collapsible>
      )}

      {/* Quando os subsídios de férias/Natal foram pedidos/recebidos, ano a ano
          (só relevante em Contrato Efetivo) */}
      {isEffective && (
        <Collapsible
          plain
          className="w-full max-w-xl"
          title="Subsídios de Férias e Natal"
          summary={`${subsidyOverrides?.length ?? 0} registo(s) guardado(s)`}
        >
          <SubsidyOverridesForm
            userId={user.id}
            initialSettings={typedSettings}
            initialOverrides={(subsidyOverrides ?? []) as SubsidyPaymentOverride[]}
          />
        </Collapsible>
      )}

      {/* Redução intercalar de IRS num mês selecionável (ex: medida do
          governo em Novembro/2026) — vale para os dois regimes, já que
          qualquer um paga IRS. */}
      <Collapsible
        plain
        className="w-full max-w-xl"
        title="Redução Intercalar de IRS"
        summary={`${irsReductionOverrides?.length ?? 0} período(s) registado(s)`}
      >
        <IrsReductionForm
          userId={user.id}
          initialOverrides={(irsReductionOverrides ?? []) as IrsReductionOverride[]}
        />
      </Collapsible>

      {/* Histórico de períodos de apuração de horas extras com data
          inicial/final explícitas — pra quando o dia de fecho da folha
          muda de ciclo para ciclo. Vale para os dois regimes (o cálculo
          de horas extras existe tanto em Efetivo quanto em Horista). */}
      <Collapsible
        plain
        className="w-full max-w-xl"
        title="Períodos de Horas Extras"
        summary={`${overtimePeriodOverrides?.length ?? 0} período(s) com data própria`}
      >
        <OvertimePeriodOverridesForm
          userId={user.id}
          initialOverrides={(overtimePeriodOverrides ?? []) as OvertimePeriodOverride[]}
        />
      </Collapsible>

      {/* Formulário de Segurança Social e Escalões de IRS */}
      <Collapsible
        plain
        className="w-full max-w-xl"
        title="Segurança Social e Escalões de IRS"
        summary={`SS: ${typedSettings.social_security_rate || 11}% · ${brackets?.length ?? 0} escalão(ões)`}
      >
        <DescontosForm
          userId={user.id}
          initialSettings={typedSettings}
          initialBrackets={(brackets ?? []) as IrsTaxBracket[]}
        />
      </Collapsible>
    </div>
  );
}
