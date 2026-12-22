export function repeatEncodedMouseData(encoded: string, count: number): string {
  if (!encoded || count <= 0) return '';
  if (count === 1) return encoded;
  return encoded.repeat(count);
}
