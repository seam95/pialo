export function scheduleNextFrame(callback: () => void): () => void {
    const handle = requestAnimationFrame(callback);
    return () => {
        cancelAnimationFrame(handle);
    };
}

export function scheduleAnimationFrame(callback: FrameRequestCallback): () => void {
    const handle = requestAnimationFrame(callback);
    return () => {
        cancelAnimationFrame(handle);
    };
}
