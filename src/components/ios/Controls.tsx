import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, MoreHorizontal, Search, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { BottomSheetModal } from '../BottomSheetModal';

/* -------------------------------------------------------------------------- */
/*                                   Switch                                   */
/* -------------------------------------------------------------------------- */

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  dataTestId?: string;
}

export const Switch: React.FC<SwitchProps> = ({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  dataTestId,
}) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={dataTestId}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`relative inline-flex items-center w-[51px] h-[31px] rounded-full p-[2px] shrink-0 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ios-blue)] ${
        checked ? 'bg-[#34C759]' : 'bg-[#E9E9EA]'
      } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
    >
      <motion.span
        aria-hidden="true"
        initial={false}
        animate={{ x: checked ? 20 : 0 }}
        transition={{ type: 'spring', stiffness: 520, damping: 34, mass: 0.8 }}
        className="block w-[27px] h-[27px] rounded-full bg-white shadow-[0_3px_8px_rgba(0,0,0,0.15),0_3px_1px_rgba(0,0,0,0.06)] pointer-events-none"
      />
    </button>
  );
};

/* -------------------------------------------------------------------------- */
/*                              SegmentedControl                              */
/* -------------------------------------------------------------------------- */

export interface SegmentedControlOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: Array<SegmentedControlOption<T>>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  className,
}: SegmentedControlProps<T>): React.ReactElement {
  const reactId = useId();
  const layoutId = `ios-segmented-pill-${reactId}`;
  const isSm = size === 'sm';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`w-full grid auto-cols-fr grid-flow-col items-center rounded-[9px] bg-[var(--ios-fill)] p-[2px] select-none ${
        className ?? ''
      }`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              if (!active) onChange(opt.value);
            }}
            className={`relative flex items-center justify-center rounded-[7px] px-2 transition-colors cursor-pointer min-w-0 ${
              isSm ? 'h-[28px] text-[12px]' : 'h-[32px] text-[13px]'
            } ${
              active
                ? 'font-semibold text-[var(--ios-label)]'
                : 'font-medium text-[var(--ios-label)]/80 hover:text-[var(--ios-label)]'
            }`}
          >
            {active && (
              <motion.div
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                className="absolute inset-0 rounded-[7px] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.04)]"
              />
            )}
            <span className="relative z-10 truncate">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                SearchField                                 */
/* -------------------------------------------------------------------------- */

export interface SearchFieldProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}

export const SearchField: React.FC<SearchFieldProps> = ({
  value,
  onChange,
  placeholder = '搜索',
  ariaLabel,
  className,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div
      className={`relative flex items-center h-[36px] rounded-[10px] bg-[var(--ios-fill)] px-2.5 ${
        className ?? ''
      }`}
    >
      <Search
        className="w-4 h-4 text-[var(--ios-gray)] shrink-0 mr-1.5 pointer-events-none"
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        className="flex-1 min-w-0 bg-transparent text-[15px] text-[var(--ios-label)] placeholder:text-[var(--ios-gray)] focus:outline-none [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
          aria-label="清空搜索"
          className="w-[18px] h-[18px] rounded-full bg-[var(--ios-gray)]/70 hover:bg-[var(--ios-gray)] text-white flex items-center justify-center shrink-0 ml-1.5 transition-colors cursor-pointer"
        >
          <X className="w-3 h-3" strokeWidth={2.6} aria-hidden="true" />
        </button>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*                                ActionSheet                                 */
/* -------------------------------------------------------------------------- */

export interface ActionSheetAction {
  label: string;
  description?: string;
  destructive?: boolean;
  selected?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export interface ActionSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  message?: string;
  actions: ActionSheetAction[];
  cancelLabel?: string;
  zIndexClass?: string;
}

export const ActionSheet: React.FC<ActionSheetProps> = ({
  open,
  onClose,
  title,
  message,
  actions,
  cancelLabel = '取消',
  zIndexClass = 'z-[60]',
}) => {
  if (!open || typeof document === 'undefined') return null;

  const hasHeader = Boolean(title || message);

  return createPortal(
    <BottomSheetModal
      ariaLabel={title ?? '操作选项'}
      onClose={onClose}
      showHandle={false}
      zIndexClass={zIndexClass}
      panelClassName="w-full max-w-[440px] bg-transparent px-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col gap-2 shadow-none"
    >
      <div
        className="ios-grouped-list rounded-[14px] bg-white/95 backdrop-blur-xl overflow-hidden shadow-lg"
        style={{ '--ios-sep-inset': '0px' } as React.CSSProperties}
      >
        {hasHeader && (
          <div className="px-4 py-3 text-center">
            {title && (
              <p className="text-[13px] font-semibold text-[var(--ios-label2)] leading-snug">
                {title}
              </p>
            )}
            {message && (
              <p className="text-[12px] text-[var(--ios-label2)] mt-0.5 leading-snug">
                {message}
              </p>
            )}
          </div>
        )}
        {actions.map((action, index) => (
          <button
            key={`${action.label}-${index}`}
            type="button"
            disabled={action.disabled}
            onClick={() => {
              if (action.disabled) return;
              onClose();
              action.onClick();
            }}
            className="relative w-full min-h-[54px] px-4 py-2.5 flex flex-col items-center justify-center text-center active:bg-black/[0.06] transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
          >
            <div className="w-full flex items-center justify-center relative">
              <span
                className={`text-[17px] leading-snug ${
                  action.selected ? 'font-semibold' : 'font-normal'
                } ${
                  action.destructive
                    ? 'text-[var(--ios-red)]'
                    : 'text-[var(--ios-blue)]'
                }`}
              >
                {action.label}
              </span>
              {action.selected && (
                <Check
                  className="w-[18px] h-[18px] text-[var(--ios-blue)] absolute right-1 shrink-0"
                  strokeWidth={2.5}
                  aria-hidden="true"
                />
              )}
            </div>
            {action.description && (
              <span className="text-[12px] text-[var(--ios-label2)] mt-0.5 leading-snug">
                {action.description}
              </span>
            )}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={onClose}
        className="w-full min-h-[54px] rounded-[14px] bg-white active:bg-[#F2F2F7] text-[17px] font-semibold text-[var(--ios-blue)] flex items-center justify-center transition-colors shadow-lg cursor-pointer"
      >
        {cancelLabel}
      </button>
    </BottomSheetModal>,
    document.body,
  );
};

/* -------------------------------------------------------------------------- */
/*                                    Sheet                                   */
/* -------------------------------------------------------------------------- */

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  children: React.ReactNode;
  dismissDisabled?: boolean;
  zIndexClass?: string;
  maxHeightClass?: string;
}

export const Sheet: React.FC<SheetProps> = ({
  open,
  onClose,
  title,
  leading,
  trailing,
  children,
  dismissDisabled = false,
  zIndexClass,
  maxHeightClass = 'max-h-[90dvh]',
}) => {
  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <BottomSheetModal
      ariaLabel={title}
      onClose={onClose}
      dismissDisabled={dismissDisabled}
      zIndexClass={zIndexClass}
      showHandle={true}
      panelClassName={`w-full max-w-[480px] ${maxHeightClass} bg-[#F2F2F7] rounded-t-[20px] sm:rounded-2xl pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-2xl flex flex-col overflow-hidden`}
    >
      <div
        data-sheet-drag-zone="true"
        className="shrink-0 relative px-4 h-[44px] flex items-center justify-between"
      >
        <div className="min-w-[60px] flex items-center justify-start z-10">
          {leading}
        </div>
        <h2 className="pointer-events-none absolute left-1/2 -translate-x-1/2 max-w-[calc(100%-150px)] truncate text-[17px] font-semibold tracking-[-0.01em] text-[var(--ios-label)] text-center">
          {title}
        </h2>
        <div className="min-w-[60px] flex items-center justify-end z-10">
          {trailing}
        </div>
        <div
          aria-hidden="true"
          className="absolute bottom-0 inset-x-0 h-px bg-[var(--ios-sep)] scale-y-50 origin-bottom pointer-events-none"
        />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto app-scroll sheet-scroll-layer overscroll-y-contain py-4">
        {children}
      </div>
    </BottomSheetModal>,
    document.body,
  );
};

