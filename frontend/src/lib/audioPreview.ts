import { useCallback, useEffect, useRef, useState } from 'react';

import {
  getAudioConvertBackend,
  type AudioPreviewMode,
  type AudioPreviewRequest,
} from './audioConvertBackend';

export type { AudioPreviewMode, AudioPreviewRequest };

export type AudioPreviewState = {
  path: string;
  mode: AudioPreviewMode | null;
  // 当前目标实际使用的参数；调用方可据此判断参数是否已过期。
  request: AudioPreviewRequest | null;
  // 正在等后端返回试听地址（调整后的音频要先转码）。
  preparing: boolean;
  playing: boolean;
  // 0–1，播放进度；暂停后保留，切换目标时复位。
  progress: number;
};

export const EMPTY_AUDIO_PREVIEW_STATE: AudioPreviewState = {
  path: '',
  mode: null,
  request: null,
  preparing: false,
  playing: false,
  progress: 0,
};

export type AudioPreviewController = {
  state: AudioPreviewState;
  toggle: (request: AudioPreviewRequest) => void;
  stop: () => void;
  // 音量百分比（0–200），只改 GainNode，不重启播放。
  setVolume: (percent: number) => void;
};

// 源文件只按路径复用；调整后音频还要按转码参数区分，参数变了就要重新准备。
function previewKey(request: AudioPreviewRequest) {
  if (request.mode === 'source') return `${request.path}\u0000source`;
  return [
    request.path,
    'adjusted',
    request.format,
    request.bitrateKbps,
    request.sampleRate,
    request.channels,
  ].join('\u0000');
}

function clampVolume(percent: number) {
  return Math.min(Math.max(percent, 0), 200) / 100;
}

/**
 * 共享一个 <audio> 与一条 WebAudio 增益链的试听引擎。
 * 同时只播放一条；准备请求串行化，新点击会取代仍在排队的旧目标。
 */
