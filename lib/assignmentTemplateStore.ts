import { defaults, type Templates } from "./assignmentTemplates";
import { organizationStore } from "./organizationStore";

type Published = Templates & { _id: number; publisher: string; publishedAt: Date };
export async function assignmentStore() {
  const { connection } = await organizationStore();
  return connection.db!.collection<Published>("assignment_email_templates");
}

export async function getAssignmentTemplates(): Promise<Templates> {
  const store = await assignmentStore();
  const latest = await store.findOne({}, { sort: { _id: -1 }, projection: { _id: 0, publisher: 0, publishedAt: 0 } });
  return { ...defaults, ...latest };
}
