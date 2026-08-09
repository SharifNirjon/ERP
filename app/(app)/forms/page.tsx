import Link from "next/link";
import { listForms } from "@/lib/services/form-service";
import { listEntities } from "@/lib/services/entity-service";
import { getSession } from "@/lib/auth/session";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CreateFormDialog } from "@/components/forms/create-form-dialog";

export default async function FormsPage() {
  const [forms, entities, session] = await Promise.all([listForms(), listEntities(), getSession()]);
  const canCreate = session?.role === "admin";
  const entityName = (id: string | null) => entities.find((e) => e.id === id)?.name ?? "—";

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Forms</h1>
          <p className="text-sm text-muted-foreground">What Save actually does to your data.</p>
        </div>
        {canCreate && <CreateFormDialog entities={entities.map((e) => ({ id: e.id, key: e.key, name: e.name }))} />}
      </div>

      {forms.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-sm text-muted-foreground">
          No forms yet. {canCreate ? "Create one to get started." : "Ask an admin to create one."}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {forms.map((f) => (
            <Link key={f.id} href={`/forms/${f.key}`}>
              <Card className="h-full transition-colors hover:border-primary">
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle>{f.name}</CardTitle>
                    <Badge variant={f.status === "published" ? "default" : "outline"}>{f.status}</Badge>
                  </div>
                  <CardDescription>
                    {entityName(f.entityId)}
                    {f.lineItemsEntityId ? ` + ${entityName(f.lineItemsEntityId)} lines` : ""}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">v{f.version}</p>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
