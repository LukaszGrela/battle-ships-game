const SHIP_NAMES: Record<number, string> = {
  5: "Flagship",
  4: "Man-of-war",
  3: "Frigate",
  2: "Brig",
  1: "Sloop",
};

export const getShipName = (size: number) =>
  SHIP_NAMES[size] ?? `${size}-gun ship`;
