"use client";
import {Icon} from "./icon";

export type DocumentContentSection = "library" | "files";

export function DocumentsContentTabs({ section, onSelect }: {
  section: DocumentContentSection;
  onSelect: (section: DocumentContentSection) => void;
}) {
  return <nav className="document-library-tabs" aria-label="Document content sections">
    <button type="button" className={section === "library" ? "active" : ""} aria-current={section === "library" ? "page" : undefined}
      onClick={() => onSelect("library")}><Icon name="file"/><strong>Library</strong></button>
    <button type="button" className={section === "files" ? "active" : ""} aria-current={section === "files" ? "page" : undefined}
      onClick={() => onSelect("files")}><Icon name="folder"/><strong>Files</strong></button>
  </nav>;
}
