import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { TFunction } from 'i18next';
import {
  InspectJSON,
  RepairJSON,
  TransformJSON,
} from '../../../bindings/tinkerkit/jsonpipelineservice';
import { toast } from '../ui/toast';

export type CommentDialogState = null | {
  mode: 'format' | 'minify';
  pane: 'input' | 'result';
};

export function useJsonTransformActions({
  input,
  result,
  setInput,
  setResult,
  inputRef,
  resultRef,
  t,
}: {
  input: string;
  result: string;
  setInput: (value: string) => void;
  setResult: (value: string) => void;
  inputRef: RefObject<string>;
  resultRef: RefObject<string>;
  t: TFunction;
}) {
  const [commentDialog, setCommentDialog] = useState<CommentDialogState>(null);
  const [repairPrompt, setRepairPrompt] = useState(false);
  const [repairing, setRepairing] = useState(false);

  const repairRevisionRef = useRef(0);
  const repairRequestRef = useRef<ReturnType<typeof RepairJSON> | null>(null);
  const transformRevisionRef = useRef(0);
  const transformRequestRef = useRef<ReturnType<typeof TransformJSON> | null>(null);
  const commentInspectionRevisionRef = useRef(0);
  const commentInspectionRequestRef = useRef<ReturnType<typeof InspectJSON> | null>(null);
  const autoFormatRevisionRef = useRef(0);
  const autoFormatRequestRef = useRef<ReturnType<typeof TransformJSON> | null>(null);

  useEffect(
    () => () => {
      repairRevisionRef.current++;
      if (repairRequestRef.current) void repairRequestRef.current.cancel();
      transformRevisionRef.current++;
      if (transformRequestRef.current) void transformRequestRef.current.cancel();
      commentInspectionRevisionRef.current++;
      if (commentInspectionRequestRef.current) void commentInspectionRequestRef.current.cancel();
      autoFormatRevisionRef.current++;
      if (autoFormatRequestRef.current) void autoFormatRequestRef.current.cancel();
    },
    [],
  );

  const reportTransformFailure = (pane: 'input' | 'result', minify: boolean) => {
    if (!minify && pane === 'input') {
      setRepairPrompt(true);
      return;
    }
    toast.add({
      title: t(minify ? 'jsonTool.minifyFailed' : 'jsonTool.formatFailed'),
      description: t('jsonTool.invalidJsonDesc'),
      type: 'error',
    });
  };

  const requestAutoFormat = useCallback((source: string): Promise<string | null> => {
    if (!source.trim()) return Promise.resolve(source);
    const revision = ++autoFormatRevisionRef.current;
    if (autoFormatRequestRef.current) void autoFormatRequestRef.current.cancel();
    const request = TransformJSON({
      source,
      operation: 'autoFormat',
      stripComments: false,
    });
    autoFormatRequestRef.current = request;
    return request
      .then((response) => {
        if (revision !== autoFormatRevisionRef.current) return null;
        return response.error ? source : response.text;
      })
      .catch(() => (revision === autoFormatRevisionRef.current ? source : null))
      .finally(() => {
        if (autoFormatRequestRef.current === request) autoFormatRequestRef.current = null;
      });
  }, []);

  const runTransform = (pane: 'input' | 'result', minify: boolean, stripComments: boolean) => {
    const src = pane === 'input' ? input : result;
    const set = pane === 'input' ? setInput : setResult;
    const revision = ++transformRevisionRef.current;
    if (transformRequestRef.current) void transformRequestRef.current.cancel();
    const request = TransformJSON({
      source: src,
      operation: minify ? 'minify' : 'format',
      stripComments,
    });
    transformRequestRef.current = request;
    void request
      .then((response) => {
        if (
          revision !== transformRevisionRef.current ||
          (pane === 'input' ? inputRef.current : resultRef.current) !== src
        )
          return;
        if (response.error) {
          reportTransformFailure(pane, minify);
          return;
        }
        set(response.text);
      })
      .catch(() => {
        if (revision === transformRevisionRef.current) reportTransformFailure(pane, minify);
      })
      .finally(() => {
        if (transformRequestRef.current === request) transformRequestRef.current = null;
      });
  };

  const requestTransform = (pane: 'input' | 'result', minify: boolean) => {
    const source = pane === 'input' ? input : result;
    const revision = ++commentInspectionRevisionRef.current;
    if (commentInspectionRequestRef.current) void commentInspectionRequestRef.current.cancel();
    const request = InspectJSON(source);
    commentInspectionRequestRef.current = request;
    void request
      .then((response) => {
        if (
          revision !== commentInspectionRevisionRef.current ||
          (pane === 'input' ? inputRef.current : resultRef.current) !== source
        )
          return;
        if (response.hasComment) {
          setCommentDialog({ mode: minify ? 'minify' : 'format', pane });
          return;
        }
        runTransform(pane, minify, false);
      })
      .catch(() => {
        if (revision === commentInspectionRevisionRef.current) runTransform(pane, minify, false);
      })
      .finally(() => {
        if (commentInspectionRequestRef.current === request)
          commentInspectionRequestRef.current = null;
      });
  };

  const repairInput = () => {
    if (!input.trim() || repairing) return;
    const source = input;
    const revision = ++repairRevisionRef.current;
    if (repairRequestRef.current) void repairRequestRef.current.cancel();
    setRepairing(true);
    const request = RepairJSON(source);
    repairRequestRef.current = request;
    void request
      .then((response) => {
        if (revision !== repairRevisionRef.current) return;
        if (response.error) {
          toast.add({
            title: t('jsonTool.repairFailed'),
            description: t('jsonTool.repairFailedDesc'),
            type: 'error',
          });
          return;
        }
        if (!response.changed) {
          toast.add({ title: t('jsonTool.repairNoChange') });
          return;
        }
        setInput(response.text);
        toast.add({ title: t('jsonTool.repaired') });
      })
      .catch(() => {
        if (revision !== repairRevisionRef.current) return;
        toast.add({
          title: t('jsonTool.repairFailed'),
          description: t('jsonTool.repairFailedDesc'),
          type: 'error',
        });
      })
      .finally(() => {
        if (repairRequestRef.current !== request) return;
        repairRequestRef.current = null;
        setRepairing(false);
      });
  };

  return {
    commentDialog,
    setCommentDialog,
    repairPrompt,
    setRepairPrompt,
    repairing,
    requestAutoFormat,
    runTransform,
    requestTransform,
    repairInput,
  };
}
