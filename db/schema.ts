import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  numeric,
  jsonb,
  timestamp,
  date,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  role: text("role", { enum: ["admin", "operator", "viewer"] })
    .notNull()
    .default("viewer"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const entity = pgTable("entity", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
  icon: text("icon"),
  isSystem: boolean("is_system").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const entityField = pgTable(
  "entity_field",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entity.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    dataType: text("data_type").notNull(),
    required: boolean("required").notNull().default(false),
    isUnique: boolean("is_unique").notNull().default(false),
    defaultValue: jsonb("default_value"),
    options: jsonb("options"),
    refEntityId: uuid("ref_entity_id").references((): AnyPgColumn => entity.id),
    refDisplayFieldId: uuid("ref_display_field_id").references((): AnyPgColumn => entityField.id),
    isBalanceField: boolean("is_balance_field").notNull().default(false),
    numericScale: integer("numeric_scale"),
    min: numeric("min", { precision: 18, scale: 4 }),
    max: numeric("max", { precision: 18, scale: 4 }),
    regex: text("regex"),
    sortOrder: integer("sort_order").notNull().default(0),
    isSystem: boolean("is_system").notNull().default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("entity_field_entity_key_active_idx")
      .on(table.entityId, table.key)
      .where(sql`${table.deletedAt} IS NULL`),
  ]
);

export const record = pgTable("record", {
  id: uuid("id").primaryKey().defaultRandom(),
  entityId: uuid("entity_id")
    .notNull()
    .references(() => entity.id, { onDelete: "restrict" }),
  data: jsonb("data").notNull().default({}),
  balanceVersion: integer("balance_version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by").references(() => users.id),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const form = pgTable("form", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  entityId: uuid("entity_id").references(() => entity.id),
  // Optional repeating "line items" section, bound to a child entity that
  // references the primary entity back via `lineItemsRefFieldKey`.
  lineItemsEntityId: uuid("line_items_entity_id").references(() => entity.id),
  lineItemsRefFieldKey: text("line_items_ref_field_key"),
  status: text("status", { enum: ["draft", "published"] })
    .notNull()
    .default("draft"),
  version: integer("version").notNull().default(1),
  layout: jsonb("layout"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const formField = pgTable("form_field", {
  id: uuid("id").primaryKey().defaultRandom(),
  formId: uuid("form_id")
    .notNull()
    .references(() => form.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  widget: text("widget").notNull(),
  bindingType: text("binding_type", { enum: ["input", "lookup", "constant", "computed"] }).notNull(),
  entityFieldId: uuid("entity_field_id").references(() => entityField.id),
  refEntityId: uuid("ref_entity_id").references(() => entity.id),
  required: boolean("required").notNull().default(false),
  defaultValue: jsonb("default_value"),
  visibilityRule: jsonb("visibility_rule"),
  validation: jsonb("validation"),
  colSpan: integer("col_span").notNull().default(12),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const formEffect = pgTable("form_effect", {
  id: uuid("id").primaryKey().defaultRandom(),
  formId: uuid("form_id")
    .notNull()
    .references(() => form.id, { onDelete: "cascade" }),
  sortOrder: integer("sort_order").notNull().default(0),
  effectType: text("effect_type", {
    enum: ["create_record", "update_record", "increment", "decrement", "post_transaction", "validate"],
  }).notNull(),
  targetEntityId: uuid("target_entity_id").references(() => entity.id),
  targetFieldId: uuid("target_field_id").references(() => entityField.id),
  targetSelector: jsonb("target_selector"),
  valueExpr: text("value_expr"),
  conditionExpr: text("condition_expr"),
  direction: text("direction", { enum: ["debit", "credit"] }),
});

export const transaction = pgTable("transaction", {
  id: uuid("id").primaryKey().defaultRandom(),
  txnDate: date("txn_date").notNull(),
  formId: uuid("form_id").references(() => form.id, { onDelete: "set null" }),
  formNameSnapshot: text("form_name_snapshot").notNull(),
  entityId: uuid("entity_id").references(() => entity.id),
  recordId: uuid("record_id").references(() => record.id),
  counterpartyLabel: text("counterparty_label"),
  direction: text("direction", { enum: ["debit", "credit"] }).notNull(),
  amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
  balanceAfter: numeric("balance_after", { precision: 18, scale: 2 }),
  meta: jsonb("meta"),
  reversalOfId: uuid("reversal_of_id").references((): AnyPgColumn => transaction.id),
  idempotencyKey: text("idempotency_key").unique(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorId: uuid("actor_id").references(() => users.id),
  action: text("action").notNull(),
  tableName: text("table_name").notNull(),
  rowId: uuid("row_id"),
  before: jsonb("before"),
  after: jsonb("after"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

export type Entity = typeof entity.$inferSelect;
export type EntityField = typeof entityField.$inferSelect;
export type Record_ = typeof record.$inferSelect;
export type Form = typeof form.$inferSelect;
export type FormField = typeof formField.$inferSelect;
export type FormEffect = typeof formEffect.$inferSelect;
export type Transaction = typeof transaction.$inferSelect;
export type AuditLog = typeof auditLog.$inferSelect;
export type User = typeof users.$inferSelect;
