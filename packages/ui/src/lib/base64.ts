type Base64CapableUint8Array = Uint8ArrayConstructor & {
  fromBase64?: (input: string) => Uint8Array;
};

export function decodeBase64Bytes(payload: string): Uint8Array {
  // SAFETY: Modern runtimes optionally expose Uint8Array.fromBase64; fall back to atob when absent.
  const fromBase64 = (Uint8Array as Base64CapableUint8Array).fromBase64;
  if (fromBase64) return fromBase64(payload);
  return Uint8Array.from(atob(payload), (char) => char.charCodeAt(0));
}
