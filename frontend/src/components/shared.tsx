import {
  Fragment,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { Button } from './ui/button';
import { Spinner } from './ui/spinner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Input } from './ui/input';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs';
import {
  ArrowsClockwise,
  BracketsCurly,
  CaretDown,
  MagnifyingGlass,
  X,
  XCircle,
} from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
export { parseJsonLoose, stripJsonComments, stripTrailingCommas } from '../lib/json-parse';

export type ToolId =
  | 'json'
  | 'time-convert'
  | 'date-calculator'
  | 'real-time'
  | 'text'
  | 'text-generator'
  | 'base64'
  | 'diff'
  | 'jwt'
  | 'url'
  | 'qrcode'
  | 'image'
  | 'audio-convert'
  | 'image-manager'
  | 'service-manager'
  | 'ssh-files'
  | 'ports'
  | 'port-forwards'
  | 'network-test';
export type PendingAction = {
  tool: ToolId;
  action: string;
  input: string;
  mode?: string;
  target?: 'before' | 'after';
  pane?: 'input' | 'result';
};
export type Icon = typeof BracketsCurly;

export function decodeBase64(raw: string): string | null {
  const padded = raw.replace(/-/g, '+').replace(/_/g, '/');
  if (padded.length % 4 === 1) return null;
  try {
    const decoded = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='));
    const norm = (x: string) => x.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    return norm(btoa(decoded)) === norm(raw) ? decoded : null;
  } catch {
    return null;
  }
}

export function decodeBase64Text(raw: string): string | null {
  const decoded = decodeBase64(raw);
  if (decoded === null) return null;
  try {
    const bytes = Uint8Array.from(decoded, (c) => c.charCodeAt(0));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(text)));
    const normalize = (value: string) =>
      value.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    return normalize(encoded) === normalize(raw) ? text : null;
  } catch {
    return null;
  }
}

// 粘贴 Authorization 头内容时，去掉可选的 Bearer 前缀，只保留裸 token。
export function stripBearerToken(raw: string): string {
  return raw.trim().replace(/^bearer\s+/i, '');
}

export const samples = {
  json: '{"project":"TinkerKit","version":1,"features":["search","clipboard","privacy"],"owner":{"team":"developer experience","active":true}}',
  text: '  Build tools that stay out of the way.\nShip faster, keep data local.  ',
};

export function Reveal({
  children,
  index,
  fill,
  active,
}: {
  children: React.ReactNode;
  index?: number;
  fill?: boolean;
  active?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (active !== undefined) {
      setVisible(active);
      return;
    }
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [active]);
  return (
    <div
      ref={ref}
      className={`${fill ? 'h-full min-h-0 ' : ''}transition-opacity ${visible ? 'opacity-100' : 'opacity-0'}`}
      style={{ transitionDelay: `${(index ?? 0) * 80}ms` }}
    >
      {children}
    </div>
  );
}

export function ToolLayoutHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className="row-start-1 mt-[5px] mb-3.5 min-w-0 text-muted-foreground">
      <h1 className="m-0 text-[19px] leading-tight font-semibold tracking-[-.01em] text-foreground">
        {title}
      </h1>
      {subtitle ? <p className="mt-1 mb-0 text-[10px] leading-[1.5]">{subtitle}</p> : null}
    </header>
  );
}

export function ToolHeaderField({
  label,
  htmlFor,
  labelId,
  children,
  className = '',
}: {
  label: string;
  htmlFor?: string;
  labelId?: string;
  children: ReactNode;
  className?: string;
}) {
  const labelClassName = 'text-[10px] font-medium text-muted-foreground';
  return (
    <div className={`flex min-w-0 flex-col gap-1${className ? ` ${className}` : ''}`}>
      {htmlFor ? (
        <label id={labelId} className={labelClassName} htmlFor={htmlFor}>
          {label}
        </label>
      ) : (
        <span id={labelId} className={labelClassName}>
          {label}
        </span>
      )}
      {children}
    </div>
  );
}

// 工具页 header 里并排的 Select、搜索框和充当选择器的下拉触发器共用这一宽度。
// 高度和字号跟 Select / Input 默认档（32px、text-sm），不要再单独写死。
export const toolHeaderControlClassName = 'w-[220px] max-w-full max-[700px]:w-full';

