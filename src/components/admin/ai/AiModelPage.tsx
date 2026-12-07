import React, { useId, useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import {
  BEIJING_AI_BASE_URL,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
} from '../../../shared/aiAnalytics';
import {
  ActionSheet,
  ListRow,
  ListSection,
  PickerRow,
  TextFieldRow,
  type PickerOption,
} from '../../ios';
import { PRESET_AI_MODELS, useAiAdminContext } from './useAiAdmin';

const CUSTOM_OPTION = '__custom__';

const MODEL_OPTIONS: Array<PickerOption<string>> = [
  ...PRESET_AI_MODELS.map((model) => ({
    value: model,
    label: model,
    description: model === DEFAULT_AI_MODEL ? '默认推荐' : undefined,
  })),
  {
    value: CUSTOM_OPTION,
    label: '自定义模型…',
    description: '在下方模型名称栏手动输入',
  },
];

const BASE_URL_OPTIONS: Array<PickerOption<string>> = [
  {
    value: DEFAULT_AI_BASE_URL,
    label: '按量通用',
    description: DEFAULT_AI_BASE_URL,
  },
  {
    value: BEIJING_AI_BASE_URL,
    label: '北京节点',
    description: BEIJING_AI_BASE_URL,
  },
  {
    value: CUSTOM_OPTION,
    label: '自定义地址',
    description: '在下方 Base URL 栏手动输入',
  },
];

export const AiModelPage: React.FC = () => {
  const {
    config,
    configLoading,
    savingConfig,
    testingConn,
    updateModelConfig,
    clearApiKey,
    testConnectivity,
  } = useAiAdminContext();

  const modelInputId = useId();
  const baseUrlInputId = useId();

  const [showKey, setShowKey] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [preferCustomModel, setPreferCustomModel] = useState(false);
  const [preferCustomBaseUrl, setPreferCustomBaseUrl] = useState(false);

  const currentModel = config?.model ?? DEFAULT_AI_MODEL;
  const isPresetModel = (PRESET_AI_MODELS as readonly string[]).includes(currentModel);
  const modelPickerValue = preferCustomModel || !isPresetModel ? CUSTOM_OPTION : currentModel;

  const currentBaseUrl = config?.baseUrl ?? DEFAULT_AI_BASE_URL;
  const isPresetBaseUrl =
    currentBaseUrl === DEFAULT_AI_BASE_URL || currentBaseUrl === BEIJING_AI_BASE_URL;
  const baseUrlPickerValue =
    preferCustomBaseUrl || !isPresetBaseUrl ? CUSTOM_OPTION : currentBaseUrl;

  const statusValue = configLoading ? (
    '读取中…'
  ) : (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className={`w-2 h-2 rounded-full shrink-0 ${
          config?.configured ? 'bg-[var(--ios-green)]' : 'bg-[var(--ios-red)]'
        }`}
      />
      <span>{config?.configured ? '已配置' : '未配置'}</span>
    </span>
  );

  const statusSubtitle = configLoading
    ? '正在读取服务端配置…'
    : config?.configured
      ? (
        <span className="font-mono break-all">
          {config.model}
          {config.apiKeyMask ? ` · ${config.apiKeyMask}` : ''}
        </span>
      )
      : '请填写下方 API Key 后即可启用';

  return (
    <div className="pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] tabular-nums">
      <ListSection header="配置状态">
        <ListRow title="当前状态" value={statusValue} subtitle={statusSubtitle} />
      </ListSection>

      <ListSection header="模型">
        <PickerRow
          title="快捷选择模型"
          value={modelPickerValue}
          options={MODEL_OPTIONS}
          disabled={configLoading || savingConfig}
          onChange={(next) => {
            if (next === CUSTOM_OPTION) {
              setPreferCustomModel(true);
              window.setTimeout(() => {
                document.getElementById(modelInputId)?.focus();
              }, 200);
              return;
            }
            setPreferCustomModel(false);
            void updateModelConfig({ model: next });
          }}
        />
        <TextFieldRow
          id={modelInputId}
          label="模型名称"
          value={currentModel}
          monospace
          disabled={configLoading}
          saving={savingConfig}
          placeholder={DEFAULT_AI_MODEL}
          autoCapitalize="none"
          onCommit={async (nextValue) => {
            const trimmed = nextValue.trim();
            if (!trimmed) return false;
            setPreferCustomModel(false);
            if (config && trimmed === config.model) return false;
            return updateModelConfig({ model: trimmed });
          }}
        />
      </ListSection>

      <ListSection header="接口节点">
        <PickerRow
          title="接入节点"
          value={baseUrlPickerValue}
          options={BASE_URL_OPTIONS}
          disabled={configLoading || savingConfig}
          onChange={(next) => {
            if (next === CUSTOM_OPTION) {
              setPreferCustomBaseUrl(true);
              window.setTimeout(() => {
                document.getElementById(baseUrlInputId)?.focus();
              }, 200);
              return;
            }
            setPreferCustomBaseUrl(false);
            void updateModelConfig({ baseUrl: next });
          }}
        />
        <TextFieldRow
          id={baseUrlInputId}
          label="Base URL"
          type="url"
          value={currentBaseUrl}
          monospace
          disabled={configLoading}
          saving={savingConfig}
          placeholder={DEFAULT_AI_BASE_URL}
          autoCapitalize="none"
          onCommit={async (nextValue) => {
            const trimmed = nextValue.trim();
            if (!trimmed) return false;
            setPreferCustomBaseUrl(false);
            if (config && trimmed === config.baseUrl) return false;
            return updateModelConfig({ baseUrl: trimmed });
          }}
        />
      </ListSection>

      <ListSection
        header="API Key"
        footer="仅加密保存于服务端，永不回传明文；输入新密钥后失焦或回车即自动保存"
      >
        {config?.configured && config.apiKeyMask ? (
          <ListRow
            title="当前密钥"
            value={<span className="font-mono text-[14px]">{config.apiKeyMask}</span>}
          />
        ) : null}
        <TextFieldRow
          label={config?.configured ? '更换密钥' : 'API Key'}
          value=""
          clearOnCommit={true}
          type={showKey ? 'text' : 'password'}
          monospace
          disabled={configLoading}
          saving={savingConfig}
          placeholder={
            config?.configured
              ? '输入新密钥将覆盖原密钥'
              : '请输入 API Key（例如 sk-ws-...）'
          }
          autoCapitalize="none"
          maxLength={256}
          trailing={
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShowKey((prev) => !prev)}
              aria-label={showKey ? '隐藏密钥明文' : '显示密钥明文'}
              className="w-7 h-7 flex items-center justify-center rounded-full text-[var(--ios-gray)] hover:text-[var(--ios-label)] active:opacity-60 transition-colors cursor-pointer"
            >
              {showKey ? (
                <EyeOff className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Eye className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          }
          onCommit={async (nextValue) => {
            const trimmed = nextValue.trim();
            if (!trimmed) return false;
            const ok = await updateModelConfig({ apiKey: trimmed });
            if (ok) {
              setShowKey(false);
            }
            return ok;
          }}
        />
      </ListSection>

      <ListSection>
        <ListRow
          title={
            testingConn ? (
              <span className="inline-flex items-center justify-center gap-1.5">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>测试连接中…</span>
              </span>
            ) : (
              '测试连接'
            )
          }
          accent
          center
          disabled={!config?.configured || testingConn || savingConfig}
          onClick={() => void testConnectivity()}
        />
      </ListSection>

      {config?.configured ? (
        <ListSection>
          <ListRow
            title="清除密钥"
            destructive
            center
            disabled={savingConfig}
            onClick={() => setConfirmClearOpen(true)}
          />
        </ListSection>
      ) : null}

      <ActionSheet
        open={confirmClearOpen}
        onClose={() => setConfirmClearOpen(false)}
        title="确认清除 API Key？"
        message="清除后全站 AI 对话与每日热词生成将暂停，直到重新配置密钥。"
        actions={[
          {
            label: '确认清除',
            destructive: true,
            disabled: savingConfig,
            onClick: () => {
              void clearApiKey();
            },
          },
        ]}
      />
    </div>
  );
};
