import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Network } from '@phosphor-icons/react';
import { formatBackendError } from '../../lib/backend-error';
import { ToolEmptyState } from '../shared';
import { ScrollArea } from '../ui/scroll-area';
import {
  formatTestDuration,
  stageResponseTone,
  type DisplayResult,
  type NetworkTestStage,
} from './types-and-utils';

// 阶段行的说明文字可能长于行宽：横向可滚、不显示滚动条、两端按实际溢出量渐隐，不再截断成省略号。
// 这里不复用 ScrollArea：它会固定给内容加 4px 内边距（为边缘控件的焦点环预留），而用负 margin 抵消
// 会把文字压到裁切边缘并让左端出现假渐隐；这些提示行本身没有可聚焦控件，用 .no-scrollbar 隐藏滚动条
// 即可（与浮层、命令面板内部滚动同一做法）。完整内容同时保留在 title 与阶段详情里。
function StageHintLine({ text, className }: { text: string; className: string }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = scrollerRef.current;
    if (!element) return;
    const sync = () => {
      element.style.setProperty('--scroll-area-overflow-x-start', `${element.scrollLeft}px`);
      element.style.setProperty(
        '--scroll-area-overflow-x-end',
        `${element.scrollWidth - element.clientWidth - element.scrollLeft}px`,
      );
    };
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    element.addEventListener('scroll', sync, { passive: true });
    sync();
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', sync);
    };
  }, [text]);
  return (
    <div
      ref={scrollerRef}
      className={`no-scrollbar scroll-fade-x overflow-x-auto overflow-y-hidden whitespace-nowrap ${className}`}
      title={text}
    >
      {text}
    </div>
  );
}

