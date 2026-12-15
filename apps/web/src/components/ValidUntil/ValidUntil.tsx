import styles from "./ValidUntil.module.css";
import { FC } from "react";
import { Hourglass } from "../icons";
import { classNames } from "../../utils/classNames";

export const ValidUntil: FC<{
  className?: string;
  expires: Date;
  label?: string;
}> = ({ className, expires, label = "Valid until" }) => {
  return (
    <div className={classNames(styles.ValidUntil, className)}>
      <Hourglass />
      <span className={styles.ValidUntil_label}>
        <span>{label}</span>
        {expires.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })}
      </span>
    </div>
  );
};
