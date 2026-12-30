export type TPaginationProps = {
  currentPage: number;
  pageCount: number;
  totalItems: number;
  firstItem: number;
  lastItem: number;
  onPageChange: (page: number) => void;
  ariaLabel?: string;
};
