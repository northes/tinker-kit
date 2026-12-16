import { useTranslation } from 'react-i18next';
import { Code } from '@phosphor-icons/react';
import { ToolHeaderField } from '../shared';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Input } from '../ui/input';
import { ScrollArea } from '../ui/scroll-area';
import { Switch } from '../ui/switch';
import { Textarea } from '../ui/textarea';
import { HTTP_METHOD_PRESETS, type NetworkTestOptions } from './types-and-utils';

export function NetworkTestRequestDialog({
  open,
  onOpenChange,
  running,
  curlCommand,
  onCurlCommandChange,
  onImportCurl,
  method,
  headers,
  hasBody,
  body,
  updateNetworkSettings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  running: boolean;
  curlCommand: string;
  onCurlCommandChange: (value: string) => void;
  onImportCurl: () => void;
  method: string;
  headers: string;
  hasBody: boolean;
  body: string;
  updateNetworkSettings: (patch: Partial<NetworkTestOptions>, persist?: boolean) => void;
}) {
  const { t } = useTranslation();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid max-h-[min(720px,calc(100dvh-2rem))] min-h-0 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('networkTestTool.requestSettings.title')}</DialogTitle>
        </DialogHeader>
        <ScrollArea className="min-h-0 -m-1 p-1">
          <div className="grid gap-4">
            <ToolHeaderField
              label={t('networkTestTool.curl.label')}
              htmlFor="network-test-curl-command"
            >
              <Textarea
                id="network-test-curl-command"
                value={curlCommand}
                onChange={(event) => onCurlCommandChange(event.target.value)}
                disabled={running}
                placeholder={t('networkTestTool.curl.placeholder')}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                rows={4}
                className="max-h-40 min-h-24 resize-y overflow-auto font-mono text-xs"
              />
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onImportCurl}
                  disabled={running || !curlCommand.trim()}
                >
                  <Code weight="regular" />
                  {t('networkTestTool.curl.parse')}
                </Button>
              </div>
            </ToolHeaderField>
            <ToolHeaderField
              label={t('networkTestTool.requestSettings.method')}
              htmlFor="network-test-http-method"
            >
              <Input
                id="network-test-http-method"
                list="network-test-http-method-options"
                value={method}
                onChange={(event) => updateNetworkSettings({ method: event.target.value })}
                disabled={running}
                placeholder={t('networkTestTool.requestSettings.methodPlaceholder')}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                className="font-mono text-xs"
              />
              <datalist id="network-test-http-method-options">
                {HTTP_METHOD_PRESETS.map((httpMethod) => (
                  <option key={httpMethod} value={httpMethod} />
                ))}
              </datalist>
            </ToolHeaderField>
            <ToolHeaderField
              label={t('networkTestTool.requestSettings.headers')}
              htmlFor="network-test-http-headers"
            >
              <Textarea
                id="network-test-http-headers"
                value={headers}
                onChange={(event) => updateNetworkSettings({ headers: event.target.value })}
                disabled={running}
                placeholder={t('networkTestTool.requestSettings.headersPlaceholder')}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                rows={5}
                className="max-h-40 min-h-28 resize-y overflow-auto font-mono text-xs"
              />
            </ToolHeaderField>
            <ToolHeaderField
              label={t('networkTestTool.requestSettings.sendBody')}
              labelId="network-test-http-has-body-label"
            >
              <div className="flex min-h-8 items-center justify-between gap-3">
                <span className="text-xs leading-5 text-muted-foreground">
                  {t('networkTestTool.requestSettings.sendBodyNote')}
                </span>
                <Switch
                  checked={hasBody}
                  onCheckedChange={(checked) =>
                    updateNetworkSettings({ hasBody: checked === true })
                  }
                  disabled={running}
                  size="sm"
                  aria-labelledby="network-test-http-has-body-label"
                />
              </div>
            </ToolHeaderField>
            <ToolHeaderField
              label={t('networkTestTool.requestSettings.body')}
              htmlFor="network-test-http-body"
            >
              <Textarea
                id="network-test-http-body"
                value={body}
                onChange={(event) =>
                  updateNetworkSettings({ body: event.target.value, hasBody: true })
                }
                disabled={running || !hasBody}
                placeholder={t('networkTestTool.requestSettings.bodyPlaceholder')}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                rows={5}
                className="max-h-40 min-h-28 resize-y overflow-auto font-mono text-xs"
              />
            </ToolHeaderField>
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