export function NetworkTestTimeline({
  stages,
  result,
  running,
  testStartedAt,
  now,
  timelineDuration,
}: {
  stages: NetworkTestStage[];
  result: DisplayResult | null;
  running: boolean;
  testStartedAt: number;
  now: number;
  timelineDuration: number;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex h-full min-h-0 flex-col">
      {stages.length ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* 表头与数据行共用列网格：行内左右各 12px；数据行位于 ScrollArea 内，其右侧还预留 8px 滚动条宽度，故表头右侧为 20px。 */}
          <div className="grid shrink-0 grid-cols-[150px_minmax(0,1fr)_88px] gap-3 pl-3 pr-5 py-2 text-[10px] font-medium text-muted-foreground max-[700px]:grid-cols-[112px_minmax(0,1fr)_74px]">
            <span>{t('networkTestTool.waterfall.stage')}</span>
            <span>{t('networkTestTool.waterfall.timeline')}</span>
            <span className="text-right">{t('networkTestTool.waterfall.duration')}</span>
          </div>
          <ScrollArea
            className="min-h-0 flex-1 [padding-inline-end:var(--overlay-scrollbar-size)]"
            edgeOverlay
            options={{ overflow: { x: 'hidden' } }}
          >
            <div className="pb-3">
              {stages.map((stage, index) => {
                const redirectMatch = /^(.+)-redirect-(\d+)$/.exec(stage.id);
                const stageLabelID = redirectMatch?.[1] ?? stage.id;
                const redirectCount = stage.meta?.redirectCount ?? redirectMatch?.[2];
                const redirectLabel =
                  redirectCount &&
                  (stageLabelID === 'http-request' ||
                    stageLabelID === 'websocket-handshake' ||
                    stageLabelID === 'rtsp-options' ||
                    stageLabelID === 'rtsp-describe')
                    ? t('networkTestTool.redirects.request', { count: redirectCount })
                    : null;
                const resolver = stage.meta?.resolver;
                let resolutionKind: string | null = null;
                if (resolver === 'ssh-remote') resolutionKind = 'sshRemote';
                else if (resolver === 'system') resolutionKind = 'system';
                else if (resolver === 'literal') resolutionKind = 'literal';
                else if (resolver === 'proxy' || stage.meta?.targetResolution === 'proxy') {
                  resolutionKind = 'proxy';
                } else if (resolver) resolutionKind = 'custom';
                const resolutionSummary =
                  resolutionKind === 'custom'
                    ? t('networkTestTool.dns.resolution.custom.summary', {
                        server: resolver,
                      })
                    : resolutionKind
                      ? t(`networkTestTool.dns.resolution.${resolutionKind}.summary`)
                      : null;
                const resolutionDetail =
                  resolutionKind === 'custom'
                    ? t('networkTestTool.dns.resolution.custom.detail', {
                        server: resolver,
                      })
                    : resolutionKind
                      ? t(`networkTestTool.dns.resolution.${resolutionKind}.detail`)
                      : null;
                const start = Math.max(0, stage.startedAt - (testStartedAt || stage.startedAt));
                const firstByteAt = Number(stage.meta?.firstByteAt);
                const firstByteDuration =
                  stageLabelID === 'http-response' &&
                  stage.meta?.firstByteAt &&
                  Number.isFinite(firstByteAt) &&
                  firstByteAt >= stage.startedAt
                    ? firstByteAt - stage.startedAt
                    : null;
                const duration =
                  stage.status === 'running'
                    ? Math.max(40, now - stage.startedAt)
                    : stage.durationMillis;
                const left = Math.min(99, (start / timelineDuration) * 100);
                const width = Math.min(
                  100 - left,
                  Math.max(0.6, (duration / timelineDuration) * 100),
                );
                const responseTone = stageResponseTone(
                  stageLabelID,
                  stage.status,
                  stage.statusCode,
                );
                // 经隧道出口时握手对象是本机隧道端点，用警示色并补充说明，
                // 避免把 tcp-connect 的「成功」读成设备可达。
                const reachabilityTone =
                  stage.meta?.reachability === 'unverified' &&
                  (stage.status === 'success' || stage.status === 'running')
                    ? { text: 'text-warning', bar: 'bg-warning' }
                    : null;
                // 经隧道或经代理的连接都要说明下一跳是什么，避免把「连接成功」
                // 读成目标设备可达。
                let outboundHint: string | null = null;
                if (
                  stageLabelID !== 'tunnel-route' &&
                  stage.meta?.reachability === 'unverified'
                ) {
                  if (stage.meta.outbound === 'ssh') {
                    outboundHint = t('networkTestTool.outbound.ssh.summary', {
                      source: stage.meta.source ?? '',
                    });
                  } else if (stage.meta.outbound === 'proxy') {
                    outboundHint = t('networkTestTool.outbound.proxy.summary', {
                      proxy: stage.meta.proxy ?? '',
                    });
                  } else if (stage.meta.tunnelInterface) {
                    outboundHint = t('networkTestTool.outbound.tunnel.withInterface', {
                      interface: stage.meta.tunnelInterface,
                    });
                  } else {
                    outboundHint = t('networkTestTool.outbound.tunnel.withoutInterface');
                  }
                }
                const statusTextColor =
                  reachabilityTone?.text ??
                  responseTone?.text ??
                  (stage.status === 'success'
                    ? 'text-success'
                    : stage.status === 'running'
                      ? 'text-primary'
                      : 'text-destructive');
                const color =
                  reachabilityTone?.bar ??
                  responseTone?.bar ??
                  (stage.status === 'success'
                    ? 'bg-success'
                    : stage.status === 'running'
                      ? 'bg-primary'
                      : 'bg-destructive');
                return (
                  <div
                    key={stage.id}
                    className={`grid grid-cols-[150px_minmax(0,1fr)_88px] gap-3 px-3 py-2.5 text-xs max-[700px]:grid-cols-[112px_minmax(0,1fr)_74px] ${index % 2 === 1 ? 'bg-muted/30 rounded-md' : ''}`}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">
                        {t(`networkTestTool.stages.${stageLabelID}`)}
                      </div>
                      {redirectLabel ? (
                        <StageHintLine
                          text={redirectLabel}
                          className="mt-0.5 text-[10px] text-warning"
                        />
                      ) : null}
                      {resolutionSummary ? (
                        <StageHintLine
                          text={resolutionSummary}
                          className={`${redirectLabel ? 'mt-0' : 'mt-0.5'} text-[10px] text-muted-foreground`}
                        />
                      ) : null}
                      {outboundHint ? (
                        <StageHintLine
                          text={outboundHint}
                          className={`${resolutionSummary ? 'mt-0' : 'mt-0.5'} text-[10px] text-warning`}
                        />
                      ) : null}
                      <div
                        className={`${resolutionSummary || outboundHint ? 'mt-0' : 'mt-0.5'} text-[10px] ${statusTextColor}`}
                      >
                        {stage.statusCode ? `${stage.statusCode} · ` : ''}
                        {t(`networkTestTool.status.${stage.status}`)}
                      </div>
                    </div>
                    <div className="relative mx-1.5 min-h-8 self-center rounded-sm bg-muted/35">
                      <div className="absolute inset-x-2 inset-y-0">
                        <div
                          className={`absolute top-1/2 h-2 -translate-y-1/2 rounded-sm ${color} ${stage.status === 'running' ? 'animate-pulse motion-reduce:animate-none' : ''}`}
                          style={{ left: `${left}%`, width: `${width}%` }}
                        />
                      </div>
                    </div>
                    <div className="self-center text-right font-mono text-[10px] text-muted-foreground">
                      {stage.status === 'running'
                        ? formatTestDuration(t, Math.max(0, now - stage.startedAt))
                        : formatTestDuration(t, stage.durationMillis)}
                    </div>
                    <details className="col-span-full -mt-1 min-w-0 text-[11px]">
                      <summary className="w-fit cursor-pointer select-none text-muted-foreground">
                        {t('networkTestTool.waterfall.details')}
                      </summary>
                      <div className="grid gap-2 py-2">
                        {resolutionDetail ? (
                          <p className="m-0 text-muted-foreground">{resolutionDetail}</p>
                        ) : null}
                        {stage.request ? (
                          <pre className="m-0 whitespace-pre-wrap break-all rounded-sm bg-muted/30 p-2 font-mono text-[10px]">
                            {stage.request}
                          </pre>
                        ) : null}
                        {stage.response ? (
                          <pre className="m-0 whitespace-pre-wrap break-all rounded-sm bg-muted/30 p-2 font-mono text-[10px]">
                            {formatBackendError(stage.response)}
                          </pre>
                        ) : null}
                        {stageLabelID === 'http-response' &&
                        stage.status === 'running' &&
                        !stage.meta?.firstByteAt &&
                        stage.meta?.phase ? (
                          <p className="m-0 text-muted-foreground">
                            {formatBackendError(stage.meta.phase)}
                          </p>
                        ) : null}
                        {firstByteDuration !== null ? (
                          <p className="m-0 text-muted-foreground">
                            {t('networkTestTool.waterfall.firstByteLatency', {
                              duration: formatTestDuration(t, firstByteDuration),
                            })}
                          </p>
                        ) : null}
                        {stageLabelID !== 'http-response' &&
                        stage.meta &&
                        Object.keys(stage.meta).length ? (
                          <pre className="m-0 whitespace-pre-wrap break-all rounded-sm bg-muted/30 p-2 font-mono text-[10px]">
                            {JSON.stringify(
                              Object.fromEntries(
                                Object.entries(stage.meta).map(([key, value]) => [
                                  key,
                                  formatBackendError(value),
                                ]),
                              ),
                              null,
                              2,
                            )}
                          </pre>
                        ) : null}
                        {stage.error ? (
                          <p className="m-0 break-all text-destructive">
                            {formatBackendError(stage.error)}
                          </p>
                        ) : null}
                      </div>
                    </details>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        </div>
      ) : !result && !running ? (
        <ToolEmptyState
          className="min-h-48"
          icon={Network}
          title={t('networkTestTool.emptyTitle')}
          hint={t('networkTestTool.empty')}
        />
      ) : null}
    </div>
  );
}
