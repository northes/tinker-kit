import {type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState} from 'react';

type Session = {
    pointerId: number;
    target: Element;
    onMove: (event: PointerEvent) => void;
    onEnd: (canceled: boolean) => void;
};

export function usePointerSession() {
    const session = useRef<Session | null>(null);
    const stopRef = useRef<(canceled: boolean) => void>(() => {
    });
    const [dragging, setDragging] = useState(false);
    const handleMove = useRef((event: PointerEvent) => {
        const current = session.current;
        if (!current || event.pointerId !== current.pointerId) return;
        current.onMove(event);
    }).current;
    const handleUp = useRef((event: PointerEvent) => {
        if (session.current && event.pointerId === session.current.pointerId) stopRef.current(false);
    }).current;
    const handleCancel = useRef((event: PointerEvent) => {
        if (session.current && event.pointerId === session.current.pointerId) stopRef.current(true);
    }).current;
    const handleBlur = useRef(() => stopRef.current(true)).current;
    const handleHidden = useRef(() => {
        if (document.hidden) stopRef.current(true);
    }).current;

    const stop = useCallback(
        (canceled: boolean) => {
            const current = session.current;
            if (!current) return;
            session.current = null;
            setDragging(false);
            try {
                if (current.target.hasPointerCapture(current.pointerId))
                    current.target.releasePointerCapture(current.pointerId);
            } catch {
                /* already released */
            }
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
            window.removeEventListener('pointercancel', handleCancel);
            window.removeEventListener('blur', handleBlur);
            document.removeEventListener('visibilitychange', handleHidden);
            current.onEnd(canceled);
        },
        [handleBlur, handleCancel, handleHidden, handleMove, handleUp],
    );

    stopRef.current = stop;

    useEffect(() => () => stop(true), [stop]);

    const start = useCallback(
        (
            event: ReactPointerEvent,
            onMoveFn: (e: PointerEvent) => void,
            onEnd: (canceled: boolean) => void,
        ) => {
            stop(true);
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            session.current = {
                pointerId: event.pointerId,
                target: event.currentTarget,
                onMove: onMoveFn,
                onEnd,
            };
            setDragging(true);
            window.addEventListener('pointermove', handleMove);
            window.addEventListener('pointerup', handleUp);
            window.addEventListener('pointercancel', handleCancel);
            window.addEventListener('blur', handleBlur);
            document.addEventListener('visibilitychange', handleHidden);
        },
        [handleBlur, handleCancel, handleHidden, handleMove, handleUp, stop],
    );

    return {start, stop, dragging};
}
