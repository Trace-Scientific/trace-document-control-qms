import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { DocumentRevisionAttachment } from "./document-revision-attachment";

vi.mock("./evidence-download-button", () => ({
  EvidenceDownloadButton: ({ endpoint, accessibleLabel }: { endpoint: string; accessibleLabel: string }) => (
    <button data-endpoint={endpoint} aria-label={accessibleLabel} type="button">Download attachment</button>
  ),
}));

const file = {
  id: "a05179f7-5581-4ad1-9d08-74e7c7177040",
  originalName: "Synthetic scan result.txt",
  mimeType: "text/plain",
  sha256: "a".repeat(64),
  status: "AVAILABLE",
};

test("shows the exact revision attachment and uses the existing audited file route", () => {
  const markup = renderToStaticMarkup(<DocumentRevisionAttachment file={file} />);
  expect(markup).toContain("Controlled attachment");
  expect(markup).toContain('aria-label="Download attachment Synthetic scan result.txt"');
  expect(markup).toContain(`data-endpoint="/api/files/${file.id}"`);
});

test("shows an unavailable attachment without exposing a download control", () => {
  const markup = renderToStaticMarkup(<DocumentRevisionAttachment file={{ ...file, status: "QUARANTINED" }} />);
  expect(markup).toContain(file.originalName);
  expect(markup).toContain("This attachment is unavailable for download.");
  expect(markup).not.toContain("<button");
});

test("omits attachment controls for a revision without a file", () => {
  expect(renderToStaticMarkup(<DocumentRevisionAttachment file={null} />)).toBe("");
});
