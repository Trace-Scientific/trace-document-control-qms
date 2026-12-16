"use client";

export type DocumentContentSection = "library" | "files";

export function DocumentsContentTabs({ section, onSelect }: {
  section: DocumentContentSection;
  onSelect: (section: DocumentContentSection) => void;
}) {
  return <nav className="qms-subsection-nav" aria-label="Document content sections">
    <button type="button" className={section === "library" ? "active" : ""} aria-current={section === "library" ? "page" : undefined}
      onClick={() => onSelect("library")}><strong>Library</strong></button>
    <button type="button" className={section === "files" ? "active" : ""} aria-current={section === "files" ? "page" : undefined}
      onClick={() => onSelect("files")}><strong>Files</strong></button>
  </nav>;
}
