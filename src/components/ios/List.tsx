import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import { animate, motion, useMotionValue, useTransform } from 'motion/react';
import { ActionSheet, Switch } from './Controls';

/* -------------------------------------------------------------------------- */
/*                               ListIconBadge                                */
/* -------------------------------------------------------------------------- */

export interface ListIconBadgeProps {
  icon: React.ReactNode;
  color: string;
  size?: 'sm' | 'md';
}

export const ListIconBadge: React.FC<ListIconBadgeProps> = ({
  icon,
  color,
  size = 'md',
}) => {
  const isTailwindBg = color.startsWith('bg-');
  const sizeClass =
    size === 'sm'
      ? 'w-[24px] h-[24px] rounded-[6px] [&>svg]:w-3.5 [&>svg]:h-3.5'
      : 'w-[29px] h-[29px] rounded-[7px] [&>svg]:w-[17px] [&>svg]:h-[17px]';

  return (
    <span
      aria-hidden="true"
      style={isTailwindBg ? undefined : { backgroundColor: color }}
      className={`inline-flex items-center justify-center text-white shrink-0 ${sizeClass} ${
        isTailwindBg ? color : ''
      }`}
    >
      {icon}
    </span>
  );
};

/* -------------------------------------------------------------------------- */
/*                                ListSection                                 */
/* -------------------------------------------------------------------------- */

export interface ListSectionProps {
  header?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  listTestId?: string;
}

export const ListSection: React.FC<ListSectionProps> = ({
  header,
  footer,
  children,
  className,
  listTestId,
}) => {
  return (
    <section className={`mb-5 ${className ?? ''}`}>
      {header !== undefined && header !== null && header !== '' && (
        <div className="px-8 pb-1.5 text-[13px] font-normal text-[var(--ios-label2)] leading-snug">
          {header}
        </div>
      )}
      <div
        data-testid={listTestId}
        className="ios-grouped-list mx-4 rounded-[12px] bg-[var(--ios-card)] overflow-hidden"
      >
        {children}
      </div>
      {footer !== undefined && footer !== null && footer !== '' && (
        <div className="px-8 pt-1.5 text-[12px] leading-relaxed text-[var(--ios-label2)]">
          {footer}
        </div>
      )}
    </section>
  );
};

/* -------------------------------------------------------------------------- */
/*                                  ListRow                                   */
/* -------------------------------------------------------------------------- */

export interface ListRowProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  value?: React.ReactNode;
  chevron?: boolean;
  trailing?: React.ReactNode;
  onClick?: () => void;
  destructive?: boolean;
  accent?: boolean;
  disabled?: boolean;
  center?: boolean;
  className?: string;
  ariaLabel?: string;
  dataTestId?: string;
}