export function useAudioPreview(onError: (error?: unknown) => void): AudioPreviewController {
  const [state, setState] = useState<AudioPreviewState>(EMPTY_AUDIO_PREVIEW_STATE);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  // 当前已准备完成、可直接播放的目标及其地址。
  const activeRef = useRef<{ key: string; url: string } | null>(null);
  // 正在准备的目标；同一目标重复点击时不再排队。
  const preparingKeyRef = useRef('');
  // 请求序号：新目标会让旧请求的结果失效。
  const requestSeqRef = useRef(0);
  // 串行队列：保证同一时刻只有一个 PreparePreview 在跑。
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const volumeRef = useRef(1);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const applyGain = useCallback(() => {
    const gain = gainRef.current;
    const context = contextRef.current;
    if (!gain || !context) return;
    // 很短的平滑时间常数：拖动滑块时没有阶跃噪声，听感上仍是即时变化。
    gain.gain.setTargetAtTime(volumeRef.current, context.currentTime, 0.01);
  }, []);

  const setVolume = useCallback(
    (percent: number) => {
      volumeRef.current = clampVolume(percent);
      applyGain();
    },
    [applyGain],
  );

  // 必须在用户点击的同一事件里创建 AudioContext；等后端返回后再建会被自动播放策略挂起。
  const ensureGraph = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!contextRef.current) {
      const context = new AudioContext();
      const source = context.createMediaElementSource(audio);
      const gain = context.createGain();
      source.connect(gain);
      gain.connect(context.destination);
      gain.gain.value = volumeRef.current;
      contextRef.current = context;
      gainRef.current = gain;
    }
    if (contextRef.current.state === 'suspended') {
      void contextRef.current.resume().catch(() => {});
    }
  }, []);

  const startAudio = useCallback(
    async (url: string, seq: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const absolute = new URL(url, window.location.href).href;
      if (audio.src !== absolute) audio.src = absolute;
      ensureGraph();
      applyGain();
      await audio.play();
      if (seq !== requestSeqRef.current) {
        // 播放启动期间已被别的目标取代：立刻收回，避免旧音频抢着响。
        audio.pause();
        return;
      }
      setState((current) => ({ ...current, preparing: false, playing: true }));
    },
    [applyGain, ensureGraph],
  );

  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';

    const handleTimeUpdate = () => {
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
      setState((current) =>
        current.path
          ? { ...current, progress: Math.min(audio.currentTime / audio.duration, 1) }
          : current,
      );
    };
    const handleEnded = () => {
      // 回到开头再保留目标，下一次点击播放即从头开始，不需要重新准备。
      audio.currentTime = 0;
      setState((current) => ({ ...current, playing: false, progress: 0 }));
    };
    const handleError = () => {
      if (!activeRef.current) return;
      activeRef.current = null;
      preparingKeyRef.current = '';
      requestSeqRef.current += 1;
      setState(EMPTY_AUDIO_PREVIEW_STATE);
      onErrorRef.current();
    };

    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('error', handleError);
    audioRef.current = audio;

    return () => {
      requestSeqRef.current += 1;
      preparingKeyRef.current = '';
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('error', handleError);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audioRef.current = null;
      activeRef.current = null;

      const context = contextRef.current;
      contextRef.current = null;
      gainRef.current = null;
      if (context) void context.close().catch(() => {});

      // 离开标签时清理本次会话的试听临时文件；清理失败只影响缓存，不打扰用户。
      void getAudioConvertBackend()
        .then((backend) => backend.releasePreviews())
        .catch(() => {});
    };
  }, []);

  const toggle = useCallback(
    (request: AudioPreviewRequest) => {
      const audio = audioRef.current;
      if (!audio) return;
      ensureGraph();

      const key = previewKey(request);
      const active = activeRef.current;

      // 已在播放或暂停中的同一目标：暂停 / 原位继续，不重新准备。
      if (active?.key === key) {
        if (!audio.paused) {
          audio.pause();
          setState((current) => ({ ...current, playing: false }));
          return;
        }
        const seq = ++requestSeqRef.current;
        preparingKeyRef.current = '';
        void startAudio(active.url, seq).catch((error) => {
          if (seq !== requestSeqRef.current) return;
          activeRef.current = null;
          setState(EMPTY_AUDIO_PREVIEW_STATE);
          onErrorRef.current(error);
        });
        return;
      }

      // 同一目标还在准备中，重复点击不再排一次队。
      if (preparingKeyRef.current === key) return;

      const seq = ++requestSeqRef.current;
      preparingKeyRef.current = key;
      activeRef.current = null;
      audio.pause();
      audio.currentTime = 0;
      setState({
        path: request.path,
        mode: request.mode,
        request,
        preparing: true,
        playing: false,
        progress: 0,
      });

      const prepare = async () => {
        // 排队期间已被更新的点击取代，就不再占用后端。
        if (seq !== requestSeqRef.current) return;
        try {
          const backend = await getAudioConvertBackend();
          const preview = await backend.preparePreview({
            path: request.path,
            mode: request.mode,
            format: request.format,
            bitrateKbps: request.bitrateKbps,
            sampleRate: request.sampleRate,
            channels: request.channels,
          });
          if (seq !== requestSeqRef.current) return;
          if (preparingKeyRef.current === key) preparingKeyRef.current = '';
          activeRef.current = { key, url: preview.url };
          await startAudio(preview.url, seq);
        } catch (error) {
          if (seq !== requestSeqRef.current) return;
          if (preparingKeyRef.current === key) preparingKeyRef.current = '';
          activeRef.current = null;
          setState(EMPTY_AUDIO_PREVIEW_STATE);
          onErrorRef.current(error);
        }
      };
      queueRef.current = queueRef.current.then(prepare, prepare);
    },
    [ensureGraph, startAudio],
  );

  const stop = useCallback(() => {
    const audio = audioRef.current;
    requestSeqRef.current += 1;
    preparingKeyRef.current = '';
    activeRef.current = null;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
    setState(EMPTY_AUDIO_PREVIEW_STATE);
  }, []);

  return { state, toggle, stop, setVolume };
}
