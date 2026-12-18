import { FC } from "react";
import { Button } from "../Button/Button";
import styles from "./Pagination.module.css";
import { TPaginationProps } from "./types";
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "../icons";

export const Pagination: FC<TPaginationProps> = ({
  currentPage,
  pageCount,
  totalItems,
  firstItem,
  lastItem,
  onPageChange,
  ariaLabel = "Pagination",
}) => {
  if (pageCount <= 1) return null;

  return (
    <nav className={styles.pagination} aria-label={ariaLabel}>
      <span className={styles.status} aria-live="polite">
        {firstItem}-{lastItem} of {totalItems} (Page {currentPage} of{" "}
        {pageCount})
      </span>
      <Button
        className={styles.paginationButton}
        type="secondary"
        size="sm"
        onClick={() => onPageChange(1)}
        disabled={currentPage === 1}
        ariaLabel="First"
      >
        <ChevronFirst />
      </Button>
      <Button
        className={styles.paginationButton}
        type="secondary"
        size="sm"
        onClick={() => onPageChange(Math.max(currentPage - 10, 1))}
        disabled={currentPage === 1}
        ariaLabel="Previous 10"
      >
        <ChevronsLeft />
      </Button>
      <Button
        className={styles.paginationButton}
        type="secondary"
        size="sm"
        onClick={() => onPageChange(Math.max(currentPage - 1, 1))}
        disabled={currentPage === 1}
        ariaLabel="Previous"
      >
        <ChevronLeft />
      </Button>
      <Button
        className={styles.paginationButton}
        type="secondary"
        size="sm"
        onClick={() => onPageChange(Math.min(currentPage + 1, pageCount))}
        disabled={currentPage === pageCount}
        ariaLabel="Next"
      >
        <ChevronRight />
      </Button>
      <Button
        className={styles.paginationButton}
        type="secondary"
        size="sm"
        onClick={() => onPageChange(Math.min(currentPage + 10, pageCount))}
        disabled={currentPage === pageCount}
        ariaLabel="Next 10"
      >
        <ChevronsRight />
      </Button>
      <Button
        className={styles.paginationButton}
        type="secondary"
        size="sm"
        onClick={() => onPageChange(pageCount)}
        disabled={currentPage === pageCount}
        ariaLabel="Last"
      >
        <ChevronLast />
      </Button>
    </nav>
  );
};
