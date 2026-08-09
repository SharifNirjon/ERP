import { and, eq, isNull, sql } from "drizzle-orm";
import { db, pool } from "./index";
import { entity, entityField, record, users, form as formTable, formEffect, type EntityField } from "./schema";
import { hashPassword } from "@/lib/auth/password";
import { ensureUniqueIndex, ensureAutonumberSequence } from "@/lib/db/dynamic-constraints";

async function upsertUser(email: string, name: string, role: "admin" | "operator" | "viewer", password: string) {
  const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing) return existing;
  const passwordHash = await hashPassword(password);
  const [created] = await db.insert(users).values({ email, name, role, passwordHash }).returning();
  console.log(`  created user ${email} (${role}) — password: ${password}`);
  return created;
}

async function upsertEntity(key: string, name: string, description?: string) {
  const [existing] = await db.select().from(entity).where(eq(entity.key, key)).limit(1);
  if (existing) return existing;
  const [created] = await db.insert(entity).values({ key, name, description }).returning();
  console.log(`  created entity "${name}"`);
  return created;
}

interface SeedField {
  key: string;
  label: string;
  dataType: string;
  required?: boolean;
  isUnique?: boolean;
  isBalanceField?: boolean;
  numericScale?: number;
  options?: string[];
  refEntityId?: string;
  refDisplayFieldId?: string;
  sortOrder: number;
}

async function upsertField(entityId: string, def: SeedField): Promise<EntityField> {
  const [existing] = await db
    .select()
    .from(entityField)
    .where(and(eq(entityField.entityId, entityId), eq(entityField.key, def.key), isNull(entityField.deletedAt)))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(entityField)
    .values({
      entityId,
      key: def.key,
      label: def.label,
      dataType: def.dataType,
      required: def.required ?? false,
      isUnique: def.isUnique ?? false,
      isBalanceField: def.isBalanceField ?? false,
      numericScale: def.numericScale,
      options: def.options,
      refEntityId: def.refEntityId,
      refDisplayFieldId: def.refDisplayFieldId,
      sortOrder: def.sortOrder,
    })
    .returning();
  console.log(`    created field "${def.label}" (${def.dataType})`);

  if (created.isUnique) await ensureUniqueIndex(created);
  if (created.dataType === "autonumber") await ensureAutonumberSequence(created);

  return created;
}

async function upsertRecordBy(
  entityId: string,
  matchKey: string,
  matchValue: string,
  data: Record<string, unknown>,
  label: string
) {
  const [existing] = await db
    .select()
    .from(record)
    .where(and(eq(record.entityId, entityId), sql`${record.data} ->> ${matchKey} = ${matchValue}`))
    .limit(1);
  if (existing) return existing;
  const [created] = await db.insert(record).values({ entityId, data }).returning();
  console.log(`  created ${label}`);
  return created;
}

function ref(rec: { id: string }, label: string) {
  return { recordId: rec.id, label };
}

/** Like upsertRecordBy, but matches on a reference-typed field's nested recordId (data->key->>'recordId'). */
async function upsertRecordByRef(
  entityId: string,
  refKey: string,
  refRecordId: string,
  data: Record<string, unknown>,
  label: string
) {
  const [existing] = await db
    .select()
    .from(record)
    .where(and(eq(record.entityId, entityId), sql`${record.data} -> ${refKey} ->> 'recordId' = ${refRecordId}`))
    .limit(1);
  if (existing) return existing;
  const [created] = await db.insert(record).values({ entityId, data }).returning();
  console.log(`  created ${label}`);
  return created;
}

