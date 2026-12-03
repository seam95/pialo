export function scheduleNextFrame(callback: () => void): () => void {
    const handle = requestAnimationFrame(callback);
    return () => {
        cancelAnimationFrame(handle);
    };
}
