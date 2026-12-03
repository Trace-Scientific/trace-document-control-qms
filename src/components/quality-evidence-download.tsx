import { EvidenceDownloadButton } from "./evidence-download-button";

export function QualityEvidenceDownload({ eventId, fileId }: { eventId: string; fileId: string }) {
  return <EvidenceDownloadButton
    endpoint={`/api/quality/events/${eventId}/evidence/${fileId}`}
    label="Download supporting file"
    fallbackName="quality-evidence"
    errorMessage="Supporting file could not be downloaded."
  />;
}