// 工具页列表/工具栏搜索框：与 header 里的 Select 同高同字号（32px、text-sm）。
// 回车提交（onSubmit）；不传 onSubmit 即为即时过滤。不放清空按钮，Esc 也不清空。
export function ToolSearchField({
  id,
  label,
  value,
  onValueChange,
  onSubmit,
  placeholder,
  ariaLabel,
  disabled,
  className = '',
  inputRef,
  onKeyDown,
  trailingAddon,
}: {
  id?: string;
  label?: string;
  value: string;
  onValueChange: (value: string) => void;
  onSubmit?: (value: string) => void;
  placeholder?: string;
  /** 没有可见 label 时输入框的无障碍名称。 */
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  /** 输入框本身的 ref。同一页面有多份搜索框时用它聚焦自己那一份。 */
  inputRef?: Ref<HTMLInputElement>;
  /** 在默认回车提交逻辑之前调用；可 preventDefault 以接管方向键等。 */
  onKeyDown?: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  /** 搜索框右侧内嵌控件（例如搜索方式菜单）。 */
  trailingAddon?: ReactNode;
}) {
  // WebKit 用回车确认候选时，compositionend 之后还会同步再派发一次
  // isComposing 为 false 的 Enter。标记保留到当前事件轮结束，避免上屏被当成提交。
  const imeConfirmToken = useRef(0);
  const field = (
    <div className="relative w-full min-w-0">
      <MagnifyingGlass
        size={14}
        weight="regular"
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        id={id}
        ref={inputRef}
        value={value}
        disabled={disabled}
        onChange={(event) => onValueChange(event.target.value)}
        onCompositionEnd={() => {
          const token = ++imeConfirmToken.current;
          setTimeout(() => {
            if (imeConfirmToken.current === token) imeConfirmToken.current = 0;
          }, 0);
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented) return;
          const native = event.nativeEvent;
          // 组合中的回车（含 keyCode 229，此时 isComposing 可能已经是 false）只上屏。
          if (
            event.key !== 'Enter' ||
            !onSubmit ||
            native.isComposing ||
            native.keyCode === 229 ||
            imeConfirmToken.current !== 0
          ) {
            return;
          }
          event.preventDefault();
          onSubmit(value.trim());
        }}
        placeholder={placeholder}
        aria-label={label ? undefined : ariaLabel}
        className={cn('h-8 pl-8 text-sm', trailingAddon && 'pr-8')}
      />
      {trailingAddon ? (
        <div className="absolute top-1/2 right-1.5 -translate-y-1/2">{trailingAddon}</div>
      ) : null}
    </div>
  );
  if (!label) return <div className={cn('w-full min-w-0', className)}>{field}</div>;
  return (
    <ToolHeaderField label={label} htmlFor={id} className={className}>
      {field}
    </ToolHeaderField>
  );
}

export function ToolLayoutToolbar({
  left,
  right,
  className = '',
  rightClassName = '',
}: {
  left?: ReactNode;
  right?: ReactNode;
  className?: string;
  rightClassName?: string;
}) {
  if (!left && !right) return null;
  return (
    <div
      className={`tool-layout-toolbar row-start-2 flex min-w-0 flex-wrap items-end gap-4 pb-3 max-[700px]:flex-col max-[700px]:items-stretch${className ? ` ${className}` : ''}`}
    >
      {left ? <div className="flex min-w-0 flex-wrap items-end gap-4">{left}</div> : null}
      {right ? (
        <div
          className={`ml-auto flex min-w-0 flex-wrap items-end gap-2 max-[700px]:ml-0${rightClassName ? ` ${rightClassName}` : ''}`}
        >
          {right}
        </div>
      ) : null}
    </div>
  );
}