export const ListRow: React.FC<ListRowProps> = ({
  icon,
  title,
  subtitle,
  value,
  chevron = false,
  trailing,
  onClick,
  destructive = false,
  accent = false,
  disabled = false,
  center = false,
  className,
  ariaLabel,
  dataTestId,
}) => {
  const titleColorClass = destructive
    ? 'text-[var(--ios-red)]'
    : accent
      ? 'text-[var(--ios-blue)]'
      : 'text-[var(--ios-label)]';

  const hasRightContent =
    (value !== undefined && value !== null && value !== '') ||
    Boolean(trailing) ||
    chevron;

  const baseClass = `w-full min-h-[44px] px-4 py-2.5 flex items-center gap-3 transition-colors ${
    center ? 'justify-center text-center' : 'text-left'
  } ${
    onClick && !disabled
      ? 'cursor-pointer hover:bg-black/[0.015] active:bg-[var(--ios-fill)]'
      : ''
  } ${disabled ? 'opacity-45 cursor-not-allowed' : ''} ${className ?? ''}`;

  const content = (
    <>
      {icon && <div className="shrink-0 flex items-center">{icon}</div>}
      <div className={center && !hasRightContent ? 'min-w-0' : 'flex-1 min-w-0'}>
        <div
          className={`text-[16px] leading-[1.3] font-normal break-words ${titleColorClass}`}
        >
          {title}
        </div>
        {subtitle !== undefined && subtitle !== null && subtitle !== '' && (
          <div className="text-[13px] leading-[1.35] text-[var(--ios-label2)] mt-0.5 break-words">
            {subtitle}
          </div>
        )}
      </div>
      {hasRightContent && (
        <div className="shrink-0 flex items-center gap-1.5 ml-2">
          {value !== undefined && value !== null && value !== '' && (
            <span className="text-[15px] text-[var(--ios-label2)] truncate max-w-[160px] text-right tabular-nums">
              {value}
            </span>
          )}
          {trailing}
          {chevron && (
            <ChevronRight
              className="w-[18px] h-[18px] text-[var(--ios-label3)] shrink-0 -mr-1"
              strokeWidth={2.2}
              aria-hidden="true"
            />
          )}
        </div>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={ariaLabel}
        data-testid={dataTestId}
        data-ios-inset={icon ? 'icon' : undefined}
        className={baseClass}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      aria-label={ariaLabel}
      data-testid={dataTestId}
      data-ios-inset={icon ? 'icon' : undefined}
      className={baseClass}
    >
      {content}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*                                 ToggleRow                                  */
/* -------------------------------------------------------------------------- */

export interface ToggleRowProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  dataTestId?: string;
}

export const ToggleRow: React.FC<ToggleRowProps> = ({
  icon,
  title,
  subtitle,
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  dataTestId,
}) => {
  const switchAriaLabel =
    ariaLabel ?? (typeof title === 'string' ? title : undefined);

  return (
    <div
      data-ios-inset={icon ? 'icon' : undefined}
      className={`w-full min-h-[44px] px-4 py-2.5 flex items-center gap-3 ${
        disabled ? 'opacity-60' : ''
      }`}
    >
      {icon && <div className="shrink-0 flex items-center">{icon}</div>}
      <div className="flex-1 min-w-0">
        <div className="text-[16px] leading-[1.3] font-normal text-[var(--ios-label)] break-words">
          {title}
        </div>
        {subtitle !== undefined && subtitle !== null && subtitle !== '' && (
          <div className="text-[13px] leading-[1.35] text-[var(--ios-label2)] mt-0.5 break-words">
            {subtitle}
          </div>
        )}
      </div>
      <div className="shrink-0 ml-2">
        <Switch
          checked={checked}
          onChange={onChange}
          disabled={disabled}
          ariaLabel={switchAriaLabel}
          dataTestId={dataTestId}
        />
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*                                 PickerRow                                  */
/* -------------------------------------------------------------------------- */

export interface PickerOption<T extends string> {
  value: T;
  label: string;
  description?: string;
  destructive?: boolean;
  disabled?: boolean;
}

export interface PickerRowProps<T extends string> {
  icon?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  value: T;
  options: Array<PickerOption<T>>;
  onChange: (next: T) => void;
  sheetTitle?: string;
  sheetMessage?: string;
  disabled?: boolean;
}

export function PickerRow<T extends string>({
  icon,
  title,
  subtitle,
  value,
  options,
  onChange,
  sheetTitle,
  sheetMessage,
  disabled = false,
}: PickerRowProps<T>): React.ReactElement {
  const [open, setOpen] = useState(false);
  const currentOption = options.find((opt) => opt.value === value);

  return (
    <>
      <ListRow
        icon={icon}
        title={title}
        subtitle={subtitle}
        value={currentOption?.label ?? value}
        chevron={true}
        disabled={disabled}
        onClick={() => {
          if (!disabled) setOpen(true);
        }}
      />
      <ActionSheet
        open={open}
        onClose={() => setOpen(false)}
        title={sheetTitle ?? (typeof title === 'string' ? title : undefined)}
        message={sheetMessage}
        actions={options.map((opt) => ({
          label: opt.label,
          description: opt.description,
          destructive: opt.destructive,
          disabled: opt.disabled,
          selected: opt.value === value,
          onClick: () => {
            if (opt.value !== value) {
              onChange(opt.value);
            }
          },
        }))}
      />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*                                TextFieldRow                                */
/* -------------------------------------------------------------------------- */

export interface TextFieldRowProps {
  label: string;
  value: string;
  onCommit: (nextValue: string) => void | boolean | Promise<void | boolean>;
  placeholder?: string;
  type?: React.HTMLInputTypeAttribute;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  maxLength?: number;
  disabled?: boolean;
  readOnly?: boolean;
  saving?: boolean;
  monospace?: boolean;
  trailing?: React.ReactNode;
  autoCapitalize?: string;
  min?: number | string;
  max?: number | string;
  step?: number | string;
  transformInput?: (raw: string) => string;
  clearOnCommit?: boolean;
  id?: string;
  ariaLabel?: string;
}

export const TextFieldRow: React.FC<TextFieldRowProps> = ({
  label,
  value,
  onCommit,
  placeholder,
  type = 'text',
  inputMode,
  maxLength,
  disabled = false,
  readOnly = false,
  saving = false,
  monospace = false,
  trailing,
  autoCapitalize,
  min,
  max,
  step,
  transformInput,
  clearOnCommit = false,
  id,
  ariaLabel,
}) => {
  const generatedId = useId();
  const inputId = id ?? `ios-textfield-${generatedId}`;

  const [draft, setDraft] = useState(value);
  const isFocusedRef = useRef(false);
  const committingRef = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    if (!isFocusedRef.current) {
      setDraft(value);
    }
  }, [value]);

  const commitDraft = useCallback(
    async (candidate: string) => {
      if (disabled || readOnly || saving || committingRef.current) return;

      const shouldCommit = clearOnCommit
        ? candidate.trim().length > 0
        : candidate !== valueRef.current;

      if (!shouldCommit) {
        if (clearOnCommit && candidate !== '') {
          setDraft('');
        }
        return;
      }

      committingRef.current = true;
      try {
        const maybePromise = onCommit(candidate);
        const result =
          maybePromise &&
          typeof (maybePromise as PromiseLike<unknown>).then === 'function'
            ? await maybePromise
            : maybePromise;

        if (result === false) {
          setDraft(valueRef.current);
        } else if (clearOnCommit) {
          setDraft('');
        }
      } catch {
        setDraft(valueRef.current);
      } finally {
        committingRef.current = false;
      }
    },
    [clearOnCommit, disabled, onCommit, readOnly, saving],
  );

  return (
    <div
      className={`w-full min-h-[44px] px-4 py-2 flex items-center gap-3 ${
        disabled ? 'opacity-50' : ''
      }`}
    >
      <label
        htmlFor={inputId}
        className="shrink-0 min-w-[84px] max-w-[140px] text-[15px] text-[var(--ios-label)] truncate"
      >
        {label}
      </label>

      <input
        id={inputId}
        type={type}
        inputMode={inputMode}
        value={draft}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        readOnly={readOnly}
        autoCapitalize={autoCapitalize}
        min={min}
        max={max}
        step={step}
        aria-label={ariaLabel ?? label}
        onFocus={() => {
          isFocusedRef.current = true;
        }}
        onChange={(e) => {
          const raw = e.target.value;
          const next = transformInput ? transformInput(raw) : raw;
          setDraft(next);
        }}
        onBlur={() => {
          isFocusedRef.current = false;
          void commitDraft(draft);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void commitDraft(draft);
          }
        }}
        className={`flex-1 min-w-0 bg-transparent text-right text-[15px] text-[var(--ios-label)] placeholder:text-[var(--ios-label3)] focus:outline-none disabled:cursor-not-allowed ${
          monospace ? 'font-mono text-[13.5px]' : ''
        } ${readOnly ? 'text-[var(--ios-label2)]' : ''}`}
      />

      {(saving || trailing) && (
        <div className="shrink-0 flex items-center gap-1.5">
          {saving && (
            <Loader2
              className="w-4 h-4 text-[var(--ios-gray)] animate-spin"
              aria-label="保存中"
            />
          )}
          {trailing}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*                                SwipeableRow                                */
/* -------------------------------------------------------------------------- */

export interface SwipeableRowProps {
  children: React.ReactNode;
  onDelete?: () => void;
  deleteLabel?: string;
  disabled?: boolean;
  className?: string;
}

const SWIPE_DELETE_WIDTH = 84;

export const SwipeableRow: React.FC<SwipeableRowProps> = ({
  children,
  onDelete,
  deleteLabel = '删除',
  disabled = false,
  className,
}) => {
  const x = useMotionValue(0);
  const deleteOpacity = useTransform(x, [0, -2], [0, 1]);
  const [isOpen, setIsOpen] = useState(false);
  const wasDraggingRef = useRef(false);

  const snapClosed = useCallback(() => {
    setIsOpen(false);
    animate(x, 0, { type: 'spring', stiffness: 460, damping: 38 });
  }, [x]);

  const snapOpen = useCallback(() => {
    setIsOpen(true);
    animate(x, -SWIPE_DELETE_WIDTH, {
      type: 'spring',
      stiffness: 460,
      damping: 38,
    });
  }, [x]);

  if (disabled || !onDelete) {
    return className ? <div className={className}>{children}</div> : <>{children}</>;
  }

  return (
    <div className={`relative overflow-hidden bg-[var(--ios-card)] ${className ?? ''}`}>
      <motion.button
        type="button"
        aria-hidden={!isOpen}
        tabIndex={isOpen ? 0 : -1}
        aria-label={deleteLabel}
        style={{ opacity: deleteOpacity }}
        onClick={() => {
          snapClosed();
          onDelete();
        }}
        className={`absolute inset-y-0 right-0 w-[84px] bg-[#FF3B30] text-white text-[15px] font-medium flex items-center justify-center active:brightness-90 transition-[filter] cursor-pointer ${
          isOpen ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        {deleteLabel}
      </motion.button>

      <motion.div
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: -SWIPE_DELETE_WIDTH, right: 0 }}
        dragElastic={{ left: 0.15, right: 0 }}
        dragMomentum={false}
        style={{ x }}
        onDragStart={() => {
          wasDraggingRef.current = true;
        }}
        onDragEnd={(_, info) => {
          const currentX = x.get();
          const shouldOpen =
            currentX < -(SWIPE_DELETE_WIDTH / 2) || info.velocity.x < -300;
          if (shouldOpen) {
            snapOpen();
          } else {
            snapClosed();
          }
          window.requestAnimationFrame(() => {
            wasDraggingRef.current = false;
          });
        }}
        onClickCapture={(e) => {
          if (wasDraggingRef.current) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (isOpen || x.get() < -8) {
            e.preventDefault();
            e.stopPropagation();
            snapClosed();
          }
        }}
        className="relative z-[1] bg-[var(--ios-card)]"
      >
        {children}
      </motion.div>
    </div>
  );
};
