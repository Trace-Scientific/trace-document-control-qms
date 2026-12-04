export function reviewOutcomeMessage(result: string) {
  switch (result) {
    case "NEXT_REVIEW": return "Review accepted. The next technical review stage is active.";
    case "AWAITING_APPROVAL": return "Technical review completed. Final approval is now active.";
    case "RETURNED_TO_DRAFT": return "Revision returned to draft with the reviewer comment.";
    default: return "Review decision recorded. Check the revision history for its current status.";
  }
}