/* -------------------------------------------------------------------------- */
/*                                  MoreMenu                                  */
/* -------------------------------------------------------------------------- */

export interface MoreMenuItem {
  key: string;
  label: string;
  icon?: React.ReactNode;
  checked?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  onClick: () => void;
}

export interface MoreMenuProps {
  items: MoreMenuItem[];
  ariaLabel?: string;
  buttonClassName?: string;
}

export const MoreMenu: React.FC<MoreMenuProps> = ({
  items,
  ariaLabel = '更多操作',
  buttonClassName,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hasCheckColumn = items.some((item) => item.checked !== undefined);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
        className={`min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center text-[var(--ios-blue)] active:opacity-50 transition-opacity cursor-pointer ${
          buttonClassName ?? ''
        }`}
      >
        <MoreHorizontal className="w-[22px] h-[22px]" aria-hidden="true" />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label={ariaLabel}
            initial={{ opacity: 0, scale: 0.92, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: -4 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            style={{ transformOrigin: 'top right' }}
            className="absolute right-0 top-full mt-1.5 z-50 min-w-[200px] max-w-[260px] rounded-[14px] bg-white/92 backdrop-blur-xl shadow-[0_12px_36px_rgba(0,0,0,0.16),0_0_0_0.5px_rgba(0,0,0,0.08)] overflow-hidden py-1"
          >
            {items.map((item, idx) => (
              <React.Fragment key={item.key}>
                {item.separatorBefore && idx > 0 && (
                  <div
                    role="separator"
                    className="my-1 h-px bg-[var(--ios-sep)]/40"
                  />
                )}
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    if (item.disabled) return;
                    setOpen(false);
                    item.onClick();
                  }}
                  className={`w-full min-h-[42px] px-3.5 py-2 flex items-center gap-2.5 text-left text-[15px] transition-colors active:bg-black/[0.06] hover:bg-black/[0.03] disabled:opacity-40 disabled:pointer-events-none cursor-pointer ${
                    item.destructive
                      ? 'text-[var(--ios-red)]'
                      : 'text-[var(--ios-label)]'
                  }`}
                >
                  {hasCheckColumn && (
                    <span className="w-4 shrink-0 flex items-center justify-center">
                      {item.checked && (
                        <Check
                          className="w-4 h-4 text-[var(--ios-blue)]"
                          strokeWidth={2.5}
                          aria-hidden="true"
                        />
                      )}
                    </span>
                  )}
                  <span className="flex-1 min-w-0 truncate">{item.label}</span>
                  {item.icon && (
                    <span className="shrink-0 flex items-center [&>svg]:w-4 [&>svg]:h-4 opacity-85">
                      {item.icon}
                    </span>
                  )}
                </button>
              </React.Fragment>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
