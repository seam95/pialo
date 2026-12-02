import type { Metadata, Session } from '@/lib/pi/model';

type SessionMetadataRecord = Metadata;
const getSessionMetadata = (session: Session | null | undefined): SessionMetadataRecord => session?.metadata ?? {};

type BtwMetadata = {
  kind?: string;
  originalSessionID?: string;
  btwSessionID?: string;
  btwBoundaryMessageID?: string;
  btwPromoted?: boolean;
};

const getPialoMetadata = (metadata: SessionMetadataRecord): BtwMetadata => {
  const value = metadata.pialo;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  // SAFETY: session metadata is persisted, externally writable data; this is
  // its parsing boundary. `BtwMetadata` only declares optional fields and
  // every reader re-validates the field it consumes in `nonEmpty`.
  return value as BtwMetadata;
};

const nonEmpty = (value: string | undefined): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value : null;

export const getBtwSessionIDFromMetadata = (metadata: SessionMetadataRecord): string | null =>
  nonEmpty(getPialoMetadata(metadata).btwSessionID);

export const getBtwSessionID = (session: Session | null | undefined): string | null =>
  getBtwSessionIDFromMetadata(getSessionMetadata(session));

export const wasPromotedBtwSession = (session: Session | null | undefined): boolean =>
  getPialoMetadata(getSessionMetadata(session)).btwPromoted === true;

export const isBtwSession = (session: Session | null | undefined): boolean =>
  getPialoMetadata(getSessionMetadata(session)).kind === 'btw'
  && Boolean(getBtwOriginalSessionID(session));

export const getBtwOriginalSessionID = (session: Session | null | undefined): string | null => {
  const pialo = getPialoMetadata(getSessionMetadata(session));
  return pialo.kind === 'btw' ? nonEmpty(pialo.originalSessionID) : null;
};

export const getBtwBoundaryMessageID = (session: Session | null | undefined): string | null => {
  const pialo = getPialoMetadata(getSessionMetadata(session));
  return pialo.kind === 'btw' ? nonEmpty(pialo.btwBoundaryMessageID) : null;
};

export const withBtwSessionLink = (
  metadata: SessionMetadataRecord,
  btwSessionID: string,
): SessionMetadataRecord => ({
  ...metadata,
  pialo: {
    ...getPialoMetadata(metadata),
    btwSessionID,
  },
});

export const withBtwSessionMarker = (
  metadata: SessionMetadataRecord,
  originalSessionID: string,
  boundaryMessageID: string | null,
): SessionMetadataRecord => {
  const pialo: BtwMetadata = { kind: 'btw', originalSessionID };
  if (boundaryMessageID) pialo.btwBoundaryMessageID = boundaryMessageID;
  return { ...metadata, pialo };
};

export const withoutBtwSessionMarker = (metadata: SessionMetadataRecord): SessionMetadataRecord => {
  const pialo = getPialoMetadata(metadata);
  if (pialo.kind !== 'btw') return metadata;
  const rest: BtwMetadata = { ...pialo };
  delete rest.kind;
  delete rest.btwBoundaryMessageID;
  rest.btwPromoted = true;
  return { ...metadata, pialo: rest };
};

export const replaceBtwSessionLink = (
  metadata: SessionMetadataRecord,
  expectedBtwSessionID: string,
  replacementBtwSessionID: string | null,
): SessionMetadataRecord => {
  const pialo = getPialoMetadata(metadata);
  if (pialo.btwSessionID !== expectedBtwSessionID) return metadata;
  return replacementBtwSessionID
    ? withBtwSessionLink(metadata, replacementBtwSessionID)
    : withoutBtwSessionLink(metadata, expectedBtwSessionID);
};

export const withoutBtwSessionLink = (
  metadata: SessionMetadataRecord,
  btwSessionID: string,
): SessionMetadataRecord => {
  const pialo = getPialoMetadata(metadata);
  if (pialo.btwSessionID !== btwSessionID) return metadata;
  const rest: BtwMetadata = { ...pialo };
  delete rest.btwSessionID;
  const next: SessionMetadataRecord = { ...metadata };
  if (Object.keys(rest).length > 0) {
    next.pialo = rest;
  } else {
    delete next.pialo;
  }
  return next;
};
