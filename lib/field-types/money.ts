import { z } from "zod";
import Decimal from "decimal.js";
import type { FieldTypeDefinition } from "./types";
import { formatWithThousands, isEmptyValue } from "./shared";

const moneyLike = z
  .union([z.string(), z.number()])
  .refine((v) => {
    try {
      new Decimal(v);
      return true;
    } catch {
      return false;
    }
  }, "Must be a valid amount");

export const moneyFieldType: FieldTypeDefinition = {
  key: "money",
  label: "Money",
  buildZod(field) {
    return field.required ? moneyLike : moneyLike.nullable().optional();
  },
  coerce(value) {
    // Money is always stored to 2 decimal places, per NUMERIC(18,2) columns.
    return isEmptyValue(value) ? null : new Decimal(value as Decimal.Value).toFixed(2);
  },
  defaultWidget: "input-money",
  gridCell(value) {
    return { display: formatWithThousands(value, 2), align: "right" };
  },
  filterOperators: ["eq", "gt", "gte", "lt", "lte", "isEmpty", "isNotEmpty"],
};
