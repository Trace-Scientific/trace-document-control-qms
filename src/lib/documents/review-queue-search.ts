export interface SearchableReview {
  documentNumber: string;
  title: string;
  revisionLabel: string;
}

export function matchesReviewSearch(review: SearchableReview, search: string): boolean {
  const query = search.trim().toLocaleLowerCase();
  if (!query) return true;
  return [review.documentNumber, review.title, review.revisionLabel, `v${review.revisionLabel}`]
    .some((value) => value.toLocaleLowerCase().includes(query));
}
