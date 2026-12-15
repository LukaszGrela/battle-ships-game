import { FC } from "react";
import { Button, TButtonProps } from "../../Button";

export const BackToLobby: FC<
  Pick<TButtonProps, "onClick" | "disabled" | "type">
> = ({ onClick, disabled, type = "secondary" }) => {
  return (
    <Button type={type} onClick={onClick} disabled={disabled}>
      Back to the tavern
    </Button>
  );
};
