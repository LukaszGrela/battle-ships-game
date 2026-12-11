import styles from "./AnchorEmblem.module.css";
import { FC } from "react";
import { classNames } from "../../utils/classNames";

export const AnchorEmblem: FC<{ className?: string }> = ({ className }) => {
  return (
    <div
      className={classNames(styles.AnchorEmblem, className)}
      aria-hidden="true"
    >
      <img alt="" src="/assets/gold-anchor-64.png" />
    </div>
  );
};