export function ToolLayoutToolbarGroup({
  children,
  className = '',
}: {
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-wrap items-end gap-5${className ? ` ${className}` : ''}`}>
      {children}
    </div>
  );
}

export function ToolLayoutContent({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`tool-layout-content row-start-3 h-full min-h-0 min-w-0 overflow-hidden px-1 py-1 ${className}`}
    >
      {children}
    </div>
  );
}

export type ToolTabItem = {
  value: string;
  label: ReactNode;
};

// 工具页顶部页签：页签列表按文字宽度左对齐排布，内容由 children 传入。
export function ToolLayoutTabs({
  value,
  onValueChange,
  items,
  children,
}: {
  value: string;
  onValueChange: (value: string) => void;
  items: ToolTabItem[];
  children: ReactNode;
}) {
  return (
    <Tabs value={value} onValueChange={onValueChange} className="h-full min-h-0 gap-3">
      <TabsList className="self-start">
        {items.map((item) => (
          <TabsTrigger key={item.value} value={item.value}>
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {children}
    </Tabs>
  );
}

export function ToolLayoutFooter({ children }: { children?: ReactNode }) {
  return <footer className="row-start-4 min-h-0 min-w-0">{children}</footer>;
}

type ToolStateShellProps = {
  icon?: ReactNode;
  title?: ReactNode;
  hint?: ReactNode;
  detail?: string;
  action?: ReactNode;
  className?: string;
};

// 居中状态块主图标与 Spinner 默认 size-4（16px）对齐。
export const toolStateStatusIconClass = 'size-4 text-muted-foreground';

// 所有远程工具的状态块共用一套排版：图标/加载指示、标题、说明、操作。
function ToolStateShell({
  icon,
  title,
  hint,
  detail,
  action,
  className = '',
}: ToolStateShellProps) {
  return (
    <div
      className={`flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center ${className}`}
    >
      {icon}
      {title ? <div className="text-sm font-medium text-foreground">{title}</div> : null}
      {hint ? <div className="max-w-md text-xs leading-5 text-muted-foreground">{hint}</div> : null}
      {detail ? (
        <div className="max-w-full truncate font-mono text-[11px] text-muted-foreground/70">
          {detail}
        </div>
      ) : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

// 加载中：默认带取消按钮，连接和拉取数据阶段都可以中断。
export function ToolLoadingState({
  label,
  detail,
  cancelLabel,
  onCancel,
  className,
}: {
  label?: ReactNode;
  detail?: string;
  cancelLabel?: string;
  onCancel?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <ToolStateShell
      className={className}
      icon={<Spinner className={toolStateStatusIconClass} />}
      hint={label ?? t('common.loading')}
      detail={detail}
      action={
        onCancel ? (
          <Button variant="secondary" size="sm" onClick={onCancel}>
            <X weight="regular" data-icon="inline-start" size={14} />
            {cancelLabel ?? t('common.cancel')}
          </Button>
        ) : undefined
      }
    />
  );
}

// 已取消：保留重试入口，不把取消当成错误；不再用标题重复「已取消」，只留说明和重试。
export function ToolCanceledState({
  hint,
  retryLabel,
  onRetry,
  className,
}: {
  hint?: ReactNode;
  retryLabel?: string;
  onRetry?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <ToolStateShell
      className={className}
      icon={<XCircle weight="regular" className={toolStateStatusIconClass} />}
      hint={hint ?? t('common.canceledHint')}
      action={
        onRetry ? (
          <Button variant="secondary" size="sm" onClick={onRetry}>
            <ArrowsClockwise weight="regular" data-icon="inline-start" size={14} />
            {retryLabel ?? t('common.retry')}
          </Button>
        ) : undefined
      }
    />
  );
}

function isIconComponent(value: unknown): value is Icon {
  return (
    typeof value === 'function' ||
    (typeof value === 'object' &&
      value !== null &&
      '$$typeof' in value &&
      'render' in value)
  );
}

// 空态：图标可选（支持 Phosphor 图标组件或任意 ReactNode），操作按钮由调用方提供。
export function ToolEmptyState({
  icon,
  title,
  hint,
  detail,
  action,
  className,
}: {
  icon?: Icon | ReactNode;
  title: ReactNode;
  hint?: ReactNode;
  detail?: string;
  action?: ReactNode;
  className?: string;
}) {
  const IconComp = isIconComponent(icon) ? icon : null;
  const resolvedIcon: ReactNode = IconComp ? (
    <IconComp weight="regular" className={toolStateStatusIconClass} />
  ) : (
    (icon as ReactNode)
  );
  return (
    <ToolStateShell
      className={className}
      icon={resolvedIcon}
      title={title}
      hint={hint}
      detail={detail}
      action={action}
    />
  );
}

// 单元格内容超出宽度时，纵向滚轮转为横向滚动；未溢出时让事件冒泡给列表。
export function WheelText({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      const { deltaX, deltaY, deltaMode } = event;
      if (event.ctrlKey || (deltaX === 0 && deltaY === 0)) return;
      if (el.scrollWidth <= el.clientWidth) return;
      const scale = deltaMode === 1 ? 16 : deltaMode === 2 ? el.clientWidth : 1;
      const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
      el.scrollLeft += delta * scale;
      event.preventDefault();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  return (
    <span ref={ref} className={`no-scrollbar block overflow-x-auto whitespace-nowrap ${className}`}>
      {children}
    </span>
  );
}

export function ToolLayout({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`grid h-full min-h-0 grid-rows-[auto_auto_minmax(0,1fr)_auto] overflow-hidden px-7 pt-3 pb-4 max-[700px]:px-[18px] ${className}`}
    >
      {children}
    </section>
  );
}

export type ToolBarAction =
  | {
      key: string;
      label: string;
      icon?: Icon;
      variant: 'primary' | 'secondary' | 'tertiary' | 'danger';
      type?: undefined;
      disabled?: boolean;
      onPress: () => void;
    }
  | {
      key: string;
      label: string;
      icon?: Icon;
      type: 'menu';
      disabled?: boolean;
      options: Array<{ key: string; label: string; group?: string }>;
      onSelect: (value: string) => void;
    };

const buttonVariant = {
  primary: 'default',
  secondary: 'outline',
  tertiary: 'ghost',
  danger: 'destructive',
} as const;

export type ToolActionVariant = keyof typeof buttonVariant;

// 工具页动作按钮（header 工具栏与 footer 动作栏）统一尺寸：30px 高、11px 内边距、11px 字号。
export const toolActionButtonClass = 'h-[30px] flex-none px-[11px] text-[11px]';

// header 与 footer 共用的动作按钮：图标 14px regular 置于文字前，统一「图标 + 文字」。
// `active` 用于可切换的视图入口，激活时切到 shadcn secondary 实心样式。
// `solid` 用于刷新/取消等次级实心按钮，与居中加载态的 Button secondary 一致。
export function ToolActionButton({
  label,
  icon: IconComponent,
  leading,
  variant = 'secondary',
  active = false,
  solid = false,
  disabled,
  onPress,
  className = '',
  children,
}: {
  label: string;
  icon?: Icon;
  leading?: ReactNode;
  variant?: ToolActionVariant;
  active?: boolean;
  solid?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <Button
      variant={active || solid ? 'secondary' : buttonVariant[variant]}
      disabled={disabled}
      onClick={onPress}
      className={`${toolActionButtonClass}${className ? ` ${className}` : ''}`}
    >
      {leading ??
        (IconComponent ? (
          <IconComponent className="size-3.5" weight="regular" aria-hidden />
        ) : null)}
      {label}
      {children}
    </Button>
  );
}

// 纯图标动作按钮：仅用于语义唯一且空间受限的 header 入口；label 同时作为 aria-label 与 title。
export function ToolIconButton({
  label,
  icon: IconComponent,
  variant = 'tertiary',
  disabled,
  onPress,
  className = '',
}: {
  label: string;
  icon: Icon;
  variant?: ToolActionVariant;
  disabled?: boolean;
  onPress?: () => void;
  className?: string;
}) {
  return (
    <Button
      variant={buttonVariant[variant]}
      disabled={disabled}
      onClick={onPress}
      aria-label={label}
      title={label}
      className={`size-[30px] flex-none${className ? ` ${className}` : ''}`}
    >
      <IconComponent className="size-4" weight="regular" aria-hidden />
    </Button>
  );
}

// 按 group 字段把菜单项分成相邻的组，用于在菜单里插入分隔线。
function groupMenuOptions(options: Array<{ key: string; label: string; group?: string }>) {
  const groups: Array<{ key: string; options: typeof options }> = [];
  for (const option of options) {
    const key = option.group ?? '';
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.options.push(option);
    else groups.push({ key, options: [option] });
  }
  return groups;
}

export function ToolActionBar({
  label,
  actions,
  className = 'mt-3',
}: {
  label: string;
  actions: ToolBarAction[];
  className?: string;
}) {
  return (
    <div
      className={`${className} flex min-h-[30px] flex-wrap items-center justify-end gap-1.5`}
      role="toolbar"
      aria-label={label}
    >
      {actions.map((action) =>
        action.type === 'menu' ? (
          <DropdownMenu key={action.key}>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="outline"
                  disabled={action.disabled}
                  className={toolActionButtonClass}
                />
              }
            >
              {action.icon ? (
                <action.icon className="size-3.5" weight="regular" aria-hidden />
              ) : null}
              {action.label}
              <CaretDown className="size-3" weight="regular" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-max min-w-32 whitespace-nowrap">
              {groupMenuOptions(action.options).map((group, index) => (
                <Fragment key={group.key || String(index)}>
                  {index > 0 ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuGroup>
                    {group.options.map((option) => (
                      <DropdownMenuItem
                        key={option.key}
                        onClick={() => action.onSelect(option.key)}
                      >
                        {option.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <ToolActionButton
            key={action.key}
            variant={action.variant}
            label={action.label}
            icon={action.icon}
            disabled={action.disabled}
            onPress={action.onPress}
          />
        ),
      )}
    </div>
  );
}

// 工具页内 CodeMirror 编辑区的外壳：圆角、1px 边界、surface 底色，
// 内部编辑器铺满且不保留 CodeMirror 原生焦点框。全部工具共用这一串。
export const editorSurfaceClass =
  'min-h-0 min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-card [&_.cm-editor]:h-full [&_.cm-editor.cm-focused]:outline-none [&_.cm-scroller]:overflow-auto';

// Base64 / JWT / URL / 二维码等单行输入型编辑器的统一 CodeMirror 配置；
// 需要行号的编辑器（文本工具）自行覆盖 lineNumbers。
export const compactEditorBasicSetup = {
  lineNumbers: false,
  foldGutter: false,
  highlightActiveLine: false,
  highlightActiveLineGutter: false,
  autocompletion: false,
  closeBrackets: false,
};

export function useHistory(initial: string) {
  const [value, setValueState] = useState(initial);
  const valueRef = useRef(initial);
  const past = useRef<string[]>([]);
  const future = useRef<string[]>([]);
  const lastAt = useRef(0);
  const commit = (next: string, opts?: { isolate?: boolean }) => {
    const cur = valueRef.current;
    if (next === cur) return;
    const now = Date.now();
    if (!opts?.isolate && now - lastAt.current < 600 && past.current.length)
      past.current[past.current.length - 1] = cur;
    else {
      past.current.push(cur);
      if (past.current.length > 100) past.current.shift();
    }
    future.current = [];
    lastAt.current = now;
    valueRef.current = next;
    setValueState(next);
  };
  const undo = () => {
    if (!past.current.length) return;
    future.current.push(valueRef.current);
    valueRef.current = past.current.pop()!;
    setValueState(valueRef.current);
    lastAt.current = 0;
  };
  const redo = () => {
    if (!future.current.length) return;
    past.current.push(valueRef.current);
    valueRef.current = future.current.pop()!;
    setValueState(valueRef.current);
    lastAt.current = 0;
  };
  return { value, setValue: commit, undo, redo };
}

export function undoRedoKey(e: React.KeyboardEvent, undo: () => void, redo: () => void) {
  if (e.nativeEvent.isComposing) return false;
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  if (mod && key === 'z' && !e.shiftKey) {
    e.preventDefault();
    undo();
    return true;
  }
  if ((mod && key === 'z' && e.shiftKey) || (mod && key === 'y')) {
    e.preventDefault();
    redo();
    return true;
  }
  return false;
}

// 这次运行里新开的工具标签才为 true。切回已有标签时保持 false，避免再抢焦点。
export const ToolFreshFocusContext = createContext(false);

// 大约盖过命令面板 100ms 关闭动画。
const freshFocusFrameLimit = 15;

export function useFocusOnActivate(active: boolean, focus: () => boolean) {
  const fresh = useContext(ToolFreshFocusContext);
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const startedRef = useRef(false);
  const attemptedRef = useRef(false);

  useEffect(() => {
    // 只有新开、当前激活、且这次挂载还没试过，才聚焦一次。
    if (!fresh) return;
    if (!active) {
      if (startedRef.current) attemptedRef.current = true;
      return;
    }
    if (attemptedRef.current) return;
    startedRef.current = true;

    let frame = 0;
    let raf = 0;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      frame += 1;
      // 弹窗还盖着就先别聚焦；关掉后再试。超时仍开着（例如 SSH host key）则放弃，不再补。
      const dialogOpen = document.querySelector('[data-slot="dialog-content"][data-open]');
      if (!dialogOpen && focusRef.current()) {
        attemptedRef.current = true;
        return;
      }
      if (frame >= freshFocusFrameLimit) {
        attemptedRef.current = true;
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [fresh, active]);
}

// 勾选框列按住滑动多选：按下即切换起始行，滑过的每个勾选框各切换一次，仅识别首列内的指针位置。
type CheckboxDragState = {
  pointerId: number;
  handled: Set<string>;
};

export function useCheckboxDragSelect(
  isSelected: (key: string) => boolean,
  setSelected: (key: string, selected: boolean) => void,
) {
  const optionsRef = useRef({ isSelected, setSelected });
  optionsRef.current = { isSelected, setSelected };
  const dragRef = useRef<CheckboxDragState | null>(null);
  // 切换由本 hook 接管，随后浏览器补发的 click 必须吞掉，否则会被反向切回。
  const suppressClickRef = useRef(false);

  useEffect(() => {
    const rowKeyAt = (x: number, y: number) => {
      const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('tr[data-row-key]');
      if (!row) return null;
      // 仅限勾选框列：指针移出首列后不再继续选择。
      const cell = row.querySelector<HTMLElement>('td');
      if (!cell) return null;
      const rect = cell.getBoundingClientRect();
      if (x < rect.left || x > rect.right) return null;
      return row.dataset.rowKey ?? null;
    };
    const toggleOnce = (key: string) => {
      const drag = dragRef.current;
      if (!drag || drag.handled.has(key)) return;
      drag.handled.add(key);
      const { isSelected: selectedNow, setSelected: setNow } = optionsRef.current;
      setNow(key, !selectedNow(key));
    };
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || event.pointerId !== drag.pointerId || !(event.buttons & 1)) return;
      const key = rowKeyAt(event.clientX, event.clientY);
      if (key) toggleOnce(key);
    };
    const onClickCapture = (event: MouseEvent) => {
      if (!suppressClickRef.current) return;
      suppressClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
    };
    const onEnd = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      dragRef.current = null;
    };
    // 窗口外松开可能收不到 pointerup；新的按下或键盘事件先结束上一次拖选与点击抑制。
    const reset = () => {
      dragRef.current = null;
      suppressClickRef.current = false;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    window.addEventListener('pointerdown', reset, true);
    window.addEventListener('keydown', reset, true);
    window.addEventListener('click', onClickCapture, true);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      window.removeEventListener('pointerdown', reset, true);
      window.removeEventListener('keydown', reset, true);
      window.removeEventListener('click', onClickCapture, true);
    };
  }, []);

  return (event: ReactPointerEvent, key: string) => {
    if (event.button !== 0 || !event.isPrimary || event.pointerType !== 'mouse') return;
    dragRef.current = { pointerId: event.pointerId, handled: new Set([key]) };
    suppressClickRef.current = true;
    const { isSelected: selectedNow, setSelected: setNow } = optionsRef.current;
    setNow(key, !selectedNow(key));
  };
}

/** 虚拟滚动表格顶部/底部空白占位行，避免表头与可见行抖动。 */
export function VirtualTableSpacerRow({
  height,
  colSpan,
}: {
  height: number;
  colSpan: number;
}) {
  if (height <= 0) return null;
  return (
    <tr aria-hidden>
      <td colSpan={colSpan} style={{ height, padding: 0 }} />
    </tr>
  );
}