async function main() {
  console.log("Seeding users...");
  await upsertUser("admin@rbank.test", "Admin", "admin", "admin12345");
  await upsertUser("operator@rbank.test", "Operator", "operator", "operator12345");
  await upsertUser("viewer@rbank.test", "Viewer", "viewer", "viewer12345");

  console.log("Seeding entities...");
  const accountHolder = await upsertEntity("account_holder", "Account Holder", "Bank account holders");
  const money = await upsertEntity("money", "Money", "Control account — total balance across all accounts");

  console.log("  Account Holder fields...");
  const uidField = await upsertField(accountHolder.id, { key: "uid", label: "UID", dataType: "autonumber", sortOrder: 0 });
  await upsertField(accountHolder.id, { key: "name", label: "Name", dataType: "text", required: true, sortOrder: 1 });
  await upsertField(accountHolder.id, { key: "nid", label: "NID", dataType: "text", required: true, isUnique: true, sortOrder: 2 });
  await upsertField(accountHolder.id, { key: "acc_no", label: "Acc. No", dataType: "text", required: true, isUnique: true, sortOrder: 3 });
  await upsertField(accountHolder.id, {
    key: "cur_balance",
    label: "Cur. Balance",
    dataType: "money",
    numericScale: 2,
    isBalanceField: true,
    sortOrder: 4,
  });

  console.log("  Money fields...");
  await upsertField(money.id, { key: "currency", label: "Currency", dataType: "text", required: true, sortOrder: 0 });
  await upsertField(money.id, {
    key: "current_balance",
    label: "Current Balance",
    dataType: "money",
    numericScale: 2,
    isBalanceField: true,
    sortOrder: 1,
  });

  console.log("Seeding records...");
  const holders = [
    { uid: 1, name: "Souvik", nid: "1234", acc_no: "32341121", cur_balance: "30000.00" },
    { uid: 2, name: "Shafayet", nid: "1244", acc_no: "1891489", cur_balance: "50000.00" },
    { uid: 3, name: "Nirjon", nid: "1239", acc_no: "8180928", cur_balance: "60000.00" },
  ];

  for (const holder of holders) {
    const [existing] = await db
      .select()
      .from(record)
      .where(and(eq(record.entityId, accountHolder.id), sql`${record.data} ->> 'nid' = ${holder.nid}`))
      .limit(1);
    if (existing) continue;
    await db.insert(record).values({ entityId: accountHolder.id, data: holder });
    console.log(`  created account holder "${holder.name}"`);
  }
  // Fixed UIDs above are spec-exact; fast-forward the sequence so future creates continue from 4.
  await ensureAutonumberSequence(uidField);
  const uidSeqName = `autonum_${uidField.id.replace(/-/g, "")}`;
  await db.execute(sql`SELECT setval(${uidSeqName}::regclass, ${holders.length})`);

  const [existingMoney] = await db
    .select()
    .from(record)
    .where(and(eq(record.entityId, money.id), isNull(record.deletedAt)))
    .limit(1);
  if (!existingMoney) {
    await db.insert(record).values({ entityId: money.id, data: { currency: "BDT", current_balance: "140000.00" } });
    console.log("  created Money singleton (BDT 140,000.00)");
  }

  console.log("Done. Control-account invariant: 30,000 + 50,000 + 60,000 = 140,000.");

  // --- Sales / Purchase / Stock module -----------------------------------
  // Built entirely as entities/fields/records through the same engine as
  // Account Holder/Money above — nothing here is a special-cased "invoice"
  // feature in app/ or lib/. Below, Purchase Invoice and Sales Invoice are
  // also wired up as real published Forms with Effects (stock auto
  // increments/decrements on save) — see the "Seeding forms..." section.
  console.log("Seeding Sales/Purchase/Stock entities...");

  const product = await upsertEntity("product", "Product", "Items bought and sold");
  const customer = await upsertEntity("customer", "Customer", "Sales customers");
  const vendor = await upsertEntity("vendor", "Vendor", "Purchase suppliers");
  const salesInvoice = await upsertEntity("sales_invoice", "Sales Invoice", "Invoice headers for sales to customers");
  const salesInvoiceLine = await upsertEntity("sales_invoice_line", "Sales Invoice Line", "Line items on a sales invoice");
  const purchaseInvoice = await upsertEntity("purchase_invoice", "Purchase Invoice", "Invoice headers for purchases from vendors");
  const purchaseInvoiceLine = await upsertEntity("purchase_invoice_line", "Purchase Invoice Line", "Line items on a purchase invoice");

  console.log("  Product fields...");
  await upsertField(product.id, { key: "sku", label: "SKU", dataType: "text", required: true, isUnique: true, sortOrder: 0 });
  await upsertField(product.id, { key: "name", label: "Name", dataType: "text", required: true, sortOrder: 1 });
  await upsertField(product.id, { key: "unit", label: "Unit", dataType: "text", sortOrder: 2 });
  await upsertField(product.id, { key: "unit_price", label: "Unit Price", dataType: "money", numericScale: 2, sortOrder: 3 });
  const curStockField = await upsertField(product.id, { key: "cur_stock", label: "Cur. Stock", dataType: "decimal", numericScale: 2, sortOrder: 4 });
  await upsertField(product.id, { key: "reorder_level", label: "Reorder Level", dataType: "decimal", numericScale: 2, sortOrder: 5 });

  console.log("  Customer fields...");
  await upsertField(customer.id, { key: "name", label: "Name", dataType: "text", required: true, sortOrder: 0 });
  await upsertField(customer.id, { key: "phone", label: "Phone", dataType: "phone", sortOrder: 1 });
  await upsertField(customer.id, { key: "email", label: "Email", dataType: "email", sortOrder: 2 });
  await upsertField(customer.id, { key: "address", label: "Address", dataType: "textarea", sortOrder: 3 });

  console.log("  Vendor fields...");
  await upsertField(vendor.id, { key: "name", label: "Name", dataType: "text", required: true, isUnique: true, sortOrder: 0 });
  await upsertField(vendor.id, { key: "phone", label: "Phone", dataType: "phone", sortOrder: 1 });
  await upsertField(vendor.id, { key: "email", label: "Email", dataType: "email", sortOrder: 2 });
  await upsertField(vendor.id, { key: "address", label: "Address", dataType: "textarea", sortOrder: 3 });

  console.log("  Sales Invoice fields...");
  const customerNameField = (await db.select().from(entityField).where(eq(entityField.entityId, customer.id))).find((f) => f.key === "name")!;
  await upsertField(salesInvoice.id, { key: "invoice_no", label: "Invoice No", dataType: "text", required: true, isUnique: true, sortOrder: 0 });
  await upsertField(salesInvoice.id, {
    key: "customer",
    label: "Customer",
    dataType: "reference",
    required: true,
    refEntityId: customer.id,
    refDisplayFieldId: customerNameField.id,
    sortOrder: 1,
  });
  await upsertField(salesInvoice.id, { key: "invoice_date", label: "Invoice Date", dataType: "date", required: true, sortOrder: 2 });
  await upsertField(salesInvoice.id, { key: "status", label: "Status", dataType: "select", options: ["Draft", "Posted", "Paid"], sortOrder: 3 });
  await upsertField(salesInvoice.id, { key: "total_amount", label: "Total Amount", dataType: "money", numericScale: 2, sortOrder: 4 });

  console.log("  Sales Invoice Line fields...");
  const salesInvoiceNoField = (await db.select().from(entityField).where(eq(entityField.entityId, salesInvoice.id))).find((f) => f.key === "invoice_no")!;
  const productNameField = (await db.select().from(entityField).where(eq(entityField.entityId, product.id))).find((f) => f.key === "name")!;
  await upsertField(salesInvoiceLine.id, {
    key: "invoice",
    label: "Invoice",
    dataType: "reference",
    required: true,
    refEntityId: salesInvoice.id,
    refDisplayFieldId: salesInvoiceNoField.id,
    sortOrder: 0,
  });
  await upsertField(salesInvoiceLine.id, {
    key: "product",
    label: "Product",
    dataType: "reference",
    required: true,
    refEntityId: product.id,
    refDisplayFieldId: productNameField.id,
    sortOrder: 1,
  });
  await upsertField(salesInvoiceLine.id, { key: "quantity", label: "Quantity", dataType: "decimal", numericScale: 2, required: true, sortOrder: 2 });
  await upsertField(salesInvoiceLine.id, { key: "unit_price", label: "Unit Price", dataType: "money", numericScale: 2, sortOrder: 3 });
  await upsertField(salesInvoiceLine.id, { key: "line_total", label: "Line Total", dataType: "money", numericScale: 2, sortOrder: 4 });

  console.log("  Purchase Invoice fields...");
  const vendorNameField = (await db.select().from(entityField).where(eq(entityField.entityId, vendor.id))).find((f) => f.key === "name")!;
  await upsertField(purchaseInvoice.id, { key: "invoice_no", label: "Invoice No", dataType: "text", required: true, isUnique: true, sortOrder: 0 });
  await upsertField(purchaseInvoice.id, {
    key: "vendor",
    label: "Vendor",
    dataType: "reference",
    required: true,
    refEntityId: vendor.id,
    refDisplayFieldId: vendorNameField.id,
    sortOrder: 1,
  });
  await upsertField(purchaseInvoice.id, { key: "invoice_date", label: "Invoice Date", dataType: "date", required: true, sortOrder: 2 });
  await upsertField(purchaseInvoice.id, { key: "status", label: "Status", dataType: "select", options: ["Draft", "Received", "Paid"], sortOrder: 3 });
  await upsertField(purchaseInvoice.id, { key: "total_amount", label: "Total Amount", dataType: "money", numericScale: 2, sortOrder: 4 });

  console.log("  Purchase Invoice Line fields...");
  const purchaseInvoiceNoField = (await db.select().from(entityField).where(eq(entityField.entityId, purchaseInvoice.id))).find((f) => f.key === "invoice_no")!;
  await upsertField(purchaseInvoiceLine.id, {
    key: "invoice",
    label: "Invoice",
    dataType: "reference",
    required: true,
    refEntityId: purchaseInvoice.id,
    refDisplayFieldId: purchaseInvoiceNoField.id,
    sortOrder: 0,
  });
  await upsertField(purchaseInvoiceLine.id, {
    key: "product",
    label: "Product",
    dataType: "reference",
    required: true,
    refEntityId: product.id,
    refDisplayFieldId: productNameField.id,
    sortOrder: 1,
  });
  await upsertField(purchaseInvoiceLine.id, { key: "quantity", label: "Quantity", dataType: "decimal", numericScale: 2, required: true, sortOrder: 2 });
  await upsertField(purchaseInvoiceLine.id, { key: "unit_price", label: "Unit Price", dataType: "money", numericScale: 2, sortOrder: 3 });
  await upsertField(purchaseInvoiceLine.id, { key: "line_total", label: "Line Total", dataType: "money", numericScale: 2, sortOrder: 4 });

  console.log("Seeding Sales/Purchase/Stock sample data...");

  const widgetA = await upsertRecordBy(product.id, "sku", "SKU-001", { sku: "SKU-001", name: "Widget A", unit: "pcs", unit_price: "150.00", cur_stock: "170.00", reorder_level: "50.00" }, 'product "Widget A"');
  await upsertRecordBy(product.id, "sku", "SKU-002", { sku: "SKU-002", name: "Widget B", unit: "pcs", unit_price: "300.00", cur_stock: "120.00", reorder_level: "30.00" }, 'product "Widget B"');
  await upsertRecordBy(product.id, "sku", "SKU-003", { sku: "SKU-003", name: "Gadget X", unit: "pcs", unit_price: "750.00", cur_stock: "40.00", reorder_level: "10.00" }, 'product "Gadget X"');

  const rahim = await upsertRecordBy(customer.id, "name", "Rahim Traders", { name: "Rahim Traders", phone: "+8801710000001", email: "rahim@example.com", address: "Dhaka" }, 'customer "Rahim Traders"');
  await upsertRecordBy(customer.id, "name", "Karim Enterprise", { name: "Karim Enterprise", phone: "+8801710000002", email: "karim@example.com", address: "Chattogram" }, 'customer "Karim Enterprise"');

  const acme = await upsertRecordBy(vendor.id, "name", "Acme Supplies", { name: "Acme Supplies", phone: "+8801910000001", email: "sales@acme.example", address: "Dhaka" }, 'vendor "Acme Supplies"');

  const purchase1 = await upsertRecordBy(
    purchaseInvoice.id,
    "invoice_no",
    "PINV-0001",
    { invoice_no: "PINV-0001", vendor: ref(acme, "Acme Supplies"), invoice_date: "2026-07-20", status: "Received", total_amount: "30000.00" },
    'purchase invoice "PINV-0001"'
  );
  await upsertRecordByRef(
    purchaseInvoiceLine.id,
    "invoice",
    purchase1.id,
    { invoice: ref(purchase1, "PINV-0001"), product: ref(widgetA, "Widget A"), quantity: "100.00", unit_price: "300.00", line_total: "30000.00" },
    "purchase invoice line (Widget A x100)"
  );

  const sales1 = await upsertRecordBy(
    salesInvoice.id,
    "invoice_no",
    "SINV-0001",
    { invoice_no: "SINV-0001", customer: ref(rahim, "Rahim Traders"), invoice_date: "2026-08-01", status: "Posted", total_amount: "4500.00" },
    'sales invoice "SINV-0001"'
  );
  await upsertRecordByRef(
    salesInvoiceLine.id,
    "invoice",
    sales1.id,
    { invoice: ref(sales1, "SINV-0001"), product: ref(widgetA, "Widget A"), quantity: "30.00", unit_price: "150.00", line_total: "4500.00" },
    "sales invoice line (Widget A x30)"
  );

  console.log("Done seeding Sales/Purchase/Stock module.");
  console.log("Note: the sample invoices above were inserted directly, so they did not run through the Effects engine —");
  console.log("Cur. Stock values are just realistic starting numbers, not derived from those specific invoices.");
  console.log("Submit the Purchase Invoice / Sales Invoice forms in the app (below) to see Cur. Stock actually move.");

  // --- Forms: Purchase Invoice (stock +) and Sales Invoice (stock -) -----
  console.log("Seeding forms...");

  async function upsertForm(
    formKey: string,
    name: string,
    entityId: string,
    lineItemsEntityId: string,
    lineItemsRefFieldKey: string
  ) {
    const [existing] = await db.select().from(formTable).where(eq(formTable.key, formKey)).limit(1);
    if (existing) return existing;
    const [created] = await db
      .insert(formTable)
      .values({ key: formKey, name, entityId, lineItemsEntityId, lineItemsRefFieldKey })
      .returning();
    console.log(`  created form "${name}"`);
    return created;
  }

  async function ensureStockEffectAndPublish(
    formRow: { id: string; status: string; version: number },
    formName: string,
    direction: "increment" | "decrement"
  ) {
    const existingEffects = await db.select().from(formEffect).where(eq(formEffect.formId, formRow.id));
    if (existingEffects.length === 0) {
      await db.insert(formEffect).values({
        formId: formRow.id,
        sortOrder: 0,
        effectType: direction,
        targetEntityId: product.id,
        targetFieldId: curStockField.id,
        targetSelector: { scope: "line", followRefFieldKey: "product", sourceFieldKey: "quantity" },
      });
      console.log(`  added ${direction} effect to ${formName} form`);
    }
    if (formRow.status !== "published") {
      await db.update(formTable).set({ status: "published", version: formRow.version + 1 }).where(eq(formTable.id, formRow.id));
      console.log(`  published ${formName} form`);
    }
  }

  const purchaseForm = await upsertForm("purchase_invoice", "Purchase Invoice", purchaseInvoice.id, purchaseInvoiceLine.id, "invoice");
  await ensureStockEffectAndPublish(purchaseForm, "Purchase Invoice", "increment");

  const salesForm = await upsertForm("sales_invoice", "Sales Invoice", salesInvoice.id, salesInvoiceLine.id, "invoice");
  await ensureStockEffectAndPublish(salesForm, "Sales Invoice", "decrement");

  console.log("Done seeding forms. Try /f/purchase_invoice or /f/sales_invoice in the app.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
