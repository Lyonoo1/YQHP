import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { motion } from 'motion/react';
import { BottomSheetModal } from '../../BottomSheetModal';
import { useAiAdminContext } from './useAiAdmin';

export interface AiQuotaSheetProps {
  open: boolean;
  onClose: () => void;
  zIndexClass?: string;
}

export const AiQuotaSheet: React.FC<AiQuotaSheetProps> = ({
  open,
  onClose,
  zIndexClass = 'z-50',
}) => {
  const { config, configLoading, savingGov, saveGovernance } = useAiAdminContext();
  const wasOpenRef = useRef(false);
  const userEditedRef = useRef(false);

  const [dailyRequestInput, setDailyRequestInput] = useState('50');
  const [dailyTokenInput, setDailyTokenInput] = useState('0');
  const [inputPriceInput, setInputPriceInput] = useState('0.5');
  const [outputPriceInput, setOutputPriceInput] = useState('2');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      userEditedRef.current = false;
      setDailyRequestInput(String(config?.governance.dailyRequestLimitPerUser ?? 50));
      setDailyTokenInput(String(config?.governance.dailyTokenLimitPerUser ?? 0));
      setInputPriceInput(String(config?.governance.inputPricePerMillionCny ?? 0.5));
      setOutputPriceInput(String(config?.governance.outputPricePerMillionCny ?? 2.0));
      setValidationError(null);
    }
    wasOpenRef.current = open;
  }, [open, config]);

  useEffect(() => {
    if (!open || !config || userEditedRef.current) return;
    setDailyRequestInput(String(config.governance.dailyRequestLimitPerUser));
    setDailyTokenInput(String(config.governance.dailyTokenLimitPerUser));
    setInputPriceInput(String(config.governance.inputPricePerMillionCny));
    setOutputPriceInput(String(config.governance.outputPricePerMillionCny));
  }, [open, config]);

  if (!open) return null;

  const inputsDisabled = configLoading || !config || savingGov;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inputsDisabled) return;
    setValidationError(null);

    const reqRaw = dailyRequestInput.trim();
    const reqNum = reqRaw === '' ? Number.NaN : Number(reqRaw);
    if (!Number.isFinite(reqNum) || reqNum < 0 || reqNum > 10_000) {
      setValidationError('单人每日次数上限需在 0 - 10000 之间（0 表示不限）');
      return;
    }

    const tokRaw = dailyTokenInput.trim();
    const tokNum = tokRaw === '' ? Number.NaN : Number(tokRaw);
    if (!Number.isFinite(tokNum) || tokNum < 0 || tokNum > 50_000_000) {
      setValidationError('单人每日 Token 上限需在 0 - 50000000 之间（0 表示不限）');
      return;
    }

    const inRaw = inputPriceInput.trim();
    const inNum = inRaw === '' ? Number.NaN : Number(inRaw);
    if (!Number.isFinite(inNum) || inNum < 0 || inNum > 1000) {
      setValidationError('输入参考价需在 0 - 1000 元/百万Token 之间');
      return;
    }

    const outRaw = outputPriceInput.trim();
    const outNum = outRaw === '' ? Number.NaN : Number(outRaw);
    if (!Number.isFinite(outNum) || outNum < 0 || outNum > 1000) {
      setValidationError('输出参考价需在 0 - 1000 元/百万Token 之间');
      return;
    }

    const ok = await saveGovernance({
      dailyRequestLimitPerUser: Math.trunc(reqNum),
      dailyTokenLimitPerUser: Math.trunc(tokNum),
      inputPricePerMillionCny: Math.round(inNum * 1000) / 1000,
      outputPricePerMillionCny: Math.round(outNum * 1000) / 1000,
    });
    if (ok) {
      onClose();
    }
  };

  return (
    <BottomSheetModal
      ariaLabel="配额与计价设置"
      onClose={onClose}
      zIndexClass={zIndexClass}
      dismissDisabled={savingGov}
      panelClassName="w-full max-w-[480px] max-h-[90dvh] bg-[#FAFBFD] rounded-t-[24px] sm:rounded-[24px] px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div
        data-sheet-drag-zone="true"
        className="flex items-center justify-between gap-3 px-1 pb-3 shrink-0"
      >
        <div className="min-w-0">
          <h2 className="text-[17px] font-bold text-[#141518] tracking-tight">配额与计价</h2>
          <p className="text-[12px] text-[#6B7280] mt-0.5 truncate">
            控制单人每日用量上限与按量费用估算单价
          </p>
        </div>
        <button
          type="button"
          disabled={savingGov}
          onClick={onClose}
          className="shrink-0 px-3 py-1.5 rounded-full bg-[#F1F3F6] text-[13px] font-semibold text-[#141518] active:opacity-60 disabled:opacity-40 transition-opacity"
        >
          关闭
        </button>
      </div>

      {/* Form Content */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex-1 min-h-0 overflow-y-auto app-scroll sheet-scroll-layer overscroll-y-contain space-y-3.5 -mx-1 px-1 pb-2 tabular-nums"
      >
        {/* Quota Card */}
        <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-bold text-[#141518]">单人每日限额</span>
            <span className="text-[11px] text-[#6B7280]">填 0 表示不限制</span>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="ai-quota-daily-requests"
                className="flex items-center justify-between text-[12px] font-medium text-[#6B7280] mb-1.5"
              >
                <span>每日次数上限</span>
                <span className="text-[11px] text-[#9CA3AF]">0 ~ 10,000 次</span>
              </label>
              <input
                id="ai-quota-daily-requests"
                type="number"
                inputMode="numeric"
                min={0}
                max={10000}
                value={dailyRequestInput}
                onChange={(e) => {
                  userEditedRef.current = true;
                  setDailyRequestInput(e.target.value);
                  setValidationError(null);
                }}
                disabled={inputsDisabled}
                className="w-full h-10 px-3 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] text-[14px] font-bold tabular-nums text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="ai-quota-daily-tokens"
                className="flex items-center justify-between text-[12px] font-medium text-[#6B7280] mb-1.5"
              >
                <span>每日 Token 上限</span>
                <span className="text-[11px] text-[#9CA3AF]">0 ~ 50,000,000</span>
              </label>
              <input
                id="ai-quota-daily-tokens"
                type="number"
                inputMode="numeric"
                min={0}
                max={50000000}
                step={1000}
                value={dailyTokenInput}
                onChange={(e) => {
                  userEditedRef.current = true;
                  setDailyTokenInput(e.target.value);
                  setValidationError(null);
                }}
                disabled={inputsDisabled}
                className="w-full h-10 px-3 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] text-[14px] font-bold tabular-nums text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
              />
            </div>
          </div>
        </div>

        {/* Pricing Card */}
        <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-bold text-[#141518]">参考计价单价</span>
            <span className="text-[11px] text-[#6B7280]">元 / 百万 Token</span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="ai-quota-input-price"
                className="block text-[12px] font-medium text-[#6B7280] mb-1.5"
              >
                输入参考价 (¥/M)
              </label>
              <input
                id="ai-quota-input-price"
                type="number"
                inputMode="decimal"
                min={0}
                max={1000}
                step="0.001"
                value={inputPriceInput}
                onChange={(e) => {
                  userEditedRef.current = true;
                  setInputPriceInput(e.target.value);
                  setValidationError(null);
                }}
                disabled={inputsDisabled}
                className="w-full h-10 px-3 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] text-[14px] font-bold tabular-nums text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="ai-quota-output-price"
                className="block text-[12px] font-medium text-[#6B7280] mb-1.5"
              >
                输出参考价 (¥/M)
              </label>
              <input
                id="ai-quota-output-price"
                type="number"
                inputMode="decimal"
                min={0}
                max={1000}
                step="0.001"
                value={outputPriceInput}
                onChange={(e) => {
                  userEditedRef.current = true;
                  setOutputPriceInput(e.target.value);
                  setValidationError(null);
                }}
                disabled={inputsDisabled}
                className="w-full h-10 px-3 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] text-[14px] font-bold tabular-nums text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
              />
            </div>
          </div>

          <p className="text-[11.5px] leading-relaxed text-[#6B7280] pt-2 border-t border-[#E6E8EC]/70">
            用于用量统计页预估按量费用计算，保存修改后将立即重算历史汇总。
          </p>
        </div>

        {validationError && (
          <div
            role="alert"
            className="px-3.5 py-2.5 rounded-2xl bg-[#FEF2F2] border border-[#C60100]/20 text-[12.5px] font-medium text-[#C60100]"
          >
            {validationError}
          </div>
        )}

        <div className="pt-1">
          <motion.button
            type="submit"
            whileTap={{ scale: 0.98 }}
            disabled={inputsDisabled}
            className="w-full h-11 rounded-[16px] bg-[#C60100] hover:bg-[#A80100] text-white text-[14px] font-bold shadow-[0_4px_14px_rgba(198,1,0,0.22)] inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
          >
            {savingGov ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>保存中…</span>
              </>
            ) : (
              <span>保存配额与单价</span>
            )}
          </motion.button>
        </div>
      </form>
    </BottomSheetModal>
  );
};
