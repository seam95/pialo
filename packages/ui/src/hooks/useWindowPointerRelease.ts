import * as React from 'react';

export interface WindowPointerReleaseOptions {
  pointerId: number | null;
  onRelease: () => void;
}

export const useWindowPointerRelease = ({ pointerId, onRelease }: WindowPointerReleaseOptions): void => {
  React.useEffect(() => {
    if (pointerId === null) return;
    const handlePointer = (event: PointerEvent) => {
      if (event.pointerId === pointerId) onRelease();
    };
    const handleBlur = () => onRelease();
    window.addEventListener('pointerup', handlePointer);
    window.addEventListener('pointercancel', handlePointer);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('pointerup', handlePointer);
      window.removeEventListener('pointercancel', handlePointer);
      window.removeEventListener('blur', handleBlur);
    };
  }, [onRelease, pointerId]);
};
