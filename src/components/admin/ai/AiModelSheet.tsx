import React, { useEffect, useRef, useState } from 'react';
import { Check, Eye, EyeOff, Loader2, ShieldCheck, Wifi } from 'lucide-react';
import { motion } from 'motion/react';
import {
  BEIJING_AI_BASE_URL,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  validateAiBaseUrl,
} from '../../../shared/aiAnalytics';
import { BottomSheetModal } from '../../BottomSheetModal';
import { ConfirmSheet } from '../ui';
import { formatTimeShort, PRESET_AI_MODELS, useAiAdminContext } from './useAiAdmin';

export interface AiModelSheetProps {
  open: boolean;
  onClose: () => void;
  zIndexClass?: string;
}

const NODE_PRESETS = [
  { value: DEFAULT_AI_BASE_URL, label: '按量通用' },
  { value: BEIJING_AI_BASE_URL, label: '北京节点' },
] as const;

const MODEL_NAME_RE = /^[A-Za-z0-9._:/-]+$/;

export const AiModelSheet: React.FC<AiModelSheetProps> = ({
  open,
  onClose,
  zIndexClass = 'z-50',
}) => {
  const {
    config,
    configLoading,
    savingConfig,
    testingConn,
    updateModelConfig,
    clearApiKey,
    testConnectivity,
  } = useAiAdminContext();

  const modelInputRef = useRef<HTMLInputElement | null>(null);
  const baseUrlInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);
  const userEditedRef = useRef(false);

  const [modelInput, setModelInput] = useState(DEFAULT_AI_MODEL);
  const [baseUrlInput, setBaseUrlInput] = useState(DEFAULT_AI_BASE_URL);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [preferCustomModel, setPreferCustomModel] = useState(false);
  const [preferCustomBaseUrl, setPreferCustomBaseUrl] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      userEditedRef.current = false;
      setModelInput(config?.model ?? DEFAULT_AI_MODEL);
      setBaseUrlInput(config?.baseUrl ?? DEFAULT_AI_BASE_URL);
      setApiKeyInput('');
      setShowKey(false);
      setPreferCustomModel(false);
      setPreferCustomBaseUrl(false);
      setValidationError(null);
      setConfirmClearOpen(false);
    }
    wasOpenRef.current = open;
  }, [open, config]);

  // Sync defaults once config finishes loading while user has not edited yet
  useEffect(() => {
    if (!open || !config || userEditedRef.current) return;
    setModelInput(config.model);
    setBaseUrlInput(config.baseUrl);
  }, [open, config]);

  if (!open) return null;

  const trimmedModel = modelInput.trim();
  const trimmedBaseUrl = baseUrlInput.trim();
  const trimmedApiKey = apiKeyInput.trim();

  const isPresetModel = (PRESET_AI_MODELS as readonly string[]).includes(trimmedModel);
  const isCustomModelActive = preferCustomModel || !isPresetModel;

  const isPresetBaseUrl =
    trimmedBaseUrl === DEFAULT_AI_BASE_URL || trimmedBaseUrl === BEIJING_AI_BASE_URL;
  const isCustomBaseUrlActive = preferCustomBaseUrl || !isPresetBaseUrl;

  const savedModel = config?.model ?? DEFAULT_AI_MODEL;
  const savedBaseUrl = config?.baseUrl ?? DEFAULT_AI_BASE_URL;
  const isDirty =
    trimmedModel !== savedModel ||
    trimmedBaseUrl !== savedBaseUrl ||
    trimmedApiKey.length > 0;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingConfig || configLoading) return;
    setValidationError(null);

    if (!trimmedModel || trimmedModel.length > 80 || !MODEL_NAME_RE.test(trimmedModel)) {
      setValidationError('模型名称格式无效（仅支持字母、数字及 . _ - / :）');
      return;
    }

    const urlCheck = validateAiBaseUrl(trimmedBaseUrl);
    if (!urlCheck.ok) {
      setValidationError(urlCheck.error);
      return;
    }

    if (trimmedApiKey.length > 0) {
      if (trimmedApiKey.length < 8 || trimmedApiKey.length > 256 || /\s/.test(trimmedApiKey)) {
        setValidationError('API Key 格式无效（长度需在 8-256 字符且不能含空格）');
        return;
      }
    } else if (!config?.configured && trimmedModel === savedModel && urlCheck.url === savedBaseUrl) {
      setValidationError('请输入 API Key 后保存');
      return;
    }

    const patch: { model?: string; baseUrl?: string; apiKey?: string } = {};
    if (trimmedModel !== savedModel || !config) {
      patch.model = trimmedModel;
    }
    if (urlCheck.url !== savedBaseUrl || !config) {
      patch.baseUrl = urlCheck.url;
    }
    if (trimmedApiKey.length > 0) {
      patch.apiKey = trimmedApiKey;
    }

    if (Object.keys(patch).length === 0) {
      setValidationError('配置未发生变化');
      return;
    }

    const ok = await updateModelConfig(patch);
    if (ok) {
      userEditedRef.current = false;
      setModelInput(patch.model ?? savedModel);
      setBaseUrlInput(patch.baseUrl ?? savedBaseUrl);
      setApiKeyInput('');
      setShowKey(false);
      setPreferCustomModel(false);
      setPreferCustomBaseUrl(false);
    }
  };

  const handleConfirmClear = async () => {
    const ok = await clearApiKey();
    if (ok) {
      setConfirmClearOpen(false);
      setApiKeyInput('');
      setShowKey(false);
    }
  };

  return (
    <>
      <BottomSheetModal
        ariaLabel="模型与密钥配置"
        onClose={onClose}
        zIndexClass={zIndexClass}
        dismissDisabled={savingConfig}
        panelClassName="w-full max-w-[480px] max-h-[90dvh] bg-[#FAFBFD] rounded-t-[24px] sm:rounded-[24px] px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div
          data-sheet-drag-zone="true"
          className="flex items-center justify-between gap-3 px-1 pb-3 shrink-0"
        >
          <div className="min-w-0">
            <h2 className="text-[17px] font-bold text-[#141518] tracking-tight">
              模型与密钥
            </h2>
            <p className="text-[12px] text-[#6B7280] mt-0.5 truncate">
              配置对话模型、接入节点与服务端加密密钥
            </p>
          </div>
          <button
            type="button"
            disabled={savingConfig}
            onClick={onClose}
            className="shrink-0 px-3 py-1.5 rounded-full bg-[#F1F3F6] text-[13px] font-semibold text-[#141518] active:opacity-60 disabled:opacity-40 transition-opacity"
          >
            关闭
          </button>
        </div>

        {/* Scrollable Content */}
        <form
          onSubmit={(e) => void handleSave(e)}
          className="flex-1 min-h-0 overflow-y-auto app-scroll sheet-scroll-layer overscroll-y-contain space-y-3.5 -mx-1 px-1 pb-2 tabular-nums"
        >
          {/* Status Card */}
          <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[#6B7280]">当前配置状态</span>
              {configLoading && !config ? (
                <span className="text-[12px] font-medium text-[#6B7280]">读取中…</span>
              ) : (
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[12px] font-semibold ${
                    config?.configured
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-[#FEF2F2] text-[#C60100]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-2 h-2 rounded-full ${
                      config?.configured ? 'bg-[#10B981]' : 'bg-[#C60100]'
                    }`}
                  />
                  {config?.configured ? '已配置' : '未配置'}
                </span>
              )}
            </div>

            <div className="mt-2.5 space-y-1">
              {configLoading && !config ? (
                <div className="h-4 w-48 rounded bg-[#F1F3F6] animate-pulse" />
              ) : config?.configured ? (
                <>
                  <p className="text-[14px] font-bold text-[#141518] font-mono break-all">
                    {config.model}
                    {config.apiKeyMask ? (
                      <span className="text-[#6B7280] font-normal"> · {config.apiKeyMask}</span>
                    ) : null}
                  </p>
                  <p className="text-[11.5px] text-[#6B7280] font-mono truncate">
                    {config.baseUrl}
                  </p>
                  {config.updatedAt && (
                    <p className="text-[11px] text-[#6B7280]">
                      最近更新于 {formatTimeShort(config.updatedAt)}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[13px] text-[#6B7280]">
                  请填写下方 API Key 并保存，全站 AI 对话与每日热词生成即可启用。
                </p>
              )}
            </div>
          </div>

          {/* Model Selection Card */}
          <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-[#141518]">对话模型</span>
              <span className="text-[11px] text-[#6B7280]">支持快选或自定义</span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PRESET_AI_MODELS.map((preset) => {
                const active = !preferCustomModel && trimmedModel === preset;
                return (
                  <motion.button
                    key={preset}
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    disabled={configLoading || savingConfig}
                    onClick={() => {
                      userEditedRef.current = true;
                      setPreferCustomModel(false);
                      setModelInput(preset);
                      setValidationError(null);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[12px] font-semibold font-mono border transition-colors ${
                      active
                        ? 'bg-[#FEF2F2] text-[#C60100] border-[#C60100]/40'
                        : 'bg-[#FAFBFD] text-[#141518] border-[#E6E8EC] hover:bg-[#F1F3F6]'
                    }`}
                  >
                    {active && <Check className="w-3 h-3 shrink-0" aria-hidden="true" />}
                    <span>{preset}</span>
                    {preset === DEFAULT_AI_MODEL && (
                      <span
                        className={`text-[10px] font-sans px-1 py-0.2 rounded ${
                          active ? 'bg-[#C60100] text-white' : 'bg-[#E6E8EC] text-[#6B7280]'
                        }`}
                      >
                        推荐
                      </span>
                    )}
                  </motion.button>
                );
              })}

              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                disabled={configLoading || savingConfig}
                onClick={() => {
                  userEditedRef.current = true;
                  setPreferCustomModel(true);
                  setValidationError(null);
                  window.setTimeout(() => modelInputRef.current?.focus(), 60);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[12px] font-semibold border transition-colors ${
                  isCustomModelActive
                    ? 'bg-[#FEF2F2] text-[#C60100] border-[#C60100]/40'
                    : 'bg-[#FAFBFD] text-[#6B7280] border-[#E6E8EC] hover:bg-[#F1F3F6]'
                }`}
              >
                自定义模型…
              </motion.button>
            </div>

            <div>
              <label
                htmlFor="ai-model-name-input"
                className="block text-[12px] font-medium text-[#6B7280] mb-1.5"
              >
                模型名称
              </label>
              <input
                ref={modelInputRef}
                id="ai-model-name-input"
                type="text"
                value={modelInput}
                onChange={(e) => {
                  userEditedRef.current = true;
                  setPreferCustomModel(false);
                  setModelInput(e.target.value);
                  setValidationError(null);
                }}
                disabled={configLoading || savingConfig}
                placeholder={DEFAULT_AI_MODEL}
                maxLength={80}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="w-full h-10 px-3 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] text-[13.5px] font-mono text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
              />
            </div>
          </div>

          {/* Endpoint / Base URL Card */}
          <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-[#141518]">接口节点</span>
              <span className="text-[11px] text-[#6B7280]">仅允许 HTTPS 公网地址</span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {NODE_PRESETS.map((node) => {
                const active = !preferCustomBaseUrl && trimmedBaseUrl === node.value;
                return (
                  <motion.button
                    key={node.value}
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    disabled={configLoading || savingConfig}
                    onClick={() => {
                      userEditedRef.current = true;
                      setPreferCustomBaseUrl(false);
                      setBaseUrlInput(node.value);
                      setValidationError(null);
                    }}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-semibold border transition-colors ${
                      active
                        ? 'bg-[#FEF2F2] text-[#C60100] border-[#C60100]/40'
                        : 'bg-[#FAFBFD] text-[#141518] border-[#E6E8EC] hover:bg-[#F1F3F6]'
                    }`}
                  >
                    {active && <Check className="w-3 h-3 shrink-0" aria-hidden="true" />}
                    <span>{node.label}</span>
                  </motion.button>
                );
              })}

              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                disabled={configLoading || savingConfig}
                onClick={() => {
                  userEditedRef.current = true;
                  setPreferCustomBaseUrl(true);
                  setValidationError(null);
                  window.setTimeout(() => baseUrlInputRef.current?.focus(), 60);
                }}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[12px] font-semibold border transition-colors ${
                  isCustomBaseUrlActive
                    ? 'bg-[#FEF2F2] text-[#C60100] border-[#C60100]/40'
                    : 'bg-[#FAFBFD] text-[#6B7280] border-[#E6E8EC] hover:bg-[#F1F3F6]'
                }`}
              >
                自定义地址
              </motion.button>
            </div>

            <div>
              <label
                htmlFor="ai-base-url-input"
                className="block text-[12px] font-medium text-[#6B7280] mb-1.5"
              >
                Base URL
              </label>
              <input
                ref={baseUrlInputRef}
                id="ai-base-url-input"
                type="url"
                value={baseUrlInput}
                onChange={(e) => {
                  userEditedRef.current = true;
                  setPreferCustomBaseUrl(false);
                  setBaseUrlInput(e.target.value);
                  setValidationError(null);
                }}
                disabled={configLoading || savingConfig}
                placeholder={DEFAULT_AI_BASE_URL}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="w-full h-10 px-3 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] text-[13px] font-mono text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
              />
            </div>
          </div>

          {/* API Key Card */}
          <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-[#141518]">API Key</span>
              <span className="inline-flex items-center gap-1 text-[11px] text-[#6B7280]">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                加密保存不回传
              </span>
            </div>

            {config?.configured && config.apiKeyMask ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC]/80">
                <span className="text-[12px] text-[#6B7280]">当前密钥</span>
                <span className="text-[12.5px] font-mono font-semibold text-[#141518]">
                  {config.apiKeyMask}
                </span>
              </div>
            ) : null}

            <div>
              <label
                htmlFor="ai-api-key-input"
                className="block text-[12px] font-medium text-[#6B7280] mb-1.5"
              >
                {config?.configured ? '更换密钥' : '输入 API Key'}
              </label>
              <div className="relative flex items-center">
                <input
                  id="ai-api-key-input"
                  type={showKey ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={(e) => {
                    userEditedRef.current = true;
                    setApiKeyInput(e.target.value);
                    setValidationError(null);
                  }}
                  disabled={configLoading || savingConfig}
                  placeholder={
                    config?.configured
                      ? '输入新密钥将覆盖原密钥（留空保持不变）'
                      : '请输入 API Key（例如 sk-ws-...）'
                  }
                  maxLength={256}
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full h-10 pl-3 pr-10 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] text-[13px] font-mono text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
                />
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? '隐藏密钥明文' : '显示密钥明文'}
                  className="absolute right-1.5 w-7 h-7 rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#141518] active:opacity-60 transition-colors"
                >
                  {showKey ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {validationError && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-2xl bg-[#FEF2F2] border border-[#C60100]/20 text-[12.5px] font-medium text-[#C60100]"
            >
              {validationError}
            </div>
          )}

          {/* Action Buttons */}
          <div className="space-y-2.5 pt-1">
            <motion.button
              type="submit"
              whileTap={{ scale: 0.98 }}
              disabled={configLoading || savingConfig}
              className="w-full h-11 rounded-[16px] bg-[#C60100] hover:bg-[#A80100] text-white text-[14px] font-bold shadow-[0_4px_14px_rgba(198,1,0,0.22)] inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
            >
              {savingConfig ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>保存中…</span>
                </>
              ) : (
                <span>保存配置</span>
              )}
            </motion.button>

            <motion.button
              type="button"
              whileTap={{ scale: 0.98 }}
              disabled={!config?.configured || testingConn || savingConfig}
              onClick={() => void testConnectivity()}
              className="w-full h-11 rounded-[16px] bg-white border border-[#E6E8EC] text-[#141518] text-[14px] font-semibold inline-flex items-center justify-center gap-2 hover:bg-[#F5F6F8] disabled:opacity-45 transition-colors"
            >
              {testingConn ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#C60100]" aria-hidden="true" />
                  <span>测试连接中…</span>
                </>
              ) : (
                <>
                  <Wifi className="w-4 h-4 text-[#C60100]" aria-hidden="true" />
                  <span>测试连接</span>
                </>
              )}
            </motion.button>

            {isDirty && config?.configured && (
              <p className="text-center text-[11.5px] text-[#6B7280]">
                检测到未保存修改，测试连接将使用当前已保存的远端配置
              </p>
            )}

            {config?.configured ? (
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                disabled={savingConfig}
                onClick={() => setConfirmClearOpen(true)}
                className="w-full h-10 rounded-[16px] bg-[#FEF2F2] text-[#C60100] text-[13.5px] font-semibold hover:bg-[#FEE2E2] disabled:opacity-50 transition-colors"
              >
                清除密钥
              </motion.button>
            ) : null}
          </div>
        </form>
      </BottomSheetModal>

      <ConfirmSheet
        open={confirmClearOpen}
        onClose={() => setConfirmClearOpen(false)}
        title="确认清除 API Key？"
        description="清除后全站 AI 对话与每日热词生成将暂停，直到重新配置密钥。"
        confirmLabel="确认清除"
        cancelLabel="取消"
        destructive
        loading={savingConfig}
        zIndexClass="z-[60]"
        onConfirm={handleConfirmClear}
      />
    </>
  );
};
