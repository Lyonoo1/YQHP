import React from 'react';
import { ListSection, TextFieldRow } from '../../ios';
import { useAiAdminContext } from './useAiAdmin';

export const AiQuotaPage: React.FC = () => {
  const { config, configLoading, savingGov, saveGovernance } = useAiAdminContext();

  const inputsDisabled = configLoading || !config;

  return (
    <div className="pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] tabular-nums">
      <ListSection
        header="单人每日限额"
        footer="填 0 表示不限制；修改后失焦或回车即自动保存"
      >
        <TextFieldRow
          label="每日次数上限"
          type="number"
          inputMode="numeric"
          min={0}
          max={10000}
          value={String(config?.governance.dailyRequestLimitPerUser ?? 50)}
          disabled={inputsDisabled}
          saving={savingGov}
          onCommit={async (nextValue) => {
            const trimmed = nextValue.trim();
            const n = trimmed === '' ? Number.NaN : Number(trimmed);
            if (!Number.isFinite(n) || n < 0 || n > 10_000) {
              return saveGovernance({ dailyRequestLimitPerUser: n });
            }
            const nextInt = Math.trunc(n);
            if (config && nextInt === config.governance.dailyRequestLimitPerUser) {
              return false;
            }
            return saveGovernance({ dailyRequestLimitPerUser: nextInt });
          }}
        />
        <TextFieldRow
          label="每日 Token 上限"
          type="number"
          inputMode="numeric"
          min={0}
          max={50000000}
          step={1000}
          value={String(config?.governance.dailyTokenLimitPerUser ?? 0)}
          disabled={inputsDisabled}
          saving={savingGov}
          onCommit={async (nextValue) => {
            const trimmed = nextValue.trim();
            const n = trimmed === '' ? Number.NaN : Number(trimmed);
            if (!Number.isFinite(n) || n < 0 || n > 50_000_000) {
              return saveGovernance({ dailyTokenLimitPerUser: n });
            }
            const nextInt = Math.trunc(n);
            if (config && nextInt === config.governance.dailyTokenLimitPerUser) {
              return false;
            }
            return saveGovernance({ dailyTokenLimitPerUser: nextInt });
          }}
        />
      </ListSection>

      <ListSection
        header="参考计价单价（元 / 百万 Token）"
        footer="用于用量统计页预估按量费用计算，修改后立即重算历史汇总"
      >
        <TextFieldRow
          label="输入参考价"
          type="number"
          inputMode="decimal"
          min={0}
          max={1000}
          step="0.01"
          value={String(config?.governance.inputPricePerMillionCny ?? 0.5)}
          disabled={inputsDisabled}
          saving={savingGov}
          onCommit={async (nextValue) => {
            const trimmed = nextValue.trim();
            const n = trimmed === '' ? Number.NaN : Number(trimmed);
            if (!Number.isFinite(n) || n < 0 || n > 1000) {
              return saveGovernance({ inputPricePerMillionCny: n });
            }
            const rounded = Math.round(n * 1000) / 1000;
            if (config && rounded === config.governance.inputPricePerMillionCny) {
              return false;
            }
            return saveGovernance({ inputPricePerMillionCny: rounded });
          }}
        />
        <TextFieldRow
          label="输出参考价"
          type="number"
          inputMode="decimal"
          min={0}
          max={1000}
          step="0.01"
          value={String(config?.governance.outputPricePerMillionCny ?? 2.0)}
          disabled={inputsDisabled}
          saving={savingGov}
          onCommit={async (nextValue) => {
            const trimmed = nextValue.trim();
            const n = trimmed === '' ? Number.NaN : Number(trimmed);
            if (!Number.isFinite(n) || n < 0 || n > 1000) {
              return saveGovernance({ outputPricePerMillionCny: n });
            }
            const rounded = Math.round(n * 1000) / 1000;
            if (config && rounded === config.governance.outputPricePerMillionCny) {
              return false;
            }
            return saveGovernance({ outputPricePerMillionCny: rounded });
          }}
        />
      </ListSection>
    </div>
  );
};
