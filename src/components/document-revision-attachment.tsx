import type { DocumentDetailVersion } from "@/lib/documents/query";
import { EvidenceDownloadButton } from "./evidence-download-button";

export function DocumentRevisionAttachment({ file }: { file: DocumentDetailVersion["file"] }) {
  if (!file) return null;

  return (
    <section className="content-card">
      <h3>Controlled attachment</h3>
      <p>{file.originalName}</p>
      {file.status === "AVAILABLE" ? (
        <EvidenceDownloadButton
          endpoint={`/api/files/${encodeURIComponent(file.id)}`}
          label="Download attachment"
          accessibleLabel={`Download attachment ${file.originalName}`}
          fallbackName={file.originalName}
          errorMessage="The controlled attachment could not be downloaded."
        />
      ) : (
        <p>This attachment is unavailable for download.</p>
      )}
    </section>
  );
}
