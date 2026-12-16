import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { NetworkInterface } from '../../../bindings/tinkerkit/models';
import {
  presetUserAgent,
  userAgentPresets,
  USER_AGENT_CUSTOM_SELECTION as USER_AGENT_CUSTOM,
  USER_AGENT_DEFAULT_SELECTION as USER_AGENT_DEFAULT,
} from '../../lib/network-test-user-agent';
import { ToolHeaderField } from '../shared';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Input } from '../ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { Switch } from '../ui/switch';
import {
  AUTOMATIC_INTERFACE,
  NO_PROXY,
  type DNSMode,
  type NetworkTestOptions,
  type ProxyType,
} from './types-and-utils';

export function NetworkTestAdvancedDialog({
  open,
  onOpenChange,
  running,
  remoteSourceSelected,
  networkSettings,
  updateNetworkSettings,
  userAgentSelection,
  onUserAgentSelectionChange,
  interfaces,
  onSubmitOnEnter,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  running: boolean;
  remoteSourceSelected: boolean;
  networkSettings: NetworkTestOptions;
  updateNetworkSettings: (patch: Partial<NetworkTestOptions>, persist?: boolean) => void;
  userAgentSelection: string;
  onUserAgentSelectionChange: (value: string) => void;
  interfaces: NetworkInterface[];
  onSubmitOnEnter: (event: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  const { t } = useTranslation();
  const {
    payload,
    skipTLSVerify,
    maxRedirects,
    userAgent,
    proxyType,
    proxyAddress,
    dnsMode,
    dnsAddress,
    interfaceName,
  } = networkSettings;

  const interfaceItems = useMemo(
    () => [
      { value: AUTOMATIC_INTERFACE, label: t('networkTestTool.interface.automatic') },
      ...interfaces.map((item) => ({
        value: item.name,
        label: `${item.name}${item.addresses?.length ? ` · ${item.addresses.join(', ')}` : ''}`,
      })),
    ],
    [interfaces, t],
  );

  const proxyItems = useMemo(
    () => [
      { value: NO_PROXY, label: t('networkTestTool.proxy.none') },
      { value: 'system', label: t('networkTestTool.proxy.system') },
      { value: 'http', label: t('networkTestTool.proxy.http') },
      { value: 'socks5', label: t('networkTestTool.proxy.socks5') },
    ],
    [t],
  );

  const userAgentItems = useMemo(
    () => [
      { value: USER_AGENT_DEFAULT, label: t('networkTestTool.userAgent.option.default') },
      ...userAgentPresets.map((preset) => ({
        value: preset.id,
        label: t(preset.labelKey, { version: preset.version }),
      })),
      { value: USER_AGENT_CUSTOM, label: t('networkTestTool.userAgent.option.custom') },
    ],
    [t],
  );

  const dnsItems = useMemo(
    () => [
      { value: 'system', label: t('networkTestTool.dns.system') },
      { value: 'custom', label: t('networkTestTool.dns.custom') },
      ...(proxyType === 'socks5' || proxyType === 'system'
        ? [{ value: 'proxy', label: t('networkTestTool.dns.proxy') }]
        : []),
    ],
    [proxyType, t],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid max-h-[min(680px,calc(100dvh-2rem))] min-h-0 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('networkTestTool.advanced.title')}</DialogTitle>
        </DialogHeader>
        <div className="no-scrollbar -m-1 grid min-h-0 grid-cols-2 gap-x-5 gap-y-3 overflow-y-auto p-1 max-[450px]:grid-cols-1">
          {remoteSourceSelected ? (
            <p className="col-span-2 m-0 text-xs leading-5 text-muted-foreground max-[450px]:col-span-1">
              {t('networkTestTool.source.remoteRoutingNote')}
            </p>
          ) : null}
          <ToolHeaderField
            label={t('networkTestTool.proxy.label')}
            labelId="network-test-proxy-label"
          >
            <Select
              value={proxyType || NO_PROXY}
              onValueChange={(value) => {
                const nextProxyType = value === NO_PROXY ? '' : ((value ?? '') as ProxyType);
                updateNetworkSettings({
                  proxyType: nextProxyType,
                  ...(nextProxyType !== 'socks5' &&
                  nextProxyType !== 'system' &&
                  dnsMode === 'proxy'
                    ? { dnsMode: 'system' }
                    : {}),
                });
              }}
              items={proxyItems}
            >
              <SelectTrigger
                disabled={running || remoteSourceSelected}
                aria-labelledby="network-test-proxy-label"
                className="w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {proxyItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </ToolHeaderField>
          {proxyType === 'http' || proxyType === 'socks5' ? (
            <ToolHeaderField
              label={t('networkTestTool.proxy.address')}
              htmlFor="network-test-proxy-address"
            >
              <Input
                id="network-test-proxy-address"
                value={proxyAddress}
                onChange={(event) => updateNetworkSettings({ proxyAddress: event.target.value })}
                onKeyDown={onSubmitOnEnter}
                disabled={running || remoteSourceSelected}
                placeholder={t('networkTestTool.proxy.addressPlaceholder')}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="font-mono text-xs"
              />
            </ToolHeaderField>
          ) : null}
          <ToolHeaderField
            label={t('networkTestTool.dns.label')}
            labelId="network-test-dns-label"
          >
            <Select
              value={dnsMode}
              onValueChange={(value) =>
                value && updateNetworkSettings({ dnsMode: value as DNSMode })
              }
              items={dnsItems}
            >
              <SelectTrigger
                disabled={running || remoteSourceSelected}
                aria-labelledby="network-test-dns-label"
                className="w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {dnsItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </ToolHeaderField>
          {dnsMode === 'custom' ? (
            <ToolHeaderField
              label={t('networkTestTool.dns.address')}
              htmlFor="network-test-dns-address"
            >
              <Input
                id="network-test-dns-address"
                value={dnsAddress}
                onChange={(event) => updateNetworkSettings({ dnsAddress: event.target.value })}
                onKeyDown={onSubmitOnEnter}
                disabled={running || remoteSourceSelected}
                placeholder={t('networkTestTool.dns.addressPlaceholder')}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="font-mono text-xs"
              />
            </ToolHeaderField>
          ) : null}
          <ToolHeaderField
            label={t('networkTestTool.tls.skipVerification')}
            labelId="network-test-skip-tls-verify-label"
          >
            <div className="flex min-h-8 items-center justify-between gap-3">
              <span
                id="network-test-skip-tls-verify-description"
                className="text-xs leading-5 text-muted-foreground"
              >
                {t('networkTestTool.tls.skipVerificationNote')}
              </span>
              <Switch
                checked={skipTLSVerify}
                onCheckedChange={(checked) =>
                  updateNetworkSettings({ skipTLSVerify: checked === true })
                }
                disabled={running}
                size="sm"
                aria-labelledby="network-test-skip-tls-verify-label"
                aria-describedby="network-test-skip-tls-verify-description"
              />
            </div>
          </ToolHeaderField>
          <ToolHeaderField
            label={t('networkTestTool.redirects.label')}
            htmlFor="network-test-max-redirects"
          >
            <Input
              id="network-test-max-redirects"
              type="number"
              min={0}
              max={10}
              step={1}
              value={maxRedirects}
              onChange={(event) => updateNetworkSettings({ maxRedirects: event.target.value })}
              onKeyDown={onSubmitOnEnter}
              disabled={running}
              aria-describedby="network-test-max-redirects-note"
              className="font-mono text-xs"
            />
            <p
              id="network-test-max-redirects-note"
              className="m-0 text-xs leading-5 text-muted-foreground"
            >
              {t('networkTestTool.redirects.note')}
            </p>
          </ToolHeaderField>
          <ToolHeaderField
            label={t('networkTestTool.userAgent.label')}
            labelId="network-test-user-agent-label"
            className="col-span-2 max-[450px]:col-span-1"
          >
            <div className="grid gap-2">
              <Select
                value={userAgentSelection}
                onValueChange={(value) => {
                  if (!value) return;
                  onUserAgentSelectionChange(value);
                  const preset = userAgentPresets.find((item) => item.id === value);
                  if (preset) {
                    updateNetworkSettings({ userAgent: presetUserAgent(preset) });
                  } else if (value === USER_AGENT_DEFAULT) {
                    updateNetworkSettings({ userAgent: '' });
                  }
                }}
                items={userAgentItems}
              >
                <SelectTrigger
                  disabled={running}
                  aria-labelledby="network-test-user-agent-label"
                  className="w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {userAgentItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {userAgentSelection === USER_AGENT_CUSTOM ? (
                <Input
                  id="network-test-user-agent"
                  aria-label={t('networkTestTool.userAgent.customLabel')}
                  value={userAgent}
                  onChange={(event) => updateNetworkSettings({ userAgent: event.target.value })}
                  onKeyDown={onSubmitOnEnter}
                  disabled={running}
                  placeholder={t('networkTestTool.userAgent.customPlaceholder')}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="font-mono text-xs"
                />
              ) : null}
            </div>
          </ToolHeaderField>
          <p className="col-span-2 m-0 text-xs leading-5 text-muted-foreground max-[450px]:col-span-1">
            {t('networkTestTool.userAgent.note')}
          </p>
          <ToolHeaderField
            label={t('networkTestTool.udp.payload')}
            htmlFor="network-test-udp-payload"
            className="col-span-2 max-[450px]:col-span-1"
          >
            <Input
              id="network-test-udp-payload"
              value={payload}
              onChange={(event) => updateNetworkSettings({ payload: event.target.value })}
              onKeyDown={onSubmitOnEnter}
              disabled={running}
              placeholder={t('networkTestTool.udp.payloadPlaceholder')}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="font-mono text-xs"
            />
          </ToolHeaderField>
          <p className="col-span-2 m-0 text-xs leading-5 text-muted-foreground max-[450px]:col-span-1">
            {t('networkTestTool.udp.payloadNote')}
          </p>
          <ToolHeaderField
            label={t('networkTestTool.interface.label')}
            labelId="network-test-interface-label"
            className="col-span-2 max-[450px]:col-span-1"
          >
            <Select
              value={interfaceName || AUTOMATIC_INTERFACE}
              onValueChange={(value) =>
                updateNetworkSettings({
                  interfaceName: value === AUTOMATIC_INTERFACE ? '' : (value ?? ''),
                })
              }
              items={interfaceItems}
            >
              <SelectTrigger
                disabled={running || remoteSourceSelected}
                aria-labelledby="network-test-interface-label"
                className="w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {interfaceItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </ToolHeaderField>
          {!remoteSourceSelected ? (
            <p className="col-span-2 m-0 text-xs leading-5 text-muted-foreground max-[450px]:col-span-1">
              {t('networkTestTool.advanced.routingNote')}
            </p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
